import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

function serializeBigInts(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeBigInts);
  }
  // Only plain objects are rebuilt. Class instances (Prisma Decimal money values, Date, Buffer) keep their prototype
  // and so their own toJSON: copying a Decimal into a plain object would send its internals ({"s":1,"e":3,"d":[...]}).
  const proto = value !== null && typeof value === 'object' ? Object.getPrototypeOf(value) : undefined;
  if (proto === Object.prototype || proto === null) {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as object)) {
      result[key] = serializeBigInts(val);
    }
    return result;
  }
  return value;
}

/**
 * Converts BigInt fields (e.g., Telegram chat_id) to strings in HTTP JSON responses
 * without mutating BigInt.prototype globally.
 */
@Injectable()
export class BigIntInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map(serializeBigInts));
  }
}
