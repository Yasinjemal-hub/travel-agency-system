import { useState } from 'react';
import { AsyncCombobox } from '@/components/app/AsyncCombobox';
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
  const { data, isFetching } = useCustomers(pickerParams(term));
  const options = (data?.data ?? []).filter((c) => c.id !== excludeId).map((c) => ({ value: c.id, label: `${c.fullName} · ${c.phone}` }));

  return (
    <AsyncCombobox
      id={id}
      value={value}
      onChange={(v) => onChange?.(v, options.find((o) => o.value === v)?.label)}
      options={options}
      loading={isFetching}
      onSearch={setTerm}
      placeholder={placeholder}
      emptyText="No matching active customers"
      invalid={invalid}
    />
  );
}
