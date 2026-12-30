import { useState } from 'react';
import { CalendarIcon, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { eatLocalToIso, formatCalendarDate, isoToEatParts, parseTime24 } from '@/lib/format';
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
export function DatePicker({ value, onChange, id, placeholder = 'Pick a date', invalid, disabled, yearRange, min }: Common & { value?: string; onChange: (v?: string) => void; /** First day that can be picked, "YYYY-MM-DD": the start of a From/To range. */ min?: string }) {
  const [open, setOpen] = useState(false);
  const day = toDay(value);
  const first = toDay(min);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" aria-invalid={invalid || undefined} className={cn('w-full min-w-0 justify-start bg-white px-3 font-normal', !day && 'text-muted-foreground', value && 'pr-9!')}>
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
          defaultMonth={day ?? first}
          weekStartsOn={1}
          disabled={first ? (d) => d < first || !!disabled?.(d) : disabled}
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
  /** What is being typed; `time` keeps the last valid time. */
  const [typed, setTyped] = useState(time);
  const day = toDay(parts?.date);

  const commit = (d: string | undefined, t: string) => onChange(d ? eatLocalToIso(d, t) : undefined);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative min-w-0">
        <PopoverTrigger asChild>
          <Button id={id} type="button" variant="outline" aria-invalid={invalid || undefined} className={cn('w-full min-w-0 justify-start px-3 font-normal', !parts && 'text-muted-foreground', value && 'pr-9!')}>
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
            // Not type="time": the browser shows that as AM/PM in some languages, and the SRS asks for 24-hour time.
            inputMode="numeric"
            placeholder="HH:mm"
            maxLength={5}
            autoComplete="off"
            value={typed}
            aria-invalid={(typed.length >= 4 && !parseTime24(typed)) || undefined}
            className="w-24 tabular-nums"
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setTyped(e.target.value);
              // "0815" and "08:15" are complete; "815" may still become "8150", so it waits for blur.
              const t = e.target.value.length >= 4 ? parseTime24(e.target.value) : undefined;
              if (!t) return;
              setTime(t);
              if (parts?.date) commit(parts.date, t);
            }}
            onBlur={() => {
              const t = parseTime24(typed) ?? time;
              setTime(t);
              setTyped(t);
              if (parts?.date && t !== parts.time) commit(parts.date, t);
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
