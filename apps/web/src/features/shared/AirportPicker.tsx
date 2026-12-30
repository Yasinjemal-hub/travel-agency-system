import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AsyncCombobox } from '@/components/app/AsyncCombobox';
import { apiFetch } from '@/lib/api';
import { lookupEmptyText } from '@/lib/lookup';
import { airportLabel, airportOptions, type AirportChoice } from './airports';

const search = (query: Record<string, string | number>, signal: AbortSignal) => apiFetch<AirportChoice[]>('/airports/search', { query, signal });

/** For the website (CR-001): the public endpoint, which needs two letters and no login. */
const publicSearch = (q: string, signal: AbortSignal) => (q.length < 2 ? Promise.resolve([]) : apiFetch<AirportChoice[]>('/public/airports', { query: { q }, signal }));

/** INQ-02: airport field searchable by IATA code, city or airport name. The value is the IATA code. */
export default function AirportPicker({ value, onChange, id, invalid, placeholder, website = false }: { value: string; onChange: (code: string) => void; id?: string; invalid?: boolean; placeholder: string; website?: boolean }) {
  const [term, setTerm] = useState('');
  const q = term.trim();
  const found = useQuery({
    queryKey: ['airports', website ? 'website' : 'picker', q],
    // The search endpoint needs a term; before typing, offer the first airports of the list.
    queryFn: ({ signal }) =>
      website ? publicSearch(q, signal) : q ? search({ q, limit: 20 }, signal) : apiFetch<{ data: AirportChoice[] }>('/airports', { query: { page: 1, pageSize: 20, isActive: 'true' }, signal }).then((r) => r.data),
  });
  // The name of the stored code, e.g. when an existing inquiry is edited.
  const current = useQuery({ queryKey: ['airports', website ? 'website-code' : 'code', value],
    queryFn: ({ signal }) => (website ? publicSearch(value, signal).then((r) => r.filter((a) => a.iataCode === value)) : search({ iata: value }, signal)),
    enabled: /^[A-Z]{3}$/.test(value), staleTime: 5 * 60_000 });

  return (
    <AsyncCombobox
      id={id}
      value={value || undefined}
      onChange={(v) => onChange(v ?? '')}
      options={airportOptions(found.data ?? [], found.isSuccess ? q : '')}
      loading={found.isFetching}
      onSearch={setTerm}
      placeholder={placeholder}
      emptyText={website && q.length < 2 ? 'Type a city or airport' : lookupEmptyText(found, 'No airport found. Type its 3-letter code.')}
      selectedLabel={value ? (current.data?.[0] ? airportLabel(current.data[0]) : value) : undefined}
      invalid={invalid}
    />
  );
}
