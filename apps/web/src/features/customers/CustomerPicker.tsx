import { useEffect, useState } from 'react';
import { Select } from 'antd';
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
}: {
  value?: string;
  onChange?: (customerId: string | undefined) => void;
  placeholder?: string;
  excludeId?: string;
}) {
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(term), 300);
    return () => clearTimeout(t);
  }, [term]);

  const { data, isFetching } = useCustomers(pickerParams(debounced));
  const options = (data?.data ?? [])
    .filter((c) => c.id !== excludeId)
    .map((c) => ({ value: c.id, label: `${c.fullName} · ${c.phone}` }));

  return (
    <Select
      showSearch
      allowClear
      style={{ width: '100%' }}
      placeholder={placeholder}
      filterOption={false}
      onSearch={setTerm}
      onChange={(v) => onChange?.(v)}
      value={value}
      options={options}
      loading={isFetching}
      notFoundContent={isFetching ? 'Searching…' : 'No matching active customers'}
    />
  );
}
