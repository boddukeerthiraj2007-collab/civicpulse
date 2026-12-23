import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Building2,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  ListChecks,
  ListFilter,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  Sliders,
  Sparkles,
  TriangleAlert,
  Users,
  CheckCircle2,
  ExternalLink,
} from 'lucide-react';
import { findVizagArea } from '../../shared/visakhapatnam';
import { apiFetch, isSessionExpiredError } from '../lib/api';
import { useSupabase } from '../lib/SupabaseContext';
import {
  adminSavePriorityConfig,
  adminUpdateComplaintAndIncident,
  subscribeAdminComplaints,
  subscribeIncidents,
} from '../lib/supabaseService';
import { useLiveUpdates } from '../lib/liveUpdates';
import {
  ADMIN_MANUAL_STATUSES,
  CATEGORIES,
  LOCALITIES,
  STATUSES,
  formatRelativeAge,
  formatShortDate,
  getDefaultProgressForStatus,
  getPriorityTextClass,
  getStatusTextClass,
  type AdminKPIs,
  type ComplaintItem,
  type Department,
  type IncidentRecommendation,
  type IncidentSummary,
  type PriorityConfig,
  type User,
} from '../types';
import AdminAnalyticsTab from './AdminAnalyticsTab';
import AdminIncidentDrawer from './AdminIncidentDrawer';
import { ImageQueueTab } from './AdminLabs';
import AdminWorkProgressTab from './AdminWorkProgressTab';
import AreaComplaintsChart from './AreaComplaintsChart';
import ComplaintImage from './ComplaintImage';
import LeafletMap from './LeafletMap';

type AdminTab =
  | 'dashboard'
  | 'complaints'
  | 'clusters'
  | 'priority'
  | 'work-tracking'
  | 'departments'
  | 'map'
  | 'analytics'
  | 'images';

interface AdminDashboardProps {
  pathname: string;
  user: User;
  onNavigate: (to: string, replace?: boolean) => void;
  onSignOut: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onOpenCitizenDemo: () => void;
}

interface WorkTrackingItem {
  id: string;
  title: string;
  category: string;
  street: string;
  locality: string;
  status: string;
  priority_score: number;
  priority_level: string;
  assigned_department_code?: string | null;
  assigned_staff?: string | null;
  target_date?: string | null;
  total_complaints: number;
  unique_reporters: number;
  latest_public_update?: string | null;
  updated_at: string;
  department_name?: string | null;
}

interface PriorityQueueItem {
  id: string;
  title: string;
  category: string;
  street: string;
  locality: string;
  status: string;
  priority_score: number;
  priority_level: string;
  safety_flag?: number;
  is_recurring?: number;
  reports_last_24h?: number;
  reports_last_7d?: number;
  priority_breakdown?: {
    explanation?: string[];
    components?: Record<string, number>;
  };
  assigned_department_code?: string | null;
  assigned_staff?: string | null;
  target_date?: string | null;
  total_complaints: number;
  unique_reporters: number;
  community_confirmations: number;
  flagged_for_review: number;
  first_reported_at: string;
  department_name?: string | null;
}

const DEFAULT_CONFIG_STATE: PriorityConfig = {
  weights: {
    unique_reporters: 35,
    recent_frequency: 15,
    severity_safety: 30,
    time_unresolved: 10,
    recurrence: 10,
  },
  thresholds: {
    medium_min: 25,
    high_min: 50,
    critical_min: 75,
  },
  reporter_cap: 12,
};

const ADMIN_ROUTE_MAP: Record<AdminTab, string> = {
  dashboard: '/admin/dashboard',
  complaints: '/admin/complaints',
  clusters: '/admin/clusters',
  priority: '/admin/priority',
  'work-tracking': '/admin/work-tracking',
  departments: '/admin/departments',
  map: '/admin/map',
  analytics: '/admin/analytics',
  images: '/admin/images',
};

const REMOVED_ADMIN_ROUTES = new Set([
  '/admin/matching-lab',
  '/admin/evaluation',
  '/admin/dataset',
]);

