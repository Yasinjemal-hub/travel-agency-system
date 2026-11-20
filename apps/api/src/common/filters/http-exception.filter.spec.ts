import { BadRequestException, ForbiddenException, HttpException, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { withCorrelation } from '../correlation/correlation';
import { GENERIC_ERROR_MESSAGE, HttpExceptionFilter } from './http-exception.filter';

function run(exception: unknown, requestId?: string) {
  const out: { status?: number; body?: any } = {};
  const host: any = { switchToHttp: () => ({ getResponse: () => ({ status: (s: number) => ((out.status = s), { json: (b: unknown) => (out.body = b) }) }) }) };
  const filter = new HttpExceptionFilter();
  requestId ? withCorrelation(() => filter.catch(exception, host), requestId) : filter.catch(exception, host);
  return out;
}

describe('HttpExceptionFilter: unexpected failures never leak internals', () => {
  let errors: jest.SpyInstance;
  beforeEach(() => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errors.mockRestore());

  it('a database error: the client gets a generic 500, never the table, column or SQL text', () => {
    const dbError = new Error('Invalid `prisma.customer.findUnique()` invocation: column "passport_no" of relation "customers" does not exist; DETAIL: Key (phone)=(+251911223344)');
    const { status, body } = run(dbError);
    expect(status).toBe(500);
    expect(body.error).toMatchObject({ code: 'INTERNAL_SERVER_ERROR', message: GENERIC_ERROR_MESSAGE });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/prisma|passport_no|customers|DETAIL|251911223344/i);
  });

  it('a Prisma error object is treated the same way', () => {
    const e = new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`email`)', { code: 'P2002', clientVersion: '5.22.0' });
    const { status, body } = run(e);
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toMatch(/email|P2002|Unique constraint/);
  });

  it('a thrown string or object is also generic', () => {
    expect(run('secret detail').body.error.message).toBe(GENERIC_ERROR_MESSAGE);
    expect(run({ password: 'hunter2' }).body.error.message).toBe(GENERIC_ERROR_MESSAGE);
  });

  it('the real reason is logged on the server (redacted), with the request id, so support can find it', () => {
    run(new Error('db down password=hunter2 for user bob@example.com'), '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11');
    const logged = errors.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11');
    expect(logged).toContain('db down');
    expect(logged).not.toContain('hunter2'); // even the log is redacted
    expect(logged).not.toContain('bob@example.com');
  });

  it('a 500 carries the request id so the user can quote it; client errors do not need one', () => {
    const id = '7b1e0e5c-1d6e-4c60-9a35-0a1f1f3b2c11';
    expect(run(new Error('x'), id).body.error.requestId).toBe(id);
    expect(run(new NotFoundException('nope'), id).body.error).not.toHaveProperty('requestId');
  });
});

describe('HttpExceptionFilter: planned errors keep their shape (clients rely on it)', () => {
  it('HTTP exceptions keep their status, code and message', () => {
    expect(run(new NotFoundException('Customer not found'))).toEqual({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Customer not found' } } });
    expect(run(new ForbiddenException({ code: 'REVEAL_FORBIDDEN', message: 'Your role cannot view full passport numbers' })).body.error).toEqual({
      code: 'REVEAL_FORBIDDEN',
      message: 'Your role cannot view full passport numbers',
    });
  });

  it('validation errors list the fields', () => {
    const { status, body } = run(new BadRequestException({ message: ['email must be an email', 'phone is required'], error: 'Bad Request', statusCode: 400 }));
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: 'VALIDATION_ERROR', fields: { validationErrors: ['email must be an email', 'phone is required'] } });
  });

  it('structured errors keep their fields', () => {
    const { body } = run(new BadRequestException({ code: 'INVALID_STATUS_TRANSITION', message: 'no', fields: { from: 'A', to: 'B' } }));
    expect(body.error).toEqual({ code: 'INVALID_STATUS_TRANSITION', message: 'no', fields: { from: 'A', to: 'B' } });
  });

  it('an intentional 5xx HttpException keeps its message (it was written for clients) and is logged', () => {
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { status, body } = run(new HttpException('Service temporarily unavailable', 503));
    expect(status).toBe(503);
    expect(body.error.message).toBe('Service temporarily unavailable');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
