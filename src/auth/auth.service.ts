import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcrypt';
import { Prisma, Role } from '../generated/prisma/client.js';
import { ensureActiveAccount } from '../users/account-status.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, type PublicUser } from '../users/public-user.js';
import {
  BCRYPT_ROUNDS,
  OTP_TTL_MINUTES,
  TWO_FACTOR_TOKEN_TTL,
} from './auth.constants.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import type { JwtPayload } from './jwt-payload.js';
import { OtpService } from './otp.service.js';
import { TwoFactorService } from './two-factor.service.js';

const EMAIL_TAKEN = 'An account with this email already exists.';
const LICENSE_TAKEN = 'This license number is already registered.';
const INVALID_CODE = 'Invalid or expired code. Request a new one.';
// The same answer whether or not the email has an account that needs a code
const RESEND_MESSAGE =
  'If this email belongs to an account that still needs verification, we sent it a new code.';
// One message for an unknown email and a wrong password, so login can't be
// used to find out which emails have accounts
const BAD_LOGIN = 'Invalid email or password.';

// The result of a finished login: the real access token
export interface LoginResult {
  requiresTwoFactor: false;
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
  user: PublicUser;
}

// An admin's password was right: next comes the 2FA step
export interface TwoFactorChallenge {
  requiresTwoFactor: true;
  // true on the first login: set up the authenticator app first
  // (/2fa/setup then /2fa/enable); false: just send a code (/2fa/verify)
  setupRequired: boolean;
  twoFactorToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  // Compared against when the email is unknown, so that case takes as long
  // as a wrong password and response time doesn't reveal which emails exist
  private readonly dummyHash = bcrypt.hash('no-such-user', BCRYPT_ROUNDS);

  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly mail: MailService,
    private readonly jwt: JwtService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult | TwoFactorChallenge> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: {
        id: true,
        passwordHash: true,
        role: true,
        accountStatus: true,
        suspendedUntil: true,
        emailVerifiedAt: true,
      },
    });
    const passwordOk = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? (await this.dummyHash),
    );
    if (!user || !passwordOk) throw new UnauthorizedException(BAD_LOGIN);

    // Checked only after the password, so these details are shown only to
    // someone who already knows it
    // (an automatic suspension whose 30 days are over is lifted here)
    await ensureActiveAccount(this.prisma, user);
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException(
        'Verify your email before logging in. Use the 6-digit code we sent, or request a new one.',
      );
    }
    // Admins always need a second factor (handoff 3.1). The password only
    // earns a 5-minute token that works on the /2fa routes and nowhere else.
    if (user.role === Role.ADMIN) {
      const payload: JwtPayload = { sub: user.id, typ: '2fa' };
      return {
        requiresTwoFactor: true,
        setupRequired: !(await this.twoFactor.isEnabled(user.id)),
        twoFactorToken: await this.jwt.signAsync(payload, {
          expiresIn: TWO_FACTOR_TOKEN_TTL,
        }),
        tokenType: 'Bearer',
        expiresIn: TWO_FACTOR_TOKEN_TTL,
      };
    }

    return this.issueAccessToken(user.id);
  }

  // Also used by the 2FA routes once an admin's code is accepted
  async issueAccessToken(userId: number): Promise<LoginResult> {
    const payload: JwtPayload = { sub: userId, typ: 'access' };
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: publicUserSelect,
    });
    return {
      requiresTwoFactor: false,
      accessToken: await this.jwt.signAsync(payload),
      tokenType: 'Bearer',
      expiresIn: process.env.JWT_EXPIRES_IN ?? '24h',
      user,
    };
  }

  async register(
    dto: RegisterDto,
  ): Promise<{ message: string; user: PublicUser }> {
    const isProfessional = dto.role === Role.PROFESSIONAL;
    if (
      !isProfessional &&
      (dto.licenseNumber !== undefined || dto.agencyName !== undefined)
    ) {
      throw new BadRequestException(
        'licenseNumber and agencyName are only for professional accounts.',
      );
    }

    // Checked first for a clear message; the unique indexes below are what
    // really guarantee no duplicates (two sign-ups at the same moment)
    if (await this.prisma.user.findUnique({ where: { email: dto.email } })) {
      throw new ConflictException(EMAIL_TAKEN);
    }
    if (
      isProfessional &&
      (await this.prisma.professionalProfile.findUnique({
        where: { licenseNumber: dto.licenseNumber },
      }))
    ) {
      throw new ConflictException(LICENSE_TAKEN);
    }

    // Hashed before the transaction opens, so the slow part doesn't hold it
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    try {
      const user = await this.prisma.$transaction(
        async (tx) => {
          const created = await tx.user.create({
            data: {
              fullName: dto.fullName,
              email: dto.email,
              passwordHash,
              phone: dto.phone,
              role: dto.role,
              // A professional's phone is their business contact, shown to
              // consumers once a viewing is confirmed (handoff 3.1)
              professionalProfile: isProfessional
                ? {
                    create: {
                      licenseNumber: dto.licenseNumber!,
                      agencyName: dto.agencyName,
                      phone: dto.phone!,
                    },
                  }
                : undefined,
            },
            select: publicUserSelect,
          });

          const code = await this.otp.createEmailCode(tx, created.id);
          // Sent inside the transaction: if the email can't be sent, the
          // account isn't saved either, so the person can simply try again
          await this.mail.sendOtpEmail(created.email, code, OTP_TTL_MINUTES);
          return created;
        },
        { timeout: 15_000 }, // room for the email provider to answer
      );

      return {
        message: `Account created. We sent a 6-digit code to ${user.email}; it expires in ${OTP_TTL_MINUTES} minutes.`,
        user,
      };
    } catch (error) {
      // P2002 = unique constraint: someone took the email or license number
      // between the checks above and the insert
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An account with this email or license number already exists.',
        );
      }
      throw error;
    }
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true, emailVerifiedAt: true },
    });
    // An unknown email gets the same answer as a missing code
    if (!user) throw new BadRequestException(INVALID_CODE);
    if (user.emailVerifiedAt) {
      throw new ConflictException(
        'This email is already verified. You can log in.',
      );
    }

    const result = await this.otp.verifyEmailCode(user.id, dto.code);
    if (result.ok) return { message: 'Email verified. You can now log in.' };

    switch (result.reason) {
      case 'no-code':
        throw new BadRequestException(INVALID_CODE);
      case 'expired':
        throw new BadRequestException(
          'This code has expired. Request a new one.',
        );
      case 'too-many-attempts':
        throw new BadRequestException(
          'Too many wrong attempts for this code. Request a new one.',
        );
      case 'wrong-code':
        throw new BadRequestException(
          result.attemptsLeft > 0
            ? `Wrong code. ${result.attemptsLeft} attempt(s) left.`
            : 'Wrong code. No attempts left for this code; request a new one.',
        );
    }
  }

  async resendOtp(dto: ResendOtpDto): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      select: { id: true, email: true, emailVerifiedAt: true },
    });

    if (user && !user.emailVerifiedAt) {
      try {
        // Same pattern as register: if the email fails, the transaction
        // rolls back and the previous code keeps working
        await this.prisma.$transaction(
          async (tx) => {
            const code = await this.otp.createEmailCode(tx, user.id);
            await this.mail.sendOtpEmail(user.email, code, OTP_TTL_MINUTES);
          },
          { timeout: 15_000 },
        );
      } catch (error) {
        // Not passed to the caller: a 503 here would reveal that the account
        // exists. MailService has already logged the cause.
        this.logger.error(
          `New code for user ${user.id} not sent: ${(error as Error).message}`,
        );
      }
    }

    return { message: RESEND_MESSAGE };
  }
}
