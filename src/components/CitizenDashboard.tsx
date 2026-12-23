import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  ClipboardList,
  LayoutDashboard,
  MapPin,
  PlusCircle,
  Search,
  User as UserIcon,
  LogOut,
  CheckCheck,
  Shield,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useSupabase } from '../lib/SupabaseContext';
import {
  fetchComplaintUpdates,
  subscribeCitizenComplaints,
  subscribeIncidents,
  updateCitizenProfileSupabase,
} from '../lib/supabaseService';
import { requireSupabase } from '../lib/supabase';
import { useLiveUpdates } from '../lib/liveUpdates';
import { matchCitizenComplaintRoute } from '../lib/router';
import {
  LOCALITIES,
  formatDateTimeShort,
  formatShortDate,
  getDefaultProgressForStatus,
  getProgressBarColorClass,
  getStatusTextClass,
  type CitizenSummary,
  type ComplaintItem,
  type NotificationItem,
  type ProgressUpdate,
  type User,
} from '../types';
import CitizenComplaintTracker from './CitizenComplaintTracker';
import CitizenPortal from './CitizenPortal';
import ComplaintImage from './ComplaintImage';

interface CitizenDashboardProps {
  pathname: string;
  user: User | null;
  onNavigate: (to: string, replace?: boolean) => void;
  onRequestAuth: (tab?: 'demo' | 'login' | 'register') => void;
  onSignOut: () => void;
  onUserUpdated: (user: User) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

type CitizenSection =
  | 'dashboard'
  | 'report'
  | 'complaints'
  | 'nearby'
  | 'track'
  | 'notifications'
  | 'profile'
  | 'detail';

function getSection(pathname: string): CitizenSection {
  if (matchCitizenComplaintRoute(pathname)) return 'detail';
  if (pathname === '/citizen/report') return 'report';
  if (pathname === '/citizen/complaints') return 'complaints';
  if (pathname === '/citizen/nearby') return 'nearby';
  if (pathname === '/citizen/track') return 'track';
  if (pathname === '/citizen/notifications') return 'notifications';
  if (pathname === '/citizen/profile') return 'profile';
  return 'dashboard';
}

interface ProfileData {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  locality: string;
  role: 'citizen' | 'admin';
  is_demo?: number;
}

export default function CitizenDashboard({
  pathname,
  user,
  onNavigate,
  onRequestAuth,
  onSignOut,
  onUserUpdated,
  onNotify,
}: CitizenDashboardProps) {
  const { supabaseUser } = useSupabase();
  const section = getSection(pathname);
  const trackedId = matchCitizenComplaintRoute(pathname);

  const [summary, setSummary] = useState<CitizenSummary | null>(null);
  const [complaints, setComplaints] = useState<ComplaintItem[]>([]);
  const [sbIncidentsMap, setSbIncidentsMap] = useState<Record<string, { status: string; progress_percentage?: number; title: string; priority_level: string; priority_score: number; department_name?: string | null; latest_public_update?: string | null }>>({});
  const [updatesByComplaint, setUpdatesByComplaint] = useState<Record<string, ProgressUpdate[]>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [dbError, setDbError] = useState<string | null>(null);

  // My Complaints filter
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Track lookup
  const [lookupId, setLookupId] = useState('');

  // Profile form
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileLocality, setProfileLocality] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const loadSummaryAndNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const [sumData, notifData] = await Promise.all([
        apiFetch<CitizenSummary>('/api/citizen/summary'),
        apiFetch<{ items: NotificationItem[]; unread_count: number }>('/api/notifications'),
      ]);
      setSummary(sumData);
      setNotifications(notifData.items);
      setUnreadCount(notifData.unread_count);
    } catch {
      // Silently ignore during background refresh
    }
  }, [user?.id]);

  const loadMyComplaints = useCallback(async () => {
    if (!user) return;
    try {
      const data = await apiFetch<ComplaintItem[]>('/api/complaints/mine');
      setComplaints(data);
    } catch {
      // Handled gracefully
    }
  }, [user?.id]);

  const loadProfile = useCallback(async () => {
    if (!user) return;
    try {
      const p = await apiFetch<ProfileData>('/api/citizen/profile');
      setProfileName(p.name || '');
      setProfileEmail(p.email || '');
      setProfilePhone(p.phone || '');
      setProfileLocality(p.locality || '');
    } catch {
      // Handled gracefully
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      setSummary(null);
      setComplaints([]);
      setNotifications([]);
      setUnreadCount(0);
      setDbError(null);
      return;
    }
    if (supabaseUser) {
      setDbError(null);
      const unsubInc = subscribeIncidents(
        (items) => {
          const next: Record<string, { status: string; progress_percentage?: number; title: string; priority_level: string; priority_score: number; department_name?: string | null; latest_public_update?: string | null }> = {};
          for (const inc of items) {
            next[inc.id] = {
              status: inc.status,
              progress_percentage: inc.progress_percentage,
              title: inc.title,
              priority_level: inc.priority_level,
              priority_score: inc.priority_score,
              department_name: inc.department_name,
              latest_public_update: inc.latest_public_update,
            };
          }
          setSbIncidentsMap(next);
        },
        (err) => {
          setDbError(err.message);
        }
      );
      const unsubReports = subscribeCitizenComplaints(
        supabaseUser.id,
        (rows) => {
          setDbError(null);
          setComplaints(rows);
        },
        (err) => {
          setDbError(err.message);
        }
      );
      return () => {
        unsubInc();
        unsubReports();
      };
    }
    void loadSummaryAndNotifications();
    void loadMyComplaints();
  }, [user?.id, supabaseUser, refreshSignal, loadSummaryAndNotifications, loadMyComplaints]);

  // Load live progress update history for all of the citizen's complaints (Supabase RLS scoped to owner)
  useEffect(() => {
    if (!supabaseUser || complaints.length === 0) {
      setUpdatesByComplaint({});
      return;
    }
    let active = true;
    const loadUpdates = async () => {
      try {
        const entries = await Promise.all(
          complaints.slice(0, 30).map(async (c) => {
            const rows = await fetchComplaintUpdates({
              complaintId: c.id,
              incidentId: c.incident_id,
            });
            return [c.id, rows] as const;
          })
        );
        if (!active) return;
        const map: Record<string, ProgressUpdate[]> = {};
        for (const [id, rows] of entries) {
          map[id] = rows;
        }
        setUpdatesByComplaint(map);
      } catch {
        // Keep complaint list visible even if history query fails temporarily
      }
    };
    void loadUpdates();

    const client = requireSupabase();
    const channel = client
      .channel(`citizen-timeline-${supabaseUser.id.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'complaint_updates' },
        () => {
          void loadUpdates();
        }
      )
      .subscribe();

    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [supabaseUser, complaints, refreshSignal]);

  // Keep citizen KPI summary synced live with Supabase Realtime complaint snapshots
  useEffect(() => {
    if (!supabaseUser) return;
    const enriched = complaints.map((c) => {
      const inc = c.incident_id ? sbIncidentsMap[c.incident_id] : undefined;
      const effStatus = c.status || c.incident_status || inc?.status || 'Submitted';
      return {
        ...c,
        incident_status: effStatus,
        incident_title: inc?.title || c.incident_title,
        priority_level: inc?.priority_level || c.priority_level,
        priority_score: inc?.priority_score ?? c.priority_score,
        department_name: inc?.department_name || c.department_name,
        latest_public_update: c.latest_admin_remark || c.latest_public_update || inc?.latest_public_update,
      };
    });
    const total = enriched.length;
    const submitted = enriched.filter((c) => ['Submitted', 'Under Review'].includes(c.incident_status || 'Submitted')).length;
    const inProgress = enriched.filter((c) => ['Assigned', 'In Progress', 'Reopened'].includes(c.incident_status || '')).length;
    const resolved = enriched.filter((c) => ['Resolved', 'Closed'].includes(c.incident_status || '')).length;
    setSummary({
      total_complaints: total,
      submitted_complaints: submitted,
      in_progress_complaints: inProgress,
      resolved_complaints: resolved,
      unread_notifications: unreadCount,
    });
  }, [supabaseUser, complaints, sbIncidentsMap, unreadCount]);

  useEffect(() => {
    if (section === 'profile' && user) {
      if (supabaseUser) {
        setProfileName(user.name || '');
        setProfileEmail(user.email || '');
        setProfileLocality(user.locality || 'MVP Colony');
      } else {
        void loadProfile();
      }
    }
  }, [section, user, supabaseUser, loadProfile]);

  useLiveUpdates(
    Boolean(user) && !supabaseUser,
    (evt) => {
      if (
        evt.event === 'incident:updated' ||
        evt.event === 'notification:created' ||
        evt.event === 'complaint:created'
      ) {
        void loadSummaryAndNotifications();
        void loadMyComplaints();
        setRefreshSignal((s) => s + 1);
        if (evt.event === 'notification:created' && typeof evt.data.title === 'string') {
          onNotify(evt.data.title, 'success');
        }
      }
    },
    () => {
      void loadSummaryAndNotifications();
      void loadMyComplaints();
      setRefreshSignal((s) => s + 1);
    }
  );

  const handleMarkRead = async (id: string) => {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      void loadSummaryAndNotifications();
    } catch {
      // Ignore
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      void loadSummaryAndNotifications();
      onNotify('All notifications marked as read.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update notifications', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      if (supabaseUser) {
        await updateCitizenProfileSupabase(supabaseUser.id, {
          name: profileName,
          locality: profileLocality,
        });
        onUserUpdated({
          ...user!,
          name: profileName,
          locality: profileLocality,
        });
      } else {
        const updated = await apiFetch<ProfileData>('/api/citizen/profile', {
          method: 'PATCH',
          body: JSON.stringify({
            name: profileName,
            phone: profilePhone,
            locality: profileLocality,
          }),
        });
        onUserUpdated({
          ...user!,
          name: updated.name,
          locality: updated.locality,
        });
      }
      onNotify('Profile updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const hydratedComplaints = supabaseUser
    ? complaints.map((c) => {
        const inc = c.incident_id ? sbIncidentsMap[c.incident_id] : undefined;
        const effStatus = c.status || c.incident_status || inc?.status || 'Submitted';
        const effProgress =
          effStatus === 'Resolved' || effStatus === 'Closed'
            ? 100
            : typeof c.progress_percentage === 'number'
            ? c.progress_percentage
            : typeof inc?.progress_percentage === 'number'
            ? inc.progress_percentage
            : getDefaultProgressForStatus(effStatus);
        return {
          ...c,
          status: effStatus,
          incident_status: effStatus,
          progress_percentage: effProgress,
          incident_title: inc?.title || c.incident_title,
          priority_level: inc?.priority_level || c.priority_level,
          priority_score: inc?.priority_score ?? c.priority_score,
          department_name: inc?.department_name || c.department_name,
          latest_public_update:
            c.latest_admin_remark || c.latest_public_update || inc?.latest_public_update || null,
          latest_public_update_at: c.updated_at || c.latest_public_update_at || c.submitted_at,
        };
      })
    : complaints;

  const filteredComplaints = hydratedComplaints.filter((c) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesQuery =
      !q ||
      c.id.toLowerCase().includes(q) ||
      (c.title || '').toLowerCase().includes(q) ||
      (c.incident_title || '').toLowerCase().includes(q) ||
      c.translated_text.toLowerCase().includes(q) ||
      c.street.toLowerCase().includes(q) ||
      c.locality.toLowerCase().includes(q);
    const matchesStatus = !statusFilter || (c.incident_status || 'Submitted') === statusFilter;
    return matchesQuery && matchesStatus;
  });

  const NAV_ITEMS: Array<{ id: CitizenSection; label: string; path: string; icon: typeof LayoutDashboard; count?: number }> = [
    { id: 'dashboard', label: 'Dashboard', path: '/citizen/dashboard', icon: LayoutDashboard },
    { id: 'report', label: 'Report Complaint', path: '/citizen/report', icon: PlusCircle },
    { id: 'complaints', label: 'My Complaints', path: '/citizen/complaints', icon: ClipboardList },
    { id: 'nearby', label: 'Nearby Issues', path: '/citizen/nearby', icon: MapPin },
    { id: 'track', label: 'Track Complaint', path: '/citizen/track', icon: Search },
    { id: 'notifications', label: 'Notifications', path: '/citizen/notifications', icon: Bell, count: unreadCount },
    { id: 'profile', label: 'Profile', path: '/citizen/profile', icon: UserIcon },
  ];

  const requireSignInView = !user && section !== 'nearby';

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* Citizen Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-white border-r border-slate-200 shrink-0 sticky top-0 h-screen">
        <div className="h-[60px] px-5 border-b border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={() => onNavigate('/citizen/dashboard')}
            className="text-lg font-display font-bold tracking-tight text-slate-900 cursor-pointer whitespace-nowrap"
          >
            CivicPulse AI
          </button>
        </div>

        <div className="px-5 py-3.5 border-b border-slate-100">
          <div className="text-[11px] font-medium text-teal-700 uppercase tracking-wider">Citizen Portal</div>
          <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
            {user ? user.name : 'Public Visitor'}
          </div>
          {user && <div className="text-xs text-slate-500 truncate">{user.locality}</div>}
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id || (section === 'detail' && item.id === 'complaints');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.path)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active ? 'bg-teal-600 text-white' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.count && item.count > 0 ? (
                  <span
                    className={`text-[11px] font-semibold tabular-nums px-1.5 py-0.5 rounded ${
                      active ? 'bg-white/20 text-white' : 'bg-teal-50 text-teal-700'
                    }`}
                  >
                    {item.count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-1.5">
          <button
            type="button"
            onClick={() => onNavigate(user?.role === 'admin' ? '/admin/dashboard' : '/admin/login')}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer whitespace-nowrap"
          >
            <Shield className="w-4 h-4 shrink-0" />
            <span>Admin Console</span>
          </button>
          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Sign Out</span>
            </button>
          ) : (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => onNavigate('/citizen/login')}
                className="w-full py-2.5 px-3 rounded-lg text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 cursor-pointer whitespace-nowrap"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/citizen/register')}
                className="w-full py-2 px-3 rounded-lg text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Create Account
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="lg:hidden sticky top-0 z-30 h-[56px] bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => onNavigate('/citizen/dashboard')}
          className="text-base font-display font-bold tracking-tight text-slate-900 whitespace-nowrap cursor-pointer"
        >
          CivicPulse AI
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/citizen/notifications')}
            className="relative p-2 text-slate-600 hover:text-slate-900 cursor-pointer"
            aria-label="Notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute top-1 right-1 text-[10px] font-bold text-teal-700 tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>
          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('/citizen/login')}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 rounded-lg whitespace-nowrap cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10">
        {section === 'detail' && trackedId ? (
          user ? (
            <CitizenComplaintTracker
              complaintId={trackedId}
              refreshSignal={refreshSignal}
              onBack={() => onNavigate('/citizen/complaints')}
              onNotify={onNotify}
            />
          ) : (
            <SignInGate onNavigate={onNavigate} title="Sign in to track your complaint" />
          )
        ) : requireSignInView ? (
          <div className="max-w-3xl mx-auto space-y-6 py-6">
            <SignInGate
              onNavigate={onNavigate}
              title="Welcome to CivicPulse AI Citizen Portal"
              subtitle="Sign in or create a citizen account to submit complaints, receive live progress notifications, and track resolutions."
            />
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => onNavigate('/citizen/nearby')}
                className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
              >
                Or browse public nearby issues without signing in →
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-6xl mx-auto space-y-6">
            {dbError && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="font-semibold">Unable to load complaints from Supabase</div>
                  <div className="font-mono text-[11px] break-all">{dbError}</div>
                  {dbError.includes('42501') && (
                    <p className="text-red-700 pt-0.5">
                      Run <code className="bg-red-100 px-1 rounded">supabase/fix_dashboard_permissions.sql</code> in the Supabase SQL Editor to grant authenticated table access while keeping RLS enabled.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDbError(null);
                    setRefreshSignal((s) => s + 1);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white border border-red-300 text-red-800 font-semibold hover:bg-red-100 shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}
            {/* DASHBOARD OVERVIEW */}
            {section === 'dashboard' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                  <div>
                    <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                      Citizen Dashboard
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Welcome back, {user?.name} · {user?.locality}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('/citizen/report')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <PlusCircle className="w-4 h-4" />
                    Report Complaint
                  </button>
                </div>

                {/* 4 Required Stats */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    { label: 'Total Complaints', value: summary?.total_complaints ?? 0 },
                    { label: 'Submitted Complaints', value: summary?.submitted_complaints ?? 0 },
                    { label: 'In-Progress Complaints', value: summary?.in_progress_complaints ?? 0, accent: 'text-teal-700' },
                    { label: 'Resolved Complaints', value: summary?.resolved_complaints ?? 0, accent: 'text-emerald-700' },
                  ].map((card) => (
                    <div key={card.label} className="bg-white rounded-xl border border-slate-200 p-4">
                      <div className="text-xs text-slate-500">{card.label}</div>
                      <div className={`text-2xl font-bold tabular-nums mt-1 ${card.accent || 'text-slate-900'}`}>
                        {card.value}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                  <div className="xl:col-span-8 bg-white rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">Recent Complaints</h2>
                      <button
                        type="button"
                        onClick={() => onNavigate('/citizen/complaints')}
                        className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        View all →
                      </button>
                    </div>
                    {complaints.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500 space-y-3">
                        <p>You have not submitted any complaints yet.</p>
                        <button
                          type="button"
                          onClick={() => onNavigate('/citizen/report')}
                          className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-lg cursor-pointer"
                        >
                          Submit Your First Complaint
                        </button>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {hydratedComplaints.slice(0, 6).map((c) => {
                          const effStatus = c.status || c.incident_status || 'Submitted';
                          const pct =
                            effStatus === 'Resolved' || effStatus === 'Closed'
                              ? 100
                              : typeof c.progress_percentage === 'number'
                              ? c.progress_percentage
                              : getDefaultProgressForStatus(effStatus);
                          return (
                            <div
                              key={c.id}
                              className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                            >
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                                  {c.id} · Updated {formatDateTimeShort(c.updated_at || c.submitted_at)}
                                </div>
                                <div className="text-sm font-semibold text-slate-900 truncate">
                                  {c.title || c.incident_title || c.category}
                                </div>
                                <div className="text-xs text-slate-600 truncate">
                                  {c.department_name || 'Pending assignment'} ·{' '}
                                  <span className={`font-semibold ${getStatusTextClass(effStatus)}`}>
                                    {effStatus}
                                  </span>{' '}
                                  <span className="font-mono text-[11px] text-slate-700 tabular-nums">({pct}%)</span>
                                </div>
                                <div className="h-1.5 w-full max-w-xs rounded-full bg-slate-200 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${getProgressBarColorClass(effStatus)}`}
                                    style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                                  />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => onNavigate(`/citizen/complaints/${encodeURIComponent(c.id)}`)}
                                className="px-3 py-1.5 text-xs font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 rounded-lg cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
                              >
                                Track →
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="xl:col-span-4 bg-white rounded-xl border border-slate-200 p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">Recent Notifications</h2>
                      <button
                        type="button"
                        onClick={() => onNavigate('/citizen/notifications')}
                        className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        See all
                      </button>
                    </div>
                    {notifications.length === 0 ? (
                      <p className="text-xs text-slate-500 py-4">No notifications yet.</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {notifications.slice(0, 5).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              if (!n.is_read) void handleMarkRead(n.id);
                              if (n.complaint_id) {
                                onNavigate(`/citizen/complaints/${encodeURIComponent(n.complaint_id)}`);
                              }
                            }}
                            className="w-full text-left py-2.5 hover:bg-slate-50 rounded transition-colors cursor-pointer"
                          >
                            <div className={`text-xs ${n.is_read ? 'text-slate-700 font-medium' : 'text-slate-900 font-semibold'}`}>
                              {n.title}
                            </div>
                            <div className="text-[11px] text-slate-500 line-clamp-2 mt-0.5">{n.message}</div>
                            <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                              {formatShortDate(n.created_at)}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* REPORT COMPLAINT */}
            {section === 'report' && (
              <>
                <div className="pb-4 border-b border-slate-200">
                  <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Report a Complaint</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Multilingual intake with AI duplicate detection, GPS verification, and live photo capture
                  </p>
                </div>
                <CitizenPortal
                  user={user}
                  onRequestAuth={onRequestAuth}
                  onNotify={onNotify}
                  externalSubTab="report"
                  hideHeaderTabs
                  onTrackComplaint={(id) => onNavigate(`/citizen/complaints/${encodeURIComponent(id)}`)}
                  onSubmitted={() => {
                    void loadSummaryAndNotifications();
                    void loadMyComplaints();
                  }}
                />
              </>
            )}

            {/* MY COMPLAINTS */}
            {section === 'complaints' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <h1 className="text-2xl font-bold text-slate-900 tracking-tight">My Complaints</h1>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {complaints.length} complaints submitted from your account
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('/citizen/report')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <PlusCircle className="w-4 h-4" />
                    New Complaint
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 bg-white p-3.5 rounded-xl border border-slate-200">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Search by ID, title, street, or description..."
                      className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">All Statuses</option>
                    {['Submitted', 'Under Review', 'Assigned', 'In Progress', 'Resolved', 'Closed', 'Reopened', 'Rejected'].map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                {filteredComplaints.length === 0 ? (
                  <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-500">
                    No matching complaints found.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredComplaints.map((c) => {
                      const effStatus = c.status || c.incident_status || 'Submitted';
                      const pct =
                        effStatus === 'Resolved' || effStatus === 'Closed'
                          ? 100
                          : typeof c.progress_percentage === 'number'
                          ? c.progress_percentage
                          : getDefaultProgressForStatus(effStatus);
                      const lastUpdated = c.updated_at || c.latest_public_update_at || c.submitted_at;
                      const latestRemark = c.latest_admin_remark || c.latest_public_update;
                      const timelineRows = updatesByComplaint[c.id] || [];

                      return (
                        <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                          <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                            <div className="flex items-start gap-4 min-w-0 flex-1">
                              {c.image_url && (
                                <div className="w-20 h-20 shrink-0 rounded-lg overflow-hidden">
                                  <ComplaintImage
                                    src={c.image_url}
                                    alt={c.title || c.id}
                                    className="w-20 h-20 object-cover rounded-lg border border-slate-200"
                                  />
                                </div>
                              )}
                              <div className="space-y-1 min-w-0 flex-1">
                                <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                                  {c.id} · Incident {c.incident_id} · Submitted {formatShortDate(c.submitted_at)}
                                </div>
                                <h3 className="text-base font-semibold text-slate-900">
                                  {c.title || c.incident_title || c.category}
                                </h3>
                                <p className="text-xs text-slate-600 line-clamp-2">{c.translated_text}</p>
                                <div className="text-xs text-slate-500 pt-0.5">
                                  {c.street}, {c.locality} · {c.department_name || 'Pending assignment'}
                                </div>
                              </div>
                            </div>

                            <div className="flex md:flex-col items-center md:items-end gap-2 shrink-0">
                              <span className={`text-sm font-bold whitespace-nowrap ${getStatusTextClass(effStatus)}`}>
                                {effStatus}
                              </span>
                              <span className="text-[11px] text-slate-500 tabular-nums">
                                Updated {formatDateTimeShort(lastUpdated)}
                              </span>
                              <button
                                type="button"
                                onClick={() => onNavigate(`/citizen/complaints/${encodeURIComponent(c.id)}`)}
                                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                              >
                                Full Timeline →
                              </button>
                            </div>
                          </div>

                          {/* Progress Percentage & Bar */}
                          <div className="space-y-1.5 pt-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-700">Work Progress</span>
                              <span className="font-bold text-slate-900 tabular-nums">{pct}% complete</span>
                            </div>
                            <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${getProgressBarColorClass(effStatus)}`}
                                style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                              />
                            </div>
                          </div>

                          {/* Latest Admin Remark */}
                          {latestRemark && (
                            <div
                              className={`text-xs rounded-lg px-3 py-2 border ${
                                effStatus === 'Rejected'
                                  ? 'bg-red-50 border-red-200 text-red-900'
                                  : effStatus === 'Resolved'
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                  : 'bg-teal-50/60 border-teal-100 text-teal-900'
                              }`}
                            >
                              <span className="font-semibold">Latest Admin Remark:</span> {latestRemark}
                            </div>
                          )}

                          {/* Compact Work Progress Timeline */}
                          {timelineRows.length > 0 && (
                            <div className="pt-2 border-t border-slate-100 space-y-2">
                              <div className="text-[11px] font-semibold text-slate-600">
                                Work Progress Timeline ({timelineRows.length})
                              </div>
                              <ol className="space-y-2 border-l-2 border-slate-200 pl-3.5 ml-1">
                                {timelineRows.slice(0, 4).map((u) => (
                                  <li key={u.id} className="relative text-xs">
                                    <span className="absolute -left-[19px] top-1.5 w-2.5 h-2.5 rounded-full bg-teal-600 border-2 border-white" />
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-medium text-slate-900">
                                        {u.status_snapshot || 'Update'}
                                        {typeof u.progress_percentage === 'number' && (
                                          <span className="ml-1.5 font-mono text-[10px] text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded tabular-nums">
                                            {u.progress_percentage}%
                                          </span>
                                        )}
                                      </span>
                                      <span className="text-[11px] text-slate-500 tabular-nums">
                                        {formatDateTimeShort(u.created_at)}
                                      </span>
                                    </div>
                                    <p className="text-slate-600 mt-0.5">{u.note}</p>
                                  </li>
                                ))}
                              </ol>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {/* NEARBY ISSUES */}
            {section === 'nearby' && (
              <>
                <div className="pb-4 border-b border-slate-200">
                  <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Nearby Issues</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Public incident feed with community verification · Approximate coordinates protect reporter privacy
                  </p>
                </div>
                <CitizenPortal
                  user={user}
                  onRequestAuth={onRequestAuth}
                  onNotify={onNotify}
                  externalSubTab="nearby"
                  hideHeaderTabs
                  onTrackComplaint={(id) => onNavigate(`/citizen/complaints/${encodeURIComponent(id)}`)}
                />
              </>
            )}

            {/* TRACK COMPLAINT LOOKUP */}
            {section === 'track' && (
              <div className="max-w-3xl space-y-6">
                <div className="pb-4 border-b border-slate-200">
                  <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Track Complaint</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter your unique Complaint ID to view live lifecycle stages and resolution evidence
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (lookupId.trim()) {
                      onNavigate(`/citizen/complaints/${encodeURIComponent(lookupId.trim())}`);
                    }
                  }}
                  className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col sm:flex-row gap-3"
                >
                  <input
                    type="text"
                    required
                    value={lookupId}
                    onChange={(e) => setLookupId(e.target.value)}
                    placeholder="Enter Complaint ID (e.g. CMP-0001)"
                    className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Open Tracker
                  </button>
                </form>

                {complaints.length > 0 && (
                  <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-100 text-xs font-semibold text-slate-700">
                      Your Recent Complaints
                    </div>
                    <div className="divide-y divide-slate-100">
                      {complaints.slice(0, 8).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onNavigate(`/citizen/complaints/${encodeURIComponent(c.id)}`)}
                          className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-mono text-slate-500">{c.id}</div>
                            <div className="text-sm font-medium text-slate-900 truncate">
                              {c.title || c.incident_title || c.category}
                            </div>
                          </div>
                          <span className={`text-xs font-semibold shrink-0 ${getStatusTextClass(c.incident_status)}`}>
                            {c.incident_status || 'Submitted'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* NOTIFICATIONS */}
            {section === 'notifications' && (
              <div className="max-w-4xl space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                  <div>
                    <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Notifications</h1>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {unreadCount} unread updates
                    </p>
                  </div>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllRead}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 rounded-lg cursor-pointer"
                    >
                      <CheckCheck className="w-4 h-4" />
                      Mark all as read
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-500">
                    You have no notifications yet. Status changes and resolution updates appear here automatically.
                  </div>
                ) : (
                  <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                          n.is_read ? 'bg-white' : 'bg-teal-50/40'
                        }`}
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="text-xs text-slate-500 tabular-nums">
                            {n.event_type.replace(/_/g, ' ')} · {formatShortDate(n.created_at)}
                            {!n.is_read ? ' · Unread' : ''}
                          </div>
                          <div className={`text-sm ${n.is_read ? 'font-medium text-slate-800' : 'font-semibold text-slate-900'}`}>
                            {n.title}
                          </div>
                          <p className="text-xs text-slate-600">{n.message}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {n.complaint_id && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!n.is_read) void handleMarkRead(n.id);
                                onNavigate(`/citizen/complaints/${encodeURIComponent(n.complaint_id!)}`);
                              }}
                              className="px-3 py-1.5 text-xs font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 rounded-lg cursor-pointer whitespace-nowrap"
                            >
                              View Complaint
                            </button>
                          )}
                          {!n.is_read && (
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(n.id)}
                              className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* PROFILE */}
            {section === 'profile' && (
              <div className="max-w-2xl space-y-5">
                <div className="pb-4 border-b border-slate-200">
                  <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Profile</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Your personal details remain private and are never shown to other citizens
                  </p>
                </div>

                <form onSubmit={handleSaveProfile} className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                    <input
                      type="email"
                      readOnly
                      value={profileEmail}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
                    <input
                      type="text"
                      value={profilePhone}
                      onChange={(e) => setProfilePhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Locality</label>
                    <select
                      value={profileLocality}
                      onChange={(e) => setProfileLocality(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                    >
                      {LOCALITIES.map((loc) => (
                        <option key={loc} value={loc}>{loc}</option>
                      ))}
                    </select>
                  </div>
                  <div className="pt-2">
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="px-5 py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer disabled:opacity-60"
                    >
                      {savingProfile ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white border-t border-slate-200 grid grid-cols-5">
        {(
          [
            { id: 'dashboard', label: 'Home', path: '/citizen/dashboard', icon: LayoutDashboard },
            { id: 'report', label: 'Report', path: '/citizen/report', icon: PlusCircle },
            { id: 'complaints', label: 'Mine', path: '/citizen/complaints', icon: ClipboardList },
            { id: 'nearby', label: 'Nearby', path: '/citizen/nearby', icon: MapPin },
            { id: 'profile', label: 'Profile', path: '/citizen/profile', icon: UserIcon },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = section === item.id || (section === 'detail' && item.id === 'complaints');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.path)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                active ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

function SignInGate({
  onNavigate,
  title,
  subtitle,
}: {
  onNavigate: (path: string) => void;
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-8 sm:p-10 text-center space-y-4 max-w-xl mx-auto">
      <UserIcon className="w-8 h-8 text-teal-700 mx-auto" />
      <h2 className="text-xl font-bold text-slate-900">{title}</h2>
      {subtitle && <p className="text-sm text-slate-600 leading-relaxed">{subtitle}</p>}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <button
          type="button"
          onClick={() => onNavigate('/citizen/login')}
          className="px-5 py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer"
        >
          Citizen Sign In
        </button>
        <button
          type="button"
          onClick={() => onNavigate('/citizen/register')}
          className="px-5 py-2.5 text-xs font-semibold text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
        >
          Create Citizen Account
        </button>
      </div>
    </div>
  );
}
