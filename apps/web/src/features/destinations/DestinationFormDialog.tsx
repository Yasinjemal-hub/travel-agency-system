import { useEffect, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { SubmitButton } from '@/components/app/FormSection';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api';
import { applyApiErrors, errorText } from '@/lib/errors';
import { useCreateDestination, useUpdateDestination } from './api';
import {
  destinationSchema,
  emptyDestination,
  fromDestination,
  toCreatePayload,
  toUpdatePayload,
  type Destination,
  type DestinationFormValues,
  type DestinationValues,
} from './destinationForm';

type FieldName = keyof DestinationFormValues;
const FIELDS: { name: FieldName; label: string; placeholder?: string; hint?: string; maxLength: number; upper?: boolean; optional?: boolean }[] = [
  { name: 'name', label: 'Airport name', placeholder: 'e.g. Addis Ababa Bole International', maxLength: 255 },
  { name: 'iataCode', label: 'IATA code', placeholder: 'e.g. ADD', hint: '3 letters, used on tickets and in itineraries.', maxLength: 3, upper: true },
  { name: 'icaoCode', label: 'ICAO code', placeholder: 'e.g. HAAB', maxLength: 4, upper: true, optional: true },
  { name: 'city', label: 'City', placeholder: 'e.g. Addis Ababa', maxLength: 255 },
  { name: 'country', label: 'Country', placeholder: 'e.g. Ethiopia', maxLength: 255 },
  { name: 'countryCode', label: 'Country code', placeholder: 'e.g. ET', maxLength: 2, upper: true, optional: true },
  { name: 'timezone', label: 'Time zone', placeholder: 'e.g. Africa/Addis_Ababa', hint: 'IANA name, e.g. Europe/London.', maxLength: 64, optional: true },
];

/** Add or edit one airport. A duplicate code (409 DUPLICATE_IATA_CODE / DUPLICATE_ICAO_CODE) shows under its field. */
export function DestinationFormDialog({ open, onOpenChange, destination }: { open: boolean; onOpenChange: (o: boolean) => void; destination?: Destination | null }) {
  const isEdit = !!destination;
  const create = useCreateDestination();
  const update = useUpdateDestination();
  const [general, setGeneral] = useState<string | null>(null);
  const form = useForm<DestinationFormValues, unknown, DestinationValues>({
    resolver: zodResolver(destinationSchema) as unknown as Resolver<DestinationFormValues, unknown, DestinationValues>,
    defaultValues: emptyDestination,
  });

  useEffect(() => {
    if (open) {
      form.reset(destination ? fromDestination(destination) : emptyDestination);
      setGeneral(null);
    }
  }, [open, destination, form]);

  const onSubmit = async (v: DestinationValues) => {
    setGeneral(null);
    try {
      if (destination) await update.mutateAsync({ id: destination.id, body: toUpdatePayload(v) });
      else await create.mutateAsync(toCreatePayload(v));
      toast.success(isEdit ? 'Destination updated' : 'Destination added', { description: `${v.iataCode} · ${v.name}` });
      onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const field: FieldName = /ICAO/.test(e.code ?? e.message) ? 'icaoCode' : 'iataCode';
        form.setError(field, { type: 'server', message: e.message }, { shouldFocus: true });
        return;
      }
      if (applyApiErrors(form, e)) return;
      setGeneral(errorText(e, 'Could not save this destination.'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${destination?.iataCode}` : 'Add destination'}</DialogTitle>
          <DialogDescription>Airports staff pick as origin and destination on inquiries and bookings.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
            {general && (
              <div role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {general}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <FormField
                  key={f.name}
                  control={form.control}
                  name={f.name}
                  render={({ field }) => (
                    <FormItem className={f.name === 'name' || f.name === 'timezone' ? 'sm:col-span-2' : undefined}>
                      <FormLabel>
                        {f.label}
                        {f.optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
                      </FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder={f.placeholder}
                          maxLength={f.maxLength}
                          autoComplete="off"
                          className={f.upper ? 'uppercase placeholder:normal-case' : undefined}
                        />
                      </FormControl>
                      {f.hint && <FormDescription>{f.hint}</FormDescription>}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <SubmitButton pending={create.isPending || update.isPending}>Save destination</SubmitButton>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
