import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const ANY = '__any';

/** A filter dropdown whose first option means "no filter" (undefined). */
export function FilterSelect({ label, value, options, onChange, anyLabel }: { label: string; value?: string; options: { value: string; label: string }[]; onChange: (v?: string) => void; anyLabel?: string }) {
  const all = anyLabel ? [{ value: ANY, label: anyLabel }, ...options] : options;
  return (
    <Select value={value ?? ANY} onValueChange={(v) => onChange(v === ANY ? undefined : v)}>
      <SelectTrigger aria-label={label} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {all.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
