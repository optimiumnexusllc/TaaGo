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
  /** Permissions de l'utilisateur connecté (vide tant qu'elles ne sont pas chargées) */
  perms: Set<string>;
  /** Vrai si l'utilisateur a au moins une des permissions données */
  can: (...codes: string[]) => boolean;
  access: { roleName?: string; loaded: boolean };
}

const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const user = session()?.user;
  const [tenants, setTenants] = useState<TenantLite[]>([]);
  const [tenantId, setTenantId] = useState<string>(user?.tenantId ?? '');
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [access, setAccess] = useState<{ roleName?: string; loaded: boolean }>({ loaded: false });
  const reloadTenants = async () => {
    const list = await api<TenantLite[]>('/admin/tenants');
    setTenants(list);
    if (!tenantId && list.length) setTenantId((list.find((t: any) => t.active) ?? list[0]).id);
  };
  useEffect(() => {
    // droits de l'utilisateur : le menu et les boutons n'affichent que ce qu'il peut faire
    api<{ permissions: string[]; roleName?: string }>('/admin/me/access')
      .then((a) => { setPerms(new Set(a.permissions)); setAccess({ roleName: a.roleName, loaded: true }); })
      .catch(() => setAccess({ loaded: true }));
    reloadTenants().catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const current = tenants.find((t) => t.id === tenantId);
  return (
    <C.Provider value={{ user, tenants, tenantId, setTenantId, currency: current?.currency ?? 'XOF', reloadTenants, isSuper: user?.role === 'superadmin', perms, access, can: (...codes: string[]) => user?.role === 'superadmin' || codes.some((c) => perms.has(c)) }}>
      {children}
    </C.Provider>
  );
}
