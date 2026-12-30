import { useState } from 'react';
import { AsyncCombobox } from '@/components/app/AsyncCombobox';
import { lookupEmptyText } from '@/lib/lookup';
import { useCustomers } from './api';
import type { CustomerListParams } from './types';

/**
 * Search parameters for any "choose a customer" control. Deactivated customers are excluded (CUS-06):
 * they keep their history but must not be selectable for new inquiries, sales or cases.
 */
export function pickerParams(term: string): CustomerListParams {
  return { q: term.trim() || undefined, pageSize: 10, isActive: 'true' };
}

/** Reusable customer selector for forms (inquiries, sales, support cases). Active customers only. */
export default function CustomerPicker({
  value,
  onChange,
  placeholder = 'Search by name, phone, email or passport',
  excludeId,
  id,
  invalid,
}: {
  value?: string;
  onChange?: (customerId: string | undefined, label?: string) => void;
  placeholder?: string;
  excludeId?: string;
  id?: string;
  invalid?: boolean;
}) {
  const [term, setTerm] = useState('');
  const found = useCustomers(pickerParams(term));
  // While offline the list still holds the matches of the previous term: do not offer them for this one.
  const options = (found.isPaused && found.isPlaceholderData ? [] : (found.data?.data ?? [])).filter((c) => c.id !== excludeId).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.phone}` }));

  return (
    <AsyncCombobox
      id={id}
      value={value}
      onChange={(v) => onChange?.(v, options.find((o) => o.value === v)?.label)}
      options={options}
      loading={found.isFetching}
      onSearch={setTerm}
      placeholder={placeholder}
      emptyText={lookupEmptyText(found, 'No matching active customers')}
      invalid={invalid}
    />
  );
}
