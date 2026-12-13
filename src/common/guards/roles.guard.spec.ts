import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/client.js';
import { RolesGuard } from './roles.guard.js';

// A fake request context: just enough for the guard to read the user
const contextWith = (user?: { role: Role }) =>
  ({
    getHandler: () => () => {},
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);
  const requireRoles = (roles: Role[] | undefined) =>
    vi.spyOn(reflector, 'getAllAndOverride').mockReturnValue(roles);

  afterEach(() => vi.restoreAllMocks());

  it('allows any logged-in user when the route has no @Roles()', () => {
    requireRoles(undefined);
    expect(guard.canActivate(contextWith({ role: Role.CONSUMER }))).toBe(true);
  });

  it('allows a user whose role is listed', () => {
    requireRoles([Role.PROFESSIONAL, Role.ADMIN]);
    expect(guard.canActivate(contextWith({ role: Role.ADMIN }))).toBe(true);
  });

  it('refuses a user whose role is not listed with 403', () => {
    requireRoles([Role.ADMIN]);
    expect(() =>
      guard.canActivate(contextWith({ role: Role.PROFESSIONAL })),
    ).toThrow(ForbiddenException);
  });

  it('refuses when there is no user at all', () => {
    requireRoles([Role.ADMIN]);
    expect(() => guard.canActivate(contextWith(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
