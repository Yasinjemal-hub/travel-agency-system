/** Calendar "today" in East Africa Time (SRS 5.1), as YYYY-MM-DD. */
export function eatToday(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Africa/Addis_Ababa' });
}
