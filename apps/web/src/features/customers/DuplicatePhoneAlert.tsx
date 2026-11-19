import { Alert } from 'antd';
import { Link } from 'react-router-dom';
import type { DuplicatePhone } from './customerForm';

/** Shown when the backend rejects a phone number that already belongs to another customer. */
export default function DuplicatePhoneAlert({ duplicate, phone }: { duplicate: DuplicatePhone; phone?: string }) {
  return (
    <Alert
      type="error"
      showIcon
      message="This phone number is already registered"
      description={
        <span>
          {phone ? <strong>{phone}</strong> : 'This number'} belongs to an existing customer:{' '}
          <Link to={`/customers/${duplicate.existingCustomerId}`}>
            {duplicate.existingCustomerName ?? 'View existing customer'}
          </Link>
          . Open that record instead of creating a duplicate, or enter a different number.
        </span>
      }
    />
  );
}
