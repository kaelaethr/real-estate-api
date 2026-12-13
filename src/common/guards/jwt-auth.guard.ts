import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import {
  JWT_ALGORITHM,
  type AuthenticatedRequest,
  type JwtPayload,
  type TokenType,
} from '../../auth/jwt-payload.js';
import { AccountStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { publicUserSelect } from '../../users/public-user.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { TOKEN_TYPE_KEY } from '../decorators/two-factor-step.decorator.js';

// Registered globally (APP_GUARD), so every route needs a valid login token
// unless it is marked @Public(): default deny. A route someone forgets to
// mark is protected, not open.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('Log in first: missing access token.');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        algorithms: [JWT_ALGORITHM],
      });
    } catch {
      // Expired, tampered with, or signed with another secret
      throw new UnauthorizedException('Invalid or expired access token.');
    }
    // Normal routes take only "access" tokens; @TwoFactorStep() routes take
    // only "2fa" tokens. So an admin's half-finished login can't open normal
    // routes, and a normal token can't be used to redo the 2FA step.
    const requiredType =
      this.reflector.getAllAndOverride<TokenType | undefined>(TOKEN_TYPE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'access';
    if (payload.typ !== requiredType) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    // Reload the user on every request, so a suspension or deletion takes
    // effect at once instead of when the token expires
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: publicUserSelect,
    });
    if (!user) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }
    if (user.accountStatus !== AccountStatus.ACTIVE) {
      throw new ForbiddenException(
        `This account is ${user.accountStatus.toLowerCase()}.`,
      );
    }

    request.user = user;
    return true;
  }
}
