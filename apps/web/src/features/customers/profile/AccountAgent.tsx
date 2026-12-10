import { useState } from 'react';
import { Loader2, UserCheck, UserMinus, UserPlus, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { errorText } from '@/lib/errors';
import { CUSTOMER_AGENT_ROLES, isCustomerAgentRole, isManagerial } from '@/lib/permissions';
import { Field, StaffCombobox } from '../../shared/records';
import { useAssignCustomerAgent } from '../api';
import type { CustomerDetail } from '../types';

const ROLE_LABEL: Record<string, string> = {
  SALES_AGENT: 'Sales agent',
  SUPPORT_AGENT: 'Support agent',
  MANAGER: 'Manager',
  ADMIN: 'Administrator',
};

/**
 * The customer's account agent, with the action the viewer's role allows (the API enforces the same rules):
 *  - Admin / Manager: assign, change or remove anyone;
 *  - Sales / Support agent: take an unassigned customer, or release their own;
 *  - Finance officer: view only.
 */
export default function AccountAgent({ c }: { c: CustomerDetail }) {
  const { user } = useAuth();
  const assign = useAssignCustomerAgent(c.id);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string | undefined>(c.assignedAgentId ?? undefined);
  const managerial = isManagerial(user?.role);
  const agentRole = isCustomerAgentRole(user?.role);
  const agent = c.assignedAgent ?? null;
  const mine = !!agent && agent.id === user?.id;

  const run = async (target: string | null | undefined, done: string) => {
    try {
      await assign.mutateAsync(target);
      toast.success(done);
      setOpen(false);
    } catch (e) {
      toast.error(errorText(e, 'Could not change the account agent.'));
    }
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-2 text-sm">
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <UserRound className="size-4 text-primary" aria-hidden /> Account agent:
      </span>
      {agent ? (
        <span className="font-medium text-foreground">
          {mine ? 'You' : agent.name}
          <span className="ml-1 text-xs font-normal text-muted-foreground">({ROLE_LABEL[agent.role] ?? agent.role})</span>
        </span>
      ) : (
        <span className="font-medium text-warning">Unassigned</span>
      )}

      {managerial && (
        <>
          <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => { setChoice(c.assignedAgentId ?? undefined); setOpen(true); }}>
            <UserPlus className="size-3.5" aria-hidden /> {agent ? 'Change' : 'Assign'}
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{agent ? 'Change account agent' : 'Assign account agent'}</DialogTitle>
                <DialogDescription>Sales agents, support agents and managers can look after a customer. Only they and managers can e-mail the customer.</DialogDescription>
              </DialogHeader>
              <Field label="Account agent">{(fid) => <StaffCombobox id={fid} roles={CUSTOMER_AGENT_ROLES} value={choice} onChange={setChoice} allowClear={false} />}</Field>
              <DialogFooter className="gap-2 sm:justify-between">
                {agent ? (
                  <Button variant="ghost" className="text-destructive" disabled={assign.isPending} onClick={() => run(null, 'Account agent removed')}>
                    <UserMinus className="size-4" /> Remove agent
                  </Button>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button disabled={!choice || choice === c.assignedAgentId || assign.isPending} onClick={() => run(choice, 'Account agent assigned')}>
                    {assign.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} Save
                  </Button>
                </div>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}

      {agentRole && !agent && (
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={assign.isPending} onClick={() => run(undefined, 'This customer is now assigned to you')}>
          {assign.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <UserCheck className="size-3.5" aria-hidden />} Assign to me
        </Button>
      )}
      {agentRole && mine && (
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={assign.isPending} onClick={() => run(null, 'Customer released')}>
          <UserMinus className="size-3.5" aria-hidden /> Release
        </Button>
      )}
    </div>
  );
}
