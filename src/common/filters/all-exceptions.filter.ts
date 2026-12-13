import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { postgresCode } from '../db-errors.js';

// One error format for every error (CLAUDE.md conventions):
//   { statusCode, error, message, ...extra fields, path, timestamp }
// `message` is a string, or a list of strings for validation errors.
// Extra fields some errors carry (e.g. the checklist's `problems`) are kept.
// Unexpected errors become a plain 500, logged with their stack trace, so no
// internal detail (SQL, file paths) reaches the client.
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const { status, body } = this.describe(exception);
    if (status >= 500)
      this.logger.error(
        `${request.method} ${request.originalUrl}: ${String(exception)}`,
        exception instanceof Error ? exception.stack : undefined,
      );

    response.status(status).json({
      statusCode: status,
      error: statusName(status),
      ...body,
      path: request.originalUrl,
      timestamp: new Date().toISOString(),
    });
  }

  private describe(exception: unknown): {
    status: number;
    body: Record<string, unknown>;
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const raw = exception.getResponse();
      if (typeof raw === 'string') return { status, body: { message: raw } };
      // Nest puts its own statusCode/error in the body; ours replace them
      const {
        statusCode: _s,
        error: _e,
        ...rest
      } = raw as Record<string, unknown>;
      return { status, body: { message: exception.message, ...rest } };
    }

    // Database errors the services didn't turn into HTTP errors themselves
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          return conflict('A record with this value already exists.');
        case 'P2003':
          return conflict(
            'This record is linked to another one that is missing or still in use.',
          );
        case 'P2025':
          return { status: 404, body: { message: 'Not found.' } };
      }
      // Some constraint errors only carry the Postgres code, passed on by
      // the pg driver adapter (e.g. CHECK constraints, partial unique indexes)
      switch (postgresCode(exception)) {
        case '23505': // unique_violation
          return conflict('A record with this value already exists.');
        case '23503': // foreign_key_violation
          return conflict(
            'This record is linked to another one that is missing or still in use.',
          );
        case '23514': // check_violation, e.g. price > 0 (the DTOs check first)
          return {
            status: 400,
            body: { message: 'A value is outside what is allowed.' },
          };
      }
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { message: 'Something went wrong. Please try again later.' },
    };
  }
}

const conflict = (message: string) => ({ status: 409, body: { message } });

// 404 → "Not Found", 409 → "Conflict", ...
function statusName(status: number) {
  const name = HttpStatus[status] as string | undefined;
  return name
    ? name
        .split('_')
        .map((word) => word[0] + word.slice(1).toLowerCase())
        .join(' ')
    : 'Error';
}
