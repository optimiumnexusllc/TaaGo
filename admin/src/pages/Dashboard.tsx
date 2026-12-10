import { CSSProperties, useEffect } from 'react';
import { api, money, realtime } from '../api';
import { I, IconName } from '../components/icons';
import { AreaChart, CountUp, Skeleton, Sparkline } from '../components/motion';
import { Page, useLoad } from '../components/ui';
import { useApp } from '../store';

export default function Dashboard() {
  const { tenantId, currency } = useApp();
  const { data, error, reload } = useLoad(() => api('/admin/dashboard', { query: { tenantId } }), [tenantId]);
  useEffect(() => {
    const s = realtime();
    const h = () => reload();
    s?.on('ride:update', h).on('ride:new', h).on('sos:new', h).on('ride:flagged', h);
    const t = setInterval(reload, 30_000);
    return () => {
      s?.off('ride:update', h).off('ride:new', h).off('sos:new', h);
      clearInterval(t);
    };
  }, [reload]);
  if (error) return <p className="err">{error}</p>;
  if (!data)
    return (
      <div className="grid kpis">{Array.from({ length: 8 }, (_, i) => <div key={i} className="card"><Skeleton h={14} w="50%" /><div style={{ height: 14 }} /><Skeleton h={30} w="70%" /></div>)}</div>
    );

  const series: any[] = data.series;
  const fmt = (n: number) => money(n, currency);
  // montants compacts dans les indicateurs (ex. 189,9 k FCFA)
  const sym = currency === 'XOF' || currency === 'XAF' ? 'FCFA' : currency;
  const compact = (n: number) => (n >= 100_000 ? `${new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(n)} ${sym}` : `${n.toLocaleString('fr-FR')} ${sym}`);
  const kpis: { l: string; v: number; f?: (n: number) => string; d?: string; icon: IconName; accent?: string; spark?: number[]; alert?: boolean }[] = [
    { l: 'Courses (24 h)', v: data.ridesToday, icon: 'rides', spark: series.map((s) => s.rides) },
    { l: 'Terminées (24 h)', v: data.completedToday, icon: 'check', accent: 'var(--ok)', spark: series.map((s) => s.completed) },
    { l: 'Volume d’affaires (24 h)', v: data.gmvToday, f: compact, icon: 'coin', accent: 'var(--sun)', spark: series.map((s) => s.gmv) },
    { l: 'Commission (24 h)', v: data.commissionToday, f: compact, icon: 'bolt', accent: 'var(--brand-3)', spark: series.map((s) => s.commission) },
    { l: 'Courses en cours', v: data.activeRides, icon: 'pulse', accent: 'var(--brand-2)' },
    { l: 'Chauffeurs en ligne', v: data.driversOnline, d: `${data.driversBusy} en course`, icon: 'drivers', accent: 'var(--ok)' },
    { l: 'Dossiers à valider', v: data.pendingDrivers, icon: 'shield', accent: 'var(--warn)' },
    { l: 'Alertes SOS ouvertes', v: data.openSos, icon: 'alert', accent: 'var(--danger)', alert: data.openSos > 0 },
  ];
  return (
    <Page title="Tableau de bord" sub="Vue d’ensemble en temps réel">
      <div className="grid kpis stagger">
        {kpis.map((k) => {
          const Icon = I[k.icon];
          return (
            <div key={k.l} className={`card kpi${k.alert ? ' alert' : ''}`} style={{ '--accent': k.accent } as CSSProperties}>
              <div className="head"><span className="l">{k.l}</span><span className="ic"><Icon /></span></div>
              <div className="v"><CountUp value={k.v} format={k.f} /></div>
              {k.d && <div className="d">{k.d}</div>}
              {k.spark && <Sparkline data={k.spark} color={k.accent ?? 'var(--brand)'} />}
            </div>
          );
        })}
      </div>
      <div className="card" style={{ marginTop: 16, animation: 'rise .6s .3s var(--ease) both' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2>Activité sur 14 jours</h2>
          <span className="muted">{series.reduce((s, x) => s + x.rides, 0)} courses · {fmt(series.reduce((s, x) => s + x.gmv, 0))}</span>
        </div>
        <AreaChart
          label="Courses par jour"
          points={series.map((s) => ({ x: s.day.slice(5).split('-').reverse().join('/'), y: s.rides, tip: `${s.day} · ${s.rides} courses · ${s.completed} terminées · ${fmt(s.gmv)}` }))}
        />
      </div>
    </Page>
  );
}
