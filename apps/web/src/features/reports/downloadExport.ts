import { toast } from 'sonner';
import { getAccessToken, refreshSession } from '@/lib/api';

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api/v1';

export type ExportFormat = 'excel' | 'pdf' | 'csv';

export async function downloadReportExport(
  reportType: 'customers' | 'inquiries' | 'sales' | 'payments' | 'revenue' | 'agents',
  format: ExportFormat,
  query: Record<string, string | number | boolean | undefined | null> = {},
): Promise<void> {
  const params = new URLSearchParams();
  params.set('format', format);

  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '' || k === 'page' || k === 'pageSize') continue;
    params.set(k, String(v));
  }

  const endpoint = `${BASE}/reports/${reportType}/export?${params.toString()}`;
  const toastId = toast.loading(`Generating ${format.toUpperCase()} export…`);

  try {
    let token = getAccessToken();
    let res = await fetch(endpoint, {
      method: 'GET',
      credentials: 'include',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    if (res.status === 401) {
      token = await refreshSession();
      if (token) {
        res = await fetch(endpoint, {
          method: 'GET',
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    }

    if (!res.ok) {
      let errorMsg = `Export failed (${res.status})`;
      try {
        const body = await res.json();
        if (body?.error?.message) errorMsg = body.error.message;
      } catch {
        /* non-json error */
      }
      throw new Error(errorMsg);
    }

    const disposition = res.headers.get('Content-Disposition') || '';
    let filename = `${reportType}-report.${format === 'excel' ? 'xlsx' : format}`;
    const filenameMatch = disposition.match(/filename="?([^"]+)"?/);
    if (filenameMatch && filenameMatch[1]) {
      filename = filenameMatch[1];
    }

    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);

    toast.success(`Downloaded ${filename}`, { id: toastId });
  } catch (err: any) {
    toast.error(err.message || 'Export generation failed', { id: toastId });
    throw err;
  }
}
