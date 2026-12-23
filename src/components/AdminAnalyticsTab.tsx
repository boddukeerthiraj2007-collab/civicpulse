import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../lib/api';
import { CATEGORIES, LOCALITIES } from '../types';

interface AnalyticsPayload {
  by_locality: Array<{ locality: string; complaints: number; incidents: number }>;
  by_category: Array<{ category: string; complaints: number; incidents: number }>;
  open_vs_resolved: Array<{ locality: string; open: number; resolved: number }>;
  over_time: Array<{ date: string; complaints: number; incidents: number }>;
  by_status: Array<{ status: string; count: number }>;
  department_workload: Array<{ department: string; open: number; resolved: number }>;
  priority_distribution: Array<{ level: string; count: number }>;
}

const CHART_COLORS = ['#0f172a', '#0d9488', '#d97706', '#dc2626', '#475569', '#14b8a6', '#64748b'];

interface AdminAnalyticsTabProps {
  onFilterComplaints: (filters: { locality?: string; category?: string; status?: string; priority?: string }) => void;
}

export default function AdminAnalyticsTab({ onFilterComplaints }: AdminAnalyticsTabProps) {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [locality, setLocality] = useState('');
  const [category, setCategory] = useState('');
  const [days, setDays] = useState('0');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (locality) qs.set('locality', locality);
        if (category) qs.set('category', category);
        if (days !== '0') qs.set('days', days);
        const res = await apiFetch<AnalyticsPayload>(`/api/admin/analytics?${qs.toString()}`);
        setData(res);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [locality, category, days]);

  if (loading && !data) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="h-72 bg-white border border-slate-200 rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={locality}
          onChange={(e) => setLocality(e.target.value)}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
        >
          <option value="">All Localities</option>
          {LOCALITIES.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
        >
          <option value="">All Categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
        >
          <option value="0">All time (30 days seed)</option>
          <option value="7">Last 7 days</option>
          <option value="14">Last 14 days</option>
        </select>
        <span className="text-xs text-slate-500 ml-auto">
          Click any bar or chart segment to filter the complaints table
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Complaints vs Unique Incidents by Locality */}
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Complaints vs Unique Incidents by Locality</h3>
          <p className="text-xs text-slate-500 mb-4">Raw complaint volume compared to deduplicated incidents</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.by_locality}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="locality" tick={{ fontSize: 10 }} interval={0} angle={-22} textAnchor="end" height={52} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  dataKey="complaints"
                  name="Complaints"
                  fill="#0f172a"
                  radius={[4, 4, 0, 0]}
                  cursor="pointer"
                  onClick={(d) => {
                    const loc = (d?.payload as { locality?: string } | undefined)?.locality;
                    if (loc) onFilterComplaints({ locality: loc });
                  }}
                />
                <Bar
                  dataKey="incidents"
                  name="Unique Incidents"
                  fill="#0d9488"
                  radius={[4, 4, 0, 0]}
                  cursor="pointer"
                  onClick={(d) => {
                    const loc = (d?.payload as { locality?: string } | undefined)?.locality;
                    if (loc) onFilterComplaints({ locality: loc });
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. Complaints by Category */}
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Complaints by Category</h3>
          <p className="text-xs text-slate-500 mb-4">Live category distribution from database records</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.by_category} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="category" tick={{ fontSize: 10 }} width={120} />
                <Tooltip />
                <Bar
                  dataKey="complaints"
                  name="Complaints"
                  fill="#0d9488"
                  radius={[0, 4, 4, 0]}
                  cursor="pointer"
                  onClick={(d) => {
                    const cat = (d?.payload as { category?: string } | undefined)?.category;
                    if (cat) onFilterComplaints({ category: cat });
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3. Open vs Resolved Stacked by Locality */}
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Open vs Resolved Incidents by Locality</h3>
          <p className="text-xs text-slate-500 mb-4">Stacked municipal resolution backlog per zone</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.open_vs_resolved}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="locality" tick={{ fontSize: 10 }} interval={0} angle={-22} textAnchor="end" height={52} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="open" stackId="a" name="Open" fill="#d97706" />
                <Bar dataKey="resolved" stackId="a" name="Resolved" fill="#0d9488" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. Complaints Over Time */}
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Complaints Over Time</h3>
          <p className="text-xs text-slate-500 mb-4">Daily intake vs unique incident formation</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.over_time}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="complaints" name="Complaints" stroke="#0f172a" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="incidents" name="Unique Incidents" stroke="#0d9488" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 5. Incident Status Distribution Donut */}
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Incident Status Distribution</h3>
          <p className="text-xs text-slate-500 mb-4">Lifecycle stage breakdown across unique incidents</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.by_status}
                  dataKey="count"
                  nameKey="status"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={86}
                  paddingAngle={2}
                  cursor="pointer"
                  onClick={(d) => {
                    const st = (d?.payload as { status?: string } | undefined)?.status;
                    if (st) onFilterComplaints({ status: st });
                  }}
                >
                  {data.by_status.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 6. Department Workload */}
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Department Workload</h3>
          <p className="text-xs text-slate-500 mb-4">Active open vs closed incidents per department</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.department_workload} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="department" tick={{ fontSize: 10 }} width={130} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="open" name="Open" stackId="d" fill="#0f172a" />
                <Bar dataKey="resolved" name="Resolved" stackId="d" fill="#0d9488" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 7. Priority Distribution */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 lg:col-span-2">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">Priority Level Distribution</h3>
          <p className="text-xs text-slate-500 mb-4">Transparent 0–100 priority scoring tiers with capped reporter count</p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.priority_distribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="level" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar
                  dataKey="count"
                  name="Incidents"
                  radius={[4, 4, 0, 0]}
                  cursor="pointer"
                  onClick={(d) => {
                    const lvl = (d?.payload as { level?: string } | undefined)?.level;
                    if (lvl) onFilterComplaints({ priority: lvl });
                  }}
                >
                  {data.priority_distribution.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={
                        entry.level === 'Critical'
                          ? '#dc2626'
                          : entry.level === 'High'
                            ? '#d97706'
                            : entry.level === 'Medium'
                              ? '#0d9488'
                              : '#64748b'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
