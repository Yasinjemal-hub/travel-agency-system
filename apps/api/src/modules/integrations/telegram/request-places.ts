import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeSearchTerm } from '../../airports/airport-rules';
import { AirportsService } from '../../airports/airports.service';
import type { Place } from './flight-request';

/** The places a flight request offers: the active airports of the Destinations page, read each time so a change there counts at once. */

const MAX_MATCHES = 10;
const select = { iataCode: true, city: true } as const;

/** The most requested first (as departure or as destination, whichever is asked), then the rest by city. */
export async function listPlaces(prisma: PrismaService, step: 'from' | 'to', except: string | null): Promise<Place[]> {
  const by = step === 'from' ? 'origin' : 'destination';
  const [airports, asked] = await Promise.all([
    prisma.airport.findMany({ where: { isActive: true, ...(except ? { iataCode: { not: except } } : {}) }, select, orderBy: [{ city: 'asc' }, { iataCode: 'asc' }] }),
    prisma.inquiry.groupBy({ by: [by], _count: { _all: true } }),
  ]);
  const times = new Map(asked.map((r) => [r[by], r._count._all]));
  return airports.sort((a, b) => (times.get(b.iataCode) ?? 0) - (times.get(a.iataCode) ?? 0)); // equal ones keep their order
}

export const activePlace = (prisma: PrismaService, iataCode: string): Promise<Place | null> => prisma.airport.findFirst({ where: { iataCode, isActive: true }, select });

/**
 * What a written place may mean. `exact` is the one airport whose city or code it is; a code counts only in capitals,
 * because "Dub" is more likely the start of Dubai than Dublin's code.
 */
export async function findPlaces(prisma: PrismaService, text: string): Promise<{ exact: Place | null; matches: Place[] }> {
  const q = normalizeSearchTerm(text);
  if (!q) return { exact: null, matches: [] };
  const matches: Place[] = await new AirportsService(prisma).search({ q, limit: MAX_MATCHES }, false);
  const same = matches.filter((a) => a.iataCode === q || a.city.toLowerCase() === q.toLowerCase());
  return { exact: same.length === 1 ? same[0] : null, matches };
}
