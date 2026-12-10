/**
 * Formula injection (CWE-1236) sanitizer.
 * Characters '=', '+', '-', '@', '\t', '\r' at the start of a cell can be interpreted
 * as executable formulas or commands by Excel, LibreOffice, and Google Sheets.
 */
export function sanitizeCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  const dangerousPrefixes = ['=', '+', '-', '@', '\t', '\r'];
  if (dangerousPrefixes.some((p) => str.startsWith(p))) {
    return `'${str}`;
  }
  const trimmed = str.trim();
  if (dangerousPrefixes.some((p) => trimmed.startsWith(p))) {
    return `'${trimmed}`;
  }
  return str;
}

/**
 * Validates and sanitizes attachment filenames to prevent path traversal and header injection.
 */
export function sanitizeFilename(raw: string, extension: string): string {
  const base = raw
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_|_$/g, '');
  const cleanExt = extension.replace(/^\./, '');
  return `${base || 'report'}.${cleanExt}`;
}

/**
 * Standard CSV line formatter with RFC 4180 escaping and formula neutralization.
 */
export function toCsvRow(values: unknown[]): string {
  return values
    .map((v) => {
      const sanitized = sanitizeCellValue(v);
      const needsQuotes =
        sanitized.startsWith("'") ||
        sanitized.includes(',') ||
        sanitized.includes('"') ||
        sanitized.includes('\n') ||
        sanitized.includes('\r');
      if (needsQuotes) {
        return `"${sanitized.replace(/"/g, '""')}"`;
      }
      return sanitized;
    })
    .join(',');
}
