import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Building2,
  AlertTriangle,
  MapPin,
  RotateCcw,
  ShieldAlert,
  Image as ImageIcon,
  Languages,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  getLanguagePack,
  getLocalizedPriority,
  getLocalizedStatus,
  type SupportedLangCode,
} from '../../shared/languages';
import { apiFetch } from '../lib/api';
import { speakText, stopSpeaking } from '../lib/speech';
import { useSupabase } from '../lib/SupabaseContext';
import { requireSupabase } from '../lib/supabase';
import { fetchComplaintUpdates } from '../lib/supabaseService';
import {
  formatDateTimeShort,
  formatShortDate,
  getDefaultProgressForStatus,
  getPriorityTextClass,
  getProgressBarColorClass,
  getStatusTextClass,
  type ProgressUpdate,
} from '../types';
import ComplaintImage from './ComplaintImage';
import LeafletMap from './LeafletMap';

interface CitizenComplaintDetail {
  id: string;
  incident_id: string | null;
  category: string;
  title?: string | null;
  original_text: string;
  language: string;
  translated_text: string;
  street: string;
  locality: string;
  landmark?: string | null;
  address?: string | null;
  latitude: number;
  longitude: number;
  duplicate_status: string;
  image_url?: string | null;
  submitted_at: string;
  reopen_requested?: number;
  reopen_request_reason?: string | null;
  incident_title?: string | null;
  incident_status?: string | null;
  progress_percentage?: number | null;
  updated_at?: string | null;
  priority_level?: string | null;
  priority_score?: number | null;
  target_date?: string | null;
  assigned_staff?: string | null;
  resolution_evidence_url?: string | null;
  resolution_notes?: string | null;
  resolved_at?: string | null;
  rejection_reason?: string | null;
  reopen_reason?: string | null;
  latest_public_update?: string | null;
  latest_public_update_at?: string | null;
  total_complaints?: number | null;
  unique_reporters?: number | null;
  community_confirmations?: number | null;
  reports_last_24h?: number | null;
  safety_flag?: number | null;
  input_mode?: 'text' | 'voice';
  preferred_language?: string | null;
  department_name?: string | null;
  timeline: Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    progress_percentage?: number | null;
    changed_by_role?: string;
    note: string | null;
    created_at: string;
  }>;
  public_updates: ProgressUpdate[];
}

