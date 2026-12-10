/**
 * Development-only showcase of the shared building blocks with sample data (no API calls), so the design system can
 * be screenshotted and checked at 1440 / 768 / 375 px. Mounted at /dev/components only when import.meta.env.DEV.
 */
import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CreditCard, Plus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { AsyncCombobox } from '@/components/app/AsyncCombobox';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { DataTable } from '@/components/app/DataTable';
import { DatePicker, DateTimePicker } from '@/components/app/DatePickers';
import { FilterBar } from '@/components/app/FilterBar';
import { FormActions, FormSection, SubmitButton } from '@/components/app/FormSection';
import { PageHeader } from '@/components/app/PageHeader';
import { StatCard } from '@/components/app/StatCard';
import { StatusBadge } from '@/components/app/StatusBadge';
import { EmptyState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatMoney } from '@/lib/format';
import { fromSortParam } from '@/lib/listQuery';
import { INQUIRY_STATUS, TICKET_STATUS, type InquiryStatus, type TicketStatus } from '@/lib/workflow';

interface Row {
  id: string;
  reference: string;
  customer: string;
  status: TicketStatus;
  amount: string;
}
const ROWS: Row[] = [
  { id: '1', reference: 'SAL-2026-00605', customer: 'Hanna Tesfaye', status: 'PAYMENT_PENDING', amount: '53000' },
  { id: '2', reference: 'SAL-2026-00604', customer: 'Abebe Bikila Mekonnen Wolde', status: 'PAID', amount: '120500.5' },
  { id: '3', reference: 'SAL-2026-00603', customer: 'Liya Kebede', status: 'CANCELLED', amount: '8000' },
];
const COLUMNS: ColumnDef<Row>[] = [
  { id: 'reference', header: 'Sale', accessorKey: 'reference', enableSorting: true, cell: ({ row }) => <span className="font-semibold text-primary">{row.original.reference}</span> },
  { id: 'customer', header: 'Customer', accessorKey: 'customer', enableSorting: false },
  { id: 'status', header: 'Status', enableSorting: false, cell: ({ row }) => <StatusBadge value={row.original.status} table={TICKET_STATUS} /> },
  { id: 'amountDue', header: 'Amount due', enableSorting: true, meta: { align: 'right' }, cell: ({ row }) => <span className="font-semibold tabular-nums">{formatMoney(row.original.amount, 'ETB')}</span> },
];

export default function ComponentsPage() {
  const confirm = useConfirm();
  const [sort, setSort] = useState<string | undefined>('reference:desc');
  const [date, setDate] = useState<string | undefined>('2026-12-24');
  const [dt, setDt] = useState<string | undefined>('2026-12-24T05:00:00.000Z');
  const [pick, setPick] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  return (
    <div className="min-h-screen bg-background p-4 font-sans text-base text-foreground md:p-8">
      <PageHeader
        title="Design system"
        subtitle="Every shared building block with sample data."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Dev' }, { label: 'Components' }]}
        actions={
          <>
            <Button variant="outline">Secondary</Button>
            <Button className="bg-cta text-cta-foreground hover:bg-cta/90">
              <Plus className="size-4" /> New sale
            </Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Customers" value="1,284" hint="+32 this month" icon={<Users className="size-5" />} />
        <StatCard label="Outstanding" value={formatMoney('73000', 'ETB')} tone="warning" icon={<CreditCard className="size-5" />} />
        <StatCard label="Loading figure" />
        <StatCard label="Paid" value="12" tone="success" />
      </div>

      <div className="mb-6 flex flex-wrap gap-2">
        {(Object.keys(INQUIRY_STATUS) as InquiryStatus[]).map((s) => (
          <StatusBadge key={s} value={s} table={INQUIRY_STATUS} />
        ))}
      </div>

      <FilterBar search={{ value: '', onChange: () => {}, placeholder: 'Search reference, customer name or phone' }} onClear={() => {}} canClear>
        <Select defaultValue="all">
          <SelectTrigger aria-label="Status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="PAID">Paid</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>

      <DataTable<Row>
        label="Sample sales"
        columns={COLUMNS}
        data={ROWS}
        total={57}
        page={1}
        pageSize={20}
        sorting={fromSortParam(sort)}
        onChange={(q) => q.sort && setSort(q.sort)}
        loading={false}
        empty={<EmptyState title="No sales yet" />}
        mobileCard={(r) => (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold text-primary">{r.reference}</div>
              <div className="truncate text-sm text-muted-foreground">{r.customer}</div>
            </div>
            <div className="text-right">
              <StatusBadge value={r.status} table={TICKET_STATUS} />
              <div className="mt-1 text-sm font-semibold tabular-nums">{formatMoney(r.amount, 'ETB')}</div>
            </div>
          </div>
        )}
      />

      <div className="mt-6">
        <DataTable<Row> label="Loading" columns={COLUMNS} data={undefined} total={0} page={1} pageSize={20} sorting={[]} onChange={() => {}} loading empty={null} mobileCard={() => null} />
      </div>
      <div className="mt-6">
        <DataTable<Row> label="Empty" columns={COLUMNS} data={[]} total={0} page={1} pageSize={20} sorting={[]} onChange={() => {}} loading={false} empty={<EmptyState title="No sales match these filters" description="Try clearing a filter." />} mobileCard={() => null} />
      </div>

      <form
        className="mt-6 rounded-xl border bg-card p-6 shadow-card"
        onSubmit={(e) => {
          e.preventDefault();
          setPending(true);
          setTimeout(() => {
            setPending(false);
            toast.success('Saved');
          }, 1200);
        }}
      >
        <FormSection title="Trip" description="Where and when the customer wants to travel.">
          <div className="grid gap-1.5">
            <Label htmlFor="from">From</Label>
            <Input id="from" placeholder="ADD" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="to">To</Label>
            <Input id="to" placeholder="DXB" aria-invalid />
            <p className="text-sm text-destructive">destination must be a 3-letter IATA code</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="dep">Departure date</Label>
            <DatePicker id="dep" value={date} onChange={setDate} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="dt">Departs (EAT)</Label>
            <DateTimePicker id="dt" value={dt} onChange={setDt} />
          </div>
        </FormSection>
        <FormSection title="Customer">
          <div className="grid gap-1.5 lg:col-span-2">
            <Label htmlFor="cust">Customer</Label>
            <AsyncCombobox id="cust" value={pick} onChange={setPick} options={ROWS.map((r) => ({ value: r.id, label: r.customer }))} placeholder="Search by name or phone" />
          </div>
        </FormSection>
        <FormActions>
          <Button type="button" variant="outline">
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={async () => {
              if (await confirm({ title: 'Cancel SAL-2026-00605?', description: 'The customer is told. This cannot be undone.', confirmText: 'Cancel sale', destructive: true })) toast.error('Sale cancelled');
            }}
          >
            Danger with confirm
          </Button>
          <SubmitButton pending={pending}>Save</SubmitButton>
        </FormActions>
      </form>
    </div>
  );
}
