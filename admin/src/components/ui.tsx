import { ReactNode, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string>('');
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => {
    setLoading(true);
    return fn()
      .then((d) => {
        setData(d);
        setError('');
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, loading, reload, setData };
}

export function Page({ title, sub, actions, children }: { title: string; sub?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="page">
      <div className="top">
        <div>
          <h1>{title}</h1>
          {sub && <p className="sub">{sub}</p>}
        </div>
        <div className="row">{actions}</div>
      </div>
      {children}
    </div>
  );
}

/** Rendue dans <body> : l'animation d'entrée des pages (transform) décalerait sinon la fenêtre */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  return createPortal(
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

const STATUS: Record<string, [string, string]> = {
  scheduled: ['Réservée', 'info'], searching: ['Recherche', 'warn'], accepted: ['Acceptée', 'info'], arrived: ['Chauffeur arrivé', 'info'],
  in_progress: ['En cours', 'info'], completed: ['Terminée', 'ok'], cancelled_by_passenger: ['Annulée (passager)', 'bad'],
  cancelled_by_driver: ['Annulée (chauffeur)', 'bad'], cancelled_by_admin: ['Annulée (support)', 'bad'], no_driver: ['Aucun chauffeur', 'bad'],
  pending: ['En attente', 'warn'], approved: ['Validé', 'ok'], rejected: ['Refusé', 'bad'], suspended: ['Suspendu', 'bad'],
  succeeded: ['Payé', 'ok'], paid: ['Payé', 'ok'], failed: ['Échec', 'bad'], processing: ['En cours', 'warn'], cancelled: ['Annulé', 'bad'], refunded: ['Remboursé', 'info'],
  // services de proximité
  open: ['Ouverte', 'info'], assigned: ['Attribuée', 'info'], in_transit: ['En route', 'warn'], delivered: ['Livrée', 'ok'],
  draft: ['Brouillon', 'warn'], placed: ['À accepter', 'warn'], expired: ['Expirée', 'bad'], dispatch_failed: ['Sans livreur', 'bad'],
  active: ['Actif', 'ok'], dispatched: ['Livreur en route', 'info'], booked: ['Réservée', 'info'], boarding: ['Embarquement', 'info'],
  departed: ['Parti', 'info'], registered: ['Enregistré', 'info'], deposited: ['Déposé en gare', 'info'], loaded: ['Chargé', 'info'],
  collected: ['Retiré', 'ok'], forming: ['En constitution', 'info'], defaulted: ['En retard', 'bad'], sent: ['Envoyé', 'ok'],
  at_relay: ['Au relais', 'info'], awaiting: ['Vers le relais', 'info'], returned: ['Retourné', 'bad'],
};
export function Status({ s }: { s: string }) {
  const [label, cls] = STATUS[s] ?? [s, ''];
  return <span className={`badge ${cls}`}>{label}</span>;
}

export const PAY_LABEL: Record<string, string> = {
  cash: 'Espèces', orange_money: 'Orange Money', moov_money: 'Moov Money', wave: 'Wave', mtn_momo: 'MTN MoMo',
  airtel_money: 'Airtel Money', zamani_cash: 'Zamani Cash', sama_money: 'Sama Money', mpesa: 'M-Pesa', card: 'Carte', wallet: 'Portefeuille',
  coris_money: 'Coris Money', wizall: 'Wizall Money',
};

export function Pager({ total, offset, limit, onChange }: { total: number; offset: number; limit: number; onChange: (o: number) => void }) {
  if (total <= limit) return null;
  return (
    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
      <span className="muted">{offset + 1}–{Math.min(offset + limit, total)} sur {total}</span>
      <button disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>←</button>
      <button disabled={offset + limit >= total} onClick={() => onChange(offset + limit)}>→</button>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label>{label}{children}</label>;
}
