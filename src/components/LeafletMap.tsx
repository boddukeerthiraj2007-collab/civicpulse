import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  VIZAG_AREAS,
  VIZAG_DEFAULT_CENTER,
  VIZAG_DEFAULT_ZOOM,
  findVizagArea,
} from '../../shared/visakhapatnam';
import { getPriorityColor, getStatusColor, type IncidentSummary } from '../types';

interface PinPickerProps {
  mode: 'picker';
  lat: number;
  lng: number;
  accuracyMeters?: number | null;
  onChange: (lat: number, lng: number) => void;
  heightClass?: string;
  showAreaSearch?: boolean;
}

interface HotspotMapProps {
  mode: 'hotspots';
  incidents: IncidentSummary[];
  showHeatmap?: boolean;
  showLegend?: boolean;
  showAreaSearch?: boolean;
  colorBy?: 'status' | 'priority';
  selectedArea?: string;
  onAreaSelect?: (areaName: string) => void;
  onSelectIncident?: (incident: IncidentSummary) => void;
  center?: [number, number];
  zoom?: number;
  heightClass?: string;
}

type Props = PinPickerProps | HotspotMapProps;

const STATUS_LEGEND = [
  { label: 'Submitted', color: '#475569' },
  { label: 'Under Review', color: '#d97706' },
  { label: 'Assigned', color: '#0d9488' },
  { label: 'In Progress', color: '#0284c7' },
  { label: 'Resolved', color: '#059669' },
  { label: 'Rejected', color: '#dc2626' },
] as const;

const PRIORITY_LEGEND = [
  { label: 'Critical (75–100)', color: '#dc2626' },
  { label: 'High (50–74)', color: '#d97706' },
  { label: 'Medium (25–49)', color: '#0d9488' },
  { label: 'Low (0–24)', color: '#475569' },
] as const;

