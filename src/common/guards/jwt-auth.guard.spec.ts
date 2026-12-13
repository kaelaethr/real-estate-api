import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { TOKEN_TYPE_KEY } from '../decorators/two-factor-step.decorator.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

const ACTIVE_USER = { id: 7, role: 'CONSUMER', accountStatus: 'ACTIVE' };

describe('JwtAuthGuard', () => {
  let reflector: Reflector;
  let jwt: { verifyAsync: ReturnType<typeof vi.fn> };
  let prisma: {
    user: {
      findUnique: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };
  let guard: JwtAuthGuard;
  let request: { headers: { authorization?: string }; user?: unknown };
  let routeMetadata: Record<string, unknown>;

  const context = {
    getHandler: () => () => {},
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  beforeEach(() => {
    routeMetadata = {};
    reflector = new Reflector();
    vi.spyOn(reflector, 'getAllAndOverride').mockImplementation(
      (key) => routeMetadata[key as string],
    );
    jwt = { verifyAsync: vi.fn().mockResolvedValue({ sub: 7, typ: 'access' }) };
    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue(ACTIVE_USER),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    guard = new JwtAuthGuard(
      reflector,
      jwt as unknown as JwtService,
      prisma as unknown as PrismaService,
    );
    request = { headers: { authorization: 'Bearer good.token.here' } };
  });

  it('lets @Public() routes through without looking at any token', async () => {
    routeMetadata[IS_PUBLIC_KEY] = true;
    request.headers = {};
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('accepts a valid access token and puts the reloaded user on the request', async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual(ACTIVE_USER);
    // Only HS256 is accepted, whatever the token's header claims
    expect(jwt.verifyAsync).toHaveBeenCalledWith('good.token.here', {
      algorithms: ['HS256'],
    });
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7 } }),
    );
  });

  it.each([
    ['no Authorization header', undefined],
    ['another scheme', 'Basic abc'],
    ['"Bearer" with no token', 'Bearer'],
  ])('answers 401 for %s', async (_case, header) => {
    request.headers.authorization = header;
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('answers 401 when the token fails verification (expired, tampered, wrong secret)', async () => {
    jwt.verifyAsync.mockRejectedValue(new Error('jwt expired'));
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('answers 401 for a 2FA token on a normal route', async () => {
    jwt.verifyAsync.mockResolvedValue({ sub: 7, typ: '2fa' });
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('on a @TwoFactorStep() route, accepts only the 2FA token', async () => {
    routeMetadata[TOKEN_TYPE_KEY] = '2fa';
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    ); // access token
    jwt.verifyAsync.mockResolvedValue({ sub: 7, typ: '2fa' });
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it("answers 401 when the token's user no longer exists", async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it.each([['SUSPENDED'], ['DISABLED']])(
    'answers 403 for a %s account, even with a valid token',
    async (status) => {
      prisma.user.findUnique.mockResolvedValue({
        ...ACTIVE_USER,
        accountStatus: status,
      });
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
      expect(request.user).toBeUndefined();
    },
  );

  it('answers 403 during an automatic suspension, with its end date', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...ACTIVE_USER,
      accountStatus: 'SUSPENDED',
      suspendedUntil: new Date(Date.now() + 86_400_000),
    });
    await expect(guard.canActivate(context)).rejects.toThrow(/suspended until/);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('lets the user back in once an automatic suspension has ended', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...ACTIVE_USER,
      accountStatus: 'SUSPENDED',
      suspendedUntil: new Date(Date.now() - 1000),
    });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toMatchObject({ id: 7, accountStatus: 'ACTIVE' });
    // Lifted in the database too, only if still suspended (an admin's
    // change made meanwhile wins)
    expect(prisma.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 7, accountStatus: 'SUSPENDED' }),
        data: { accountStatus: 'ACTIVE', suspendedUntil: null },
      }),
    );
  });
});
