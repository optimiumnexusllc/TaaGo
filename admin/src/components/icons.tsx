/* Jeu d'icônes linéaires maison (traits 1.8 px), cohérent avec le logo. */
import { SVGProps } from 'react';

const P = (d: string) => (props: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...props}>
    {d.split('|').map((x, i) => (x.startsWith('c:') ? <circle key={i} cx={x.split(':')[1]} cy={x.split(':')[2]} r={x.split(':')[3]} /> : <path key={i} d={x} />))}
  </svg>
);

export const I = {
  dashboard: P('M3 13h8V3H3z|M13 21h8V11h-8z|M3 21h8v-6H3z|M13 3v6h8V3z'),
  map: P('M9 18l-6 3V6l6-3 6 3 6-3v15l-6 3z|M9 3v15|M15 6v15'),
  rides: P('M5 17h14|M6 17l1.5-6h9L18 17|c:8:17:2|c:16:17:2|M8 11l1-3h6l1 3'),
  drivers: P('c:12:8:4|M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6'),
  users: P('c:9:8:3.5|M2.5 20c1.2-3.4 3.6-5 6.5-5s5.3 1.6 6.5 5|M16 4.5a3.5 3.5 0 010 7|M18 15c1.8.6 3 2.3 3.5 5'),
  card: P('M3 6h18v12H3z|M3 10h18|M7 15h4'),
  plug: P('M9 3v5|M15 3v5|M6 8h12v3a6 6 0 01-12 0z|M12 17v4'),
  tag: P('M3 12V3h9l9 9-9 9z|c:7.5:7.5:1.5'),
  gift: P('M3 9h18v4H3z|M5 13v8h14v-8|M12 9v12|M12 9C9 9 7 7.5 8 5.5S12 6 12 9|M12 9c3 0 5-1.5 4-3.5S12 6 12 9'),
  rocket: P('M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2|M9 15l-3-3c2-6 7-9 15-9 0 8-3 13-9 15z|c:15:9:1.8'),
  shield: P('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z|M12 8v4|M12 15.5v.5'),
  palette: P('M12 3a9 9 0 100 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2.5-1.5H18a3 3 0 003-3c0-5-4-9-9-9z|c:7.5:11:1|c:10:7:1|c:15:7:1'),
  lock: P('M5 11h14v10H5z|M8 11V7a4 4 0 018 0v4'),
  logout: P('M15 4h4v16h-4|M10 8l-4 4 4 4|M6 12h10'),
  sun: P('c:12:12:4|M12 2v2|M12 20v2|M4.9 4.9l1.4 1.4|M17.7 17.7l1.4 1.4|M2 12h2|M20 12h2|M4.9 19.1l1.3-1.4|M17.7 6.3l1.4-1.4'),
  moon: P('M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z'),
  bolt: P('M13 2L4 14h7l-1 8 9-12h-7z'),
  coin: P('c:12:12:9|M9 9.5c0-1.2 1.3-2 3-2s3 .8 3 2-1.3 1.7-3 2.2-3 1-3 2.3 1.3 2 3 2 3-.8 3-2|M12 6v1.5|M12 16.5V18'),
  pulse: P('M3 12h4l2-6 4 12 2-6h6'),
  alert: P('M12 3l10 18H2z|M12 10v4|M12 17.5v.5'),
  check: P('M4 12l5 5L20 6'),
  store: P('M3 9l2-5h14l2 5|M3 9h18v2a3 3 0 01-6 0 3 3 0 01-6 0 3 3 0 01-6 0z|M5 13v8h14v-8|M10 21v-5h4v5'),
};
export type IconName = keyof typeof I;
