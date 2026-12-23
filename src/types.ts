import { VIZAG_AREA_NAMES } from '../shared/visakhapatnam';

export type UserRole = 'citizen' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  locality: string;
  role: UserRole;
  is_demo?: boolean;
}

export interface AuthStatus {
  admin_configured: boolean;
  env_admin_override: boolean;
  demo_mode_enabled: boolean;
  gemini_configured: boolean;
}

export interface Department {
  code: string;
  name: string;
  categories: string[];
  lead_name: string;
  sla_hours: number;
}

export interface IncidentSummary {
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
  progress_percentage?: number;
  priority_score: number;
  priority_level: 'Low' | 'Medium' | 'High' | 'Critical';
  assigned_department_code?: string | null;
  department_name?: string | null;
  first_reported_at: string;
  last_reported_at: string;
  total_complaints: number;
  unique_reporters: number;
  repeated_submissions?: number;
  reports_last_24h?: number;
  reports_last_7d?: number;
  is_recurring?: number;
  safety_flag?: number;
  issue_type?: string | null;
  review_status?: string | null;
  matching_confidence?: number | null;
  community_confirmations: number;
  community_resolved_votes?: number;
  avg_community_severity?: number | null;
  target_date?: string | null;
  image_url?: string | null;
  distance_meters?: number;
  priority_breakdown?: {
    total?: number;
    level?: string;
    components?: Record<string, number>;
    explanation?: string[];
    reports_24h?: number;
    reports_7d?: number;
    is_recurring?: boolean;
    safety_flag?: boolean;
    reporter_cap_applied?: boolean;
  };
  my_verification?: {
    verification_type: 'confirm_exists' | 'appears_resolved' | 'location_mismatch';
    severity_rating: number | null;
  } | null;
}

export interface IncidentRecommendation {
  incident_id: string;
  title: string;
  category: string;
  area: string;
  location: string;
  total_reports: number;
  unique_reporters: number;
  reports_last_24h: number;
  reports_last_7d: number;
  priority_score: number;
  priority_level: 'Low' | 'Medium' | 'High' | 'Critical';
  safety_flag: boolean;
  is_recurring: boolean;
  reason: string;
  suggested_department_code: string;
  suggested_department_name: string;
  suggested_action: string;
  status: string;
  first_reported_at: string;
  source: 'gemini' | 'priority_engine';
}

export interface VoiceAnalysisResult {
  transcript: string;
  detected_language: string;
  language_code: string;
  translated_text: string;
  category: string;
  issue_type: string;
  area: string | null;
  street: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  location_unclear: boolean;
  meaning_unclear: boolean;
  clarification_question: string | null;
  severity: number;
  public_safety_impact: number;
  safety_flag: boolean;
  recommended_department_code: string;
  summary_in_language: string;
  processing_source: 'gemini' | 'local_fallback';
  processing_error?: string | null;
}

export interface PriorityConfig {
  weights: {
    unique_reporters: number;
    recent_frequency: number;
    severity_safety: number;
    time_unresolved: number;
    recurrence: number;
  };
  thresholds: {
    medium_min: number;
    high_min: number;
    critical_min: number;
  };
  reporter_cap: number;
}

export interface ComplaintItem {
  id: string;
  incident_id: string;
  category: string;
  title?: string | null;
  original_text: string;
  language: string;
  translated_text: string;
  street: string;
  locality: string;
  landmark?: string | null;
  latitude: number;
  longitude: number;
  duplicate_status: string;
  image_url?: string | null;
  image_verification_status: string;
  is_repeated_by_reporter?: number;
  processing_source?: string;
  submitted_at: string;
  reporter_name?: string;
  incident_title?: string;
  incident_status?: string;
  status?: string;
  progress_percentage?: number;
  updated_at?: string | null;
  latest_admin_remark?: string | null;
  priority_score?: number;
  priority_level?: string;
  unique_reporters?: number;
  total_complaints?: number;
  department_name?: string;
  assigned_department_code?: string;
  assigned_staff?: string | null;
  target_date?: string | null;
  resolution_evidence_url?: string | null;
  resolution_notes?: string | null;
  latest_public_update?: string | null;
  latest_public_update_at?: string | null;
  rejection_reason?: string | null;
  reopen_reason?: string | null;
  reopen_requested?: number;
  reopen_request_reason?: string | null;
  input_mode?: 'text' | 'voice';
  preferred_language?: string;
  voice_confirmed?: number;
  issue_type?: string | null;
  review_status?: string | null;
  reports_last_24h?: number;
  reports_last_7d?: number;
  safety_flag?: number;
  timeline?: Array<{
    from_status: string | null;
    to_status: string;
    changed_by?: string;
    changed_by_role?: string;
    note: string | null;
    created_at: string;
  }>;
}