interface CitizenComplaintTrackerProps {
  complaintId: string;
  refreshSignal?: number;
  onBack: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const LIFECYCLE_STAGES = [
  { status: 'Submitted', desc: 'Complaint received and logged.' },
  { status: 'Under Review', desc: 'Administrator is reviewing details.' },
  { status: 'Assigned', desc: 'Department and crew assigned.' },
  { status: 'In Progress', desc: 'Field work is underway.' },
  { status: 'Resolved', desc: 'Work completed and evidence uploaded.' },
  { status: 'Closed', desc: 'Complaint verified and closed.' },
] as const;

export default function CitizenComplaintTracker({
  complaintId,
  refreshSignal = 0,
  onBack,
  onNotify,
}: CitizenComplaintTrackerProps) {
  const { supabaseUser } = useSupabase();
  const [detail, setDetail] = useState<CitizenComplaintDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [viewLang, setViewLang] = useState<SupportedLangCode>('en');
  const [translatedUpdate, setTranslatedUpdate] = useState<string | null>(null);
  const [translating, setTranslating] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const load = useCallback(async () => {
    setLoading((prev) => (detail ? prev : true));
    setError(null);
    try {
      if (supabaseUser) {
        const client = requireSupabase();
        const { data: cmp, error: cmpErr } = await client
          .from('complaints')
          .select('*')
          .eq('id', complaintId)
          .single();
        if (cmpErr || !cmp) {
          throw new Error(cmpErr?.message || 'Complaint not found.');
        }
        const [{ data: inc }, updates] = await Promise.all([
          client.from('incidents').select('*').eq('id', cmp.incident_id).maybeSingle(),
          fetchComplaintUpdates({ complaintId: cmp.id, incidentId: cmp.incident_id }),
        ]);
        const effStatus = cmp.status || inc?.status || 'Submitted';
        const effProgress =
          effStatus === 'Resolved' || effStatus === 'Closed'
            ? 100
            : typeof cmp.progress_percentage === 'number'
            ? cmp.progress_percentage
            : typeof inc?.progress_percentage === 'number'
            ? inc.progress_percentage
            : getDefaultProgressForStatus(effStatus);
        const effRemark = cmp.latest_admin_remark || inc?.latest_public_update || null;
        const mapped: CitizenComplaintDetail = {
          id: cmp.id,
          incident_id: cmp.incident_id,
          category: cmp.category,
          title: cmp.title,
          original_text: cmp.description,
          language: cmp.language,
          translated_text: cmp.translated_text,
          street: cmp.street,
          locality: cmp.area,
          landmark: cmp.landmark,
          address: cmp.address,
          latitude: Number(cmp.latitude),
          longitude: Number(cmp.longitude),
          duplicate_status: cmp.duplicate_status,
          image_url: cmp.image_url,
          submitted_at: cmp.submitted_at,
          updated_at: cmp.updated_at || cmp.submitted_at,
          incident_title: inc?.title || cmp.title,
          incident_status: effStatus,
          progress_percentage: effProgress,
          priority_level: inc?.priority_level || cmp.priority,
          priority_score: inc?.priority_score ?? null,
          department_name: inc?.department_name || null,
          latest_public_update: effRemark,
          latest_public_update_at: cmp.updated_at || cmp.submitted_at,
          rejection_reason: effStatus === 'Rejected' ? effRemark : null,
          resolution_notes: effStatus === 'Resolved' ? effRemark || inc?.resolution_notes || null : inc?.resolution_notes || null,
          total_complaints: inc?.complaint_count ?? 1,
          unique_reporters: inc?.unique_reporters ?? 1,
          community_confirmations: 0,
          input_mode: cmp.input_mode,
          preferred_language: cmp.preferred_language,
          timeline: updates.map((u) => ({
            id: u.id,
            from_status: u.previous_status || null,
            to_status: u.status_snapshot || effStatus,
            progress_percentage: u.progress_percentage,
            changed_by_role: u.author_role,
            note: u.note,
            created_at: u.created_at,
          })),
          public_updates: updates,
        };
        setDetail(mapped);
        const inferred = getLanguagePack(mapped.preferred_language || mapped.language).code;
        setViewLang((prev) => (prev === 'en' && inferred !== 'en' ? inferred : prev));
        return;
      }

      const data = await apiFetch<CitizenComplaintDetail>(
        `/api/citizen/complaints/${encodeURIComponent(complaintId)}`
      );
      setDetail(data);
      const inferred = getLanguagePack(data.preferred_language || data.language).code;
      setViewLang((prev) => (prev === 'en' && inferred !== 'en' ? inferred : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load complaint tracking details.');
    } finally {
      setLoading(false);
    }
  }, [complaintId, supabaseUser]);

  useEffect(() => {
    void load();
    return () => stopSpeaking();
  }, [complaintId, refreshSignal, load]);

  // Live Supabase Realtime + 15s polling fallback for this tracked complaint
  useEffect(() => {
    if (!supabaseUser) return;
    const client = requireSupabase();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 250);
    };
    const channel = client
      .channel(`tracker-${complaintId}-${Math.random().toString(36).slice(2, 6)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'complaints', filter: `id=eq.${complaintId}` },
        schedule
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'complaint_updates' },
        schedule
      )
      .subscribe();
    const poll = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void load();
      }
    }, 15_000);
    return () => {
      clearInterval(poll);
      if (timer) clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [supabaseUser, complaintId, load]);

  useEffect(() => {
    if (!detail?.latest_public_update || viewLang === 'en') {
      setTranslatedUpdate(null);
      return;
    }
    let cancelled = false;
    setTranslating(true);
    apiFetch<{ translated: string }>('/api/translate', {
      method: 'POST',
      body: JSON.stringify({
        text: detail.latest_public_update,
        target_language: viewLang,
      }),
    })
      .then((res) => {
        if (!cancelled) setTranslatedUpdate(res.translated);
      })
      .catch(() => {
        if (!cancelled) setTranslatedUpdate(null);
      })
      .finally(() => {
        if (!cancelled) setTranslating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detail?.latest_public_update, viewLang]);

  const handleListenUpdate = async () => {
    if (!detail) return;
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const statusText = getLocalizedStatus(detail.incident_status || 'Submitted', viewLang);
    const noteText = viewLang === 'en' ? detail.latest_public_update : translatedUpdate || detail.latest_public_update;
    const deptText = detail.department_name || 'Pending assignment';
    const message = `${detail.id}. ${statusText}. ${deptText}. ${noteText || ''}`;
    setSpeaking(true);
    try {
      await speakText(message, viewLang, { allowServerTts: true });
    } finally {
      window.setTimeout(() => setSpeaking(false), 1800);
    }
  };

  const handleConfirmResolution = async (resolved: boolean) => {
    if (!detail?.incident_id) return;
    setBusy(true);
    try {
      await apiFetch(`/api/incidents/${detail.incident_id}/confirm-resolution`, {
        method: 'POST',
        body: JSON.stringify({
          resolved,
          note: resolved
            ? 'Citizen confirmed the issue is resolved.'
            : 'Citizen indicated the issue still persists.',
        }),
      });
      onNotify(
        resolved
          ? 'Thank you for confirming the resolution.'
          : 'Your feedback was sent to the municipal team.',
        'success'
      );
      void load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update resolution confirmation', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReopenRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reopenReason.trim().length < 4) {
      onNotify('Please share a brief reason why this complaint should be reopened.', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/citizen/complaints/${encodeURIComponent(complaintId)}/reopen-request`, {
        method: 'POST',
        body: JSON.stringify({ reason: reopenReason.trim() }),
      });
      setReopenReason('');
      setReopenOpen(false);
      onNotify('Reopening request submitted to administrators.', 'success');
      void load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to submit reopen request', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-40 bg-slate-200 rounded animate-pulse" />
        <div className="h-36 bg-white border border-slate-200 rounded-xl animate-pulse" />
        <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to My Complaints
        </button>
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
          <ShieldAlert className="w-7 h-7 text-red-600 mx-auto" />
          <h2 className="text-base font-semibold text-slate-900">Unable to display complaint</h2>
          <p className="text-xs text-slate-600">{error || 'Complaint record not found.'}</p>
        </div>
      </div>
    );
  }

  const currentStatus = detail.incident_status || 'Submitted';
  const currentStageIdx = LIFECYCLE_STAGES.findIndex((s) => s.status === currentStatus);
  const stageTimestampMap = new Map<string, { created_at: string; note: string | null }>();
  stageTimestampMap.set('Submitted', { created_at: detail.submitted_at, note: 'Complaint received.' });
  for (const h of detail.timeline) {
    if (!stageTimestampMap.has(h.to_status) || h.to_status !== 'Submitted') {
      stageTimestampMap.set(h.to_status, { created_at: h.created_at, note: h.note });
    }
  }
  if (detail.resolved_at && !stageTimestampMap.has('Resolved')) {
    stageTimestampMap.set('Resolved', { created_at: detail.resolved_at, note: detail.resolution_notes || null });
  }

  const canConfirmOrReopen =
    currentStatus === 'Resolved' || currentStatus === 'Closed' || currentStatus === 'Rejected';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to My Complaints
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs bg-white border border-slate-200 rounded-lg px-2 py-1">
            <Languages className="w-3.5 h-3.5 text-teal-700" />
            <select
              value={viewLang}
              onChange={(e) => setViewLang(e.target.value as SupportedLangCode)}
              aria-label="Preferred language for updates"
              className="bg-transparent text-slate-700 focus:outline-none text-xs"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName} ({l.name})
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void handleListenUpdate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            {speaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {speaking ? 'Stop Audio' : 'Listen to Update'}
          </button>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {detail.id}
            {detail.incident_id ? ` · Incident ${detail.incident_id}` : ''}
          </div>
        </div>
      </div>

      {/* Header Summary Card */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="space-y-1 min-w-0">
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
              <span>{detail.category}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Submitted {formatShortDate(detail.submitted_at)}</span>
              {detail.input_mode === 'voice' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-teal-700 font-medium">Voice report</span>
                </>
              )}
            </div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {detail.title || detail.incident_title || detail.category}
            </h1>
            <p className="text-xs text-slate-600 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span>
                {detail.street}, {detail.locality}
                {detail.landmark ? ` (near ${detail.landmark})` : ''}
              </span>
            </p>
          </div>
          <div className="sm:text-right shrink-0 space-y-1">
            <div className={`text-base font-bold ${getStatusTextClass(currentStatus)}`}>
              {getLocalizedStatus(currentStatus, viewLang)}
            </div>
            <div className="text-xs font-bold text-slate-900 tabular-nums">
              {currentStatus === 'Resolved' || currentStatus === 'Closed'
                ? 100
                : typeof detail.progress_percentage === 'number'
                ? detail.progress_percentage
                : getDefaultProgressForStatus(currentStatus)}
              % complete
            </div>
            {detail.updated_at && (
              <div className="text-[11px] text-slate-500 tabular-nums">
                Updated {formatDateTimeShort(detail.updated_at)}
              </div>
            )}
            {detail.priority_level && (
              <div className={`text-xs font-medium tabular-nums ${getPriorityTextClass(detail.priority_level)}`}>
                {getLocalizedPriority(detail.priority_level, viewLang)}
                {typeof detail.priority_score === 'number' ? ` (${detail.priority_score}/100)` : ''}
              </div>
            )}
          </div>
        </div>

        {/* Live Progress Bar */}
        {(() => {
          const pct =
            currentStatus === 'Resolved' || currentStatus === 'Closed'
              ? 100
              : typeof detail.progress_percentage === 'number'
              ? detail.progress_percentage
              : getDefaultProgressForStatus(currentStatus);
          return (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">Live Work Completion</span>
                <span className="font-bold text-slate-900 tabular-nums">{pct}%</span>
              </div>
              <div className="h-3 w-full rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${getProgressBarColorClass(currentStatus)}`}
                  style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                />
              </div>
            </div>
          );
        })()}

        {/* Key Operational Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-100">
            <Building2 className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <div className="text-slate-500">Assigned Department</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {detail.department_name || 'Pending assignment'}
              </div>
              {detail.assigned_staff && (
                <div className="text-slate-600 mt-0.5">Lead: {detail.assigned_staff}</div>
              )}
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-100">
            <Calendar className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <div className="text-slate-500">Expected Completion</div>
              <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                {detail.target_date ? formatShortDate(detail.target_date) : 'Not scheduled yet'}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-100">
            <Clock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <div className="text-slate-500">Reports About Same Incident</div>
              <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                {detail.total_complaints ?? 1} total · {detail.unique_reporters ?? 1} citizens
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {detail.community_confirmations ?? 0} community confirmations
              </div>
            </div>
          </div>
        </div>

        {/* Rejection / Reopened / Reopen Requested Callouts */}
        {currentStatus === 'Rejected' && detail.rejection_reason && (
          <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Complaint Rejected</div>
              <div className="mt-0.5">{detail.rejection_reason}</div>
            </div>
          </div>
        )}

        {currentStatus === 'Reopened' && detail.reopen_reason && (
          <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <RotateCcw className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Incident Reopened</div>
              <div className="mt-0.5">{detail.reopen_reason}</div>
            </div>
          </div>
        )}

        {detail.reopen_requested === 1 && currentStatus !== 'Reopened' && (
          <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <RotateCcw className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Reopening Request Pending Review</div>
              <div className="mt-0.5">{detail.reopen_request_reason || 'Submitted by reporter.'}</div>
            </div>
          </div>
        )}

        {/* Latest Public Progress Update */}
        {detail.latest_public_update && (
          <div className="p-3.5 rounded-lg bg-teal-50/60 border border-teal-100 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2 text-teal-800 font-semibold">
              <span>
                Latest Admin Progress Update
                {viewLang !== 'en' ? ` (${getLanguagePack(viewLang).nativeName})` : ''}
              </span>
              {detail.latest_public_update_at && (
                <span className="font-normal text-teal-700 tabular-nums">
                  {formatShortDate(detail.latest_public_update_at)}
                </span>
              )}
            </div>
            <p className="text-slate-800 leading-relaxed">
              {translating
                ? 'Translating update...'
                : viewLang !== 'en' && translatedUpdate
                  ? translatedUpdate
                  : detail.latest_public_update}
            </p>
            {viewLang !== 'en' && translatedUpdate && translatedUpdate !== detail.latest_public_update && (
              <p className="text-[11px] text-slate-500 pt-0.5">
                Original (English): {detail.latest_public_update}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Visual Progress Timeline */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">Progress Timeline</h2>
          <span className="text-xs text-slate-500">Live updates reflect real database records</span>
        </div>

        <ol className="space-y-4">
          {LIFECYCLE_STAGES.map((stage, idx) => {
            const reached =
              currentStatus === 'Rejected'
                ? stage.status === 'Submitted' || stageTimestampMap.has(stage.status)
                : currentStatus === 'Reopened'
                ? idx <= 3 || stageTimestampMap.has(stage.status)
                : currentStageIdx >= 0
                ? idx <= currentStageIdx
                : idx === 0;
            const isCurrent = stage.status === currentStatus;
            const record = stageTimestampMap.get(stage.status);

            return (
              <li key={stage.status} className="flex items-start gap-3.5">
                <div className="flex flex-col items-center shrink-0 pt-0.5">
                  <div
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold border ${
                      isCurrent
                        ? 'bg-teal-600 text-white border-teal-600'
                        : reached
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-400 border-slate-300'
                    }`}
                  >
                    {reached && !isCurrent ? <CheckCircle2 className="w-3.5 h-3.5" /> : idx + 1}
                  </div>
                  {idx < LIFECYCLE_STAGES.length - 1 && (
                    <div
                      className={`w-px h-7 mt-1 ${
                        reached && !isCurrent ? 'bg-slate-900' : 'bg-slate-200'
                      }`}
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1 pb-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-sm font-semibold ${
                        isCurrent ? 'text-teal-700' : reached ? 'text-slate-900' : 'text-slate-400'
                      }`}
                    >
                      {stage.status}
                    </span>
                    {reached && record?.created_at && (
                      <span className="text-xs text-slate-500 tabular-nums">
                        · {formatShortDate(record.created_at)}
                      </span>
                    )}
                    {!reached && <span className="text-xs text-slate-400">· Upcoming</span>}
                  </div>
                  <p className={`text-xs mt-0.5 ${reached ? 'text-slate-600' : 'text-slate-400'}`}>
                    {reached && record?.note ? record.note : stage.desc}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Citizen Resolution Confirmation / Reopen Actions */}
      {canConfirmOrReopen && (
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Verify Resolution</h2>
          <p className="text-xs text-slate-600">
            Let the municipal team know if this issue is genuinely fixed or still requires attention.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {currentStatus === 'Resolved' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleConfirmResolution(true)}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-60"
              >
                Confirm Resolved
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setReopenOpen((v) => !v)}
              className="px-4 py-2 text-xs font-semibold text-amber-900 border border-amber-300 bg-amber-50 hover:bg-amber-100 rounded-lg cursor-pointer disabled:opacity-60"
            >
              Request Reopening
            </button>
          </div>

          {reopenOpen && (
            <form onSubmit={handleReopenRequest} className="pt-2 space-y-2.5">
              <textarea
                rows={2}
                required
                minLength={4}
                value={reopenReason}
                onChange={(e) => setReopenReason(e.target.value)}
                placeholder="Explain what still needs fixing..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  Submit Request
                </button>
                <button
                  type="button"
                  onClick={() => setReopenOpen(false)}
                  className="px-3 py-2 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Description, Photo & Location */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Submitted Details</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="font-medium text-slate-500 mb-1">Original ({detail.language})</div>
              <p className="text-slate-800 leading-relaxed">{detail.original_text}</p>
            </div>
            <div className="p-3 rounded-lg bg-teal-50/50 border border-teal-100">
              <div className="font-medium text-teal-700 mb-1">English Translation</div>
              <p className="text-slate-900 leading-relaxed">{detail.translated_text}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div>
              <div className="text-xs font-medium text-slate-700 mb-2">Submitted Photograph</div>
              {detail.image_url ? (
                <ComplaintImage
                  src={detail.image_url}
                  alt="Submitted complaint evidence"
                  className="w-full h-44 object-cover rounded-lg border border-slate-200"
                  showStorageBadge
                />
              ) : (
                <div className="h-44 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
                  <ImageIcon className="w-5 h-5" />
                  <span>No photo uploaded</span>
                </div>
              )}
            </div>

            <div>
              <div className="text-xs font-medium text-slate-700 mb-2">Resolution Evidence</div>
              {detail.resolution_evidence_url ? (
                <div className="space-y-2">
                  <ComplaintImage
                    src={detail.resolution_evidence_url}
                    alt="Resolution evidence"
                    className="w-full h-44 object-cover rounded-lg border border-emerald-200"
                  />
                  {detail.resolution_notes && (
                    <p className="text-xs text-slate-600">{detail.resolution_notes}</p>
                  )}
                </div>
              ) : (
                <div className="h-44 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 text-xs px-4 text-center gap-1">
                  <CheckCircle2 className="w-5 h-5" />
                  <span>
                    {detail.resolution_notes || 'Evidence will appear once work is resolved.'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Reported Location</h2>
          <LeafletMap
            mode="picker"
            lat={detail.latitude}
            lng={detail.longitude}
            onChange={() => {}}
            heightClass="h-[240px]"
          />
          <div className="text-xs text-slate-600 space-y-0.5">
            <div className="font-medium text-slate-900">
              {detail.street}, {detail.locality}
            </div>
            {detail.landmark && <div>Landmark: {detail.landmark}</div>}
            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
              {detail.latitude.toFixed(5)}, {detail.longitude.toFixed(5)}
            </div>
          </div>
        </div>
      </div>

      {/* Public Progress Feed */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Public Progress Updates ({detail.public_updates.length})
        </h2>
        {detail.public_updates.length === 0 ? (
          <p className="text-xs text-slate-500">No public updates have been posted yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {detail.public_updates.map((u) => (
              <div key={u.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-medium text-slate-900 flex flex-wrap items-center gap-1.5">
                    <span>{u.status_snapshot || 'Update'}</span>
                    {typeof u.progress_percentage === 'number' && (
                      <span className="font-mono text-[10px] font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded tabular-nums">
                        {u.progress_percentage}%
                      </span>
                    )}
                    <span className="text-slate-600 font-normal">· {u.author_name}</span>
                  </div>
                  <div className="text-slate-500 tabular-nums">{formatDateTimeShort(u.created_at)}</div>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{u.note}</p>
                {u.image_url && (
                  <ComplaintImage
                    src={u.image_url}
                    alt="Work progress update"
                    className="w-56 h-36 object-cover rounded-lg border border-slate-200"
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
