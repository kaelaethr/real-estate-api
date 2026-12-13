import { ArgumentsHost, BadRequestException, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

// Runs the filter on an error and returns what it would answer
function answer(exception: unknown) {
  const response = { status: vi.fn(), json: vi.fn() };
  response.status.mockReturnValue(response);
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'GET', originalUrl: '/api/test' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return response.json.mock.calls[0][0];
}

// A database error as Prisma 7 with the pg adapter reports it
const databaseError = (postgresCode: string) =>
  new Prisma.PrismaClientKnownRequestError('Database error', {
    code: 'P2010',
    clientVersion: '7',
    meta: {
      driverAdapterError: {
        cause: { originalCode: postgresCode },
      },
    },
  });

describe('AllExceptionsFilter', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps extra fields, such as the checklist problems', () => {
    const body = answer(
      new BadRequestException({ message: 'Not yet.', problems: ['a', 'b'] }),
    );
    expect(body).toMatchObject({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Not yet.',
      problems: ['a', 'b'],
      path: '/api/test',
    });
  });

  it.each([
    ['23514', 400], // CHECK constraint, e.g. the 3-hour booking rule
    ['23505', 409], // unique index, e.g. one open viewing per listing
    ['23503', 409], // foreign key
  ])('maps Postgres code %s to %i', (code, status) => {
    expect(answer(databaseError(code)).statusCode).toBe(status);
  });

  it('answers 500 without internal details for anything else', () => {
    const body = answer(new Error('connect ECONNREFUSED 10.0.0.5:5432'));
    expect(body.statusCode).toBe(500);
    expect(JSON.stringify(body)).not.toContain('ECONNREFUSED');
  });
});