export interface CitizenSummary {
  total_complaints: number;
  submitted_complaints: number;
  in_progress_complaints: number;
  resolved_complaints: number;
  unread_notifications: number;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  incident_id?: string | null;
  complaint_id?: string | null;
  event_type: string;
  title: string;
  message: string;
  is_read: number;
  created_at: string;
}

export interface ProgressUpdate {
  id: string;
  complaint_id?: string | null;
  incident_id?: string;
  updated_by?: string;
  author_name: string;
  author_role: string;
  visibility?: 'public' | 'private_admin';
  previous_status?: string | null;
  status_snapshot?: string | null;
  progress_percentage?: number | null;
  note: string;
  image_url?: string | null;
  created_at: string;
}

export interface AdminKPIs {
  total_complaints: number;
  pending_complaints?: number;
  in_progress_complaints?: number;
  resolved_complaints?: number;
  rejected_complaints?: number;
  total_incidents: number;
  open_incidents: number;
  critical_incidents: number;
  resolved_incidents: number;
  unique_reporters: number;
  suspicious_reports_awaiting_review: number;
  pending_grouping_reviews?: number;
  safety_flagged_incidents?: number;
  avg_resolution_hours: number;
  deduplication_ratio: number;
}

export interface AreaStatItem {
  area: string;
  complaints: number;
  incidents: number;
  open: number;
  resolved: number;
  zone: 'city' | 'outer';
  zone_label: string;
  lat: number;
  lng: number;
}

export interface MatchingConfig {
  id?: number;
  name: string;
  semantic_threshold: number;
  max_distance_meters: number;
  max_time_window_days: number;
  image_similarity_threshold: number;
  min_cluster_size: number;
  require_same_category: boolean;
  prevent_resolved_merge: boolean;
  is_active?: boolean;
  created_by?: string | null;
  created_at?: string;
}

export const CATEGORIES = [
  'Roads and potholes',
  'Water leakage',
  'Drainage and sewage',
  'Garbage and sanitation',
  'Streetlights',
  'Electricity',
  'Public infrastructure',
  'Other civic issues',
] as const;

export const LOCALITIES = VIZAG_AREA_NAMES;

export const ADMIN_MANUAL_STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Rejected',
] as const;

export const STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Closed',
  'Rejected',
  'Reopened',
  'Duplicate Linked',
] as const;

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatRelativeAge(iso: string | null | undefined): string {
  if (!iso) return '—';
  const diffMs = Date.now() - new Date(iso).getTime();
  const hrs = Math.floor(diffMs / 3600_000);
  if (hrs < 1) return 'Just now';
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function getPriorityColor(level: string | undefined): string {
  switch (level) {
    case 'Critical':
      return '#dc2626';
    case 'High':
      return '#d97706';
    case 'Medium':
      return '#0d9488';
    default:
      return '#475569';
  }
}

export function getPriorityTextClass(level: string | undefined): string {
  switch (level) {
    case 'Critical':
      return 'text-red-700';
    case 'High':
      return 'text-amber-700';
    case 'Medium':
      return 'text-teal-700';
    default:
      return 'text-slate-600';
  }
}

export function getStatusColor(status: string | undefined): string {
  switch (status) {
    case 'Resolved':
    case 'Closed':
      return '#059669'; // emerald-600
    case 'In Progress':
      return '#0284c7'; // sky-600
    case 'Assigned':
      return '#0d9488'; // teal-600
    case 'Under Review':
      return '#d97706'; // amber-600
    case 'Rejected':
      return '#dc2626'; // red-600
    case 'Reopened':
      return '#ea580c'; // orange-600
    case 'Submitted':
    default:
      return '#475569'; // slate-600
  }
}

export function formatDateTimeShort(iso: string | null | undefined): string {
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

export function getDefaultProgressForStatus(status: string | undefined): number {
  switch (status) {
    case 'Resolved':
    case 'Closed':
      return 100;
    case 'In Progress':
      return 50;
    case 'Assigned':
      return 35;
    case 'Under Review':
      return 20;
    case 'Rejected':
    case 'Submitted':
    default:
      return 0;
  }
}

export function getProgressBarColorClass(status: string | undefined): string {
  switch (status) {
    case 'Resolved':
    case 'Closed':
      return 'bg-emerald-600';
    case 'In Progress':
      return 'bg-sky-600';
    case 'Assigned':
      return 'bg-teal-600';
    case 'Under Review':
      return 'bg-amber-500';
    case 'Rejected':
      return 'bg-red-600';
    default:
      return 'bg-slate-400';
  }
}

export function getStatusTextClass(status: string | undefined): string {
  switch (status) {
    case 'Resolved':
    case 'Closed':
      return 'text-emerald-700';
    case 'In Progress':
      return 'text-sky-700';
    case 'Assigned':
      return 'text-teal-700';
    case 'Under Review':
      return 'text-amber-700';
    case 'Rejected':
      return 'text-red-700';
    case 'Reopened':
      return 'text-orange-700';
    default:
      return 'text-slate-700';
  }
}
