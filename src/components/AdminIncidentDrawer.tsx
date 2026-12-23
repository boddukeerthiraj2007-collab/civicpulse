import { useEffect, useState } from 'react';
import { GitMerge, Split, Upload, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { compressFileToDataUrl } from '../lib/imageHash';
import {
  STATUSES,
  formatShortDate,
  getPriorityTextClass,
  getStatusTextClass,
  type Department,
  type ProgressUpdate,
} from '../types';
import ComplaintImage from './ComplaintImage';
import LeafletMap from './LeafletMap';

interface IncidentDetail {
  id: string;
  title: string;
  summary: string;
  category: string;
  street: string;
  locality: string;
  landmark?: string | null;
  latitude: number;
  longitude: number;
  status: string;
  priority_score: number;
  priority_level: string;
  priority_override_reason?: string | null;
  priority_breakdown?: {
    total?: number;
    level?: string;
    components?: Record<string, number>;
    explanation?: string[];
    reporter_cap_applied?: boolean;
  };
  recommended_department_code?: string | null;
  recommended_department_name?: string | null;
  department_reason?: string | null;
  assigned_department_code?: string | null;
  department_name?: string | null;
  assigned_staff?: string | null;
  target_date?: string | null;
  resolution_evidence_url?: string | null;
  resolution_notes?: string | null;
  rejection_reason?: string | null;
  reopen_reason?: string | null;
  latest_public_update?: string | null;
  first_reported_at: string;
  last_reported_at: string;
  total_complaints: number;
  unique_reporters: number;
  repeated_submissions: number;
  community_confirmations: number;
  community_resolved_votes: number;
  location_mismatch_votes: number;
  avg_community_severity?: number | null;
  complaints: Array<{
    id: string;
    original_text: string;
    translated_text: string;
    language: string;
    street: string;
    locality: string;
    reporter_name?: string;
    submitted_at: string;
    duplicate_status: string;
    is_repeated_by_reporter?: number;
    image_url?: string | null;
    image_verification_status: string;
    combined_score?: number | null;
    semantic_score?: number | null;
    distance_meters?: number | null;
    match_reasons?: string[];
    processing_source?: string;
  }>;
  history: Array<{
    id: string;
    from_status: string | null;
    to_status: string;
    changed_by: string;
    note: string | null;
    created_at: string;
  }>;
  progress_updates?: ProgressUpdate[];
  verifications: Array<{
    id: string;
    user_name?: string;
    verification_type: string;
    severity_rating: number | null;
    comment: string | null;
    updated_at: string;
  }>;
}

interface AdminIncidentDrawerProps {
  incidentId: string | null;
  departments: Department[];
  onClose: () => void;
  onUpdated: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export default function AdminIncidentDrawer({
  incidentId,
  departments,
  onClose,
  onUpdated,
  onNotify,
}: AdminIncidentDrawerProps) {
  const [detail, setDetail] = useState<IncidentDetail | null>(null);
  const [loading, setLoading] = useState(false);

  const [nextStatus, setNextStatus] = useState('Under Review');
  const [statusNote, setStatusNote] = useState('');
  const [deptCode, setDeptCode] = useState('ROADS');
  const [staff, setStaff] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [overrideScore, setOverrideScore] = useState(50);
  const [overrideReason, setOverrideReason] = useState('');
  const [resNotes, setResNotes] = useState('');
  const [resPhoto, setResPhoto] = useState<string | undefined>();
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [updateNote, setUpdateNote] = useState('');
  const [updateVisibility, setUpdateVisibility] = useState<'public' | 'private_admin'>('public');
  const [updateStatus, setUpdateStatus] = useState<string>('');
  const [updatePhoto, setUpdatePhoto] = useState<string | undefined>();
  const [postingUpdate, setPostingUpdate] = useState(false);

  const load = async () => {
    if (!incidentId) return;
    setLoading(true);
    try {
      const data = await apiFetch<IncidentDetail>(`/api/admin/incidents/${incidentId}`);
      setDetail(data);
      setNextStatus(data.status);
      setDeptCode(data.assigned_department_code || data.recommended_department_code || 'ROADS');
      setStaff(data.assigned_staff || '');
      setTargetDate(data.target_date || '');
      setOverrideScore(data.priority_score);
      setResNotes(data.resolution_notes || '');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load incident details', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (incidentId) void load();
    else setDetail(null);
  }, [incidentId]);

  if (!incidentId) return null;

  const updateStatusAction = async () => {
    const needsReason = nextStatus === 'Rejected' || nextStatus === 'Reopened';
    if (needsReason && !statusNote.trim()) {
      onNotify(`Please provide a reason when setting status to ${nextStatus}.`, 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/incidents/${incidentId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          note: statusNote,
          reason: needsReason ? statusNote.trim() : undefined,
        }),
      });
      setStatusNote('');
      onNotify(`Status updated to ${nextStatus}.`, 'success');
      void load();
      onUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Status update failed', 'error');
    }
  };

  const postProgressUpdate = async () => {
    if (updateNote.trim().length < 3) {
      onNotify('Write a progress note (at least 3 characters).', 'error');
      return;
    }
    setPostingUpdate(true);
    try {
      await apiFetch(`/api/admin/incidents/${incidentId}/progress-update`, {
        method: 'POST',
        body: JSON.stringify({
          note: updateNote.trim(),
          visibility: updateVisibility,
          image_data_url: updatePhoto,
          status: updateStatus || undefined,
        }),
      });
      setUpdateNote('');
      setUpdatePhoto(undefined);
      setUpdateStatus('');
      onNotify(
        updateVisibility === 'public'
          ? 'Public progress update posted and linked citizens notified.'
          : 'Private internal note saved.',
        'success'
      );
      void load();
      onUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post update', 'error');
    } finally {
      setPostingUpdate(false);
    }
  };

  const assignDept = async () => {
    try {
      await apiFetch(`/api/admin/incidents/${incidentId}/assign`, {
        method: 'PATCH',
        body: JSON.stringify({ department_code: deptCode, staff_member: staff, target_date: targetDate }),
      });
      onNotify('Department assignment saved.', 'success');
      void load();
      onUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Assignment failed', 'error');
    }
  };

  const overridePriority = async () => {
    if (overrideReason.trim().length < 4) {
      onNotify('Please provide a reason for overriding priority.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/incidents/${incidentId}/priority`, {
        method: 'PATCH',
        body: JSON.stringify({ priority_score: overrideScore, reason: overrideReason }),
      });
      setOverrideReason('');
      onNotify('Priority score overridden with audit record.', 'success');
      void load();
      onUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Override failed', 'error');
    }
  };

  const uploadResolution = async (markResolved: boolean) => {
    if (!resNotes.trim()) {
      onNotify('Add resolution notes before saving.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/incidents/${incidentId}/resolution-evidence`, {
        method: 'POST',
        body: JSON.stringify({ image_data_url: resPhoto, notes: resNotes, mark_resolved: markResolved }),
      });
      setResPhoto(undefined);
      onNotify(markResolved ? 'Resolution evidence logged and incident marked Resolved.' : 'Resolution notes saved.', 'success');
      void load();
      onUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed', 'error');
    }
  };

  const splitComplaint = async (complaintId: string) => {
    try {
      const res = await apiFetch<{ new_incident_id: string }>(`/api/admin/complaints/${complaintId}/split`, {
        method: 'POST',
      });
      onNotify(`Complaint split into standalone incident ${res.new_incident_id}.`, 'success');
      void load();
      onUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Split failed', 'error');
    }
  };

  const mergeIncident = async () => {
    if (!mergeTargetId.trim()) return;
    try {
      await apiFetch('/api/admin/incidents/merge', {
        method: 'POST',
        body: JSON.stringify({
          source_incident_id: incidentId,
          target_incident_id: mergeTargetId.trim(),
          reason: 'Manual merge from Admin Incident Drawer',
        }),
      });
      onNotify(`Merged ${incidentId} into ${mergeTargetId.trim()}.`, 'success');
      onUpdated();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Merge failed', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-xs">
      <div className="w-full max-w-3xl bg-white h-full overflow-y-auto shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="sticky top-0 z-20 flex items-start justify-between gap-4 px-6 py-4 bg-white border-b border-slate-200">
          <div className="min-w-0">
            <div className="text-xs font-mono text-slate-500">{incidentId}</div>
            <h2 className="text-lg font-semibold text-slate-900 truncate mt-0.5">
              {detail?.title || 'Loading incident...'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="Close details drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading || !detail ? (
          <div className="p-8 space-y-4">
            <div className="h-24 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : (
          <div className="p-6 space-y-6">
            {/* Reporter Accounting Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Total Reports', val: detail.total_complaints },
                { label: 'Unique Reporters', val: detail.unique_reporters },
                { label: 'Repeated', val: detail.repeated_submissions },
                { label: 'Confirmations', val: detail.community_confirmations },
              ].map((s) => (
                <div key={s.label} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[11px] text-slate-500">{s.label}</div>
                  <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{s.val}</div>
                </div>
              ))}
            </div>

            {/* Meta + Map */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div className="space-y-2 text-xs text-slate-600">
                <div>
                  <span className="font-semibold text-slate-900">Category:</span> {detail.category}
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Location:</span> {detail.street}, {detail.locality}
                  {detail.landmark ? ` (near ${detail.landmark})` : ''}
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  GPS: {detail.latitude.toFixed(6)}, {detail.longitude.toFixed(6)}
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Status:</span>{' '}
                  <span className={getStatusTextClass(detail.status)}>{detail.status}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Priority:</span>{' '}
                  <span className={`tabular-nums font-semibold ${getPriorityTextClass(detail.priority_level)}`}>
                    {detail.priority_score}/100 ({detail.priority_level})
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-900">Recommended Dept:</span>{' '}
                  {detail.recommended_department_name || detail.recommended_department_code}
                  {detail.department_reason ? ` — ${detail.department_reason}` : ''}
                </div>
                {detail.priority_override_reason && (
                  <div className="p-2 rounded bg-amber-50 border border-amber-200 text-amber-800">
                    Override reason: {detail.priority_override_reason}
                  </div>
                )}
              </div>

              <LeafletMap
                mode="picker"
                lat={detail.latitude}
                lng={detail.longitude}
                onChange={() => {}}
                heightClass="h-[180px]"
              />
            </div>

            {/* Priority Breakdown */}
            {detail.priority_breakdown?.components && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900">Transparent Priority Score Breakdown</h3>
                  <span className="text-xs font-mono text-slate-600 tabular-nums">{detail.priority_score} / 100</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  {Object.entries(detail.priority_breakdown.components).map(([k, v]) => (
                    <div key={k} className="flex justify-between bg-white px-2.5 py-1.5 rounded border border-slate-200 tabular-nums">
                      <span className="text-slate-500 capitalize">{k.replace(/_/g, ' ')}</span>
                      <span className="font-semibold text-slate-900">{v}</span>
                    </div>
                  ))}
                </div>
                {detail.priority_breakdown.explanation && (
                  <ul className="list-disc pl-4 text-xs text-slate-600 space-y-0.5">
                    {detail.priority_breakdown.explanation.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Admin Controls: Status & Department Assignment */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-900">Update Workflow Status</h3>
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder={
                    nextStatus === 'Rejected' || nextStatus === 'Reopened'
                      ? `Reason required for ${nextStatus}`
                      : 'Optional status note'
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={updateStatusAction}
                  className="w-full py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Save Status
                </button>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-900">Assign Department & Staff</h3>
                <select
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {departments.map((d) => (
                    <option key={d.code} value={d.code}>{d.name}</option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={staff}
                    onChange={(e) => setStaff(e.target.value)}
                    placeholder="Staff name"
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                  <input
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                    className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="button"
                  onClick={assignDept}
                  className="w-full py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer"
                >
                  Save Assignment
                </button>
              </div>
            </div>

            {/* Priority Override & Merge */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-900 tabular-nums">
                  Override Priority ({overrideScore}/100)
                </h3>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={overrideScore}
                  onChange={(e) => setOverrideScore(Number(e.target.value))}
                  className="w-full accent-teal-600"
                />
                <input
                  type="text"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Recorded reason (required)"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={overridePriority}
                  className="w-full py-2 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Apply Priority Override
                </button>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <GitMerge className="w-3.5 h-3.5" />
                  Manual Incident Merge
                </h3>
                <p className="text-[11px] text-slate-500">
                  Move all complaints from {detail.id} into another existing incident ID.
                </p>
                <input
                  type="text"
                  value={mergeTargetId}
                  onChange={(e) => setMergeTargetId(e.target.value)}
                  placeholder="Target Incident ID (e.g. INC-0001)"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={mergeIncident}
                  className="w-full py-2 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Merge Into Target
                </button>
              </div>
            </div>

            {/* Public Progress Update vs Private Admin Note Composer */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900">Post Progress Update or Internal Note</h3>
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setUpdateVisibility('public')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                      updateVisibility === 'public'
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Public (Citizen Visible)
                  </button>
                  <button
                    type="button"
                    onClick={() => setUpdateVisibility('private_admin')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                      updateVisibility === 'private_admin'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Private Admin Note
                  </button>
                </div>
              </div>

              <textarea
                rows={2}
                value={updateNote}
                onChange={(e) => setUpdateNote(e.target.value)}
                placeholder={
                  updateVisibility === 'public'
                    ? 'Share a public field progress update visible to all linked citizens...'
                    : 'Write an internal note (never visible to citizens)...'
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={updateStatus}
                  onChange={(e) => setUpdateStatus(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Keep status ({detail.status})</option>
                  {STATUSES.filter((s) => s !== 'Duplicate Linked').map((s) => (
                    <option key={s} value={s}>Change to: {s}</option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-700 bg-white border border-teal-200 rounded-lg cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Work Photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setUpdatePhoto(await compressFileToDataUrl(f));
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={postingUpdate}
                  onClick={postProgressUpdate}
                  className="ml-auto px-4 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {postingUpdate
                    ? 'Posting...'
                    : updateVisibility === 'public'
                    ? 'Post Public Update'
                    : 'Save Private Note'}
                </button>
              </div>

              {updatePhoto && (
                <div className="relative inline-block">
                  <img
                    src={updatePhoto}
                    alt="Progress update attachment"
                    className="w-32 h-24 object-cover rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => setUpdatePhoto(undefined)}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer"
                    aria-label="Remove progress photo"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            {/* Resolution Evidence */}
            <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">Resolution Evidence</h3>
                <label className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Attach Photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setResPhoto(await compressFileToDataUrl(f));
                    }}
                  />
                </label>
              </div>
              <textarea
                rows={2}
                value={resNotes}
                onChange={(e) => setResNotes(e.target.value)}
                placeholder="Describe repair work completed..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              {(resPhoto || detail.resolution_evidence_url) &&
                (resPhoto ? (
                  <img
                    src={resPhoto}
                    alt="Resolution evidence preview"
                    className="w-40 h-28 object-cover rounded-lg border border-slate-200"
                  />
                ) : (
                  <ComplaintImage
                    src={detail.resolution_evidence_url}
                    alt="Resolution evidence"
                    className="w-40 h-28 object-cover rounded-lg border border-slate-200"
                  />
                ))}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => uploadResolution(true)}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
                >
                  Save & Mark Resolved
                </button>
                <button
                  type="button"
                  onClick={() => uploadResolution(false)}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Save Note Only
                </button>
              </div>
            </div>

            {/* Linked Complaints */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Linked Complaints ({detail.complaints.length})
              </h3>
              <div className="space-y-3">
                {detail.complaints.map((c) => (
                  <div key={c.id} className="p-4 rounded-xl border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-mono text-slate-700">
                        {c.id} · {c.language} · {c.reporter_name || 'Citizen'}
                        {c.is_repeated_by_reporter ? ' · Repeat submission' : ''}
                      </div>
                      <button
                        type="button"
                        onClick={() => splitComplaint(c.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                      >
                        <Split className="w-3 h-3" />
                        Split into new incident
                      </button>
                    </div>
                    <div className="text-xs text-slate-800">{c.original_text}</div>
                    {c.translated_text !== c.original_text && (
                      <div className="text-xs text-slate-600 bg-teal-50/50 border border-teal-100 rounded p-2">
                        EN: {c.translated_text}
                      </div>
                    )}
                    <div className="flex items-start gap-3 pt-1">
                      {c.image_url && (
                        <div className="w-20 h-14 shrink-0">
                          <ComplaintImage
                            src={c.image_url}
                            alt={c.id}
                            className="w-20 h-14 object-cover rounded border border-slate-200"
                          />
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 space-y-0.5">
                        <div>
                          Match: {c.duplicate_status.replace(/_/g, ' ')}
                          {c.combined_score ? ` (${Math.round(c.combined_score * 100)}% · ${Math.round(c.distance_meters || 0)}m)` : ''}
                        </div>
                        <div>Image check: {c.image_verification_status.replace(/_/g, ' ')}</div>
                        {c.match_reasons && c.match_reasons.length > 0 && (
                          <div>{c.match_reasons.slice(0, 2).join(' · ')}</div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Progress Updates & Internal Notes */}
            {detail.progress_updates && detail.progress_updates.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Progress Updates & Notes ({detail.progress_updates.length})
                </h3>
                <div className="space-y-2.5">
                  {detail.progress_updates.map((u) => {
                    const isPrivate = u.visibility === 'private_admin';
                    return (
                      <div
                        key={u.id}
                        className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                          isPrivate
                            ? 'bg-amber-50/60 border-amber-200'
                            : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {isPrivate ? 'Private Admin Note (Internal Only)' : u.status_snapshot || 'Public Update'}
                            <span className="font-normal text-slate-500"> · {u.author_name}</span>
                          </span>
                          <span className="text-slate-500 tabular-nums">{formatShortDate(u.created_at)}</span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{u.note}</p>
                        {u.image_url && (
                          <ComplaintImage
                            src={u.image_url}
                            alt="Work progress"
                            className="w-40 h-28 object-cover rounded-lg border border-slate-200"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Activity History */}
            <div className="space-y-2 pb-6">
              <h3 className="text-sm font-semibold text-slate-900">Activity History</h3>
              <div className="space-y-2 border-l border-slate-200 pl-3.5 ml-1">
                {detail.history.map((h) => (
                  <div key={h.id} className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-900">{h.to_status}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span>{h.changed_by}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="tabular-nums text-slate-500">{formatShortDate(h.created_at)}</span>
                    {h.note && <div className="text-slate-500 mt-0.5">{h.note}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
