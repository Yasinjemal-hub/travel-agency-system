import { useFieldArray, type UseFormReturn } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { DatePicker } from '@/components/app/DatePickers';
import { Button } from '@/components/ui/button';
import { FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import AirportPicker from '../shared/AirportPicker';
import type { InquiryFormValues } from './inquiryForm';

const MAX_FLIGHTS = 16;
const toDate = (day: string) => new Date(`${day}T00:00:00`);

/** INQ-01: the flights of a multi-city trip, in order. A new one starts where the last one ends. */
export default function TripLegs({ form, earliest, website }: { form: UseFormReturn<InquiryFormValues>; earliest?: string; website?: boolean }) {
  const { fields, append, remove } = useFieldArray({ control: form.control, name: 'legs' });
  const legs = form.watch('legs');
  const errors = form.formState.errors.legs;
  const listError = errors?.root?.message ?? errors?.message;
  return (
    <div className="space-y-3 lg:col-span-2 sm:col-span-2">
      <p className="text-sm font-medium">Flights</p>
      <ol aria-label="Planned flights" className="space-y-3">
        {fields.map((f, i) => (
          <li key={f.id} className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,11rem)_2.5rem]">
            {(['origin', 'destination'] as const).map((k) => (
              <FormField
                key={k}
                control={form.control}
                name={`legs.${i}.${k}`}
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel htmlFor={`legs-${i}-${k}`}>
                      Flight {i + 1} {k === 'origin' ? 'from' : 'to'}
                    </FormLabel>
                    <AirportPicker website={website} id={`legs-${i}-${k}`} value={field.value} onChange={field.onChange} invalid={!!fieldState.error} placeholder="Airport or city" />
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            <FormField
              control={form.control}
              name={`legs.${i}.date`}
              render={({ field, fieldState }) => {
                const min = legs[i - 1]?.date ?? earliest;
                return (
                  <FormItem>
                    <FormLabel htmlFor={`legs-${i}-date`}>Flight {i + 1} date</FormLabel>
                    <DatePicker id={`legs-${i}-date`} value={field.value} onChange={field.onChange} invalid={!!fieldState.error} disabled={min ? (d) => d < toDate(min) : undefined} placeholder="Select date" />
                    <FormMessage />
                  </FormItem>
                );
              }}
            />
            <Button type="button" variant="ghost" size="icon" className="text-destructive hover:text-destructive sm:mt-6" aria-label={`Remove flight ${i + 1}`} disabled={fields.length <= 2} onClick={() => remove(i)}>
              <Trash2 className="size-4" />
            </Button>
          </li>
        ))}
      </ol>
      {listError && <p className="text-sm text-destructive">{listError}</p>}
      <Button type="button" variant="outline" disabled={fields.length >= MAX_FLIGHTS} onClick={() => append({ origin: legs[legs.length - 1]?.destination ?? '', destination: '', date: undefined })}>
        <Plus className="size-4" /> Add flight
      </Button>
    </div>
  );
}
