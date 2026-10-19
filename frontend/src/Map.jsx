import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { COLORS, thumbUrl } from './api';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CENTER = [19.9975, 73.7898]; // Nashik
const OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', ESRI_STREET = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
// OpenStreetMap blocks tile requests that do not say which site they come from (its tile usage policy), so every tile image sends the site's origin as Referer.
const REF = 'strict-origin-when-cross-origin';
/* items: complaints with latitude/longitude/prediction.  onSelect(id): "Open details" button inside popups.
   selectedId: highlighted complaint.  focusId: complaint to zoom to.  fitOnLoad: fit all pins once.  legend: show colour key. */
export default function MapView({ items = [], onPick, picked, height = 420, onSelect, selectedId, focusId, fitOnLoad = false, legend = false }) {
  const el = useRef(), map = useRef(), layer = useRef(), zones = useRef(), pick = useRef(onPick), sel = useRef(onSelect), fitted = useRef(false), focused = useRef('');
  pick.current = onPick; sel.current = onSelect;
  useEffect(() => {
    const m = L.map(el.current).setView(CENTER, 12); map.current = m;
    const street = L.tileLayer(OSM, { attribution: '© OpenStreetMap contributors', maxZoom: 19, referrerPolicy: REF }).addTo(m);
    const alt = L.tileLayer(ESRI_STREET, { attribution: 'Tiles © Esri', maxZoom: 19, referrerPolicy: REF });   // a second street map to switch to if the first is ever unavailable
    const sat = L.tileLayer(ESRI, { attribution: 'Tiles © Esri', maxZoom: 19, referrerPolicy: REF });
    layer.current = L.layerGroup().addTo(m); zones.current = L.layerGroup().addTo(m);
    L.control.layers({ Street: street, 'Street (alternative)': alt, Satellite: sat }, { 'Risk zones': zones.current }, { collapsed: true }).addTo(m);
    m.on('click', e => pick.current && pick.current(+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)));
    m.on('popupopen', e => { const b = e.popup.getElement()?.querySelector('[data-open]'); if (b) b.onclick = () => sel.current && sel.current(b.getAttribute('data-open')); });
    return () => m.remove();
  }, []);
  const pk = picked ? picked.join(',') : '';
  useEffect(() => {
    layer.current.clearLayers(); zones.current.clearLayers();
    const pts = [];
    items.forEach(c => {
      const p = c.prediction; if (!p || !Number.isFinite(+c.latitude) || !Number.isFinite(+c.longitude)) return;
      const ll = [+c.latitude, +c.longitude], isSel = String(c._id) === String(selectedId), col = COLORS[p.priorityLevel] || '#94a3b8';
      pts.push(ll);
      if (p.priorityLevel === 'Critical' || p.priorityLevel === 'High') // translucent "risk zone" around urgent problems
        L.circle(ll, { radius: p.priorityLevel === 'Critical' ? 250 : 150, color: col, weight: 0, fillColor: col, fillOpacity: 0.12, interactive: false }).addTo(zones.current);
      const img = c.imageUrl ? `<img src="${esc(thumbUrl(c.imageUrl, 220, 120))}" alt="" style="width:100%;height:80px;object-fit:cover;border-radius:6px;margin-bottom:4px"/>` : '';
      const btn = sel.current ? `<br><button data-open="${esc(c._id)}" style="margin-top:6px;padding:3px 10px;border-radius:6px;background:#2dd4bf;color:#0f172a;font-weight:600;cursor:pointer;border:0">Open details</button>` : '';
      L.circleMarker(ll, { radius: 7 + (p.priorityScore || 0) / 100 * 7 + (isSel ? 4 : 0), color: isSel ? '#2dd4bf' : '#fff', weight: isSel ? 3.5 : 1.5, fillColor: col, fillOpacity: 0.9 })
        .bindPopup(`<div style="min-width:170px">${img}<b>${esc(c.workType)}</b><br>${esc(p.priorityLevel)} · score ${esc(Math.round(p.priorityScore))} · risk ${esc(Math.round(p.riskScore ?? 0))}<br>${esc(c.address)}<br>Status: ${esc(c.status)}${(p.explanation || []).map(e => '<br>' + esc(e.label) + ' +' + esc(e.impact) + '%').join('')}${btn}</div>`)
        .addTo(layer.current);
    });
    if (picked) L.circleMarker(picked, { radius: 9, color: '#38bdf8', fillColor: '#38bdf8', fillOpacity: 0.6 }).addTo(layer.current);
    const want = focusId || (items.length === 1 ? items[0]._id : '');
    if (want && focused.current !== String(want)) { const t = items.find(c => String(c._id) === String(want)); if (t) { map.current.setView([+t.latitude, +t.longitude], 15); focused.current = String(want); } }
    else if (!want && fitOnLoad && !fitted.current && pts.length > 1) { map.current.fitBounds(pts, { padding: [30, 30], maxZoom: 15 }); fitted.current = true; }
  }, [items, pk, selectedId, focusId]);
  const count = lv => items.filter(c => c.prediction?.priorityLevel === lv).length;
  return (
    <div className="relative">
      <div ref={el} style={{ height }} className="rounded-xl overflow-hidden relative z-0" />
      {legend && <div className="absolute bottom-2 left-2 z-[500] bg-slate-900/90 border border-white/10 rounded-lg px-3 py-2 text-[11px] space-y-1 pointer-events-none">
        {['Critical', 'High', 'Medium', 'Low'].map(lv => <div key={lv} className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: COLORS[lv] }} />{lv} <b className="ml-auto pl-3">{count(lv)}</b></div>)}
        <div className="text-slate-400 pt-1">Bigger pin = higher score</div></div>}
    </div>
  );
}
