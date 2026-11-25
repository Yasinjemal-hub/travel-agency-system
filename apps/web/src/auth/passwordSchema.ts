import { z } from 'zod';

/** SRS SEC-01: at least 8 characters, letters and numbers. Mirrors the backend rule. */
export const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;

export const loginSchema = z.object({
  email: z.string().trim().min(1, 'Enter your email address').email('That email address does not look right'),
  password: z.string().min(1, 'Enter your password'),
  remember: z.boolean(),
});
export type LoginValues = z.infer<typeof loginSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().regex(PASSWORD_PATTERN, 'Use at least 8 characters with letters and numbers'),
    confirm: z.string().min(1, 'Confirm your new password'),
  })
  .superRefine((v, ctx) => {
    if (v.confirm && v.confirm !== v.newPassword) ctx.addIssue({ code: 'custom', path: ['confirm'], message: 'Passwords do not match' });
    if (v.newPassword && v.newPassword === v.currentPassword) {
      ctx.addIssue({ code: 'custom', path: ['newPassword'], message: 'Choose a password different from the current one' });
    }
  });
export type ChangePasswordValues = z.infer<typeof changePasswordSchema>;
