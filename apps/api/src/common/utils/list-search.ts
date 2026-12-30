import { Prisma } from '@prisma/client';

/** `%term%` with LIKE wildcards escaped, so user input is matched literally. */
export const likeTerm = (v: string) => `%${v.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * True for rows whose customer matches the term by name or phone (PER-01). The ids are collected once per query inside
 * PostgreSQL, through the trigram indexes, so the condition can share an OR with the row's own indexed columns. As a joined
 * relation it reads every customer, and as a list of ids from here a common first name sends thousands of values.
 */
export function customerMatches(column: Prisma.Sql, q: string): Prisma.Sql {
  const phone = q.replace(/[\s-]/g, '');
  const byPhone = phone ? Prisma.sql` OR phone LIKE ${likeTerm(phone)}` : Prisma.empty;
  return Prisma.sql`${column} = ANY((SELECT array_agg(id) FROM customers WHERE full_name ILIKE ${likeTerm(q)}${byPhone})::uuid[])`;
}

export const whereAll = (conds: Prisma.Sql[]) => (conds.length ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty);
