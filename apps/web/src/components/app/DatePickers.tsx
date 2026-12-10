import { useState } from 'react';
import { CalendarIcon, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { eatLocalToIso, formatCalendarDate, isoToEatParts } from '@/lib/format';
import { cn } from '@/lib/utils';

/** "2026-12-24" ⇄ a local Date that only carries the calendar day (no time-zone shift). */
const toDay = (v?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const fromDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface Common {
  id?: string;
  placeholder?: string;
  invalid?: boolean;
  /** Days that cannot be picked (e.g. the past for a departure). */
  disabled?: (d: Date) => boolean;
  /** Year dropdowns, for dates far from today such as a date of birth. */
  yearRange?: [number, number];
}

/** A calendar day, value "YYYY-MM-DD", shown DD/MM/YYYY. */
export function DatePicker({ value, onChange, id, placeholder = 'Pick a date', invalid, disabled, yearRange }: Common & { value?: string; onChange: (v?: string) => void }) {
  const [open, setOpen] = useState(false);
  const day = toDay(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" aria-invalid={invalid || undefined} className={cn('w-full min-w-0 justify-start px-3 font-normal', !day && 'text-muted-foreground', value && 'pr-9')}>
            <CalendarIcon className="size-4 opacity-60" aria-hidden />
            <span className="truncate">{day ? formatCalendarDate(value) : placeholder}</span>
          </Button>
        </PopoverTrigger>
        {value && (
          <button type="button" aria-label="Clear date" onClick={() => onChange(undefined)} className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={day}
          defaultMonth={day}
          weekStartsOn={1}
          disabled={disabled}
          captionLayout={yearRange ? 'dropdown' : 'label'}
          startMonth={yearRange ? new Date(yearRange[0], 0) : undefined}
          endMonth={yearRange ? new Date(yearRange[1], 11) : undefined}
          onSelect={(d) => {
            onChange(d ? fromDay(d) : undefined);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * A day and time in Addis Ababa time, whatever the browser's own time zone. Value is the UTC ISO instant the API
 * stores; shown "DD/MM/YYYY HH:mm".
 */
export function DateTimePicker({ value, onChange, id, placeholder = 'Pick date and time', invalid, disabled }: Common & { value?: string; onChange: (v?: string) => void }) {
  const [open, setOpen] = useState(false);
  const parts = value ? isoToEatParts(value) : undefined;
  const [time, setTime] = useState(parts?.time ?? '09:00');
  const day = toDay(parts?.date);

  const commit = (d: string | undefined, t: string) => onChange(d ? eatLocalToIso(d, t) : undefined);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" aria-invalid={invalid || undefined} className={cn('w-full min-w-0 justify-start px-3 font-normal', !parts && 'text-muted-foreground', value && 'pr-9')}>
            <CalendarIcon className="size-4 opacity-60" aria-hidden />
            <span className="truncate">{parts ? `${formatCalendarDate(parts.date)} ${parts.time}` : placeholder}</span>
          </Button>
        </PopoverTrigger>
        {value && (
          <button type="button" aria-label="Clear date and time" onClick={() => onChange(undefined)} className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground">
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar mode="single" selected={day} defaultMonth={day} weekStartsOn={1} disabled={disabled} onSelect={(d) => commit(d ? fromDay(d) : undefined, time)} />
        <div className="flex items-center gap-2 border-t p-3">
          <label htmlFor={`${id ?? 'dt'}-time`} className="text-sm text-muted-foreground">
            Time (EAT)
          </label>
          <Input
            id={`${id ?? 'dt'}-time`}
            type="time"
            step={300}
            value={time}
            className="w-28"
            onChange={(e) => {
              setTime(e.target.value);
              if (parts?.date && e.target.value) commit(parts.date, e.target.value);
            }}
          />
          <Button type="button" size="sm" className="ml-auto" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
