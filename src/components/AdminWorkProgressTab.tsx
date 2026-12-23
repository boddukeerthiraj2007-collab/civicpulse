import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Save,
  Search,
} from 'lucide-react';
import {
  adminSaveWorkProgress,
  fetchComplaintUpdates,
  subscribeComplaintUpdates,
} from '../lib/supabaseService';
import {
  ADMIN_MANUAL_STATUSES,
  formatDateTimeShort,
  formatShortDate,
  getDefaultProgressForStatus,
  getProgressBarColorClass,
  getStatusTextClass,
  type ComplaintItem,
  type ProgressUpdate,
} from '../types';
import ComplaintImage from './ComplaintImage';

type AdminWorkStatus = (typeof ADMIN_MANUAL_STATUSES)[number];

interface AdminWorkProgressTabProps {
  complaints: ComplaintItem[];
  useSupabaseAdminMode: boolean;
  onRefresh: () => void;
  onOpenIncident: (incidentId: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const PAGE_SIZE = 25;

function normalizeWorkStatus(status: string | undefined): AdminWorkStatus {
  if (
    status === 'Submitted' ||
    status === 'Under Review' ||
    status === 'Assigned' ||
    status === 'In Progress' ||
    status === 'Resolved' ||
    status === 'Rejected'
  ) {
    return status;
  }
  if (status === 'Closed') return 'Resolved';
  return 'Submitted';
}

export default function AdminWorkProgressTab({
  complaints,
  useSupabaseAdminMode,
  onRefresh,
  onOpenIncident,
  onNotify,
}: AdminWorkProgressTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Draft form state for the selected complaint
  const [draftStatus, setDraftStatus] = useState<AdminWorkStatus>('Submitted');
  const [draftProgress, setDraftProgress] = useState<number>(0);
  const [draftRemark, setDraftRemark] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  // History from Supabase `complaint_updates`
  const [history, setHistory] = useState<ProgressUpdate[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyScope, setHistoryScope] = useState<'complaint' | 'incident'>('complaint');

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: complaints.length };
    for (const s of ADMIN_MANUAL_STATUSES) counts[s] = 0;
    for (const c of complaints) {
      const key = normalizeWorkStatus(c.status || c.incident_status);
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }, [complaints]);

