import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const taken = () => new ConflictException({ code: 'EMAIL_ALREADY_REGISTERED', message: 'This email address is already registered to another customer' });

/**
 * Columns for a new email on a customer who signs in to the portal. They sign in with `emailNormalized`, so it must
 * always change together with `email`; refuses an address that belongs to another customer.
 */
export async function loginEmailColumns(tx: Prisma.TransactionClient, customerId: string, email: string) {
  const emailNormalized = email.toLowerCase();
  const other = await tx.customer.findFirst({
    where: { id: { not: customerId }, OR: [{ emailNormalized }, { email: { equals: email, mode: 'insensitive' } }] },
    select: { id: true },
  });
  if (other) throw taken();
  return { email, emailNormalized };
}

/** Two people saving the same address at the same moment: the unique index refuses the second. */
export function rethrowEmailTaken(e: unknown): void {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String((e.meta as { target?: unknown } | undefined)?.target ?? '').includes('email')) throw taken();
}
