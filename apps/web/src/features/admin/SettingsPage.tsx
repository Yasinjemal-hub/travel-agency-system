import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader } from '@/components/app/PageHeader';
import { ErrorState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import Forbidden from '@/layout/Forbidden';
import { PORTAL_ENABLED } from '@/lib/portal';
import { errorText } from '@/lib/errors';
import BankAccountsCard from './BankAccountsCard';
import CategoriesCard from './CategoriesCard';
import { parseCurrencies, parseHours, settingsProblem } from './adminForm';
import { useSaveSettings, useSettings, type AgencySettings } from './api';

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** USR-05: agency settings. Administrators only; every change is audited with before/after values by the server. */
export default function SettingsPage() {
  const { user } = useAuth();
  const settings = useSettings();
  const save = useSaveSettings();
  const [form, setForm] = useState<AgencySettings | null>(null);
  const [hoursText, setHoursText] = useState('');
  const [currenciesText, setCurrenciesText] = useState('');

  useEffect(() => {
    if (!settings.data) return;
    setForm(settings.data);
    setHoursText(settings.data.reminderIntervalsHours.join(', '));
    setCurrenciesText(settings.data.currencies.join(', '));
  }, [settings.data]);

  if (user?.role !== 'ADMIN') return <Forbidden message="Only administrators can open Settings." />;
  if (settings.isError) return <ErrorState error={settings.error} onRetry={() => settings.refetch()} />;
  if (!form) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const set = <K extends keyof AgencySettings>(k: K, v: AgencySettings[K]) => setForm({ ...form, [k]: v });

  const onSave = async () => {
    const problem = settingsProblem(form, hoursText, currenciesText);
    if (problem) return toast.error(problem);
    const { telegram: _t, timezone: _tz, ...rest } = form;
    try {
      await save.mutateAsync({ ...rest, reminderIntervalsHours: parseHours(hoursText)!, currencies: parseCurrencies(currenciesText)! });
      toast.success('Settings saved');
    } catch (e) {
      toast.error(errorText(e, 'Could not save the settings.'));
    }
  };

  // an emptied number field stays empty until something is typed; saving asks for it
  const num = (v: string) => (v === '' ? NaN : Number(v));
  const shown = (n: number) => (Number.isNaN(n) ? '' : n);

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="Settings"
        subtitle="Agency details and automatic messages. Changes apply to messages scheduled after saving."
        actions={
          <Button onClick={onSave} disabled={save.isPending}>
            <Save className="size-4" /> Save settings
          </Button>
        }
      />
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Agency</CardTitle>
            <CardDescription>Shown in customer messages and exports.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field id="s-name" label="Agency name">
              <Input id="s-name" value={form.agencyName} onChange={(e) => set('agencyName', e.target.value)} />
            </Field>
            <Field id="s-phone" label="Phone">
              <Input id="s-phone" value={form.agencyPhone} onChange={(e) => set('agencyPhone', e.target.value)} />
            </Field>
            <Field id="s-logo" label="Logo URL" hint="https:// address of a PNG or JPG image, up to 1 MB. Shown on exported reports.">
              <Input id="s-logo" value={form.agencyLogoUrl} onChange={(e) => set('agencyLogoUrl', e.target.value)} />
            </Field>
            <Field id="s-tz" label="Time zone" hint="All dates, reminders and messages use this time. It cannot be changed here.">
              <Input id="s-tz" value="Addis Ababa (UTC+3)" readOnly disabled />
            </Field>
            <Field id="s-cur" label="Default currency" hint="Filled in on new sales, inquiries and flight options">
              <Input id="s-cur" value={form.defaultCurrency} maxLength={3} onChange={(e) => set('defaultCurrency', e.target.value.toUpperCase())} />
            </Field>
            <Field id="s-curs" label="Currencies in use" hint="Comma-separated, e.g. ETB, USD">
              <Input id="s-curs" value={currenciesText} onChange={(e) => setCurrenciesText(e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <BankAccountsCard accounts={form.bankAccounts} currency={form.defaultCurrency} onChange={(a) => set('bankAccounts', a)} />

        <Card>
          <CardHeader>
            <CardTitle>Automatic customer messages</CardTitle>
            <CardDescription>Switched-off messages are recorded as skipped, never sent.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.thankYouEnabled} onCheckedChange={(v: boolean) => set('thankYouEnabled', v)} /> Thank-you message when tickets are issued
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.paymentReceiptsEnabled} onCheckedChange={(v: boolean) => set('paymentReceiptsEnabled', v)} /> Payment receipt when a payment is confirmed
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.bookingUpdatesEnabled} onCheckedChange={(v: boolean) => set('bookingUpdatesEnabled', v)} /> Booking cancelled, flights changed or money refunded
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.departureRemindersEnabled} onCheckedChange={(v: boolean) => set('departureRemindersEnabled', v)} /> Pre-departure reminders
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.paymentRemindersEnabled} onCheckedChange={(v: boolean) => set('paymentRemindersEnabled', v)} /> Payment reminders
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.supportConfirmationsEnabled} onCheckedChange={(v: boolean) => set('supportConfirmationsEnabled', v)} /> Confirmation when a support case is opened
            </label>
            <label className="flex items-center gap-3 text-sm">
              <Switch checked={form.inquiryFollowUpsEnabled} onCheckedChange={(v: boolean) => set('inquiryFollowUpsEnabled', v)} /> Inquiry follow-up messages
            </label>
            <Field id="s-hours" label="Reminder hours before departure" hint="One or more, e.g. 72, 24, 3">
              <Input id="s-hours" value={hoursText} onChange={(e) => setHoursText(e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Work rules</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-center gap-3 text-sm sm:col-span-2">
              <Switch checked={form.websiteInquiriesEnabled} onCheckedChange={(v: boolean) => set('websiteInquiriesEnabled', v)} /> Visitors can send inquiries from the website
            </label>
            <Field id="s-overdue" label="Inquiry overdue after (hours)" hint="An unanswered inquiry is flagged after this long">
              <Input id="s-overdue" type="number" min={0.25} step={0.25} value={shown(form.inquiryOverdueHours)} onChange={(e) => set('inquiryOverdueHours', num(e.target.value))} />
            </Field>
            <Field id="s-close" label="Close resolved support cases after (days)">
              <Input id="s-close" type="number" min={1} max={90} value={shown(form.supportAutoCloseDays)} onChange={(e) => set('supportAutoCloseDays', num(e.target.value))} />
            </Field>
            <Field id="s-travel" label="Mark travel completed after arrival (days)">
              <Input id="s-travel" type="number" min={0} max={30} value={shown(form.travelCompletedAfterDays)} onChange={(e) => set('travelCompletedAfterDays', num(e.target.value))} />
            </Field>
            {(['URGENT', 'HIGH', 'MEDIUM', 'LOW'] as const).map((p) => (
              <Field key={p} id={`s-esc-${p}`} label={`Escalate ${p === 'MEDIUM' ? 'normal' : p.toLowerCase()} cases after (hours)`}>
                <Input
                  id={`s-esc-${p}`}
                  type="number"
                  min={0.25}
                  step={0.25}
                  value={shown(form.supportEscalationHours[p])}
                  onChange={(e) => set('supportEscalationHours', { ...form.supportEscalationHours, [p]: num(e.target.value) })}
                />
              </Field>
            ))}
          </CardContent>
        </Card>

        <CategoriesCard />

        {form.telegram && (
          <Card>
            <CardHeader>
              <CardTitle>Telegram bot</CardTitle>
              <CardDescription>{form.telegram.note}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2 text-sm sm:grid-cols-3">
              <div>
                <div className="text-muted-foreground">Bot</div>
                <div className="font-medium">{form.telegram.botUsername ? `@${form.telegram.botUsername}` : 'Not set'}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Token</div>
                <div className="font-mono">{form.telegram.botTokenMasked ?? 'Not set'}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Mode</div>
                <div className="font-medium">{form.telegram.mode}</div>
              </div>
              {PORTAL_ENABLED && <label className="mt-2 flex items-center gap-3 sm:col-span-3">
                <Switch checked={form.telegramSelfRegistrationEnabled} onCheckedChange={(v: boolean) => set('telegramSelfRegistrationEnabled', v)} />
                Let people without a staff link register themselves through the bot
              </label>}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
