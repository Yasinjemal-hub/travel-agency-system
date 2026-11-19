/**
 * Audit entries written in one transaction would all get the same DB timestamp (now() is the
 * transaction start), which makes history order random. Stamping them in the app with a strictly
 * increasing time keeps the order in which they were written.
 */
let lastAuditMs = 0;

export function auditTime(): Date {
  lastAuditMs = Math.max(Date.now(), lastAuditMs + 1);
  return new Date(lastAuditMs);
}
