import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { MailService } from './mail.service.js';

// Replace the Resend SDK with a fake so no real email is ever sent
const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send };
  },
}));

const CODE = '482913';

describe('MailService', () => {
  let logs: string[];

  // NODE_ENV and the key are read when the service is created
  function createService(env: { NODE_ENV?: string; RESEND_API_KEY?: string }) {
    vi.stubEnv('NODE_ENV', env.NODE_ENV);
    vi.stubEnv('RESEND_API_KEY', env.RESEND_API_KEY);
    vi.stubEnv('EMAIL_FROM', 'KayaHomes <no-reply@example.com>');
    const mail = new MailService();
    // Also put the fake client on the service itself. The module mock above
    // didn't always apply in full parallel runs; the real SDK then called
    // Resend with the fake key and "sends the code" failed with a 503.
    const client = mail as unknown as { resend: unknown };
    if (client.resend) client.resend = { emails: { send } };
    return mail;
  }

  beforeEach(() => {
    logs = [];
    send
      .mockReset()
      .mockResolvedValue({ data: { id: 'email_1' }, error: null });
    for (const level of ['log', 'warn', 'error'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((message) => {
        logs.push(String(message));
      });
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sends the code through Resend', async () => {
    const mail = createService({
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_x',
    });
    await mail.sendOtpEmail('user@example.com', CODE, 10);

    expect(send).toHaveBeenCalledOnce();
    const message = send.mock.calls[0][0];
    expect(message).toMatchObject({
      from: 'KayaHomes <no-reply@example.com>',
      to: 'user@example.com',
      subject: 'Your KayaHomes verification code',
    });
    expect(message.text).toContain(CODE);
    expect(message.text).toContain('10 minutes');
  });

  describe('in development', () => {
    it('logs the code to the console', async () => {
      const mail = createService({
        NODE_ENV: 'development',
        RESEND_API_KEY: 're_x',
      });
      await mail.sendOtpEmail('user@example.com', CODE, 10);
      expect(logs.some((line) => line.includes(CODE))).toBe(true);
    });

    it("doesn't fail when Resend rejects the email (test-sender limit)", async () => {
      send.mockResolvedValue({
        data: null,
        error: {
          name: 'validation_error',
          message: 'You can only send testing emails to your own email address',
        },
      });
      const mail = createService({
        NODE_ENV: 'development',
        RESEND_API_KEY: 're_x',
      });
      await expect(
        mail.sendOtpEmail('other@example.com', CODE, 10),
      ).resolves.toBeUndefined();
    });
  });

  describe('outside development', () => {
    it.each([['production'], ['test'], [undefined]])(
      'never logs the code (NODE_ENV=%s)',
      async (nodeEnv) => {
        send.mockResolvedValue({
          data: null,
          error: { name: 'x', message: 'failed' },
        });
        const mail = createService({
          NODE_ENV: nodeEnv,
          RESEND_API_KEY: 're_x',
        });
        await mail.sendOtpEmail('user@example.com', CODE, 10).catch(() => {});
        expect(logs.length).toBeGreaterThan(0); // the failure itself is logged...
        expect(logs.some((line) => line.includes(CODE))).toBe(false); // ...but not the code
      },
    );

    it('answers 503 when Resend rejects the email', async () => {
      send.mockResolvedValue({
        data: null,
        error: { name: 'x', message: 'failed' },
      });
      const mail = createService({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_x',
      });
      await expect(
        mail.sendOtpEmail('user@example.com', CODE, 10),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('answers 503 when the network call throws', async () => {
      send.mockRejectedValue(new Error('fetch failed'));
      const mail = createService({
        NODE_ENV: 'production',
        RESEND_API_KEY: 're_x',
      });
      await expect(
        mail.sendOtpEmail('user@example.com', CODE, 10),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  it("skips sending when there's no API key", async () => {
    const mail = createService({
      NODE_ENV: 'development',
      RESEND_API_KEY: undefined,
    });
    await mail.sendOtpEmail('user@example.com', CODE, 10);
    expect(send).not.toHaveBeenCalled();
    expect(
      logs.some((line) => line.includes('RESEND_API_KEY is not set')),
    ).toBe(true);
  });
});
