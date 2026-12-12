import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import bcrypt from 'bcrypt';
import { Prisma, Role } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicUserSelect, type PublicUser } from '../users/public-user.js';
import { BCRYPT_ROUNDS, OTP_TTL_MINUTES } from './auth.constants.js';
import { RegisterDto } from './dto/register.dto.js';
import { OtpService } from './otp.service.js';

const EMAIL_TAKEN = 'An account with this email already exists.';
const LICENSE_TAKEN = 'This license number is already registered.';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly mail: MailService,
  ) {}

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
}