  const filteredComplaints = useMemo(() => {
    const q = search.trim().toLowerCase();
    return complaints
      .filter((c) => {
        const effStatus = normalizeWorkStatus(c.status || c.incident_status);
        if (statusFilter && effStatus !== statusFilter) return false;
        if (q) {
          const hay = `${c.id} ${c.incident_id || ''} ${c.title || ''} ${c.original_text || ''} ${c.translated_text || ''} ${c.street || ''} ${c.locality || ''} ${c.reporter_name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());
  }, [complaints, search, statusFilter]);

  const selectedComplaint = useMemo(() => {
    if (!selectedId) return filteredComplaints[0] || null;
    return (
      complaints.find((c) => c.id === selectedId) ||
      filteredComplaints[0] ||
      null
    );
  }, [selectedId, complaints, filteredComplaints]);

  // Sync draft editor when admin switches to a different complaint
  useEffect(() => {
    if (!selectedComplaint) return;
    const status = normalizeWorkStatus(selectedComplaint.status || selectedComplaint.incident_status);
    const pct =
      status === 'Resolved'
        ? 100
        : typeof selectedComplaint.progress_percentage === 'number'
        ? selectedComplaint.progress_percentage
        : getDefaultProgressForStatus(status);
    setDraftStatus(status);
    setDraftProgress(pct);
    setDraftRemark('');
    setSaveError(null);
    setSaveSuccess(null);
  }, [selectedComplaint?.id]);

  const loadHistory = useCallback(async () => {
    if (!useSupabaseAdminMode || !selectedComplaint) {
      setHistory([]);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const rows = await fetchComplaintUpdates(
        historyScope === 'complaint'
          ? { complaintId: selectedComplaint.id, complaintOnly: true }
          : { complaintId: selectedComplaint.id, incidentId: selectedComplaint.incident_id }
      );
      setHistory(rows);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load update history.');
    } finally {
      setHistoryLoading(false);
    }
  }, [useSupabaseAdminMode, selectedComplaint?.id, selectedComplaint?.incident_id, historyScope]);

  // Subscribe to live complaint_updates for the selected complaint
  useEffect(() => {
    if (!useSupabaseAdminMode || !selectedComplaint) {
      setHistory([]);
      return;
    }
    setHistoryLoading(true);
    setHistoryError(null);
    const unsub = subscribeComplaintUpdates(
      historyScope === 'complaint'
        ? { complaintId: selectedComplaint.id }
        : { complaintId: selectedComplaint.id, incidentId: selectedComplaint.incident_id },
      (rows) => {
        const scoped =
          historyScope === 'complaint'
            ? rows.filter((r) => r.complaint_id === selectedComplaint.id)
            : rows;
        setHistory(scoped);
        setHistoryError(null);
        setHistoryLoading(false);
      },
      (err) => {
        setHistoryError(err.message);
        setHistoryLoading(false);
      }
    );
    return () => unsub();
  }, [useSupabaseAdminMode, selectedComplaint?.id, selectedComplaint?.incident_id, historyScope]);

  const handleStatusChange = (next: AdminWorkStatus) => {
    setDraftStatus(next);
    setSaveError(null);
    setSaveSuccess(null);
    if (next === 'Resolved') {
      setDraftProgress(100);
    } else if (next === 'Rejected' || next === 'Submitted') {
      setDraftProgress(0);
    } else if (draftProgress === 100 || draftProgress === 0) {
      setDraftProgress(getDefaultProgressForStatus(next));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedComplaint) return;

    setSaveError(null);
    setSaveSuccess(null);

    if (!useSupabaseAdminMode) {
      setSaveError('Sign in with an authorized Supabase administrator account to save work progress updates.');
      return;
    }

    const cleanRemark = draftRemark.trim();
    if (draftStatus === 'Rejected' && cleanRemark.length < 3) {
      setSaveError('Please enter a remark explaining why this complaint is being rejected.');
      return;
    }

    const effectiveProgress =
      draftStatus === 'Resolved'
        ? 100
        : Math.max(0, Math.min(100, Math.round(Number(draftProgress) || 0)));

    setSaving(true);
    try {
      const saved = await adminSaveWorkProgress({
        complaintId: selectedComplaint.id,
        newStatus: draftStatus,
        progressPercentage: effectiveProgress,
        remarks: cleanRemark,
      });

      setDraftProgress(saved.progress_percentage);
      setDraftStatus(normalizeWorkStatus(saved.new_status));
      setDraftRemark('');
      setSaveSuccess(
        `Saved to Supabase: ${saved.new_status} (${saved.progress_percentage}%) at ${formatDateTimeShort(saved.updated_at)}.`
      );
      onNotify(`${selectedComplaint.id} updated to ${saved.new_status} (${saved.progress_percentage}%).`, 'success');
      onRefresh();
      await loadHistory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save work progress update.';
      setSaveError(msg);
      onNotify(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  if (!useSupabaseAdminMode) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2">
        <AlertCircle className="w-7 h-7 text-amber-600 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900">Supabase Admin Session Required</h2>
        <p className="text-xs text-slate-600 max-w-md mx-auto">
          Sign in at <code className="font-mono bg-slate-100 px-1 rounded">/admin/login</code> with an authorized Supabase administrator account to view and update live work progress.
        </p>
      </div>
    );
  }

  const currentStatus = normalizeWorkStatus(
    selectedComplaint?.status || selectedComplaint?.incident_status
  );
  const currentProgress =
    currentStatus === 'Resolved'
      ? 100
      : typeof selectedComplaint?.progress_percentage === 'number'
      ? selectedComplaint.progress_percentage
      : getDefaultProgressForStatus(currentStatus);

  return (
    <div className="space-y-4">
      {/* Status Summary Filter Strip */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('');
            setVisibleCount(PAGE_SIZE);
          }}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer tabular-nums ${
            statusFilter === ''
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          All ({statusCounts.all || 0})
        </button>
        {ADMIN_MANUAL_STATUSES.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => {
              setStatusFilter(statusFilter === st ? '' : st);
              setVisibleCount(PAGE_SIZE);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer tabular-nums ${
              statusFilter === st
                ? 'bg-teal-600 text-white border-teal-600'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {st} ({statusCounts[st] || 0})
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            onRefresh();
            void loadHistory();
          }}
          className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Complaints List */}
        <div className="xl:col-span-5 bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-3.5 border-b border-slate-100 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                placeholder="Search complaint ID, location, or description..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>
            <div className="text-[11px] text-slate-500 tabular-nums">
              Showing {Math.min(visibleCount, filteredComplaints.length)} of {filteredComplaints.length} complaints
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
            {filteredComplaints.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No complaints match your search or status filter.
              </div>
            ) : (
              filteredComplaints.slice(0, visibleCount).map((c) => {
                const effStatus = normalizeWorkStatus(c.status || c.incident_status);
                const pct =
                  effStatus === 'Resolved'
                    ? 100
                    : typeof c.progress_percentage === 'number'
                    ? c.progress_percentage
                    : getDefaultProgressForStatus(effStatus);
                const isSelected = selectedComplaint?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full text-left p-4 transition-colors cursor-pointer space-y-2 ${
                      isSelected ? 'bg-teal-50/70 border-l-4 border-l-teal-600' : 'hover:bg-slate-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-semibold text-slate-800 truncate">
                          {c.id}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {formatShortDate(c.submitted_at)}
                        </div>
                      </div>
                      <span className={`text-[11px] font-semibold whitespace-nowrap ${getStatusTextClass(effStatus)}`}>
                        {effStatus}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-slate-900 line-clamp-2">
                      {c.title || c.incident_title || c.category}
                    </div>
                    <div className="text-[11px] text-slate-600 truncate">
                      {c.street ? `${c.street}, ` : ''}{c.locality}
                    </div>

                    <div className="space-y-1 pt-0.5">
                      <div className="flex items-center justify-between text-[10px] text-slate-500 tabular-nums">
                        <span>Progress</span>
                        <span className="font-semibold text-slate-700">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${getProgressBarColorClass(effStatus)}`}
                          style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })
            )}