function pathToAdminTab(pathname: string): AdminTab {
  const entries = Object.entries(ADMIN_ROUTE_MAP) as Array<[AdminTab, string]>;
  const found = entries.find(([, route]) => pathname === route);
  return found ? found[0] : 'dashboard';
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminDashboard({
  pathname,
  user,
  onNavigate,
  onSignOut,
  onNotify,
  onOpenCitizenDemo,
}: AdminDashboardProps) {
  const { supabaseUser, isSupabaseAdmin, isConfigured: isSupabaseConfigured } = useSupabase();
  const useSupabaseAdminMode = Boolean(isSupabaseConfigured && supabaseUser && isSupabaseAdmin);
  const tab = pathToAdminTab(pathname);
  const setTab = (next: AdminTab) => onNavigate(ADMIN_ROUTE_MAP[next]);

  // Redirect removed admin-only lab URLs cleanly back to the main dashboard
  useEffect(() => {
    if (REMOVED_ADMIN_ROUTES.has(pathname)) {
      onNavigate('/admin/dashboard', true);
    }
  }, [pathname, onNavigate]);

  const [sbIncidents, setSbIncidents] = useState<IncidentSummary[]>([]);
  const [sbComplaints, setSbComplaints] = useState<ComplaintItem[]>([]);
  const [sbError, setSbError] = useState<string | null>(null);
  const [sbRetryTick, setSbRetryTick] = useState(0);

  const [kpis, setKpis] = useState<AdminKPIs | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Dashboard shared filter state (links Bar Graph + Master Incidents + Recent Complaints + Vizag Map)
  const [dashArea, setDashArea] = useState('');
  const [dashCategory, setDashCategory] = useState('');
  const [dashStatus, setDashStatus] = useState('');
  const [dashPriority, setDashPriority] = useState('');
  const [dashDept, setDashDept] = useState('');
  const [dashFromDate, setDashFromDate] = useState('');
  const [dashToDate, setDashToDate] = useState('');
  const [dashSearch, setDashSearch] = useState('');
  const [tableView, setTableView] = useState<'grouped' | 'recent'>('grouped');
  const [groupedSort, setGroupedSort] = useState<'priority' | 'reports' | 'unique' | 'age' | 'latest'>('priority');
  const [mapColorBy, setMapColorBy] = useState<'priority' | 'status'>('priority');

  const [recommendations, setRecommendations] = useState<IncidentRecommendation[]>([]);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [groupedIncidents, setGroupedIncidents] = useState<IncidentSummary[]>([]);
  const [loadingGrouped, setLoadingGrouped] = useState(false);
  const [recentComplaints, setRecentComplaints] = useState<ComplaintItem[]>([]);
  const [dashMapIncidents, setDashMapIncidents] = useState<IncidentSummary[]>([]);
  const [loadingRecent, setLoadingRecent] = useState(false);

  // Configurable Priority Scoring Rules state
  const [showPrioritySettings, setShowPrioritySettings] = useState(false);
  const [priorityConfig, setPriorityConfig] = useState<PriorityConfig>(DEFAULT_CONFIG_STATE);
  const [savingConfig, setSavingConfig] = useState(false);

  // Inline status dropdown state per complaint row
  const [rowStatusDraft, setRowStatusDraft] = useState<Record<string, string>>({});
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  // Section 5: Selected complaint manual status management panel
  const [managedComplaint, setManagedComplaint] = useState<ComplaintItem | null>(null);
  const [panelStatus, setPanelStatus] = useState('Submitted');
  const [panelDept, setPanelDept] = useState('ROADS');
  const [panelPriority, setPanelPriority] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('Medium');
  const [panelProgressNote, setPanelProgressNote] = useState('');
  const [panelResolutionNotes, setPanelResolutionNotes] = useState('');
  const [savingPanel, setSavingPanel] = useState(false);

  // All Complaints Table State
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [totalComplaints, setTotalComplaints] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [filterLoc, setFilterLoc] = useState('');
  const [filterStreet, setFilterStreet] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterDup, setFilterDup] = useState('');
  const [filterImg, setFilterImg] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [loadingTable, setLoadingTable] = useState(false);

  // Operational Views State
  const [clusters, setClusters] = useState<IncidentSummary[]>([]);
  const [priorityQueue, setPriorityQueue] = useState<PriorityQueueItem[]>([]);
  const [workItems, setWorkItems] = useState<WorkTrackingItem[]>([]);
  const [deptAssignFilter, setDeptAssignFilter] = useState<string>('');
  const [inlineAssignDept, setInlineAssignDept] = useState<Record<string, string>>({});

  // Full Hotspot Map State
  const [mapIncidents, setMapIncidents] = useState<IncidentSummary[]>([]);
  const [mapCat, setMapCat] = useState('');
  const [mapPriority, setMapPriority] = useState('');
  const [mapStatus, setMapStatus] = useState('');
  const [mapArea, setMapArea] = useState('');
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [preciseCoords, setPreciseCoords] = useState(true);

  const selectComplaintForPanel = useCallback((c: ComplaintItem) => {
    setManagedComplaint(c);
    setPanelStatus(c.incident_status || 'Submitted');
    setPanelDept(c.assigned_department_code || 'ROADS');
    const p = c.priority_level;
    setPanelPriority(p === 'Critical' || p === 'High' || p === 'Low' ? p : 'Medium');
    setPanelProgressNote('');
    setPanelResolutionNotes(c.resolution_notes || '');
  }, []);

  const loadKpisAndMeta = useCallback(async () => {
    try {
      if (useSupabaseAdminMode) {
        const deptData = await apiFetch<Department[]>('/api/departments');
        setDepartments(deptData);
        return;
      }
      const [kpiData, deptData] = await Promise.all([
        apiFetch<AdminKPIs>('/api/admin/kpis'),
        apiFetch<Department[]>('/api/departments'),
      ]);
      setKpis(kpiData);
      setDepartments(deptData);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load dashboard metrics', 'error');
      }
    }
  }, [useSupabaseAdminMode, onNotify]);

  const loadRecommendations = useCallback(async (forceRefresh = false) => {
    setLoadingRecs(true);
    try {
      if (supabaseUser && isSupabaseAdmin && sbIncidents.length > 0 && forceRefresh) {
        const topOpen = sbIncidents
          .filter((i) => !['Resolved', 'Closed', 'Rejected'].includes(i.status))
          .sort((a, b) => b.priority_score - a.priority_score)
          .slice(0, 6)
          .map((i) => ({
            id: i.id,
            title: i.title,
            category: i.category,
            locality: i.locality,
            street: i.street,
            landmark: i.landmark ?? null,
            total_complaints: i.total_complaints,
            unique_reporters: i.unique_reporters,
            reports_last_24h: i.reports_last_24h ?? 0,
            reports_last_7d: i.reports_last_7d ?? 0,
            priority_score: i.priority_score,
            priority_level: i.priority_level,
            safety_flag: Boolean(i.safety_flag),
            is_recurring: Boolean(i.is_recurring),
            status: i.status,
            first_reported_at: i.first_reported_at,
            recommended_department_code: i.assigned_department_code || undefined,
          }));
        const res = await apiFetch<{ items: IncidentRecommendation[] }>('/api/ai/recommendations', {
          method: 'POST',
          body: JSON.stringify({ incidents: topOpen }),
        });
        setRecommendations(res.items || []);
        onNotify('AI recommendations refreshed from live Supabase incidents.', 'success');
        return;
      }

      const res = forceRefresh
        ? await apiFetch<{ items: IncidentRecommendation[] }>('/api/admin/recommendations/refresh', {
            method: 'POST',
            body: JSON.stringify({ limit: 6 }),
          })
        : await apiFetch<{ items: IncidentRecommendation[] }>('/api/admin/recommendations?limit=6');
      setRecommendations(res.items || []);
      if (forceRefresh) {
        onNotify('AI recommendations refreshed from live unresolved incidents.', 'success');
      }
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Unable to load recommendations', 'error');
      }
    } finally {
      setLoadingRecs(false);
    }
  }, [supabaseUser, isSupabaseAdmin, sbIncidents, onNotify]);

  const loadDashboardData = useCallback(async () => {
    if (useSupabaseAdminMode) return;
    setLoadingRecent(true);
    setLoadingGrouped(true);
    try {
      const gQs = new URLSearchParams({ limit: '50', sort: groupedSort });
      if (dashArea) gQs.set('locality', dashArea);
      if (dashCategory) gQs.set('category', dashCategory);
      if (dashStatus) gQs.set('status', dashStatus);
      if (dashPriority) gQs.set('priority', dashPriority);
      if (dashDept) gQs.set('department', dashDept);
      if (dashSearch.trim()) gQs.set('search', dashSearch.trim());

      const cQs = new URLSearchParams({ limit: '25' });
      if (dashArea) cQs.set('locality', dashArea);
      if (dashCategory) cQs.set('category', dashCategory);
      if (dashStatus) cQs.set('status', dashStatus);
      if (dashFromDate) cQs.set('from', dashFromDate);
      if (dashToDate) cQs.set('to', dashToDate);
      if (dashSearch.trim()) cQs.set('search', dashSearch.trim());

      const mQs = new URLSearchParams({ precise: 'true' });
      if (dashArea) mQs.set('locality', dashArea);
      if (dashCategory) mQs.set('category', dashCategory);
      if (dashStatus) mQs.set('status', dashStatus);
      if (dashPriority) mQs.set('priority', dashPriority);
      if (dashFromDate) mQs.set('from', dashFromDate);
      if (dashToDate) mQs.set('to', dashToDate);

      const [groupedRes, recentRes, mapRes] = await Promise.all([
        apiFetch<IncidentSummary[]>(`/api/admin/incidents?${gQs.toString()}`),
        apiFetch<{ items: ComplaintItem[] }>(`/api/admin/recent-complaints?${cQs.toString()}`),
        apiFetch<IncidentSummary[]>(`/api/admin/map-incidents?${mQs.toString()}`),
      ]);
      setGroupedIncidents(groupedRes);
      setRecentComplaints(recentRes.items);
      setDashMapIncidents(mapRes);

      // Keep selected complaint in panel synchronized with latest DB data
      setManagedComplaint((prev) => {
        if (!prev) return recentRes.items[0] || null;
        const fresh = recentRes.items.find((x) => x.id === prev.id);
        if (fresh) return fresh;
        return prev;
      });
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load dashboard data', 'error');
      }
    } finally {
      setLoadingRecent(false);
      setLoadingGrouped(false);
    }
  }, [useSupabaseAdminMode, dashArea, dashCategory, dashStatus, dashPriority, dashDept, dashFromDate, dashToDate, dashSearch, groupedSort, onNotify]);

  const loadComplaints = useCallback(async () => {
    if (useSupabaseAdminMode) return;
    setLoadingTable(true);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('pageSize', '15');
      qs.set('sort', sortBy);
      if (search) qs.set('search', search);
      if (filterCat) qs.set('category', filterCat);
      if (filterLoc) qs.set('locality', filterLoc);
      if (filterStreet) qs.set('street', filterStreet);
      if (filterPriority) qs.set('priority', filterPriority);
      if (filterStatus) qs.set('status', filterStatus);
      if (filterDept) qs.set('department', filterDept);
      if (filterDup) qs.set('duplicate_status', filterDup);
      if (filterImg) qs.set('image_status', filterImg);

      const res = await apiFetch<{ items: ComplaintItem[]; total: number; totalPages: number }>(
        `/api/admin/complaints?${qs.toString()}`
      );
      setComplaints(res.items);
      setTotalComplaints(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load complaints', 'error');
      }
    } finally {
      setLoadingTable(false);
    }
  }, [useSupabaseAdminMode, page, sortBy, search, filterCat, filterLoc, filterStreet, filterPriority, filterStatus, filterDept, filterDup, filterImg, onNotify]);

  const loadClusters = useCallback(async () => {
    if (useSupabaseAdminMode) return;
    try {
      const data = await apiFetch<IncidentSummary[]>('/api/admin/incidents?limit=150');
      setClusters(data);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load clusters', 'error');
      }
    }
  }, [useSupabaseAdminMode, onNotify]);

  const loadPriorityQueue = useCallback(async () => {
    if (useSupabaseAdminMode) return;
    try {
      const [data, cfg] = await Promise.all([
        apiFetch<PriorityQueueItem[]>('/api/admin/priority-queue'),
        apiFetch<PriorityConfig>('/api/admin/priority-config').catch(() => DEFAULT_CONFIG_STATE),
      ]);
      setPriorityQueue(data);
      if (cfg?.weights && cfg?.thresholds) {
        setPriorityConfig(cfg);
      }
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load priority queue', 'error');
      }
    }
  }, [onNotify]);

  const handleSavePriorityConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      if (supabaseUser && isSupabaseAdmin && sbIncidents.length > 0) {
        const count = await adminSavePriorityConfig(priorityConfig);
        onNotify(`Priority scoring rules applied to ${count} Supabase incident(s).`, 'success');
      } else {
        const res = await apiFetch<{ ok: boolean; config: PriorityConfig }>('/api/admin/priority-config', {
          method: 'PATCH',
          body: JSON.stringify(priorityConfig),
        });
        setPriorityConfig(res.config);
        onNotify('Priority scoring rules saved and all incidents recalculated.', 'success');
      }
      await loadPriorityQueue();
      void loadKpisAndMeta();
      void loadRecommendations(false);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Could not save priority rules', 'error');
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const loadWorkTracking = useCallback(async () => {
    if (useSupabaseAdminMode) return;
    try {
      const data = await apiFetch<WorkTrackingItem[]>('/api/admin/work-tracking');
      setWorkItems(data);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load work tracking', 'error');
      }
    }
  }, [useSupabaseAdminMode, onNotify]);

  const loadMap = useCallback(async () => {
    if (useSupabaseAdminMode) return;
    try {
      const qs = new URLSearchParams();
      if (mapCat) qs.set('category', mapCat);
      if (mapPriority) qs.set('priority', mapPriority);
      if (mapStatus) qs.set('status', mapStatus);
      if (mapArea) qs.set('locality', mapArea);
      qs.set('precise', String(preciseCoords));
      const data = await apiFetch<IncidentSummary[]>(`/api/admin/map-incidents?${qs.toString()}`);
      setMapIncidents(data);
    } catch (err) {
      if (!isSessionExpiredError(err)) {
        onNotify(err instanceof Error ? err.message : 'Failed to load map incidents', 'error');
      }
    }
  }, [useSupabaseAdminMode, mapCat, mapPriority, mapStatus, mapArea, preciseCoords, onNotify]);

  const refreshActiveView = useCallback(() => {
    setRefreshSignal((s) => s + 1);
    if (useSupabaseAdminMode) {
      setSbError(null);
      setSbRetryTick((t) => t + 1);
      return;
    }
    void loadKpisAndMeta();
    if (tab === 'dashboard') {
      void loadDashboardData();
      void loadRecommendations(false);
    }
    if (tab === 'complaints') void loadComplaints();
    if (tab === 'clusters') void loadClusters();
    if (tab === 'priority') void loadPriorityQueue();
    if (tab === 'work-tracking' || tab === 'departments') void loadWorkTracking();
    if (tab === 'map') void loadMap();
  }, [useSupabaseAdminMode, tab, loadKpisAndMeta, loadDashboardData, loadRecommendations, loadComplaints, loadClusters, loadPriorityQueue, loadWorkTracking, loadMap]);

  // Live Supabase Realtime subscriptions when signed in as verified Supabase Admin
  useEffect(() => {
    if (!useSupabaseAdminMode) {
      setSbIncidents([]);
      setSbComplaints([]);
      setSbError(null);
      return;
    }
    setSbError(null);
    const unsubInc = subscribeIncidents(
      (items) => {
        setSbError(null);
        setSbIncidents(items);
      },
      (err) => {
        setSbError(err.message);
      }
    );
    const unsubCmp = subscribeAdminComplaints(
      (rows) => {
        setSbError(null);
        setSbComplaints(rows);
      },
      (err) => {
        setSbError(err.message);
      }
    );
    return () => {
      unsubInc();
      unsubCmp();
    };
  }, [useSupabaseAdminMode, sbRetryTick]);

  // Dynamically derive ALL admin dashboard views from live Supabase snapshots (no silent SQLite fallback)
  useEffect(() => {
    if (!useSupabaseAdminMode) return;
    const totalComplaintsCount = sbComplaints.length;
    const totalIncidentsCount = sbIncidents.length;
    const openIncidents = sbIncidents.filter((i) => !['Resolved', 'Closed', 'Rejected'].includes(i.status)).length;
    const criticalIncidents = sbIncidents.filter((i) => i.priority_level === 'Critical').length;
    const resolvedIncidents = sbIncidents.filter((i) => ['Resolved', 'Closed'].includes(i.status)).length;
    const inProgress = sbIncidents.filter((i) => ['Assigned', 'In Progress', 'Reopened'].includes(i.status)).length;
    const safetyFlagged = sbIncidents.filter((i) => Boolean(i.safety_flag)).length;
    const pendingReviews = sbIncidents.filter((i) => i.review_status === 'needs_review').length;
    const uniqueRep = sbIncidents.reduce((acc, i) => acc + i.unique_reporters, 0);
    const dedupRatio =
      totalComplaintsCount > 0
        ? Math.max(0, Math.round(((totalComplaintsCount - totalIncidentsCount) / totalComplaintsCount) * 100))
        : 0;

    setKpis({
      total_complaints: totalComplaintsCount,
      in_progress_complaints: inProgress,
      resolved_complaints: resolvedIncidents,
      total_incidents: totalIncidentsCount,
      open_incidents: openIncidents,
      critical_incidents: criticalIncidents,
      resolved_incidents: resolvedIncidents,
      unique_reporters: uniqueRep,
      suspicious_reports_awaiting_review: pendingReviews,
      pending_grouping_reviews: pendingReviews,
      safety_flagged_incidents: safetyFlagged,
      avg_resolution_hours: 0,
      deduplication_ratio: dedupRatio,
    });

    const incById = new Map(sbIncidents.map((i) => [i.id, i]));
    const enrichedComplaints: ComplaintItem[] = sbComplaints.map((r) => {
      const inc = r.incident_id ? incById.get(r.incident_id) : undefined;
      const effStatus = r.status || r.incident_status || inc?.status || 'Submitted';
      const effProgress =
        effStatus === 'Resolved' || effStatus === 'Closed'
          ? 100
          : typeof r.progress_percentage === 'number'
          ? r.progress_percentage
          : typeof inc?.progress_percentage === 'number'
          ? inc.progress_percentage
          : 0;
      return inc
        ? {
            ...r,
            status: effStatus,
            incident_title: inc.title,
            incident_status: effStatus,
            progress_percentage: effProgress,
            priority_score: inc.priority_score,
            priority_level: inc.priority_level,
            unique_reporters: inc.unique_reporters,
            total_complaints: inc.total_complaints,
            department_name: inc.department_name || r.department_name,
            assigned_department_code: inc.assigned_department_code || r.assigned_department_code,
            safety_flag: inc.safety_flag,
          }
        : r;
    });

    // Dashboard master incidents & map
    const q = dashSearch.trim().toLowerCase();
    const filteredInc = sbIncidents.filter((i) => {
      if (dashArea && i.locality !== dashArea) return false;
      if (dashCategory && i.category !== dashCategory) return false;
      if (dashStatus && i.status !== dashStatus) return false;
      if (dashPriority && i.priority_level !== dashPriority) return false;
      if (dashDept && i.assigned_department_code !== dashDept) return false;
      if (q && !`${i.id} ${i.title} ${i.street} ${i.locality} ${i.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const sortedInc = [...filteredInc].sort((a, b) => {
      if (groupedSort === 'reports') return b.total_complaints - a.total_complaints;
      if (groupedSort === 'unique') return b.unique_reporters - a.unique_reporters;
      if (groupedSort === 'age') return new Date(a.first_reported_at).getTime() - new Date(b.first_reported_at).getTime();
      if (groupedSort === 'latest') return new Date(b.last_reported_at).getTime() - new Date(a.last_reported_at).getTime();
      return b.priority_score - a.priority_score;
    });
    setGroupedIncidents(sortedInc.slice(0, 50));
    setDashMapIncidents(filteredInc);

    // Dashboard recent complaints
    const fromMs = dashFromDate ? new Date(dashFromDate).getTime() : null;
    const toMs = dashToDate ? new Date(dashToDate + 'T23:59:59.999Z').getTime() : null;
    const filteredDashRep = enrichedComplaints.filter((r) => {
      if (dashArea && r.locality !== dashArea) return false;
      if (dashCategory && r.category !== dashCategory) return false;
      if (dashStatus && (r.incident_status || 'Submitted') !== dashStatus) return false;
      if (fromMs !== null && new Date(r.submitted_at).getTime() < fromMs) return false;
      if (toMs !== null && new Date(r.submitted_at).getTime() > toMs) return false;
      if (q && !`${r.id} ${r.title || ''} ${r.original_text} ${r.translated_text} ${r.street} ${r.locality}`.toLowerCase().includes(q)) return false;
      return true;
    });
    setRecentComplaints(filteredDashRep.slice(0, 25));

    // All Complaints tab (search, filters, sort, pagination over all 500+ Supabase complaints)
    const sq = search.trim().toLowerCase();
    const stq = filterStreet.trim().toLowerCase();
    const filteredTable = enrichedComplaints.filter((r) => {
      if (filterCat && r.category !== filterCat) return false;
      if (filterLoc && r.locality !== filterLoc) return false;
      if (stq && !(r.street || '').toLowerCase().includes(stq)) return false;
      if (filterPriority && r.priority_level !== filterPriority) return false;
      if (filterStatus && (r.incident_status || 'Submitted') !== filterStatus) return false;
      if (filterDept && r.assigned_department_code !== filterDept) return false;
      if (filterDup && r.duplicate_status !== filterDup) return false;
      if (filterImg === 'with_image' && !r.image_url) return false;
      if (filterImg === 'without_image' && r.image_url) return false;
      if (
        sq &&
        !`${r.id} ${r.incident_id || ''} ${r.title || ''} ${r.original_text} ${r.translated_text} ${r.reporter_name || ''} ${r.locality} ${r.street}`
          .toLowerCase()
          .includes(sq)
      ) {
        return false;
      }
      return true;
    });

    const sortedTable = [...filteredTable].sort((a, b) => {
      if (sortBy === 'oldest') return new Date(a.submitted_at).getTime() - new Date(b.submitted_at).getTime();
      if (sortBy === 'priority') return (b.priority_score ?? 0) - (a.priority_score ?? 0);
      return new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime();
    });

    const pageSize = 15;
    const computedPages = Math.max(1, Math.ceil(sortedTable.length / pageSize));
    const safePage = Math.min(page, computedPages);
    const startIdx = (safePage - 1) * pageSize;
    setComplaints(sortedTable.slice(startIdx, startIdx + pageSize));
    setTotalComplaints(sortedTable.length);
    setTotalPages(computedPages);

    // Incident Clusters tab
    setClusters(sbIncidents);

    // Priority Queue tab
    const pq: PriorityQueueItem[] = sbIncidents
      .filter((i) => !['Resolved', 'Closed', 'Rejected'].includes(i.status))
      .sort((a, b) => b.priority_score - a.priority_score)
      .map((i) => ({
        id: i.id,
        title: i.title,
        category: i.category,
        street: i.street,
        locality: i.locality,
        status: i.status,
        priority_score: i.priority_score,
        priority_level: i.priority_level,
        safety_flag: i.safety_flag ? 1 : 0,
        is_recurring: i.is_recurring ? 1 : 0,
        reports_last_24h: i.reports_last_24h ?? 0,
        reports_last_7d: i.reports_last_7d ?? 0,
        priority_breakdown: i.priority_breakdown,
        assigned_department_code: i.assigned_department_code,
        assigned_staff: null,
        target_date: null,
        total_complaints: i.total_complaints,
        unique_reporters: i.unique_reporters,
        community_confirmations: 0,
        flagged_for_review: i.review_status === 'needs_review' ? 1 : 0,
        first_reported_at: i.first_reported_at,
        department_name: i.department_name,
      }));
    setPriorityQueue(pq);

    // Work Tracking & Departments tabs
    const wt: WorkTrackingItem[] = sbIncidents.map((i) => ({
      id: i.id,
      title: i.title,
      category: i.category,
      street: i.street,
      locality: i.locality,
      status: i.status,
      priority_score: i.priority_score,
      priority_level: i.priority_level,
      assigned_department_code: i.assigned_department_code,
      assigned_staff: null,
      target_date: null,
      total_complaints: i.total_complaints,
      unique_reporters: i.unique_reporters,
      latest_public_update: null,
      updated_at: i.last_reported_at,
      department_name: i.department_name,
    }));
    setWorkItems(wt);

    // Hotspot Map tab
    setMapIncidents(
      sbIncidents.filter((i) => {
        if (mapCat && i.category !== mapCat) return false;
        if (mapPriority && i.priority_level !== mapPriority) return false;
        if (mapStatus && i.status !== mapStatus) return false;
        if (mapArea && i.locality !== mapArea) return false;
        return true;
      })
    );
  }, [
    useSupabaseAdminMode,
    sbIncidents,
    sbComplaints,
    dashArea,
    dashCategory,
    dashStatus,
    dashPriority,
    dashDept,
    dashFromDate,
    dashToDate,
    dashSearch,
    groupedSort,
    page,
    sortBy,
    search,
    filterCat,
    filterLoc,
    filterStreet,
    filterPriority,
    filterStatus,
    filterDept,
    filterDup,
    filterImg,
    mapCat,
    mapPriority,
    mapStatus,
    mapArea,
  ]);

  useEffect(() => {
    void loadKpisAndMeta();
  }, [loadKpisAndMeta]);

  useEffect(() => {
    if (tab === 'dashboard') {
      void loadDashboardData();
      void loadRecommendations(false);
    }
  }, [tab, loadDashboardData, loadRecommendations]);

  useEffect(() => {
    if (managedComplaint && !panelProgressNote) {
      setPanelStatus(managedComplaint.incident_status || 'Submitted');
      setPanelDept(managedComplaint.assigned_department_code || 'ROADS');
      const p = managedComplaint.priority_level;
      setPanelPriority(p === 'Critical' || p === 'High' || p === 'Low' ? p : 'Medium');
      setPanelResolutionNotes(managedComplaint.resolution_notes || '');
    }
  }, [managedComplaint?.id, managedComplaint?.incident_status, managedComplaint?.assigned_department_code, managedComplaint?.priority_level]);

  useEffect(() => {
    if (tab === 'complaints') void loadComplaints();
  }, [tab, loadComplaints]);

  useEffect(() => {
    if (tab === 'clusters') void loadClusters();
  }, [tab, loadClusters]);

  useEffect(() => {
    if (tab === 'priority') void loadPriorityQueue();
  }, [tab, loadPriorityQueue]);

  useEffect(() => {
    if (tab === 'work-tracking' || tab === 'departments') void loadWorkTracking();
  }, [tab, loadWorkTracking]);

  useEffect(() => {
    if (tab === 'map') void loadMap();
  }, [tab, loadMap]);

  // Single SSE subscription (+10s polling fallback) across the Admin Dashboard
  useLiveUpdates(
    true,
    (evt) => {
      if (evt.event === 'complaint:created') {
        refreshActiveView();
        const cid = typeof evt.data.complaint_id === 'string' ? evt.data.complaint_id : 'New complaint';
        const loc = typeof evt.data.locality === 'string' ? evt.data.locality : 'Visakhapatnam';
        const groupedNote = evt.data.was_grouped ? ' · grouped into existing incident' : '';
        const safetyNote = evt.data.safety_flag ? ' · SAFETY HAZARD' : '';
        onNotify(`New report: ${cid} (${loc})${groupedNote}${safetyNote}`, 'success');
      } else if (evt.event === 'incident:updated') {
        refreshActiveView();
      }
    },
    () => {
      refreshActiveView();
    }
  );

  // Inline manual status update on a single complaint row
  const handleInlineStatusUpdate = async (c: ComplaintItem) => {
    const targetStatus = rowStatusDraft[c.id] || c.incident_status || 'Submitted';
    if (targetStatus === 'Rejected') {
      selectComplaintForPanel(c);
      setPanelStatus('Rejected');
      onNotify('Enter a rejection reason in the management panel below before saving.', 'error');
      return;
    }
    setRowBusyId(c.id);
    try {
      if (supabaseUser && isSupabaseAdmin && c.incident_id && sbIncidents.some((i) => i.id === c.incident_id)) {
        await adminUpdateComplaintAndIncident({
          incidentId: c.incident_id,
          complaintId: c.id,
          previousStatus: c.incident_status || 'Submitted',
          status: targetStatus,
          progressPercentage: getDefaultProgressForStatus(targetStatus),
          remarks: `Status updated to ${targetStatus} by administrator.`,
          adminUid: supabaseUser.id,
          adminName: user.name,
        });
      } else {
        await apiFetch(`/api/admin/complaints/${encodeURIComponent(c.id)}/manage`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: targetStatus,
            progress_note: `Status updated to ${targetStatus} by administrator.`,
          }),
        });
      }
      onNotify(`${c.id} updated to ${targetStatus}.`, 'success');
      refreshActiveView();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed', 'error');
    } finally {
      setRowBusyId(null);
    }
  };

  // Full manual status management panel save
  const handleSavePanel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managedComplaint) return;
    if (panelStatus === 'Rejected' && !panelProgressNote.trim() && !panelResolutionNotes.trim()) {
      onNotify('Please provide a progress note or reason when marking a complaint Rejected.', 'error');
      return;
    }
    setSavingPanel(true);
    try {
      if (supabaseUser && isSupabaseAdmin && managedComplaint.incident_id && sbIncidents.some((i) => i.id === managedComplaint.incident_id)) {
        const deptName = departments.find((d) => d.code === panelDept)?.name;
        await adminUpdateComplaintAndIncident({
          incidentId: managedComplaint.incident_id,
          complaintId: managedComplaint.id,
          previousStatus: managedComplaint.incident_status || 'Submitted',
          status: panelStatus,
          progressPercentage:
            panelStatus === 'Resolved'
              ? 100
              : panelStatus === 'Submitted' || panelStatus === 'Rejected'
              ? 0
              : typeof managedComplaint.progress_percentage === 'number' && managedComplaint.progress_percentage > 0
              ? managedComplaint.progress_percentage
              : getDefaultProgressForStatus(panelStatus),
          departmentCode: panelDept || undefined,
          departmentName: deptName,
          priorityLevel: panelPriority,
          remarks: panelProgressNote.trim() || panelResolutionNotes.trim() || undefined,
          adminUid: supabaseUser.id,
          adminName: user.name,
        });
      } else {
        await apiFetch(`/api/admin/complaints/${encodeURIComponent(managedComplaint.id)}/manage`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: panelStatus,
            department_code: panelDept || undefined,
            priority_level: panelPriority,
            progress_note: panelProgressNote.trim() || undefined,
            resolution_notes: panelResolutionNotes.trim() || undefined,
          }),
        });
      }
      setPanelProgressNote('');
      onNotify(`Saved changes for ${managedComplaint.id} (${panelStatus}). Citizen notified.`, 'success');
      refreshActiveView();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save complaint update', 'error');
    } finally {
      setSavingPanel(false);
    }
  };

  const handleQuickAssign = async (incidentId: string, departmentCode: string) => {
    try {
      await apiFetch(`/api/admin/incidents/${incidentId}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ department_code: departmentCode }),
      });
      onNotify(`Assigned ${incidentId} to ${departmentCode}.`, 'success');
      refreshActiveView();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Quick assignment failed', 'error');
    }
  };

  const applyCrossFilter = (filters: { locality?: string; category?: string; status?: string; priority?: string }) => {
    setFilterLoc(filters.locality || '');
    setFilterCat(filters.category || '');
    setFilterStatus(filters.status || '');
    setFilterPriority(filters.priority || '');
    setPage(1);
    setTab('complaints');
  };

  const clearFilters = () => {
    setSearch('');
    setFilterCat('');
    setFilterLoc('');
    setFilterStreet('');
    setFilterPriority('');
    setFilterStatus('');
    setFilterDept('');
    setFilterDup('');
    setFilterImg('');
    setPage(1);
  };

  const NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'complaints', label: 'All Complaints', icon: ListFilter },
    { id: 'clusters', label: 'Incident Clusters', icon: Layers },
    { id: 'priority', label: 'Priority Queue', icon: TriangleAlert },
    { id: 'work-tracking', label: 'Work Progress', icon: ListChecks },
    { id: 'departments', label: 'Department Assignment', icon: Building2 },
    { id: 'map', label: 'Hotspot Map', icon: MapPin },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'images', label: 'Image Verification', icon: ImageIcon },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* Separate Admin Sidebar */}
      <aside className="w-full lg:w-64 bg-slate-900 text-slate-300 shrink-0 lg:sticky lg:top-0 lg:h-screen flex flex-col">
        <div className="h-[60px] px-5 border-b border-slate-800 flex items-center justify-between shrink-0">
          <div>
            <div className="text-base font-display font-bold tracking-tight text-white">CivicPulse AI</div>
            <div className="text-[10px] text-teal-400 uppercase tracking-wider">Visakhapatnam Ops</div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="lg:hidden px-2.5 py-1.5 text-xs text-slate-200 border border-slate-700 rounded-md cursor-pointer"
          >
            Sign Out
          </button>
        </div>

        <nav className="flex lg:flex-col overflow-x-auto lg:overflow-y-auto p-2.5 gap-1 flex-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active ? 'bg-teal-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block p-3 border-t border-slate-800 space-y-1.5">
          <div className="px-3 py-1.5 text-[11px] text-slate-400 truncate">
            Signed in as <span className="text-white font-medium">{user.name}</span>
          </div>
          <button
            type="button"
            onClick={onOpenCitizenDemo}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Open Citizen Portal</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
        {sbError && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-start justify-between gap-3"
          >
            <div className="space-y-1 min-w-0">
              <div className="font-semibold">Unable to load data from Supabase</div>
              <div className="font-mono text-[11px] break-all">{sbError}</div>
              {sbError.includes('42501') && (
                <p className="text-red-700 pt-0.5">
                  Run <code className="bg-red-100 px-1 rounded">supabase/fix_dashboard_permissions.sql</code> in the Supabase SQL Editor to grant authenticated table privileges while keeping RLS and admin restrictions enabled.
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSbError(null);
                setSbRetryTick((t) => t + 1);
              }}
              className="px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-semibold hover:bg-red-100 shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {NAV_ITEMS.find((i) => i.id === tab)?.label}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Visakhapatnam, Andhra Pradesh · Live database & automatic updates enabled
            </p>
          </div>
          {kpis && (
            <div className="text-xs text-slate-600 tabular-nums">
              Deduplication ratio: <strong className="text-teal-700">{kpis.deduplication_ratio}%</strong> ({kpis.total_complaints} complaints → {kpis.total_incidents} incidents)
            </div>
          )}
        </div>

        {/* ===================== DASHBOARD (Grouped Intelligence View) ===================== */}
        {tab === 'dashboard' && (
          <div className="space-y-6">
            {/* A. 6 Live Summary Cards */}
            <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
              {[
                {
                  label: 'Total Citizen Reports',
                  value: kpis?.total_complaints ?? '—',
                  sub: kpis ? `${kpis.unique_reporters} unique citizens` : undefined,
                  accent: 'text-slate-900',
                },
                {
                  label: 'Unique Incidents',
                  value: kpis?.total_incidents ?? '—',
                  sub: kpis ? `${kpis.deduplication_ratio}% grouped` : undefined,
                  accent: 'text-teal-700',
                },
                {
                  label: 'Unresolved Incidents',
                  value: kpis?.open_incidents ?? '—',
                  sub: kpis?.pending_grouping_reviews ? `${kpis.pending_grouping_reviews} review pending` : undefined,
                  accent: 'text-amber-700',
                },
                {
                  label: 'Critical Priority',
                  value: kpis?.critical_incidents ?? '—',
                  sub: kpis?.safety_flagged_incidents ? `${kpis.safety_flagged_incidents} safety hazards` : undefined,
                  accent: 'text-red-700',
                },
                {
                  label: 'In-Progress',
                  value: kpis?.in_progress_complaints ?? '—',
                  sub: 'Active field work',
                  accent: 'text-sky-700',
                },
                {
                  label: 'Resolved Incidents',
                  value: kpis?.resolved_incidents ?? '—',
                  sub: kpis?.resolved_complaints !== undefined ? `${kpis.resolved_complaints} reports closed` : undefined,
                  accent: 'text-emerald-700',
                },
              ].map((card) => (
                <div key={card.label} className="bg-white rounded-xl border border-slate-200 p-4">
                  <div className="text-[11px] text-slate-500 font-medium leading-tight">{card.label}</div>
                  <div className={`text-2xl font-bold tabular-nums mt-1.5 ${card.accent}`}>
                    {card.value}
                  </div>
                  {card.sub && (
                    <div className="text-[10px] text-slate-500 mt-1 tabular-nums truncate">{card.sub}</div>
                  )}
                </div>
              ))}
            </section>

            {/* B. AI Recommended Incidents to Resolve */}
            <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-teal-600" />
                    Recommended Incidents to Resolve
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ranked from live unresolved database records by safety risk, unique citizen reports, frequency, and age · Recommendations only (admin updates manually)
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingRecs}
                  onClick={() => void loadRecommendations(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRecs ? 'animate-spin' : ''}`} />
                  {loadingRecs ? 'Analyzing...' : 'Refresh AI Recommendations'}
                </button>
              </div>

              {loadingRecs && recommendations.length === 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-44 rounded-xl bg-slate-100 animate-pulse" />
                  ))}
                </div>
              ) : recommendations.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No unresolved incidents require immediate recommendation right now.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {recommendations.map((rec) => (
                    <div
                      key={rec.incident_id}
                      className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                        rec.safety_flag
                          ? 'border-red-200 bg-red-50/30'
                          : 'border-slate-200 bg-slate-50/40'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-500">
                              <span className="font-semibold text-slate-700">{rec.incident_id}</span>
                              <span>·</span>
                              <span>{rec.status}</span>
                              <span>·</span>
                              <span>{formatRelativeAge(rec.first_reported_at)}</span>
                            </div>
                            <h3 className="text-sm font-semibold text-slate-900 mt-0.5 line-clamp-2">
                              {rec.title}
                            </h3>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <div className={`text-lg font-bold leading-none ${getPriorityTextClass(rec.priority_level)}`}>
                              {rec.priority_score}
                            </div>
                            <div className={`text-[10px] font-semibold ${getPriorityTextClass(rec.priority_level)}`}>
                              {rec.priority_level}
                            </div>
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-600">
                          <span className="font-medium text-slate-800">{rec.area}</span> · {rec.location}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-700 tabular-nums">
                          <span><strong>{rec.total_reports}</strong> reports</span>
                          <span><strong>{rec.unique_reporters}</strong> unique citizens</span>
                          {rec.reports_last_24h > 0 && (
                            <span className="text-amber-700 font-medium">{rec.reports_last_24h} in 24h</span>
                          )}
                          {rec.safety_flag && (
                            <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                              <ShieldAlert className="w-3 h-3" /> Safety Hazard
                            </span>
                          )}
                          {rec.is_recurring && (
                            <span className="text-orange-700 font-semibold">Recurring</span>
                          )}
                        </div>

                        <p className="text-xs text-slate-700 leading-relaxed">{rec.reason}</p>

                        <div className="text-[11px] bg-white border border-slate-200 rounded-lg p-2.5 space-y-1">
                          <div>
                            <span className="text-slate-500">Suggested Dept:</span>{' '}
                            <span className="font-semibold text-slate-900">{rec.suggested_department_name}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Immediate Action:</span>{' '}
                            <span className="text-slate-800">{rec.suggested_action}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-slate-400">
                          Source: {rec.source === 'gemini' ? 'AI Analysis' : 'Priority Engine'}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedIncidentId(rec.incident_id)}
                          className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                        >
                          Manage Incident →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* C. Grouped Master Incidents Table (with toggle to Individual Recent Complaints) */}
            <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-3">
                      <h2 className="text-base font-semibold text-slate-900">
                        {tableView === 'grouped' ? 'Master Incidents' : 'Recent Individual Reports'}
                        {dashArea ? ` — ${dashArea}` : ''}
                      </h2>
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => setTableView('grouped')}
                          className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                            tableView === 'grouped' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Grouped Incidents ({groupedIncidents.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setTableView('recent')}
                          className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                            tableView === 'recent' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Individual Reports ({recentComplaints.length})
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {tableView === 'grouped'
                        ? 'One row per master incident with duplicate count, unique citizens, priority score, and linked transcripts/images'
                        : 'Newest individual citizen submissions appear first · Use inline status controls or select a row below'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        value={dashSearch}
                        onChange={(e) => setDashSearch(e.target.value)}
                        placeholder="Search ID, area, or text..."
                        className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab('complaints')}
                      className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer whitespace-nowrap px-2"
                    >
                      All reports →
                    </button>
                  </div>
                </div>

                {/* Shared Table Filters */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={dashArea}
                    onChange={(e) => setDashArea(e.target.value)}
                    aria-label="Filter by area"
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                  >
                    <option value="">All Areas</option>
                    {LOCALITIES.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                  <select
                    value={dashCategory}
                    onChange={(e) => setDashCategory(e.target.value)}
                    aria-label="Filter by category"
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                  >
                    <option value="">All Categories</option>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                  <select
                    value={dashStatus}
                    onChange={(e) => setDashStatus(e.target.value)}
                    aria-label="Filter by status"
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                  >
                    <option value="">All Statuses</option>
                    {ADMIN_MANUAL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <select
                    value={dashPriority}
                    onChange={(e) => setDashPriority(e.target.value)}
                    aria-label="Filter by priority"
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                  >
                    <option value="">All Priorities</option>
                    {(['Critical', 'High', 'Medium', 'Low'] as const).map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  {tableView === 'grouped' && (
                    <>
                      <select
                        value={dashDept}
                        onChange={(e) => setDashDept(e.target.value)}
                        aria-label="Filter by department"
                        className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                      >
                        <option value="">All Depts</option>
                        {departments.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                      </select>
                      <select
                        value={groupedSort}
                        onChange={(e) => setGroupedSort(e.target.value as typeof groupedSort)}
                        aria-label="Sort master incidents"
                        className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                      >
                        <option value="priority">Sort: Highest Priority</option>
                        <option value="reports">Sort: Most Reports</option>
                        <option value="unique">Sort: Most Unique Citizens</option>
                        <option value="age">Sort: Oldest Unresolved</option>
                        <option value="latest">Sort: Latest Activity</option>
                      </select>
                    </>
                  )}
                </div>
              </div>

              {tableView === 'grouped' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                        <th className="py-2.5 px-4 font-medium">Incident ID</th>
                        <th className="py-2.5 px-3 font-medium">Complaint Title & Category</th>
                        <th className="py-2.5 px-3 font-medium">Area</th>
                        <th className="py-2.5 px-3 font-medium text-right">Reports</th>
                        <th className="py-2.5 px-3 font-medium text-right">Unique</th>
                        <th className="py-2.5 px-3 font-medium text-right">Score</th>
                        <th className="py-2.5 px-3 font-medium">Priority</th>
                        <th className="py-2.5 px-3 font-medium">Status</th>
                        <th className="py-2.5 px-3 font-medium">Last Reported</th>
                        <th className="py-2.5 px-3 font-medium">Assigned Dept</th>
                        <th className="py-2.5 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loadingGrouped && groupedIncidents.length === 0 ? (
                        <tr><td colSpan={11} className="py-8 text-center text-slate-400">Loading master incidents...</td></tr>
                      ) : groupedIncidents.length === 0 ? (
                        <tr><td colSpan={11} className="py-8 text-center text-slate-400">No master incidents match your filters.</td></tr>
                      ) : (
                        groupedIncidents.map((inc) => (
                          <tr
                            key={inc.id}
                            onClick={() => setSelectedIncidentId(inc.id)}
                            className="hover:bg-teal-50/40 cursor-pointer transition-colors"
                          >
                            <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {inc.id}
                              {inc.safety_flag === 1 && (
                                <div className="text-[10px] font-sans font-semibold text-red-700 flex items-center gap-0.5 mt-0.5">
                                  <ShieldAlert className="w-3 h-3" /> Hazard
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 max-w-[250px]">
                              <div className="font-semibold text-slate-900 truncate">{inc.title}</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">{inc.category}</div>
                            </td>
                            <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                              <div>{inc.locality}</div>
                              <div className="text-[11px] text-slate-400 max-w-[140px] truncate">{inc.street}</div>
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                              {inc.total_complaints}
                              {(inc.reports_last_24h || 0) > 0 && (
                                <div className="text-[10px] font-normal text-amber-700">+{inc.reports_last_24h} / 24h</div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-medium tabular-nums text-teal-700 whitespace-nowrap">
                              {inc.unique_reporters}
                            </td>
                            <td className={`py-3 px-3 text-right font-bold tabular-nums whitespace-nowrap ${getPriorityTextClass(inc.priority_level)}`}>
                              {inc.priority_score}
                            </td>
                            <td className={`py-3 px-3 font-semibold whitespace-nowrap ${getPriorityTextClass(inc.priority_level)}`}>
                              {inc.priority_level}
                            </td>
                            <td className={`py-3 px-3 font-medium whitespace-nowrap ${getStatusTextClass(inc.status)}`}>
                              {inc.status}
                            </td>
                            <td className="py-3 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                              {formatShortDate(inc.last_reported_at)}
                            </td>
                            <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                              {inc.department_name || 'Unassigned'}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedIncidentId(inc.id);
                                }}
                                className="px-2.5 py-1 text-xs font-semibold text-teal-700 border border-teal-200 rounded hover:bg-teal-50 cursor-pointer"
                              >
                                Manage
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                        <th className="py-2.5 px-4 font-medium">Complaint / Date</th>
                        <th className="py-2.5 px-3 font-medium">Title, Description & Category</th>
                        <th className="py-2.5 px-3 font-medium">Area & Location</th>
                        <th className="py-2.5 px-3 font-medium">Image</th>
                        <th className="py-2.5 px-3 font-medium">Priority / Duplicate</th>
                        <th className="py-2.5 px-4 font-medium">Manual Status Update</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loadingRecent && recentComplaints.length === 0 ? (
                        <tr><td colSpan={6} className="py-8 text-center text-slate-400">Loading recent complaints...</td></tr>
                      ) : recentComplaints.length === 0 ? (
                        <tr><td colSpan={6} className="py-8 text-center text-slate-400">No complaints match your current filter.</td></tr>
                      ) : (
                        recentComplaints.map((c) => {
                          const isSelected = managedComplaint?.id === c.id;
                          const areaMeta = findVizagArea(c.locality);
                          const draft = rowStatusDraft[c.id] ?? c.incident_status ?? 'Submitted';
                          return (
                            <tr
                              key={c.id}
                              onClick={() => selectComplaintForPanel(c)}
                              className={`transition-colors cursor-pointer ${
                                isSelected ? 'bg-teal-50/50' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-3 px-4 align-top whitespace-nowrap">
                                <div className="font-mono font-semibold text-slate-900">{c.id}</div>
                                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                                  {formatDateTime(c.submitted_at)}
                                </div>
                              </td>
                              <td className="py-3 px-3 align-top max-w-[270px]">
                                <div className="font-semibold text-slate-900 truncate">
                                  {c.title || c.incident_title || c.category}
                                </div>
                                <div className="text-slate-600 line-clamp-2 mt-0.5">{c.translated_text}</div>
                                <div className="text-[11px] text-slate-500 mt-0.5">{c.category}</div>
                              </td>
                              <td className="py-3 px-3 align-top whitespace-nowrap">
                                <div className="font-medium text-slate-900">
                                  {c.locality}
                                  {areaMeta?.zone === 'outer' && (
                                    <span className="text-[10px] text-slate-500 ml-1">(Outer)</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 max-w-[180px] truncate">{c.street}</div>
                                <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                                  {c.latitude.toFixed(4)}, {c.longitude.toFixed(4)}
                                </div>
                              </td>
                              <td className="py-3 px-3 align-top">
                                {c.image_url ? (
                                  <div className="w-14 h-10">
                                    <ComplaintImage
                                      src={c.image_url}
                                      alt={c.id}
                                      className="w-14 h-10 object-cover rounded border border-slate-200"
                                    />
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-slate-400">None</span>
                                )}
                              </td>
                              <td className="py-3 px-3 align-top whitespace-nowrap">
                                <div className={`font-semibold ${getPriorityTextClass(c.priority_level)}`}>
                                  {c.priority_level || 'Medium'}
                                </div>
                                <div className="text-[11px] text-slate-500 capitalize mt-0.5">
                                  {c.duplicate_status.replace(/_/g, ' ')}
                                </div>
                              </td>
                              <td
                                className="py-3 px-4 align-top whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={draft}
                                    onChange={(e) =>
                                      setRowStatusDraft((prev) => ({ ...prev, [c.id]: e.target.value }))
                                    }
                                    aria-label={`Status for ${c.id}`}
                                    className="px-2 py-1 text-xs border border-slate-300 rounded bg-white text-slate-800"
                                  >
                                    {ADMIN_MANUAL_STATUSES.map((s) => (
                                      <option key={s} value={s}>{s}</option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={rowBusyId === c.id}
                                    onClick={() => void handleInlineStatusUpdate(c)}
                                    className="px-2.5 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded cursor-pointer disabled:opacity-60"
                                  >
                                    {rowBusyId === c.id ? '...' : 'Update'}
                                  </button>
                                </div>
                                <div className={`text-[10px] font-medium mt-1 ${getStatusTextClass(c.incident_status)}`}>
                                  Saved: {c.incident_status || 'Submitted'}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* D. Area-wise Complaints Bar Graph */}
            <AreaComplaintsChart
              selectedArea={dashArea}
              onSelectArea={(area) => setDashArea(area)}
              refreshSignal={refreshSignal}
              categoryFilter={dashCategory}
              onCategoryChange={setDashCategory}
              statusFilter={dashStatus}
              onStatusChange={setDashStatus}
              priorityFilter={dashPriority}
              onPriorityChange={setDashPriority}
              fromDate={dashFromDate}
              onFromDateChange={setDashFromDate}
              toDate={dashToDate}
              onToDateChange={setDashToDate}
              useSupabaseSource={useSupabaseAdminMode}
              sourceComplaints={sbComplaints}
              sourceIncidents={sbIncidents}
            />

            {/* E. Interactive Visakhapatnam Incident Map */}
            <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Interactive Visakhapatnam Incident Map
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {dashMapIncidents.length} unique incidents plotted · Hover any marker for report count · Colored by {mapColorBy}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setMapColorBy('priority')}
                      className={`px-2.5 py-1 rounded-md cursor-pointer ${
                        mapColorBy === 'priority' ? 'bg-slate-900 text-white' : 'text-slate-600'
                      }`}
                    >
                      By Priority
                    </button>
                    <button
                      type="button"
                      onClick={() => setMapColorBy('status')}
                      className={`px-2.5 py-1 rounded-md cursor-pointer ${
                        mapColorBy === 'status' ? 'bg-slate-900 text-white' : 'text-slate-600'
                      }`}
                    >
                      By Status
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('map')}
                    className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                  >
                    Open full map →
                  </button>
                </div>
              </div>
              <LeafletMap
                mode="hotspots"
                incidents={dashMapIncidents}
                colorBy={mapColorBy}
                showHeatmap
                showLegend
                showAreaSearch
                selectedArea={dashArea}
                onAreaSelect={(area) => setDashArea(area)}
                heightClass="h-[420px]"
                onSelectIncident={(inc) => {
                  setSelectedIncidentId(inc.id);
                  const matched = recentComplaints.find((c) => c.incident_id === inc.id);
                  if (matched) selectComplaintForPanel(matched);
                }}
              />
            </section>

            {/* 5. Complaint Details & Manual Status Management Panel */}
            <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Complaint Details & Manual Status Management Panel
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select any complaint row above to update status, department, priority, progress notes, and resolution details manually
                  </p>
                </div>
                {managedComplaint && (
                  <button
                    type="button"
                    onClick={() => setSelectedIncidentId(managedComplaint.incident_id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-50 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Inspect Full Cluster & Photos
                  </button>
                )}
              </div>

              {!managedComplaint ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Select a complaint from the Recent Complaints table to manage its status.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Details */}
                  <div className="lg:col-span-6 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-slate-600">
                      <span className="font-semibold text-slate-900">{managedComplaint.id}</span>
                      <span>·</span>
                      <span>Incident {managedComplaint.incident_id}</span>
                      <span>·</span>
                      <span className={getStatusTextClass(managedComplaint.incident_status)}>
                        {managedComplaint.incident_status || 'Submitted'}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900">
                      {managedComplaint.title || managedComplaint.incident_title || managedComplaint.category}
                    </h3>
                    <p className="text-slate-700 leading-relaxed">{managedComplaint.translated_text}</p>
                    {managedComplaint.original_text !== managedComplaint.translated_text && (
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 text-slate-600">
                        <span className="font-medium text-slate-700">Original ({managedComplaint.language}):</span>{' '}
                        {managedComplaint.original_text}
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <div className="text-slate-500">Area & Street</div>
                        <div className="font-medium text-slate-900">{managedComplaint.locality} · {managedComplaint.street}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">Category</div>
                        <div className="font-medium text-slate-900">{managedComplaint.category}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">Submitted</div>
                        <div className="font-medium text-slate-900 tabular-nums">{formatDateTime(managedComplaint.submitted_at)}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">Duplicate Result</div>
                        <div className="font-medium text-slate-900 capitalize">
                          {managedComplaint.duplicate_status.replace(/_/g, ' ')}
                        </div>
                      </div>
                    </div>
                    {managedComplaint.image_url && (
                      <div className="mt-2 w-56 h-36">
                        <ComplaintImage
                          src={managedComplaint.image_url}
                          alt={managedComplaint.id}
                          className="w-56 h-36 object-cover rounded-lg border border-slate-200"
                          showStorageBadge
                        />
                      </div>
                    )}
                  </div>

                  {/* Manual Update Form */}
                  <form onSubmit={handleSavePanel} className="lg:col-span-6 space-y-3.5 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Status</label>
                        <select
                          value={panelStatus}
                          onChange={(e) => setPanelStatus(e.target.value)}
                          className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
                        >
                          {ADMIN_MANUAL_STATUSES.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Department</label>
                        <select
                          value={panelDept}
                          onChange={(e) => setPanelDept(e.target.value)}
                          className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
                        >
                          {departments.map((d) => (
                            <option key={d.code} value={d.code}>{d.name}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Priority</label>
                        <select
                          value={panelPriority}
                          onChange={(e) => setPanelPriority(e.target.value as 'Low' | 'Medium' | 'High' | 'Critical')}
                          className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg"
                        >
                          {(['Low', 'Medium', 'High', 'Critical'] as const).map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Progress Note (Visible to Citizen{panelStatus === 'Rejected' ? ' — required for rejection' : ''})
                      </label>
                      <textarea
                        rows={2}
                        value={panelProgressNote}
                        onChange={(e) => setPanelProgressNote(e.target.value)}
                        placeholder="Add latest field progress note for the citizen..."
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Resolution Description</label>
                      <textarea
                        rows={2}
                        value={panelResolutionNotes}
                        onChange={(e) => setPanelResolutionNotes(e.target.value)}
                        placeholder="Describe repair work completed or final resolution details..."
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-[11px] text-slate-500">
                        Manual admin action · AI never auto-resolves complaints
                      </span>
                      <button
                        type="submit"
                        disabled={savingPanel}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {savingPanel ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </section>
          </div>
        )}

        {/* ALL COMPLAINTS TABLE */}
        {tab === 'complaints' && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setPage(1);
                        void loadComplaints();
                      }
                    }}
                    placeholder="Search ID, text, street, or incident..."
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPage(1);
                    void loadComplaints();
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg cursor-pointer"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-3 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
                <select value={filterCat} onChange={(e) => { setFilterCat(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">All Categories</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={filterLoc} onChange={(e) => { setFilterLoc(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">All Areas</option>
                  {LOCALITIES.map((l) => <option key={l} value={l}>{l}</option>)}
                </select>
                <input value={filterStreet} onChange={(e) => setFilterStreet(e.target.value)} placeholder="Street filter" className="px-2 py-1.5 border border-slate-200 rounded-lg" />
                <select value={filterPriority} onChange={(e) => { setFilterPriority(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">All Priorities</option>
                  {['Critical', 'High', 'Medium', 'Low'].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <select value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">All Statuses</option>
                  {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <select value={filterDept} onChange={(e) => { setFilterDept(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">All Depts</option>
                  {departments.map((d) => <option key={d.code} value={d.code}>{d.code}</option>)}
                </select>
                <select value={filterDup} onChange={(e) => { setFilterDup(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="">Duplicate Status</option>
                  <option value="likely_duplicate">Likely duplicate</option>
                  <option value="possible_duplicate">Possible duplicate</option>
                  <option value="separate_incident">Separate</option>
                </select>
                <select value={sortBy} onChange={(e) => { setSortBy(e.target.value); setPage(1); }} className="px-2 py-1.5 border border-slate-200 rounded-lg bg-white">
                  <option value="newest">Sort: Newest</option>
                  <option value="priority">Sort: Priority</option>
                  <option value="reporters">Sort: Reporters</option>
                  <option value="age">Sort: Oldest</option>
                </select>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                      <th className="py-2.5 px-4 font-medium">ID</th>
                      <th className="py-2.5 px-3 font-medium">Description / Language</th>
                      <th className="py-2.5 px-3 font-medium">Category & Area</th>
                      <th className="py-2.5 px-3 font-medium">Duplicate Status</th>
                      <th className="py-2.5 px-3 font-medium text-right">Priority</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loadingTable ? (
                      <tr><td colSpan={6} className="py-10 text-center text-slate-400">Loading complaints...</td></tr>
                    ) : complaints.length === 0 ? (
                      <tr><td colSpan={6} className="py-10 text-center text-slate-400">No complaints match your filters.</td></tr>
                    ) : (
                      complaints.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedIncidentId(c.incident_id)}
                          className="hover:bg-teal-50/30 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">
                            <div>{c.id}</div>
                            <div className="text-[10px] text-slate-400">{c.incident_id}</div>
                          </td>
                          <td className="py-3 px-3 max-w-[300px]">
                            <div className="text-slate-900 truncate">{c.translated_text}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {c.language} · {formatShortDate(c.submitted_at)}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                            <div>{c.category}</div>
                            <div className="text-[11px] text-slate-500">{c.street}, {c.locality}</div>
                          </td>
                          <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                            <div>{c.duplicate_status.replace(/_/g, ' ')}</div>
                            <div className="text-[11px] text-slate-400">Img: {c.image_verification_status.replace(/_/g, ' ')}</div>
                          </td>
                          <td className={`py-3 px-3 text-right font-semibold tabular-nums whitespace-nowrap ${getPriorityTextClass(c.priority_level)}`}>
                            {c.priority_score} ({c.priority_level})
                          </td>
                          <td className={`py-3 px-4 font-medium whitespace-nowrap ${getStatusTextClass(c.incident_status)}`}>
                            {c.incident_status}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                <span>Showing page {page} of {totalPages} ({totalComplaints} matching complaints)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* INCIDENT CLUSTERS */}
        {tab === 'clusters' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-900">
                Grouped Incident Clusters ({clusters.length})
              </div>
              <span className="text-xs text-slate-500">Click any cluster to inspect, split, or merge reports</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                    <th className="py-2.5 px-4 font-medium">Incident ID</th>
                    <th className="py-2.5 px-3 font-medium">Title & Category</th>
                    <th className="py-2.5 px-3 font-medium">Location</th>
                    <th className="py-2.5 px-3 font-medium text-right">Total</th>
                    <th className="py-2.5 px-3 font-medium text-right">Unique</th>
                    <th className="py-2.5 px-3 font-medium text-right">Repeated</th>
                    <th className="py-2.5 px-3 font-medium text-right">Confirmed</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {clusters.map((inc) => (
                    <tr
                      key={inc.id}
                      onClick={() => setSelectedIncidentId(inc.id)}
                      className="hover:bg-teal-50/30 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4 font-mono text-slate-700 whitespace-nowrap">{inc.id}</td>
                      <td className="py-3 px-3 max-w-[280px]">
                        <div className="font-medium text-slate-900 truncate">{inc.title}</div>
                        <div className="text-[11px] text-slate-500">{inc.category}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{inc.street}, {inc.locality}</td>
                      <td className="py-3 px-3 text-right font-semibold tabular-nums text-slate-900">{inc.total_complaints}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-teal-700 font-medium">{inc.unique_reporters}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-500">{inc.repeated_submissions ?? 0}</td>
                      <td className="py-3 px-3 text-right tabular-nums text-slate-700">{inc.community_confirmations}</td>
                      <td className={`py-3 px-4 font-medium whitespace-nowrap ${getStatusTextClass(inc.status)}`}>
                        {inc.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* PRIORITY QUEUE */}
        {tab === 'priority' && (
          <div className="space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    Active Priority Queue ({priorityQueue.length})
                  </div>
                  <span className="text-xs text-slate-500">
                    Dynamic 0–100 score combining unique citizens, recent frequency, safety risk, unresolved time, and recurrence
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPrioritySettings((s) => !s)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  {showPrioritySettings ? 'Hide Scoring Rules' : 'Configure Scoring Rules'}
                </button>
              </div>

              {showPrioritySettings && (
                <form onSubmit={handleSavePriorityConfig} className="p-5 bg-slate-50 border-b border-slate-200 space-y-4 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                    {([
                      ['unique_reporters', 'Unique Reporters Wt'],
                      ['recent_frequency', 'Recent 24h/7d Wt'],
                      ['severity_safety', 'Severity & Safety Wt'],
                      ['time_unresolved', 'Unresolved Age Wt'],
                      ['recurrence', 'Recurrence Wt'],
                    ] as const).map(([key, label]) => (
                      <label key={key} className="block space-y-1">
                        <span className="text-slate-600 font-medium">{label}</span>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={priorityConfig.weights[key]}
                          onChange={(e) =>
                            setPriorityConfig((prev) => ({
                              ...prev,
                              weights: { ...prev.weights, [key]: Number(e.target.value) || 0 },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg tabular-nums"
                        />
                      </label>
                    ))}
                    <label className="block space-y-1">
                      <span className="text-slate-600 font-medium">Reporter Cap</span>
                      <input
                        type="number"
                        min={2}
                        max={100}
                        value={priorityConfig.reporter_cap}
                        onChange={(e) =>
                          setPriorityConfig((prev) => ({
                            ...prev,
                            reporter_cap: Math.max(2, Number(e.target.value) || 12),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-lg">
                    {([
                      ['medium_min', 'Medium Min Score'],
                      ['high_min', 'High Min Score'],
                      ['critical_min', 'Critical Min Score'],
                    ] as const).map(([key, label]) => (
                      <label key={key} className="block space-y-1">
                        <span className="text-slate-600 font-medium">{label}</span>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={priorityConfig.thresholds[key]}
                          onChange={(e) =>
                            setPriorityConfig((prev) => ({
                              ...prev,
                              thresholds: { ...prev.thresholds, [key]: Number(e.target.value) || 0 },
                            }))
                          }
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg tabular-nums"
                        />
                      </label>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      Total weight sum:{' '}
                      {Object.values(priorityConfig.weights).reduce((a, b) => a + b, 0)}{' '}
                      (normalized to 0–100 automatically on save)
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPriorityConfig(DEFAULT_CONFIG_STATE)}
                        className="px-3 py-1.5 border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        Reset Defaults (35/15/30/10/10)
                      </button>
                      <button
                        type="submit"
                        disabled={savingConfig}
                        className="px-3.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white font-semibold rounded-lg cursor-pointer disabled:opacity-60"
                      >
                        {savingConfig ? 'Recalculating...' : 'Save & Recalculate All'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              <div className="divide-y divide-slate-100">
                {priorityQueue.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedIncidentId(item.id)}
                    className="w-full text-left px-5 py-4 hover:bg-slate-50 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className="font-mono">{item.id}</span>
                        <span>·</span>
                        <span>{item.category}</span>
                        <span>·</span>
                        <span>{item.street}, {item.locality}</span>
                        <span>·</span>
                        <span>{item.total_complaints} report(s) / {item.unique_reporters} unique</span>
                        {item.safety_flag === 1 && (
                          <span className="font-semibold text-red-700 inline-flex items-center gap-0.5">
                            · <ShieldAlert className="w-3 h-3" /> Safety Hazard
                          </span>
                        )}
                        {item.flagged_for_review === 1 && (
                          <span className="font-semibold text-amber-700">· Flagged for Review</span>
                        )}
                      </div>
                      <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                      {item.priority_breakdown?.explanation && item.priority_breakdown.explanation.length > 0 && (
                        <div className="text-xs text-slate-600">
                          {item.priority_breakdown.explanation.slice(0, 3).join(' · ')}
                        </div>
                      )}
                    </div>
                    <div className="flex md:flex-col items-center md:items-end gap-1.5 shrink-0 tabular-nums">
                      <span className={`text-base font-bold ${getPriorityTextClass(item.priority_level)}`}>
                        {item.priority_score}/100 ({item.priority_level})
                      </span>
                      <span className={`text-xs font-medium ${getStatusTextClass(item.status)}`}>
                        {item.status} · {item.department_name || 'Unassigned'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* WORK PROGRESS */}
        {tab === 'work-tracking' && (
          <AdminWorkProgressTab
            complaints={useSupabaseAdminMode ? sbComplaints : recentComplaints}
            useSupabaseAdminMode={useSupabaseAdminMode}
            onRefresh={refreshActiveView}
            onOpenIncident={(incidentId) => setSelectedIncidentId(incidentId)}
            onNotify={onNotify}
          />
        )}

        {/* DEPARTMENT ASSIGNMENT */}
        {tab === 'departments' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {departments.map((d) => {
                const count = workItems.filter((w) => w.assigned_department_code === d.code).length;
                const openCount = workItems.filter(
                  (w) =>
                    w.assigned_department_code === d.code &&
                    !['Resolved', 'Closed', 'Rejected'].includes(w.status)
                ).length;
                const selected = deptAssignFilter === d.code;
                return (
                  <button
                    key={d.code}
                    type="button"
                    onClick={() => setDeptAssignFilter(selected ? '' : d.code)}
                    className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-teal-50 border-teal-600'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-mono text-slate-500">{d.code} · SLA {d.sla_hours}h</div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">{d.name}</div>
                    <div className="text-xs text-slate-600 mt-2 tabular-nums">
                      {openCount} active · {count} total assigned
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="text-sm font-semibold text-slate-900">
                  {deptAssignFilter
                    ? `Incidents assigned to ${deptAssignFilter}`
                    : 'All Active & Unassigned Incidents'}
                </div>
                {deptAssignFilter && (
                  <button
                    type="button"
                    onClick={() => setDeptAssignFilter('')}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Show all
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200 bg-slate-50">
                      <th className="py-2.5 px-4 font-medium">Incident</th>
                      <th className="py-2.5 px-3 font-medium">Area</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 px-3 font-medium">Current Dept</th>
                      <th className="py-2.5 px-4 font-medium">Assign Department</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workItems
                      .filter((w) => !deptAssignFilter || w.assigned_department_code === deptAssignFilter)
                      .slice(0, 60)
                      .map((w) => {
                        const selectedDept =
                          inlineAssignDept[w.id] ?? w.assigned_department_code ?? departments[0]?.code ?? 'ROADS';
                        return (
                          <tr key={w.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4 max-w-[280px]">
                              <button
                                type="button"
                                onClick={() => setSelectedIncidentId(w.id)}
                                className="text-left hover:underline cursor-pointer"
                              >
                                <div className="font-mono text-[10px] text-slate-500">{w.id}</div>
                                <div className="font-medium text-slate-900 truncate">{w.title}</div>
                              </button>
                            </td>
                            <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{w.locality}</td>
                            <td className={`py-3 px-3 font-medium whitespace-nowrap ${getStatusTextClass(w.status)}`}>
                              {w.status}
                            </td>
                            <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                              {w.department_name || 'Unassigned'}
                            </td>
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <select
                                  value={selectedDept}
                                  onChange={(e) =>
                                    setInlineAssignDept((prev) => ({ ...prev, [w.id]: e.target.value }))
                                  }
                                  className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                                >
                                  {departments.map((d) => (
                                    <option key={d.code} value={d.code}>{d.name}</option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => void handleQuickAssign(w.id, selectedDept)}
                                  className="px-2.5 py-1 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded cursor-pointer"
                                >
                                  Assign
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ANALYTICS */}
        {tab === 'analytics' && <AdminAnalyticsTab onFilterComplaints={applyCrossFilter} />}

        {/* FULL HOTSPOT MAP */}
        {tab === 'map' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 bg-white p-3.5 rounded-xl border border-slate-200 text-xs">
              <select value={mapCat} onChange={(e) => setMapCat(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                <option value="">All Categories</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={mapPriority} onChange={(e) => setMapPriority(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                <option value="">All Priorities</option>
                {['Critical', 'High', 'Medium', 'Low'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select value={mapStatus} onChange={(e) => setMapStatus(e.target.value)} className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white">
                <option value="">All Statuses</option>
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setMapColorBy('priority')}
                  className={`px-2 py-1 rounded cursor-pointer ${
                    mapColorBy === 'priority' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Priority
                </button>
                <button
                  type="button"
                  onClick={() => setMapColorBy('status')}
                  className={`px-2 py-1 rounded cursor-pointer ${
                    mapColorBy === 'status' ? 'bg-slate-900 text-white' : 'text-slate-600'
                  }`}
                >
                  Status
                </button>
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer ml-1">
                <input type="checkbox" checked={showHeatmap} onChange={(e) => setShowHeatmap(e.target.checked)} />
                Density Heatmap
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={preciseCoords} onChange={(e) => setPreciseCoords(e.target.checked)} />
                Precise Admin Coordinates
              </label>
              <span className="ml-auto text-slate-500 tabular-nums">{mapIncidents.length} incidents plotted</span>
            </div>

            <LeafletMap
              mode="hotspots"
              incidents={mapIncidents}
              colorBy={mapColorBy}
              showHeatmap={showHeatmap}
              showLegend
              showAreaSearch
              selectedArea={mapArea}
              onAreaSelect={(area) => setMapArea(area)}
              heightClass="h-[540px]"
              onSelectIncident={(inc) => setSelectedIncidentId(inc.id)}
            />
          </div>
        )}

        {/* IMAGE VERIFICATION */}
        {tab === 'images' && <ImageQueueTab onNotify={onNotify} />}
      </main>

      <AdminIncidentDrawer
        incidentId={selectedIncidentId}
        departments={departments}
        onClose={() => setSelectedIncidentId(null)}
        onUpdated={refreshActiveView}
        onNotify={onNotify}
      />
    </div>
  );
}
