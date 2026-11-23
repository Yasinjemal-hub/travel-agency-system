import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export type ReferencePrefix = 'INQ' | 'SAL' | 'SUP' | 'PAY' | 'CONV';

/**
 * Generates INQ/SAL/SUP/PAY-YYYY-nnnnn reference numbers (SRS section 4).
 *
 * The number comes from the SQL function `next_reference()`, which increments a per-(prefix, year)
 * counter row atomically. Never compute references in application code (`count() + 1` duplicates
 * under concurrency, never restarts each year and collides after deletes).
 *
 * Call it with the transaction client of the insert it belongs to: if that transaction rolls back,
 * the number is given back, so references have no gaps.
 */
@Injectable()
export class ReferenceService {
  constructor(private readonly prisma: PrismaService) { }

  async next(prefix: ReferencePrefix, tx?: Prisma.TransactionClient): Promise<string> {
    const db = tx ?? this.prisma;
    const rows = await db.$queryRaw<Array<{ ref: string }>>`SELECT next_reference(${prefix}) AS ref`;
    return rows[0].ref;
  }
}