            {filteredComplaints.length > visibleCount && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                  className="px-4 py-1.5 text-xs font-semibold text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-50 cursor-pointer"
                >
                  Load more ({filteredComplaints.length - visibleCount} remaining)
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Selected Complaint Details, Update Form & Complete History */}
        <div className="xl:col-span-7 space-y-5">
          {!selectedComplaint ? (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-xs text-slate-500">
              Select a complaint on the left to update its work progress.
            </div>
          ) : (
            <>
              {/* Complaint Snapshot Card */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                      <span className="font-semibold text-slate-900">{selectedComplaint.id}</span>
                      <span>·</span>
                      <span>Incident {selectedComplaint.incident_id}</span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                      {selectedComplaint.title || selectedComplaint.incident_title || selectedComplaint.category}
                    </h2>
                    <p className="text-xs text-slate-600 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <span>
                        {selectedComplaint.street ? `${selectedComplaint.street}, ` : ''}
                        {selectedComplaint.locality}
                        {selectedComplaint.landmark ? ` (near ${selectedComplaint.landmark})` : ''}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenIncident(selectedComplaint.incident_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-200 rounded-lg hover:bg-teal-50 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Incident Details
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-8 space-y-3 text-xs">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 mb-0.5">Description</div>
                      <p className="text-slate-800 leading-relaxed">{selectedComplaint.original_text}</p>
                      {selectedComplaint.translated_text &&
                        selectedComplaint.translated_text !== selectedComplaint.original_text && (
                          <div className="mt-2 p-2.5 rounded-lg bg-teal-50/50 border border-teal-100 text-slate-700">
                            <span className="font-semibold text-teal-800">English Translation:</span>{' '}
                            {selectedComplaint.translated_text}
                          </div>
                        )}
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <div className="text-[11px] text-slate-500">Submitted</div>
                        <div className="font-medium text-slate-900 tabular-nums">
                          {formatDateTimeShort(selectedComplaint.submitted_at)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Last Updated</div>
                        <div className="font-medium text-slate-900 tabular-nums">
                          {formatDateTimeShort(selectedComplaint.updated_at || selectedComplaint.submitted_at)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Current Work Status</div>
                        <div className={`font-semibold ${getStatusTextClass(currentStatus)}`}>
                          {currentStatus}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Current Completion</div>
                        <div className="font-semibold text-slate-900 tabular-nums">{currentProgress}%</div>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${getProgressBarColorClass(currentStatus)}`}
                          style={{ width: `${Math.max(0, Math.min(100, currentProgress))}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="sm:col-span-4">
                    <div className="text-[11px] font-medium text-slate-500 mb-1.5">Submitted Image</div>
                    {selectedComplaint.image_url ? (
                      <ComplaintImage
                        src={selectedComplaint.image_url}
                        alt={`Complaint ${selectedComplaint.id}`}
                        className="w-full h-36 object-cover rounded-lg border border-slate-200"
                        showStorageBadge
                      />
                    ) : (
                      <div className="w-full h-36 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 text-[11px] gap-1">
                        <ImageIcon className="w-5 h-5" />
                        <span>No image attached</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Update Work Progress Form */}
              <form
                onSubmit={handleSave}
                className="bg-white rounded-xl border border-slate-200 p-5 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-semibold text-slate-900">Update Work Progress</h3>
                  <span className="text-[11px] text-slate-500">Saved atomically to Supabase</span>
                </div>

                {saveError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-800 flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <div className="break-words">{saveError}</div>
                  </div>
                )}

                {saveSuccess && (
                  <div
                    role="status"
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-900 flex items-start gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    <div>{saveSuccess}</div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="wp-status" className="block font-medium text-slate-700 mb-1">
                      Work Status
                    </label>
                    <select
                      id="wp-status"
                      value={draftStatus}
                      onChange={(e) => handleStatusChange(e.target.value as AdminWorkStatus)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                    >
                      {ADMIN_MANUAL_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="wp-progress" className="font-medium text-slate-700">
                        Progress Percentage
                      </label>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {draftStatus === 'Resolved' ? 100 : draftProgress}%
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <input
                        id="wp-progress"
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={draftStatus === 'Resolved'}
                        value={draftStatus === 'Resolved' ? 100 : draftProgress}
                        onChange={(e) => setDraftProgress(Number(e.target.value))}
                        className="flex-1 accent-teal-600 disabled:opacity-50"
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        disabled={draftStatus === 'Resolved'}
                        value={draftStatus === 'Resolved' ? 100 : draftProgress}
                        onChange={(e) =>
                          setDraftProgress(
                            Math.max(0, Math.min(100, Number(e.target.value) || 0))
                          )
                        }
                        aria-label="Progress percentage number"
                        className="w-16 px-2 py-1.5 text-center border border-slate-300 rounded-lg tabular-nums bg-white disabled:bg-slate-100"
                      />
                    </div>
                    {draftStatus === 'Resolved' && (
                      <p className="text-[11px] text-emerald-700 mt-1">
                        Resolved complaints are automatically saved as 100% complete.
                      </p>
                    )}
                  </div>
                </div>

                <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${getProgressBarColorClass(draftStatus)}`}
                    style={{
                      width: `${Math.max(0, Math.min(100, draftStatus === 'Resolved' ? 100 : draftProgress))}%`,
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="wp-remark" className="block font-medium text-slate-700 mb-1">
                    Work Update / Remark
                    {draftStatus === 'Rejected' && (
                      <span className="text-red-600 ml-1">* Required when rejecting</span>
                    )}
                  </label>
                  <textarea
                    id="wp-remark"
                    rows={3}
                    required={draftStatus === 'Rejected'}
                    value={draftRemark}
                    onChange={(e) => setDraftRemark(e.target.value)}
                    placeholder={
                      draftStatus === 'Rejected'
                        ? 'Explain clearly why this complaint is rejected (visible to citizen)...'
                        : draftStatus === 'Resolved'
                        ? 'Summarize the completed repair work (visible to citizen)...'
                        : 'Describe inspection findings, assigned crew, or ongoing work...'
                    }
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">
                    Visible live to the citizen in My Complaints & Tracker
                  </span>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer disabled:opacity-60"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {saving ? 'Saving to Supabase...' : 'Save Progress Update'}
                  </button>
                </div>
              </form>

              {/* Progress Update History */}
              <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-teal-600" />
                    Progress Update History ({history.length})
                  </h3>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setHistoryScope('complaint')}
                      className={`px-2.5 py-1 rounded-md cursor-pointer ${
                        historyScope === 'complaint'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      This Complaint
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryScope('incident')}
                      className={`px-2.5 py-1 rounded-md cursor-pointer ${
                        historyScope === 'incident'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Full Incident
                    </button>
                  </div>
                </div>

                {historyError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    {historyError}
                  </div>
                )}

                {historyLoading && history.length === 0 ? (
                  <div className="space-y-2">
                    <div className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                    <div className="h-12 bg-slate-100 rounded-lg animate-pulse" />
                  </div>
                ) : history.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No progress updates recorded yet for this complaint.
                  </p>
                ) : (
                  <ol className="space-y-3 border-l-2 border-slate-200 pl-4 ml-1.5">
                    {history.map((item) => (
                      <li key={item.id} className="relative text-xs space-y-1">
                        <span className="absolute -left-[23px] top-1 w-3 h-3 rounded-full bg-teal-600 border-2 border-white" />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.previous_status && (
                              <>
                                <span className="text-slate-500">{item.previous_status}</span>
                                <span className="text-slate-400">→</span>
                              </>
                            )}
                            <span className={`font-semibold ${getStatusTextClass(item.status_snapshot || undefined)}`}>
                              {item.status_snapshot || 'Update'}
                            </span>
                            {typeof item.progress_percentage === 'number' && (
                              <span className="font-mono text-[11px] font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded tabular-nums">
                                {item.progress_percentage}%
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {formatDateTimeShort(item.created_at)}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{item.note}</p>
                        <div className="text-[11px] text-slate-500">
                          Updated by <span className="font-medium text-slate-700">{item.author_name}</span>
                          {item.complaint_id && item.complaint_id !== selectedComplaint.id && (
                            <span className="ml-1.5 font-mono text-slate-400">({item.complaint_id})</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
