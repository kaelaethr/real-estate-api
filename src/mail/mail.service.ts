import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Resend } from 'resend';

// The only place the app sends email. Everything else calls this service, so
// Resend can be swapped for another provider by changing this one file
// (handoff decision 1).
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resend: Resend | null;
  private readonly from: string;
  // Exactly "development": an unset or misspelled NODE_ENV (e.g. on Render)
  // must never turn on code logging.
  private readonly isDevelopment = process.env.NODE_ENV === 'development';

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;
    // validateEnv() requires the key in production; without one elsewhere,
    // codes are only logged
    this.resend = apiKey ? new Resend(apiKey) : null;
    this.from = process.env.EMAIL_FROM ?? 'KayaHomes <onboarding@resend.dev>';
  }

  async sendOtpEmail(
    to: string,
    code: string,
    expiresInMinutes: number,
  ): Promise<void> {
    // Development only: Resend's test sender only delivers to the account
    // owner's address, so the code is also printed here for testing
    if (this.isDevelopment) {
      this.logger.log(`[DEV ONLY] Email OTP for ${to}: ${code}`);
    }

    await this.send({
      to,
      subject: 'Your KayaHomes verification code',
      text:
        `Your KayaHomes verification code is ${code}.\n\n` +
        `It expires in ${expiresInMinutes} minutes. If you didn't sign up for KayaHomes, ignore this email.`,
      html:
        `<p>Your KayaHomes verification code is:</p>` +
        `<p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p>` +
        `<p>It expires in ${expiresInMinutes} minutes. If you didn't sign up for KayaHomes, ignore this email.</p>`,
    });
  }

  private async send(message: {
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<void> {
    if (!this.resend) {
      this.logger.warn(
        `RESEND_API_KEY is not set; email to ${message.to} was not sent`,
      );
      return;
    }

    let failure: string | null;
    try {
      const { error } = await this.resend.emails.send({
        from: this.from,
        ...message,
      });
      failure = error ? `${error.name}: ${error.message}` : null;
    } catch (error) {
      // Network failures throw instead of returning { error }
      failure = (error as Error).message;
    }
    if (!failure) return;

    // In development the code is already in the log, so a failed send (e.g.
    // Resend's test-sender limit) must not block testing
    if (this.isDevelopment) {
      this.logger.warn(`Email to ${message.to} not sent: ${failure}`);
      return;
    }
    this.logger.error(`Email to ${message.to} not sent: ${failure}`);
    throw new ServiceUnavailableException(
      'The email could not be sent. Please try again in a few minutes.',
    );
  }
}
