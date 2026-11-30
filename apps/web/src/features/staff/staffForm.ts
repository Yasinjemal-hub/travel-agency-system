import { z } from 'zod';
import type { Role } from '@/lib/permissions';

/** A staff account as GET /users and GET /users/:id return it. */
export interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export const ROLES: readonly Role[] = ['ADMIN', 'MANAGER', 'SALES_AGENT', 'SUPPORT_AGENT', 'FINANCE_OFFICER'];

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrator',
  MANAGER: 'Manager',
  SALES_AGENT: 'Sales agent',
  SUPPORT_AGENT: 'Support agent',
  FINANCE_OFFICER: 'Finance officer',
};

// Same rule as the API (CreateUserDto / ResetPasswordDto): 8+ characters, letters and numbers.
const tempPassword = z
  .string()
  .min(8, 'At least 8 characters')
  .regex(/^(?=.*[A-Za-z])(?=.*\d).+$/, 'Use both letters and numbers');

const name = z.string().trim().min(1, 'Enter the full name').max(255);
const email = z.string().trim().email('Enter a valid email address');
const role = z.enum(ROLES as [Role, ...Role[]], { errorMap: () => ({ message: 'Choose a role' }) });

export const staffEditSchema = z.object({ name, email, role });
export const staffCreateSchema = staffEditSchema.extend({ temporaryPassword: tempPassword });
export const tempPasswordSchema = z.object({ temporaryPassword: tempPassword });

export type StaffEditValues = z.infer<typeof staffEditSchema>;
export type StaffCreateValues = z.infer<typeof staffCreateSchema>;

/** A temporary password the admin can hand over: 12 characters, always letters and numbers, no look-alikes. */
export function generateTempPassword(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const rnd = new Uint32Array(12);
  crypto.getRandomValues(rnd);
  const chars = [...rnd].map((n, i) => (i === 0 ? letters : i === 1 ? digits : all)[n % (i === 0 ? letters.length : i === 1 ? digits.length : all.length)]);
  // move the guaranteed letter and digit to random places
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rnd[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export interface StaffFilter {
  q?: string;
  role?: Role;
  status?: 'active' | 'inactive';
}

/** The users endpoint has no status filter, so the list is filtered here over every page. */
export function filterStaff(users: StaffUser[], f: StaffFilter): StaffUser[] {
  const q = f.q?.trim().toLowerCase();
  return users.filter(
    (u) =>
      (!f.role || u.role === f.role) &&
      (!f.status || u.isActive === (f.status === 'active')) &&
      (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
  );
}
