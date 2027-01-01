import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { BankAccount } from './api';

const FIELDS = [
  { key: 'bankName', label: 'Bank', max: 80 },
  { key: 'accountName', label: 'Account name', max: 120 },
  { key: 'accountNumber', label: 'Account number', max: 40 },
  { key: 'currency', label: 'Currency', max: 3 },
] as const;

/** CR-004: the accounts customers pay into. Saved with the other settings. */
export default function BankAccountsCard({ accounts, currency, onChange }: { accounts: BankAccount[]; currency: string; onChange: (a: BankAccount[]) => void }) {
  const set = (i: number, key: keyof BankAccount, v: string) => onChange(accounts.map((a, n) => (n === i ? { ...a, [key]: key === 'currency' ? v.toUpperCase() : v } : a)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Bank accounts</CardTitle>
        <CardDescription>Sent to customers with “Send payment details” on a sale. A customer gets the accounts in the currency of their sale.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {accounts.length === 0 && <p className="text-sm text-muted-foreground">No bank account yet.</p>}
        {accounts.map((a, i) => (
          <fieldset key={i} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_1fr_5rem_auto]">
            <legend className="px-1 text-xs text-muted-foreground">Account {i + 1}</legend>
            {FIELDS.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <Label htmlFor={`bank-${i}-${f.key}`}>{f.label}</Label>
                <Input id={`bank-${i}-${f.key}`} value={a[f.key]} maxLength={f.max} autoComplete="off" onChange={(e) => set(i, f.key, e.target.value)} />
              </div>
            ))}
            <Button variant="ghost" size="icon" aria-label={`Remove account ${i + 1}`} onClick={() => onChange(accounts.filter((_, n) => n !== i))}>
              <Trash2 className="size-4" />
            </Button>
          </fieldset>
        ))}
        <Button variant="outline" disabled={accounts.length >= 10} onClick={() => onChange([...accounts, { bankName: '', accountName: '', accountNumber: '', currency }])}>
          <Plus className="size-4" /> Add bank account
        </Button>
      </CardContent>
    </Card>
  );
}
