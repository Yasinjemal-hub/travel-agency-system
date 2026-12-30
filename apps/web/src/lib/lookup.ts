export const OFFLINE_TEXT = 'You are offline. The search runs again when you are back online.';

/**
 * What a search field says when it has nothing to show. "Not found" is only true after the server answered: while offline
 * the query is paused, not finished, and a failed request says nothing about the record either.
 */
export function lookupEmptyText(query: { isPaused: boolean; isError: boolean }, notFound: string): string {
  if (query.isPaused) return OFFLINE_TEXT;
  if (query.isError) return 'Could not load the results. Check your connection and try again.';
  return notFound;
}
