import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RotateCcw } from 'lucide-react';
import { apiFetch, isSessionExpiredError } from '../lib/api';
import { ADMIN_MANUAL_STATUSES, CATEGORIES, type AreaStatItem, type ComplaintItem, type IncidentSummary } from '../types';

interface AreaComplaintsChartProps {
  selectedArea: string;
  onSelectArea: (area: string) => void;
  refreshSignal?: number;
  categoryFilter: string;
  onCategoryChange: (cat: string) => void;
  statusFilter: string;
  onStatusChange: (status: string) => void;
  priorityFilter?: string;
  onPriorityChange?: (priority: string) => void;
  fromDate: string;
  onFromDateChange: (val: string) => void;
  toDate: string;
  onToDateChange: (val: string) => void;
  sourceComplaints?: ComplaintItem[];
  sourceIncidents?: IncidentSummary[];
  useSupabaseSource?: boolean;
}

const OUTER_ZONES = new Set([
  'Bheemunipatnam',
  'Anakapalle',
  'Tagarapuvalasa',
  'Pendurthi',
  'Sabbavaram',
  'Parawada',
]);

export default function AreaComplaintsChart({
  selectedArea,
  onSelectArea,
  refreshSignal = 0,
  categoryFilter,
  onCategoryChange,
  statusFilter,
  onStatusChange,
  priorityFilter,
  onPriorityChange,
  fromDate,
  onFromDateChange,
  toDate,
  onToDateChange,
  sourceComplaints,
  sourceIncidents,
  useSupabaseSource = false,
}: AreaComplaintsChartProps) {
  const [items, setItems] = useState<AreaStatItem[]>([]);
  const [totalComplaints, setTotalComplaints] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoneFilter, setZoneFilter] = useState<'all' | 'city' | 'outer'>('all');
  const [metric, setMetric] = useState<'complaints' | 'incidents'>('complaints');
  const [localPriority, setLocalPriority] = useState('');

  const activePriority = priorityFilter ?? localPriority;
  const setPriority = onPriorityChange ?? setLocalPriority;

  const load = useCallback(async () => {
    setError(null);
    if (useSupabaseSource) {
      const incList = sourceIncidents || [];
      const cmpList = sourceComplaints || [];
      const incById = new Map(incList.map((i) => [i.id, i]));
      const fromMs = fromDate ? new Date(fromDate).getTime() : null;
      const toMs = toDate ? new Date(toDate + 'T23:59:59.999Z').getTime() : null;

      const byArea = new Map<
        string,
        { complaints: number; incidentIds: Set<string>; open: number; resolved: number; latSum: number; lngSum: number; coordCount: number }
      >();
      let matchedTotal = 0;

      for (const c of cmpList) {
        const inc = c.incident_id ? incById.get(c.incident_id) : undefined;
        const effectiveStatus = inc?.status || c.incident_status || 'Submitted';
        const effectivePriority = inc?.priority_level || c.priority_level || 'Medium';
        if (categoryFilter && c.category !== categoryFilter) continue;
        if (statusFilter && effectiveStatus !== statusFilter) continue;
        if (activePriority && effectivePriority !== activePriority) continue;
        if (fromMs !== null && new Date(c.submitted_at).getTime() < fromMs) continue;
        if (toMs !== null && new Date(c.submitted_at).getTime() > toMs) continue;

        const area = c.locality || 'Other';
        if (!byArea.has(area)) {
          byArea.set(area, { complaints: 0, incidentIds: new Set(), open: 0, resolved: 0, latSum: 0, lngSum: 0, coordCount: 0 });
        }
        const bucket = byArea.get(area)!;
        bucket.complaints += 1;
        if (c.incident_id) bucket.incidentIds.add(c.incident_id);
        if (['Resolved', 'Closed'].includes(effectiveStatus)) bucket.resolved += 1;
        else bucket.open += 1;
        if (Number.isFinite(c.latitude) && Number.isFinite(c.longitude)) {
          bucket.latSum += c.latitude;
          bucket.lngSum += c.longitude;
          bucket.coordCount += 1;
        }
        matchedTotal += 1;
      }

      const computed: AreaStatItem[] = Array.from(byArea.entries()).map(([area, data]) => {
        const isOuter = OUTER_ZONES.has(area);
        return {
          area,
          complaints: data.complaints,
          incidents: data.incidentIds.size,
          open: data.open,
          resolved: data.resolved,
          zone: isOuter ? 'outer' : 'city',
          zone_label: isOuter ? 'Outer Corridor' : 'GVMC City',
          lat: data.coordCount > 0 ? data.latSum / data.coordCount : 17.6868,
          lng: data.coordCount > 0 ? data.lngSum / data.coordCount : 83.2185,
        };
      });
      setItems(computed);
      setTotalComplaints(matchedTotal);
      setLoading(false);
      return;
    }

    try {
      const qs = new URLSearchParams();
      if (categoryFilter) qs.set('category', categoryFilter);
      if (statusFilter) qs.set('status', statusFilter);
      if (activePriority) qs.set('priority', activePriority);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      const res = await apiFetch<{ items: AreaStatItem[]; total_complaints: number }>(
        `/api/admin/area-stats?${qs.toString()}`
      );
      setItems(res.items);
      setTotalComplaints(res.total_complaints);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        setError(err instanceof Error ? err.message : 'Unable to load area statistics.');
      }
    } finally {
      setLoading(false);
    }
  }, [useSupabaseSource, sourceComplaints, sourceIncidents, categoryFilter, statusFilter, activePriority, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load, refreshSignal]);

  const visibleItems = items
    .filter((it) => zoneFilter === 'all' || it.zone === zoneFilter)
    .slice()
    .sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0));

  const totalUniqueIncidents = visibleItems.reduce((sum, it) => sum + (it.incidents || 0), 0);
  const chartMinWidth = Math.max(640, visibleItems.length * 44);

  const hasFilters = Boolean(
    categoryFilter || statusFilter || activePriority || fromDate || toDate || selectedArea || zoneFilter !== 'all'
  );

  return (
    <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              Visakhapatnam Area-wise {metric === 'complaints' ? 'Citizen Reports' : 'Unique Incidents'}
            </h2>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setMetric('complaints')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                  metric === 'complaints' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Total Reports
              </button>
              <button
                type="button"
                onClick={() => setMetric('incidents')}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                  metric === 'incidents' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Unique Incidents
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-1 tabular-nums">
            Live database counts sorted highest to lowest ·{' '}
            {metric === 'complaints'
              ? `${totalComplaints} citizen reports`
              : `${totalUniqueIncidents} unique incidents`}{' '}
            across {visibleItems.length} areas · Click a bar to filter
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={activePriority}
            onChange={(e) => setPriority(e.target.value)}
            aria-label="Filter area chart by priority"
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="">All Priorities</option>
            {(['Critical', 'High', 'Medium', 'Low'] as const).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => onCategoryChange(e.target.value)}
            aria-label="Filter area chart by category"
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => onStatusChange(e.target.value)}
            aria-label="Filter area chart by status"
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="">All Statuses</option>
            {ADMIN_MANUAL_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <select
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value as 'all' | 'city' | 'outer')}
            aria-label="Filter area chart by city zone"
            className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="all">City & Outer Areas</option>
            <option value="city">Main City Only</option>
            <option value="outer">Nearby Outer Areas</option>
          </select>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => onFromDateChange(e.target.value)}
            aria-label="From date"
            className="px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => onToDateChange(e.target.value)}
            aria-label="To date"
            className="px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
          />

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                onCategoryChange('');
                onStatusChange('');
                setPriority('');
                onFromDateChange('');
                onToDateChange('');
                setZoneFilter('all');
                onSelectArea('');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Zone color key + active selection */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-teal-600" />
            <span>Main City</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-500" />
            <span>Nearby Outer Area</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-900" />
            <span>Selected Area</span>
          </span>
        </div>
        {selectedArea && (
          <button
            type="button"
            onClick={() => onSelectArea('')}
            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            Showing area: {selectedArea} (Clear filter)
          </button>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div className="h-[300px] bg-slate-100 rounded-lg animate-pulse" />
      ) : error ? (
        <div className="h-[220px] flex items-center justify-center rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 px-4">
          {error}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="h-[220px] flex items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-500">
          No complaints match the selected filters.
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div style={{ minWidth: `${chartMinWidth}px`, height: 320 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={visibleItems}
                margin={{ top: 10, right: 16, left: 0, bottom: 72 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="area"
                  tick={{ fontSize: 10, fill: '#334155' }}
                  interval={0}
                  angle={-38}
                  textAnchor="end"
                  height={76}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#475569' }}
                  width={40}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = payload[0]?.payload as AreaStatItem | undefined;
                    if (!row) return null;
                    return (
                      <div className="bg-slate-900 text-white rounded-lg px-3 py-2 text-xs shadow-lg space-y-0.5">
                        <div className="font-semibold">
                          {row.area} · <span className="text-slate-300 font-normal">{row.zone_label}</span>
                        </div>
                        <div className="tabular-nums">
                          Total Reports: <strong className="text-teal-300">{row.complaints}</strong>
                        </div>
                        <div className="tabular-nums">
                          Unique Incidents: <strong className="text-sky-300">{row.incidents}</strong>
                        </div>
                        <div className="text-slate-300 tabular-nums">
                          {row.open} open · {row.resolved} resolved
                        </div>
                        <div className="text-[10px] text-slate-400 pt-0.5">Click bar to filter incidents & reports</div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey={metric}
                  name={metric === 'complaints' ? 'Total Reports' : 'Unique Incidents'}
                  radius={[4, 4, 0, 0]}
                  cursor="pointer"
                  onClick={(d) => {
                    const area = (d?.payload as AreaStatItem | undefined)?.area;
                    if (!area) return;
                    onSelectArea(selectedArea === area ? '' : area);
                  }}
                >
                  {visibleItems.map((entry) => {
                    const isSelected = selectedArea === entry.area;
                    const fill = isSelected
                      ? '#0f172a'
                      : entry.zone === 'outer'
                      ? '#64748b'
                      : '#0d9488';
                    return <Cell key={entry.area} fill={fill} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </section>
  );
}
