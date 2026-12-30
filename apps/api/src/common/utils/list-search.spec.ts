import { Prisma } from '@prisma/client';
import { customerMatches, likeTerm } from './list-search';

describe('list search', () => {
  const match = (q: string) => customerMatches(Prisma.sql`s.customer_id`, q);

  it('matches wildcards literally and binds input as a parameter', () => {
    expect(likeTerm('50%_\\')).toBe('%50\\%\\_\\\\%');
    expect(match("x' OR 1=1").sql).not.toContain('1=1');
  });

  it('ignores spaces and dashes in a phone number', () => {
    expect(match('0911 22-33').values).toEqual(['%0911 22-33%', '%09112233%']);
  });

  it('a term of dashes only is not an empty phone search, which would match everyone', () => {
    expect(match('--').sql).not.toContain('phone');
  });
});
