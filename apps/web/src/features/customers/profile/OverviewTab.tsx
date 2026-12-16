import type { ReactNode } from 'react';
import { FileText, IdCard, Plane, Send, StickyNote, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatCalendarDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useTravelHistory } from '../api';
import type { CustomerDetail } from '../types';

function Panel({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-5">
      <h3 className="mb-4 flex items-center gap-2 font-semibold text-navy">
        <span className="text-primary [&_svg]:size-4">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
const Missing = ({ text = '—' }: { text?: string }) => <span className="font-normal text-muted-foreground">{text}</span>;

export default function OverviewTab({ c }: { c: CustomerDetail }) {
  const travel = useTravelHistory(c.id);
  const next = travel.data?.upcoming[0];
  const tg = c.telegramStatus;
  const today = new Date().toISOString().slice(0, 10);
  const sixMonths = new Date(Date.now() + 182 * 864e5).toISOString().slice(0, 10);
  const expiry = c.passportExpiry?.slice(0, 10);
  const passportState = !expiry ? null : expiry < today ? 'expired' : expiry < sixMonths ? 'soon' : 'valid';

  return (
    <div className="space-y-4">
      {next && (
        <div className="flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground">
              <Plane className="size-5" aria-hidden />
            </span>
            <div>
              <p className="font-semibold text-navy">
                Next flight: {next.origin} → {next.destination}
              </p>
              <p className="text-sm text-blue-900">
                {next.airline} {next.flightNo} · {formatDateTime(next.departAt)}
              </p>
            </div>
          </div>
          <Link to={`/sales/${next.sale.id}`} className="text-sm font-semibold text-primary hover:underline">
            Booking {next.sale.reference}
          </Link>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Personal and contact" icon={<UserRound />}>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name">{c.fullName}</Field>
            <Field label="Phone">{c.phone}</Field>
            <Field label="Email">{c.email ?? <Missing text="Not provided" />}</Field>
            <Field label="Nationality">{c.nationality ?? <Missing />}</Field>
            <Field label="Date of birth">{c.dateOfBirth ? formatCalendarDate(c.dateOfBirth) : <Missing />}</Field>
            <Field label="Gender">{c.gender ?? <Missing />}</Field>
          </dl>
        </Panel>

        <Panel title="Travel documents" icon={<IdCard />}>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Field label="Passport number">{c.passportHidden ? <Missing text="Hidden for your role" /> : c.passportNo ? <span className="rounded bg-muted px-2 py-0.5 font-mono tracking-wider">{c.passportNo}</span> : <Missing text="No passport registered" />}</Field>
            <Field label="Passport expiry">
              {c.passportHidden ? (
                <Missing text="Hidden for your role" />
              ) : expiry ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {formatCalendarDate(expiry)}
                  {passportState === 'expired' && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-red-600/20 ring-inset">Expired</span>}
                  {passportState === 'soon' && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-600/25 ring-inset">Expires within 6 months</span>}
                  {passportState === 'valid' && <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-green-600/20 ring-inset">Valid</span>}
                </span>
              ) : (
                <Missing />
              )}
            </Field>
            <Field label="Address" wide>
              {c.address ?? <Missing />}
            </Field>
            <Field label="Telegram" wide>
              {tg.isLinked ? (
                <span className="inline-flex items-center gap-1.5 text-sky-800">
                  <Send className="size-3.5" aria-hidden /> {tg.username ? `Connected (@${tg.username})` : 'Connected'}
                </span>
              ) : (
                <Missing text="Not connected" />
              )}
            </Field>
          </dl>
        </Panel>
      </div>

      <Panel title="Staff notes" icon={c.notes ? <StickyNote /> : <FileText />}>
        {c.notes ? <p className="whitespace-pre-wrap">{c.notes}</p> : <p className="text-muted-foreground">No notes yet. Internal only: customers never see these.</p>}
      </Panel>
    </div>
  );
}
