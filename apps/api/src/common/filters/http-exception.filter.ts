import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { currentCorrelationId } from '../correlation/correlation';
import { safeErrorMessage } from '../logging/redact';

/** What a client is told about a failure nobody planned for. The real reason goes to the server log only. */
export const GENERIC_ERROR_MESSAGE = 'An unexpected error occurred';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_SERVER_ERROR';
    let message = GENERIC_ERROR_MESSAGE;
    let fields: Record<string, any> | undefined = undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse() as any;

      if (typeof res === 'string') {
        message = res;
        code = this.statusCodeToErrorCode(status);
      } else if (typeof res === 'object' && res !== null) {
        message = res.message || exception.message;
        code = res.code || this.statusCodeToErrorCode(status);
        if (Array.isArray(res.message)) {
          message = res.message.join(', ');
          fields = { validationErrors: res.message };
          if (!res.code && status === 400) code = 'VALIDATION_ERROR';
        } else if (res.fields) {
          fields = res.fields;
        }
      }
      if (status >= 500) this.logFailure(exception);
    } else {
      // An unexpected failure (a database error, a bug). Its message can name tables, columns, SQL fragments or data, so the
      // client gets a generic text and a request id; the details stay in the server log under that same id.
      this.logFailure(exception);
    }

    const requestId = currentCorrelationId();
    response.status(status).json({
      error: {
        code,
        message,
        ...(fields ? { fields } : {}),
        ...(status >= 500 && requestId ? { requestId } : {}),
      },
    });
  }

  private logFailure(exception: unknown) {
    const detail = safeErrorMessage(exception, 500);
    const stack = exception instanceof Error ? exception.stack?.split('\n').slice(0, 6).join('\n') : undefined;
    this.log.error(JSON.stringify({ msg: 'request failed', requestId: currentCorrelationId(), error: detail }), stack);
  }

  private statusCodeToErrorCode(status: number): string {
    switch (status) {
      case 400: return 'BAD_REQUEST';
      case 401: return 'UNAUTHORIZED';
      case 403: return 'FORBIDDEN';
      case 404: return 'NOT_FOUND';
      case 409: return 'CONFLICT';
      case 422: return 'UNPROCESSABLE_ENTITY';
      default: return 'SERVER_ERROR';
    }
  }
}
