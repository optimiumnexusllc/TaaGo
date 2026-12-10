import { useEffect, useRef, useState } from 'react';

/** Nombre qui « monte » jusqu'à sa valeur (easing doux) */
export function CountUp({ value, format = (n: number) => n.toLocaleString('fr-FR'), duration = 900 }: { value: number; format?: (n: number) => string; duration?: number }) {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const e = 1 - Math.pow(1 - p, 3);
      setV(Math.round(a + (value - a) * e));
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{format(v)}</>;
}

/** Mini-courbe décorative pour les indicateurs */
export function Sparkline({ data, color = 'var(--brand)' }: { data: number[]; color?: string }) {
  if (data.length < 2) return null;
  const max = Math.max(...data, 1);
  const pts = data.map((d, i) => [(i / (data.length - 1)) * 100, 40 - (d / max) * 34]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
  const id = 'sg' + Math.random().toString(36).slice(2, 8);
  return (
    <svg className="spark" viewBox="0 0 100 42" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".35" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,42 L0,42 Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Graphique en aire animé, avec info-bulle au survol */
export function AreaChart({ points, label, color = 'var(--brand)' }: { points: { x: string; y: number; tip: string }[]; label?: string; color?: string }) {
  const [tip, setTip] = useState<{ x: number; y: number; t: string } | null>(null);
  const W = 800, H = 220, pad = 28;
  if (!points.length) return <p className="muted">Pas encore de données.</p>;
  const max = Math.max(...points.map((p) => p.y), 1);
  const sx = (i: number) => pad + (i / Math.max(points.length - 1, 1)) * (W - pad * 2);
  const sy = (v: number) => H - pad - (v / max) * (H - pad * 2);
  // courbe lissée (Catmull-Rom → Bézier)
  const P = points.map((p, i) => [sx(i), sy(p.y)]);
  let d = `M${P[0][0]},${P[0][1]}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] ?? P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] ?? p2;
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  return (
    <>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label={label}>
        <defs>
          <linearGradient id="areaG" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".4" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="lineG" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--brand)" />
            <stop offset=".6" stopColor="var(--brand-2)" />
            <stop offset="1" stopColor="var(--brand-3)" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={pad} x2={W - pad} y1={sy(max * f)} y2={sy(max * f)} stroke="var(--line)" strokeDasharray="4 6" />
        ))}
        <path className="area" d={`${d} L${P[P.length - 1][0]},${H - pad} L${P[0][0]},${H - pad} Z`} fill="url(#areaG)" />
        <path className="line" d={d} fill="none" stroke="url(#lineG)" strokeWidth="3" strokeLinecap="round" />
        {points.map((p, i) => (
          <g key={i} onMouseMove={(e) => setTip({ x: e.clientX, y: e.clientY, t: p.tip })} onMouseLeave={() => setTip(null)}>
            <rect x={sx(i) - (W / points.length) / 2} y={0} width={W / points.length} height={H} fill="transparent" />
            <circle className="pt" cx={sx(i)} cy={sy(p.y)} r="5" fill="var(--bg)" stroke="var(--brand)" strokeWidth="2.5" />
            {(i === 0 || i === points.length - 1 || i % 3 === 0) && <text x={sx(i)} y={H - 6} textAnchor="middle">{p.x}</text>}
          </g>
        ))}
      </svg>
      {tip && <div className="tip" style={{ left: tip.x + 12, top: tip.y - 34 }}>{tip.t}</div>}
    </>
  );
}

export function Skeleton({ h = 18, w = '100%' }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />;
}

/** Fond animé : halos de couleur en dérive lente + grille */
export function Aurora() {
  return <div className="aurora" aria-hidden><i /><i /><i /></div>;
}