export default function LeafletMap(props: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const accCircleRef = useRef<L.Circle | null>(null);
  const didInitialFitRef = useRef(false);
  const [searchArea, setSearchArea] = useState('');

  const cityAreas = VIZAG_AREAS.filter((a) => a.zone === 'city');
  const outerAreas = VIZAG_AREAS.filter((a) => a.zone === 'outer');

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      props.mode === 'picker'
        ? [props.lat, props.lng]
        : props.center || VIZAG_DEFAULT_CENTER;
    const initialZoom = props.mode === 'picker' ? 15 : props.zoom || VIZAG_DEFAULT_ZOOM;

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      scrollWheelZoom: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;
    layerRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      markerRef.current = null;
      accCircleRef.current = null;
      didInitialFitRef.current = false;
    };
  }, []);

  // Sync external selectedArea fly-to on hotspots map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || props.mode !== 'hotspots') return;
    if (props.selectedArea) {
      const area = findVizagArea(props.selectedArea);
      if (area) {
        map.flyTo([area.lat, area.lng], area.zone === 'outer' ? 13 : 14, { duration: 0.6 });
        setSearchArea(area.name);
      }
    } else if (props.selectedArea === '') {
      setSearchArea('');
      map.flyTo(VIZAG_DEFAULT_CENTER, VIZAG_DEFAULT_ZOOM, { duration: 0.5 });
    }
  }, [props.mode, props.mode === 'hotspots' ? props.selectedArea : undefined]);

  // Picker mode updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map || props.mode !== 'picker') return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      props.onChange(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    };
    map.off('click');
    map.on('click', handleClick);

    const pos: [number, number] = [props.lat, props.lng];
    if (!markerRef.current) {
      markerRef.current = L.circleMarker(pos, {
        radius: 9,
        color: '#0f172a',
        weight: 2.5,
        fillColor: '#0d9488',
        fillOpacity: 0.95,
      }).addTo(map);
    } else {
      markerRef.current.setLatLng(pos);
    }

    if (props.accuracyMeters && props.accuracyMeters > 0) {
      if (!accCircleRef.current) {
        accCircleRef.current = L.circle(pos, {
          radius: Math.min(props.accuracyMeters, 400),
          color: '#0d9488',
          weight: 1,
          fillColor: '#14b8a6',
          fillOpacity: 0.14,
        }).addTo(map);
      } else {
        accCircleRef.current.setLatLng(pos);
        accCircleRef.current.setRadius(Math.min(props.accuracyMeters, 400));
      }
    }

    map.setView(pos, map.getZoom(), { animate: true });

    return () => {
      map.off('click', handleClick);
    };
  }, [
    props.mode,
    props.mode === 'picker' ? props.lat : 0,
    props.mode === 'picker' ? props.lng : 0,
    props.mode === 'picker' ? props.accuracyMeters : 0,
  ]);

  // Hotspot map mode updates (markers colored by complaint status or priority)
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || props.mode !== 'hotspots') return;

    const colorMode = props.colorBy || 'status';
    const resolveColor = (inc: IncidentSummary) =>
      colorMode === 'priority' ? getPriorityColor(inc.priority_level) : getStatusColor(inc.status);

    layer.clearLayers();

    if (props.showHeatmap) {
      for (const inc of props.incidents) {
        const weight = Math.min(1, 0.18 + inc.total_complaints * 0.08);
        const radiusMeters = 220 + Math.min(inc.total_complaints * 55, 500);
        L.circle([inc.latitude, inc.longitude], {
          radius: radiusMeters,
          stroke: false,
          fillColor: resolveColor(inc),
          fillOpacity: weight * 0.2,
        }).addTo(layer);
      }
    }

    for (const inc of props.incidents) {
      const color = resolveColor(inc);
      const areaMeta = findVizagArea(inc.locality);
      const radius = Math.min(18, Math.max(6, 6 + Math.sqrt(inc.total_complaints || 1) * 2.2));
      const marker = L.circleMarker([inc.latitude, inc.longitude], {
        radius,
        color: inc.safety_flag === 1 ? '#0f172a' : '#ffffff',
        weight: inc.safety_flag === 1 ? 2.5 : 2,
        fillColor: color,
        fillOpacity: 0.92,
      });

      marker.bindTooltip(
        `${inc.title} — ${inc.total_complaints} report${inc.total_complaints === 1 ? '' : 's'} (${inc.priority_level} ${inc.priority_score})`,
        { direction: 'top', opacity: 0.95 }
      );

      const popupDiv = document.createElement('div');
      popupDiv.className = 'text-xs leading-relaxed min-w-[230px]';

      if (inc.image_url) {
        const img = document.createElement('img');
        img.src = inc.image_url;
        img.alt = inc.title;
        img.className = 'w-full h-24 object-cover rounded mb-2';
        img.referrerPolicy = 'no-referrer';
        popupDiv.appendChild(img);
      }

      const idEl = document.createElement('div');
      idEl.className = 'font-mono text-[10px] text-slate-500';
      idEl.textContent = `${inc.id}${inc.safety_flag === 1 ? ' · SAFETY HAZARD' : ''}`;
      popupDiv.appendChild(idEl);

      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold text-slate-900 mb-0.5';
      titleEl.textContent = inc.title;
      popupDiv.appendChild(titleEl);

      const metaEl = document.createElement('div');
      metaEl.className = 'text-slate-600 mb-1';
      metaEl.textContent = `${inc.category} · ${inc.locality}${areaMeta?.zone === 'outer' ? ' (Outer Area)' : ''}`;
      popupDiv.appendChild(metaEl);

      const statsEl = document.createElement('div');
      statsEl.className = 'text-slate-800 font-medium tabular-nums mb-1';
      statsEl.textContent = `Status: ${inc.status} · Priority: ${inc.priority_level} (${inc.priority_score}/100)`;
      popupDiv.appendChild(statsEl);

      const countEl = document.createElement('div');
      countEl.className = 'text-slate-600 tabular-nums';
      const recentTxt = inc.reports_last_24h ? ` · ${inc.reports_last_24h} in 24h` : '';
      countEl.textContent = `${inc.total_complaints} report(s) · ${inc.unique_reporters} unique${recentTxt}`;
      popupDiv.appendChild(countEl);

      const deptEl = document.createElement('div');
      deptEl.className = 'text-slate-500 mt-0.5';
      deptEl.textContent = `Dept: ${inc.department_name || 'Unassigned'}`;
      popupDiv.appendChild(deptEl);

      if (props.onSelectIncident) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mt-2 text-xs font-semibold text-teal-700 hover:underline cursor-pointer';
        btn.textContent = 'Manage incident & reports →';
        btn.onclick = () => props.onSelectIncident?.(inc);
        popupDiv.appendChild(btn);
      }

      marker.bindPopup(popupDiv);
      marker.addTo(layer);
    }

    if (!didInitialFitRef.current && props.incidents.length > 0 && !props.center) {
      didInitialFitRef.current = true;
    }
  }, [
    props.mode,
    props.mode === 'hotspots' ? props.incidents : null,
    props.mode === 'hotspots' ? props.showHeatmap : false,
    props.mode === 'hotspots' ? props.colorBy : 'status',
  ]);

  const handleAreaJump = (areaName: string) => {
    setSearchArea(areaName);
    const map = mapRef.current;
    if (!areaName) {
      map?.flyTo(VIZAG_DEFAULT_CENTER, VIZAG_DEFAULT_ZOOM, { duration: 0.5 });
      if (props.mode === 'hotspots') props.onAreaSelect?.('');
      return;
    }
    const found = findVizagArea(areaName);
    if (!found || !map) return;
    if (props.mode === 'picker') {
      props.onChange(found.lat, found.lng);
      map.flyTo([found.lat, found.lng], 15, { duration: 0.6 });
    } else {
      map.flyTo([found.lat, found.lng], found.zone === 'outer' ? 13 : 14, { duration: 0.6 });
      props.onAreaSelect?.(found.name);
    }
  };

  return (
    <div className="space-y-2.5">
      {props.showAreaSearch && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={searchArea}
            onChange={(e) => handleAreaJump(e.target.value)}
            aria-label="Jump to Visakhapatnam area"
            className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-teal-600"
          >
            <option value="">All Visakhapatnam (Center: 17.6868, 83.2185)</option>
            <optgroup label="Main City Areas">
              {cityAreas.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Nearby Outer Areas (Outside Main City)">
              {outerAreas.map((a) => (
                <option key={a.name} value={a.name}>
                  {a.name} (Outer)
                </option>
              ))}
            </optgroup>
          </select>
          {searchArea && (
            <button
              type="button"
              onClick={() => handleAreaJump('')}
              className="px-2.5 py-1.5 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Reset View
            </button>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        className={`w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100 ${props.heightClass || 'h-[360px]'}`}
      />

      {props.mode === 'hotspots' && props.showLegend && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
          {(props.colorBy === 'priority' ? PRIORITY_LEGEND : STATUS_LEGEND).map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: item.color }}
              />
              <span>{item.label}</span>
            </span>
          ))}
          <span className="text-slate-400">· Marker size scales with report count · Dark outline = safety hazard</span>
        </div>
      )}
    </div>
  );
}
