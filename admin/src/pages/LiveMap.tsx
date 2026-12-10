import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { api } from '../api';
import { Page, useLoad } from '../components/ui';
import { useApp } from '../store';

const carIcon = (busy: boolean) =>
  L.divIcon({ className: '', html: `<div class="car" style="--c:${busy ? '#ffb547' : '#2ee59d'}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
const pickupIcon = L.divIcon({ className: '', html: '<div class="pickup"></div>', iconSize: [22, 22], iconAnchor: [11, 22] });

export default function LiveMap() {
  const { tenantId } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const cities = useLoad(() => api('/admin/cities', { query: { tenantId } }), [tenantId]);
  const live = useLoad(() => api('/admin/map', { query: { tenantId } }), [tenantId]);

  useEffect(() => {
    if (!ref.current || map.current) return;
    map.current = L.map(ref.current, { zoomControl: false }).setView([12.6392, -8.0029], 13);
    L.control.zoom({ position: 'bottomright' }).addTo(map.current);
    // fond de carte sombre ou clair selon le thème (CARTO, attribution obligatoire)
    const dark = document.documentElement.dataset.theme !== 'light';
    tiles.current = L.tileLayer(`https://{s}.basemaps.cartocdn.com/${dark ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`, {
      attribution: '© OpenStreetMap © CARTO',
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(map.current);
    layer.current = L.layerGroup().addTo(map.current);
    return () => {
      map.current?.remove();
      map.current = null;
      markers.current.clear();
    };
  }, []);

  useEffect(() => {
    const c = cities.data?.[0];
    if (c && map.current) map.current.flyTo([c.centerLat, c.centerLng], 13, { duration: 1.2 });
  }, [cities.data]);

  useEffect(() => {
    const t = setInterval(live.reload, 5_000);
    return () => clearInterval(t);
  }, [live.reload]);

  useEffect(() => {
    if (!layer.current || !live.data) return;
    const seen = new Set<string>();
    // déplacement fluide des véhicules d'une position à la suivante
    for (const d of live.data.drivers) {
      seen.add(d.driverId);
      const m = markers.current.get(d.driverId);
      if (m) {
        const from = m.getLatLng();
        const start = performance.now();
        const step = (t: number) => {
          const p = Math.min(1, (t - start) / 1200);
          m.setLatLng([from.lat + (d.lat - from.lat) * p, from.lng + (d.lng - from.lng) * p]);
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
        m.setIcon(carIcon(d.busy));
      } else {
        const nm = L.marker([d.lat, d.lng], { icon: carIcon(d.busy) }).bindTooltip(`${d.busy ? 'En course' : 'Disponible'} · ${d.classes.join(', ')}`).addTo(layer.current);
        markers.current.set(d.driverId, nm);
      }
    }
    for (const [id, m] of markers.current) if (!seen.has(id)) { m.remove(); markers.current.delete(id); }
    layer.current.eachLayer((l: any) => { if (l.options?.pickup) layer.current!.removeLayer(l); });
    for (const r of live.data.rides) {
      L.marker([r.pickupLat, r.pickupLng], { icon: pickupIcon, pickup: true } as any).bindTooltip(`${r.status} · ${r.pickupAddress || 'Prise en charge'}`).addTo(layer.current);
    }
  }, [live.data]);

  return (
    <Page title="Carte en direct" sub={live.data ? `${live.data.drivers.length} chauffeurs en ligne · ${live.data.rides.length} courses actives · actualisée toutes les 5 s` : 'Chargement…'}>
      <div className="card" style={{ padding: 0, overflow: 'hidden', position: 'relative' }}>
        <div ref={ref} className="map" />
        <div className="map-legend">
          <span><i style={{ background: '#2ee59d', boxShadow: '0 0 8px #2ee59d' }} />Disponible</span>
          <span><i style={{ background: '#ffb547', boxShadow: '0 0 8px #ffb547' }} />En course</span>
          <span><i style={{ background: '#ffc53d' }} />Prise en charge</span>
        </div>
      </div>
    </Page>
  );
}
