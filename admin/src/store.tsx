import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { api, session } from './api';

export interface TenantLite {
  id: string;
  slug: string;
  name: string;
  currency: string;
  branding: { appName: string; primaryColor: string; secondaryColor: string; logoUrl?: string };
}

interface Ctx {
  user: any;
  tenants: TenantLite[];
  tenantId: string;
  setTenantId: (id: string) => void;
  currency: string;
  reloadTenants: () => Promise<void>;
  isSuper: boolean;
}

const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const user = session()?.user;
  const [tenants, setTenants] = useState<TenantLite[]>([]);
  const [tenantId, setTenantId] = useState<string>(user?.tenantId ?? '');
  const reloadTenants = async () => {
    const list = await api<TenantLite[]>('/admin/tenants');
    setTenants(list);
    if (!tenantId && list.length) setTenantId((list.find((t: any) => t.active) ?? list[0]).id);
  };
  useEffect(() => {
    reloadTenants().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const current = tenants.find((t) => t.id === tenantId);
  return (
    <C.Provider value={{ user, tenants, tenantId, setTenantId, currency: current?.currency ?? 'XOF', reloadTenants, isSuper: user?.role === 'superadmin' }}>
      {children}
    </C.Provider>
  );
}
