import { useState } from 'react';
import { ArrowLeft, ChevronDown, Merge, Pencil, Trash2, UserCheck, UserX } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { useConfirm } from '@/components/app/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { errorText } from '@/lib/errors';
import { canCustomers, isManagerial } from '@/lib/permissions';
import { useDeleteCustomer, useSetCustomerActive } from '../api';
import type { CustomerDetail } from '../types';
import MergeDialog from './MergeDialog';
import SendEmailDialog from './SendEmailDialog';
import SendTelegramDialog from './SendTelegramDialog';

/**
 * Header actions of the customer profile. Each action shows only when the role may perform it (the API enforces the
 * same rules): Edit / Deactivate / Reactivate need UPDATE, permanent delete needs DELETE (administrators).
 */
export default function CustomerActions({ c }: { c: CustomerDetail }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [merging, setMerging] = useState(false);
  const confirm = useConfirm();
  const setActive = useSetCustomerActive(c.id);
  const del = useDeleteCustomer(c.id);
  const canUpdate = canCustomers(user?.role, 'UPDATE');
  const canDelete = canCustomers(user?.role, 'DELETE');
  const hasSales = c.sales.length > 0; // the profile returns the latest sales; any entry means "has sales"

  const deactivate = async () => {
    if (!(await confirm({ title: `Deactivate ${c.fullName}?`, description: 'They will be hidden from customer pickers, but all their history is kept. You can reactivate them at any time.', confirmText: 'Deactivate', destructive: true }))) return;
    try {
      await setActive.mutateAsync(false);
      toast.success('Customer deactivated');
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const reactivate = async () => {
    try {
      await setActive.mutateAsync(true);
      toast.success('Customer reactivated');
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const remove = async () => {
    const yes = await confirm({
      title: `Permanently delete ${c.fullName}?`,
      description: 'This removes the customer together with their inquiries, support cases, notifications, Telegram link and message history. It cannot be undone.',
      confirmText: 'Delete permanently',
      destructive: true,
    });
    if (!yes) return;
    try {
      await del.mutateAsync();
      toast.success('Customer deleted');
      navigate('/customers', { replace: true });
    } catch (e) {
      toast.error(errorText(e)); // e.g. 409: the customer has sales
    }
  };

  const hasMenu = canUpdate || canDelete;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild variant="outline">
        <Link to="/customers">
          <ArrowLeft className="size-4" /> Back
        </Link>
      </Button>
      <SendTelegramDialog c={c} />
      <SendEmailDialog c={c} />
      {canUpdate && (
        <Button asChild>
          <Link to={`/customers/${c.id}/edit`}>
            <Pencil className="size-4" /> Edit
          </Link>
        </Button>
      )}
      {hasMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" disabled={setActive.isPending || del.isPending}>
              More actions <ChevronDown className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {canUpdate && c.isActive && (
              <DropdownMenuItem onSelect={deactivate}>
                <UserX className="size-4" /> Deactivate customer
              </DropdownMenuItem>
            )}
            {canUpdate && !c.isActive && (
              <DropdownMenuItem onSelect={reactivate}>
                <UserCheck className="size-4" /> Reactivate customer
              </DropdownMenuItem>
            )}
            {isManagerial(user?.role) && c.isActive && (
              <DropdownMenuItem onSelect={() => setMerging(true)}>
                <Merge className="size-4" /> Merge into another customer
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" disabled={hasSales} onSelect={remove}>
                  <Trash2 className="size-4" /> Delete permanently
                </DropdownMenuItem>
                {hasSales && <p className="px-2 pb-1.5 text-xs text-muted-foreground">Has sales: deactivate instead.</p>}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {merging && <MergeDialog c={c} onClose={() => setMerging(false)} />}
    </div>
  );
}
