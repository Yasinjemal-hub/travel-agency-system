import { useEffect, useState } from 'react';
import { Check, ChevronsUpDown, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface ComboOption {
  value: string;
  label: string;
}

/**
 * Searchable select whose options come from the server: typing calls `onSearch` (debounced 300 ms) and the caller
 * supplies the matching `options`. `selectedLabel` shows the current choice even when it is not in the latest results.
 */
export function AsyncCombobox({
  value,
  onChange,
  options,
  loading,
  onSearch,
  placeholder,
  emptyText = 'Nothing found',
  selectedLabel,
  id,
  disabled,
  allowClear = true,
  invalid,
}: {
  value?: string;
  onChange: (value: string | undefined) => void;
  options: ComboOption[];
  loading?: boolean;
  onSearch?: (term: string) => void;
  placeholder: string;
  emptyText?: string;
  selectedLabel?: string;
  id?: string;
  disabled?: boolean;
  allowClear?: boolean;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [remembered, setRemembered] = useState<string | undefined>(selectedLabel);
  useEffect(() => {
    const t = setTimeout(() => onSearch?.(term), 300);
    return () => clearTimeout(t);
  }, [term]);
  useEffect(() => {
    if (selectedLabel) setRemembered(selectedLabel);
  }, [selectedLabel]);

  const label = options.find((o) => o.value === value)?.label ?? (value ? remembered : undefined);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-invalid={invalid || undefined}
            disabled={disabled}
            className={cn('w-full min-w-0 justify-between px-3 font-normal', !label && 'text-muted-foreground', allowClear && value && 'pr-14')}
          >
            <span className="truncate">{label ?? placeholder}</span>
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        {allowClear && value && !disabled && (
          <button
            type="button"
            aria-label="Clear selection"
            className="absolute top-1/2 right-8 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            onClick={() => onChange(undefined)}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0" align="start">
        <Command shouldFilter={!onSearch}>
          <CommandInput placeholder="Type to search…" value={term} onValueChange={setTerm} />
          <CommandList>
            {loading ? (
              <div className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Searching…
              </div>
            ) : (
              <CommandEmpty>{emptyText}</CommandEmpty>
            )}
            <CommandGroup>
              {options.map((o) => (
                <CommandItem
                  key={o.value}
                  value={onSearch ? o.value : o.label}
                  onSelect={() => {
                    setRemembered(o.label);
                    onChange(o.value);
                    setOpen(false);
                  }}
                >
                  <Check className={cn('size-4', value === o.value ? 'opacity-100' : 'opacity-0')} aria-hidden />
                  <span className="truncate">{o.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
