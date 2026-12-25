import type { TripLeg, TripType } from './api';

/** The whole trip in one line: "ADD → DXB → BKK"; flights that do not connect are separated by a comma. */
export function routeText(i: { tripType?: TripType; origin: string; destination: string; legs?: TripLeg[] | null }): string {
  const { legs } = i;
  if (legs?.length) return legs.map((l, n) => (n === 0 ? `${l.origin} → ${l.destination}` : legs[n - 1].destination === l.origin ? ` → ${l.destination}` : `, ${l.origin} → ${l.destination}`)).join('');
  return `${i.origin} → ${i.destination}${i.tripType === 'RETURN' ? ` → ${i.origin}` : ''}`;
}
