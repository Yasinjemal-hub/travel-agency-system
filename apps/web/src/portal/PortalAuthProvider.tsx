import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { portalFetch, refreshPortalSession, setPortalToken, setPortalUnauthorizedHandler } from './portalApi';

export interface PortalCustomer {
  id: string;
  fullName: string;
}

interface PortalAuthState {
  customer: PortalCustomer | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<PortalAuthState | null>(null);

/** Only mounted around /portal/* routes, so staff pages never touch the customer session (and vice versa). */
export function PortalAuthProvider({ children }: { children: ReactNode }) {
  const [customer, setCustomer] = useState<PortalCustomer | null>(null);
  const [status, setStatus] = useState<PortalAuthState['status']>('loading');

  const clear = useCallback(() => {
    setPortalToken(null);
    setCustomer(null);
    setStatus('anonymous');
  }, []);

  useEffect(() => {
    setPortalUnauthorizedHandler(clear);
    return () => setPortalUnauthorizedHandler(null);
  }, [clear]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!(await refreshPortalSession())) return !cancelled && setStatus('anonymous');
      try {
        const me = await portalFetch<{ id: string; fullName: string }>('/portal/me');
        if (!cancelled) {
          setCustomer({ id: me.id, fullName: me.fullName });
          setStatus('authenticated');
        }
      } catch {
        if (!cancelled) clear();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clear]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await portalFetch<{ accessToken: string; customer: PortalCustomer }>('/portal/auth/login', { method: 'POST', body: { email, password }, auth: false });
    setPortalToken(r.accessToken);
    setCustomer(r.customer);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    try {
      await portalFetch('/portal/auth/logout', { method: 'POST', auth: false });
    } catch {
      /* clear locally regardless */
    }
    clear();
  }, [clear]);

  const value = useMemo(() => ({ customer, status, login, logout }), [customer, status, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePortalAuth(): PortalAuthState {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePortalAuth must be used inside <PortalAuthProvider>');
  return c;
}

/** The portal session when inside <PortalAuthProvider> (the /portal/login route), otherwise null (the shared /login page). */
export function usePortalAuthIfPresent(): PortalAuthState | null {
  return useContext(Ctx);
}
