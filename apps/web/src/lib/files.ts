export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** A quick answer before uploading; the server checks the content itself. */
export function fileProblem(f: { name: string; size: number }): string | null {
  if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) return `${f.name}: only PDF, JPG and PNG files can be uploaded`;
  if (f.size > MAX_FILE_BYTES) return `${f.name}: files can be up to 10 MB`;
  if (f.size === 0) return `${f.name} is empty`;
  return null;
}

export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
