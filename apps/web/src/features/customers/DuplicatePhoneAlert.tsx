import { AlertCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { DuplicatePhone } from './customerForm';

/** Shown when the backend rejects a phone number that already belongs to another customer. */
export default function DuplicatePhoneAlert({ duplicate, phone }: { duplicate: DuplicatePhone; phone?: string }) {
  return (
    <div role="alert" className="flex gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <AlertCircle className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
      <div>
        <p className="font-semibold">This phone number is already registered</p>
        <p className="mt-1">
          {phone ? <strong>{phone}</strong> : 'This number'} belongs to an existing customer:{' '}
          <Link to={`/customers/${duplicate.existingCustomerId}`} className="font-semibold text-primary underline">
            {duplicate.existingCustomerName ?? 'View existing customer'}
          </Link>
          . Open that record instead of creating a duplicate, or enter a different number.
        </p>
      </div>
    </div>
  );
}
