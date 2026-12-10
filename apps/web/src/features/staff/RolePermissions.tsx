import { Check, Minus } from 'lucide-react';
import { PERMISSIONS, type Action, type Area, type Role } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { ROLE_LABEL, ROLES } from './staffForm';

const AREA_LABEL: Record<Area, string> = {
  CUSTOMERS: 'Customers',
  INQUIRIES: 'Inquiries',
  SALES: 'Sales',
  PAYMENTS: 'Payments',
  SUPPORT: 'Support cases',
  CONVERSATIONS: 'Agent inbox',
  TELEGRAM_SEND: 'Send on Telegram',
  BROADCASTS: 'Telegram broadcasts',
  INTEGRATIONS: 'Messages and delivery log',
  USERS_AUDIT: 'Staff and audit log',
  AIRPORTS: 'Destinations',
  TEMPLATES_SETTINGS: 'Templates and settings',
};
const ACTIONS: { key: Action; label: string }[] = [
  { key: 'READ', label: 'View' },
  { key: 'CREATE', label: 'Add' },
  { key: 'UPDATE', label: 'Edit' },
  { key: 'DELETE', label: 'Delete' },
  { key: 'EXECUTE', label: 'Send' },
];

/** What a role may do, area by area: one sentence such as "View, Add, Edit", or "No access". */
const summary = (role: Role, area: Area) => {
  const acts = PERMISSIONS[role][area];
  return acts.length ? ACTIONS.filter((a) => acts.includes(a.key)).map((a) => a.label) : [];
};

/** Read-only matrix of lib/permissions.ts (the UI copy of the API's permission matrix, checked by a drift test). */
export function RolePermissions({ highlight }: { highlight?: Role }) {
  const areas = Object.keys(AREA_LABEL) as Area[];
  return (
    <section aria-label="Role permissions" className="overflow-hidden rounded-xl border bg-card shadow-card">
      <p className="border-b px-4 py-3 text-sm text-muted-foreground">
        What each role can do. Roles are fixed by the system; change a person's role to change their access.
      </p>
      {/* Wide screens: one table, areas down, roles across */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/60 text-left">
              <th scope="col" className="px-4 py-2.5 font-semibold text-navy">Area</th>
              {ROLES.map((r) => (
                <th key={r} scope="col" className={cn('px-4 py-2.5 font-semibold text-navy', highlight === r && 'bg-sky-50')}>
                  {ROLE_LABEL[r]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {areas.map((area) => (
              <tr key={area} className="border-b last:border-b-0">
                <th scope="row" className="px-4 py-2.5 text-left font-medium">{AREA_LABEL[area]}</th>
                {ROLES.map((r) => {
                  const acts = summary(r, area);
                  return (
                    <td key={r} className={cn('px-4 py-2.5', highlight === r && 'bg-sky-50/60')}>
                      {acts.length ? (
                        <span className="inline-flex items-center gap-1.5 text-foreground">
                          <Check className="size-4 shrink-0 text-success" aria-hidden />
                          {acts.join(', ')}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <Minus className="size-4 shrink-0" aria-hidden /> No access
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {/* Phones: one card per role */}
      <div className="divide-y md:hidden">
        {ROLES.map((r) => (
          <div key={r} className={cn('px-4 py-3', highlight === r && 'bg-sky-50/60')}>
            <h3 className="font-semibold text-navy">{ROLE_LABEL[r]}</h3>
            <dl className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-x-3 gap-y-1 text-sm">
              {areas.map((area) => {
                const acts = summary(r, area);
                return (
                  <div key={area} className="contents">
                    <dt className="text-muted-foreground">{AREA_LABEL[area]}</dt>
                    <dd className={acts.length ? '' : 'text-muted-foreground'}>{acts.length ? acts.join(', ') : 'No access'}</dd>
                  </div>
                );
              })}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
