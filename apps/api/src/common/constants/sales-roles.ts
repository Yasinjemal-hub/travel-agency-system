import { UserRole } from '@prisma/client';

/** Roles that can own inquiries and sales (INQ-03, SAL-01): the people who sell. */
export const SALES_ROLES: readonly UserRole[] = [UserRole.SALES_AGENT, UserRole.MANAGER];
