import { forwardRef, useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';
import { countryOf, fullPhone, PHONE_COUNTRIES, splitPhone } from '@/lib/phone';

type Props = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & { value: string; onChange: (phone: string) => void };

/** A phone number with its country code. The value is one number, e.g. +251911223344; a number typed with + works too. */
export const PhoneInput = forwardRef<HTMLInputElement, Props>(function PhoneInput({ value, onChange, disabled, ...props }, ref) {
  const [box, setBox] = useState(() => ({ ...splitPhone(value), value }));
  // The form set another number (loaded, reset): show that one. What is typed here stays as typed.
  const shown = box.value === value ? box : { ...splitPhone(value), value };
  const change = (country: string, text: string) => {
    const next = fullPhone(country, text);
    setBox({ country, text, value: next });
    onChange(next);
  };
  return (
    <div className="flex gap-2">
      <select
        aria-label="Country code"
        disabled={disabled}
        value={shown.country}
        onChange={(e) => change(e.target.value, countryOf(shown.text) ? splitPhone(shown.text).text : shown.text)}
        className="h-9 w-28 shrink-0 rounded-md border border-input bg-transparent px-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm"
      >
        {PHONE_COUNTRIES.map(([iso, name, code]) => (
          <option key={iso} value={iso}>
            +{code} {name}
          </option>
        ))}
      </select>
      <Input
        inputMode="tel"
        maxLength={20}
        {...props}
        ref={ref}
        type="tel"
        disabled={disabled}
        value={shown.text}
        onChange={(e) => change(countryOf(e.target.value, shown.country) ?? shown.country, e.target.value)}
      />
    </div>
  );
});
