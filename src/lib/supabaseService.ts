import type { User as SupabaseAuthUser } from '@supabase/supabase-js';
import type {
  ComplaintItem,
  IncidentSummary,
  PriorityConfig,
  ProgressUpdate,
  User,
} from '../types';
import {
  DEFAULT_PRIORITY_CONFIG,
  calculatePriorityScore,
  detectSafetyHazard,
  evaluateDuplicateMatch,
  getDeptForCategory,
  type MatchCandidate,
} from './complaintScoring';
import { BOOTSTRAPPED_ADMIN_EMAIL, requireSupabase } from './supabase';
import { deleteComplaintImage, uploadComplaintImage } from './supabaseStorage';

export interface SupabaseProfileRow {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  locality: string;
  preferred_language: string;
  created_at: string;
  updated_at: string;
}

export interface SupabaseIncidentRow {
  id: string;
  title: string;
  summary: string;
  category: string;
  issue_type: string | null;
  latitude: number;
  longitude: number;
  address: string;
  street: string;
  locality: string;
  landmark: string | null;
  complaint_count: number;
  unique_reporters: number;
  repeated_submissions: number;
  reports_last_24h: number;
  reports_last_7d: number;
  priority_score: number;
  priority_level: 'Low' | 'Medium' | 'High' | 'Critical';
  priority_breakdown: IncidentSummary['priority_breakdown'];
  safety_flag: boolean;
  is_recurring: boolean;
  assigned_department_code: string | null;
  department_name: string | null;
  status: string;
  progress_percentage?: number | null;
  latest_public_update: string | null;
  resolution_notes: string | null;
  image_url: string | null;
  is_sample_data: boolean;
  seed_batch_id: string | null;
  first_reported_at: string;
  last_reported_at: string;
  created_at: string;
  updated_at: string;
}

export interface SupabaseComplaintRow {
  id: string;
  user_id: string;
  citizen_name: string | null;
  title: string;
  description: string;
  translated_text: string;
  language: string;
  preferred_language: string;
  input_mode: 'text' | 'voice';
  voice_confirmed: boolean;
  category: string;
  issue_type: string | null;
  latitude: number;
  longitude: number;
  address: string;
  area: string;
  street: string;
  landmark: string | null;
  image_url: string | null;
  status: string;
  progress_percentage?: number | null;
  latest_admin_remark?: string | null;
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  severity: number;
  safety_flag: boolean;
  duplicate_status: string;
  match_confidence: number;
  is_repeated_by_reporter: boolean;
  incident_id: string;
  is_sample_data: boolean;
  seed_batch_id: string | null;
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

export interface SupabaseUpdateRow {
  id: string;
  complaint_id: string | null;
  incident_id: string | null;
  updated_by: string;
  updated_by_name: string;
  previous_status: string | null;
  new_status: string;
  progress_percentage?: number | null;
  remarks: string;
  is_sample_data: boolean;
  seed_batch_id: string | null;
  created_at: string;
}

export interface SupabaseIncidentView extends IncidentSummary {
  latest_public_update?: string | null;
  resolution_notes?: string | null;
  is_sample_data?: boolean;
  seed_batch_id?: string | null;
}

export interface SupabaseComplaintView extends ComplaintItem {
  user_id: string;
  priority?: string;
  is_sample_data?: boolean;
  seed_batch_id?: string | null;
}

export function mapProfileRowToUser(row: SupabaseProfileRow): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    locality: row.locality || 'MVP Colony',
    role: row.role === 'admin' ? 'admin' : 'citizen',
    is_demo: false,
  };
}

export function mapIncidentRow(row: SupabaseIncidentRow): SupabaseIncidentView {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary || '',
    category: row.category,
    issue_type: row.issue_type,
    street: row.street || '',
    locality: row.locality || 'MVP Colony',
    landmark: row.landmark,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    status: row.status,
    progress_percentage:
      typeof row.progress_percentage === 'number'
        ? row.progress_percentage
        : ['Resolved', 'Closed'].includes(row.status)
        ? 100
        : 0,
    priority_score: Number(row.priority_score ?? 0),
    priority_level: row.priority_level || 'Medium',
    priority_breakdown: row.priority_breakdown || undefined,
    assigned_department_code: row.assigned_department_code,
    department_name: row.department_name,
    first_reported_at: row.first_reported_at,
    last_reported_at: row.last_reported_at,
    total_complaints: Number(row.complaint_count ?? 1),
    unique_reporters: Number(row.unique_reporters ?? 1),
    repeated_submissions: Number(row.repeated_submissions ?? 0),
    reports_last_24h: Number(row.reports_last_24h ?? 0),
    reports_last_7d: Number(row.reports_last_7d ?? 0),
    is_recurring: row.is_recurring ? 1 : 0,
    safety_flag: row.safety_flag ? 1 : 0,
    community_confirmations: 0,
    image_url: row.image_url,
    latest_public_update: row.latest_public_update,
    resolution_notes: row.resolution_notes,
    is_sample_data: row.is_sample_data,
    seed_batch_id: row.seed_batch_id,
  };
}

export function mapComplaintRow(
  row: SupabaseComplaintRow,
  incidentById?: Map<string, SupabaseIncidentView>
): SupabaseComplaintView {
  const inc = incidentById?.get(row.incident_id);
  return {
    id: row.id,
    user_id: row.user_id,
    incident_id: row.incident_id,
    category: row.category,
    title: row.title,
    original_text: row.description,
    language: row.language || 'en',
    translated_text: row.translated_text || row.description,
    street: row.street || '',
    locality: row.area || 'MVP Colony',
    landmark: row.landmark,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    duplicate_status: row.duplicate_status || 'separate_incident',
    image_url: row.image_url,
    image_verification_status: row.image_url ? 'stored_private' : 'none',
    is_repeated_by_reporter: row.is_repeated_by_reporter ? 1 : 0,
    processing_source: 'supabase',
    submitted_at: row.submitted_at || row.created_at,
    reporter_name: row.citizen_name || undefined,
    incident_title: inc?.title || row.title,
    status: row.status,
    incident_status: row.status || inc?.status || 'Submitted',
    progress_percentage:
      row.status === 'Resolved' || row.status === 'Closed'
        ? 100
        : typeof row.progress_percentage === 'number'
        ? row.progress_percentage
        : typeof inc?.progress_percentage === 'number'
        ? inc.progress_percentage
        : 0,
    updated_at: row.updated_at || row.submitted_at || row.created_at,
    latest_admin_remark: row.latest_admin_remark || null,
    priority_score: inc?.priority_score,
    priority_level: inc?.priority_level || row.priority,
    priority: row.priority,
    unique_reporters: inc?.unique_reporters,
    total_complaints: inc?.total_complaints,
    department_name: inc?.department_name || undefined,
    assigned_department_code: inc?.assigned_department_code || undefined,
    latest_public_update: row.latest_admin_remark || inc?.latest_public_update || null,
    latest_public_update_at: row.updated_at || null,
    resolution_notes: inc?.resolution_notes || null,
    rejection_reason: row.status === 'Rejected' ? row.latest_admin_remark || null : null,
    input_mode: row.input_mode || 'text',
    preferred_language: row.preferred_language || 'en',
    voice_confirmed: row.voice_confirmed ? 1 : 0,
    issue_type: row.issue_type,
    safety_flag: row.safety_flag ? 1 : 0,
    is_sample_data: row.is_sample_data,
    seed_batch_id: row.seed_batch_id,
  };
}

export function mapUpdateRow(row: SupabaseUpdateRow): ProgressUpdate {
  return {
    id: row.id,
    complaint_id: row.complaint_id,
    incident_id: row.incident_id || undefined,
    updated_by: row.updated_by,
    author_name: row.updated_by_name || 'Administrator',
    author_role: row.previous_status === null ? 'citizen' : 'admin',
    visibility: 'public',
    previous_status: row.previous_status,
    status_snapshot: row.new_status,
    progress_percentage:
      typeof row.progress_percentage === 'number'
        ? row.progress_percentage
        : ['Resolved', 'Closed'].includes(row.new_status)
        ? 100
        : null,
    note: row.remarks,
    created_at: row.created_at,
  };
}

/**
 * Loads the authenticated user's profile from `public.profiles`.
 * If the auth trigger hasn't created it yet, inserts a safe `'user'` role profile row.
 * Never self-assigns `'admin'`.
 */
export async function syncSupabaseProfile(
  authUser: SupabaseAuthUser,
  defaults?: { name?: string; locality?: string; preferred_language?: string }
): Promise<User> {
  const client = requireSupabase();
  const desiredLocality =
    (defaults?.locality && defaults.locality.trim()) ||
    (typeof authUser.user_metadata?.locality === 'string' && authUser.user_metadata.locality.trim()) ||
    '';
  const desiredName =
    (defaults?.name && defaults.name.trim()) ||
    (typeof authUser.user_metadata?.full_name === 'string' && authUser.user_metadata.full_name.trim()) ||
    (typeof authUser.user_metadata?.name === 'string' && authUser.user_metadata.name.trim()) ||
    '';
  const desiredLanguage =
    (defaults?.preferred_language && defaults.preferred_language.trim()) ||
    (typeof authUser.user_metadata?.preferred_language === 'string' &&
      authUser.user_metadata.preferred_language.trim()) ||
    '';

  const { data: existing, error: selErr } = await client
    .from('profiles')
    .select('*')
    .eq('id', authUser.id)
    .maybeSingle();

  if (selErr) {
    throw new Error(`Failed to load profile from Supabase: ${selErr.message}`);
  }

  if (existing) {
    const existingRow = existing as SupabaseProfileRow;
    // If registration explicitly supplied a locality/language and the DB trigger
    // created the row with the default 'MVP Colony' / 'en', sync only those safe fields (never role).
    if (defaults && (desiredLocality || desiredName || desiredLanguage)) {
      const patch: Record<string, string> = {};
      if (desiredLocality && desiredLocality !== existingRow.locality) {
        patch.locality = desiredLocality.slice(0, 80);
      }
      if (desiredName && desiredName !== existingRow.name) {
        patch.name = desiredName.slice(0, 120);
      }
      if (desiredLanguage && desiredLanguage !== existingRow.preferred_language) {
        patch.preferred_language = desiredLanguage.slice(0, 16);
      }
      if (Object.keys(patch).length > 0) {
        const { data: updated } = await client
          .from('profiles')
          .update(patch)
          .eq('id', authUser.id)
          .select('*')
          .maybeSingle();
        if (updated) {
          return mapProfileRowToUser(updated as SupabaseProfileRow);
        }
      }
    }
    return mapProfileRowToUser(existingRow);
  }

  const email = (authUser.email || `${authUser.id}@supabase.local`).trim().toLowerCase();
  const rawName = desiredName || email.split('@')[0] || 'Citizen';

  const { data: inserted, error: insErr } = await client
    .from('profiles')
    .insert({
      id: authUser.id,
      name: rawName.slice(0, 120),
      email,
      role: 'user', // Strictly enforce lowest privilege on client insert
      locality: (desiredLocality || 'MVP Colony').slice(0, 80),
      preferred_language: (desiredLanguage || 'en').slice(0, 16),
    })
    .select('*')
    .single();

  if (insErr) {
    // Handle race condition where DB trigger just inserted the profile row
    if (insErr.code === '23505') {
      const { data: retryRow, error: retryErr } = await client
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .single();
      if (retryErr) throw new Error(retryErr.message);
      return mapProfileRowToUser(retryRow as SupabaseProfileRow);
    }
    throw new Error(`Failed to create user profile: ${insErr.message}`);
  }

  const mapped = mapProfileRowToUser(inserted as SupabaseProfileRow);
  if (
    email === BOOTSTRAPPED_ADMIN_EMAIL &&
    Boolean(authUser.email_confirmed_at) &&
    mapped.role !== 'admin'
  ) {
    console.warn('Bootstrapped admin email signed in, but profiles.role is still user.');
  }
  return mapped;
}

export async function updateCitizenProfileSupabase(
  userId: string,
  updates: { name: string; locality: string; preferred_language?: string }
): Promise<User> {
  const client = requireSupabase();
  const payload: Record<string, string> = {
    name: updates.name.trim().slice(0, 120),
    locality: updates.locality.trim().slice(0, 80),
  };
  if (updates.preferred_language) {
    payload.preferred_language = updates.preferred_language;
  }

  const { data, error } = await client
    .from('profiles')
    .update(payload)
    .eq('id', userId)
    .select('*')
    .single();

  if (error) {
    throw new Error(`Could not update profile: ${error.message}`);
  }
  return mapProfileRowToUser(data as SupabaseProfileRow);
}

export interface SubmitComplaintInput {
  title?: string;
  category: string;
  description: string;
  translatedText?: string;
  language: string;
  preferredLanguage: string;
  inputMode: 'text' | 'voice';
  voiceConfirmed?: boolean;
  street: string;
  locality: string;
  landmark?: string;
  address?: string;
  latitude: number;
  longitude: number;
  severity?: number;
  safetyFlag?: boolean;
  issueType?: string;
  imageFile?: File | null;
}

export interface SubmitComplaintResult {
  complaintId: string;
  incidentId: string;
  wasGrouped: boolean;
  isRepeatedByReporter: boolean;
  duplicateStatus: 'separate_incident' | 'possible_duplicate' | 'likely_duplicate';
  confidence: number;
  distanceMeters: number | null;
  reasons: string[];
  priorityScore: number;
  priorityLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  complaintCount: number;
  uniqueReporters: number;
  repeatedSubmissions: number;
  imagePath: string | null;
  deptCode: string;
  deptName: string;
}

function makeShortId(prefix: string): string {
  const rnd =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()
      : Math.random().toString(36).slice(2, 12).toUpperCase();
  return `${prefix}-${rnd}`;
}

/**
 * Submits a complaint to Supabase PostgreSQL atomically via `submit_complaint_atomic` RPC.
 * If an image `File` is attached:
 *   1. Validates & uploads the real file to the private `complaint-images` bucket first.
 *   2. Persists ONLY the storage object path inside `complaints.image_url`.
 *   3. Removes the orphaned object from Storage if the database RPC fails.
 */
export async function submitComplaintToSupabase(
  input: SubmitComplaintInput,
  userId: string,
  onUploadProgress?: (percent: number) => void
): Promise<SubmitComplaintResult> {
  const client = requireSupabase();
  let uploadedImagePath: string | null = null;

  try {
    if (input.imageFile) {
      const uploaded = await uploadComplaintImage(input.imageFile, userId, onUploadProgress);
      uploadedImagePath = uploaded.path;
    }

    // Fetch open incidents in the same category for duplicate detection
    const { data: openIncRows, error: incErr } = await client
      .from('incidents')
      .select('id, category, title, summary, street, locality, landmark, latitude, longitude, status, last_reported_at')
      .eq('category', input.category)
      .not('status', 'in', '("Resolved","Closed","Rejected","Duplicate Linked")')
      .order('last_reported_at', { ascending: false })
      .limit(200);

    if (incErr) {
      throw new Error(`Could not check nearby incidents: ${incErr.message}`);
    }

    const candidates: MatchCandidate[] = (openIncRows || []).map((row) => ({
      id: String(row.id),
      category: String(row.category),
      title: String(row.title),
      summary: String(row.summary || ''),
      street: String(row.street || ''),
      locality: String(row.locality || ''),
      landmark: row.landmark ? String(row.landmark) : null,
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      status: String(row.status),
      last_reported_at: String(row.last_reported_at),
    }));

    const translated = (input.translatedText || input.description).trim();
    const match = evaluateDuplicateMatch(
      {
        category: input.category,
        description: translated,
        street: input.street,
        locality: input.locality,
        landmark: input.landmark,
        latitude: input.latitude,
        longitude: input.longitude,
      },
      candidates
    );

    const isGrouping = Boolean(match.matchedIncident && match.duplicateStatus === 'likely_duplicate');
    const complaintId = makeShortId('CMP');
    const incidentId = isGrouping && match.matchedIncident ? match.matchedIncident.id : makeShortId('INC');
    const dept = getDeptForCategory(input.category);
    const safetyFlag = Boolean(input.safetyFlag || detectSafetyHazard(translated, input.category));
    const severity = Math.min(5, Math.max(1, Number(input.severity || (safetyFlag ? 5 : 3))));

    const scored = calculatePriorityScore(
      {
        uniqueReporters: isGrouping ? 2 : 1,
        reportsLast24h: 1,
        reportsLast7d: 1,
        severity,
        safetyFlag,
        firstReportedAt: new Date().toISOString(),
        status: 'Submitted',
        isRecurring: false,
      },
      DEFAULT_PRIORITY_CONFIG
    );

    const title = (
      input.title ||
      `${input.category} — ${input.street || input.locality}`
    )
      .trim()
      .slice(0, 200);
    const address = (
      input.address ||
      [input.street, input.landmark, input.locality, 'Visakhapatnam'].filter(Boolean).join(', ')
    ).slice(0, 320);

    const { data: rpcRes, error: rpcErr } = await client.rpc('submit_complaint_atomic', {
      p_complaint_id: complaintId,
      p_incident_id: incidentId,
      p_is_new_incident: !isGrouping,
      p_incident_title: title,
      p_incident_summary: translated.slice(0, 1000),
      p_category: input.category,
      p_issue_type: (input.issueType || input.category).slice(0, 100),
      p_street: (input.street || input.locality).slice(0, 160),
      p_locality: input.locality.slice(0, 80),
      p_landmark: input.landmark ? input.landmark.slice(0, 160) : null,
      p_address: address,
      p_latitude: input.latitude,
      p_longitude: input.longitude,
      p_dept_code: dept.code,
      p_dept_name: dept.name,
      p_title: title,
      p_description: input.description.slice(0, 2000),
      p_translated_text: translated.slice(0, 2000),
      p_language: input.language || 'en',
      p_preferred_language: ['te', 'hi', 'en', 'ta', 'kn'].includes(input.preferredLanguage)
        ? input.preferredLanguage
        : 'en',
      p_input_mode: input.inputMode === 'voice' ? 'voice' : 'text',
      p_voice_confirmed: Boolean(input.voiceConfirmed),
      p_image_url: uploadedImagePath,
      p_severity: severity,
      p_safety_flag: safetyFlag,
      p_priority_score: scored.score,
      p_priority_level: scored.level,
      p_duplicate_status: match.duplicateStatus,
      p_match_confidence: match.confidence,
    });

    if (rpcErr) {
      throw new Error(`Failed to save complaint: ${rpcErr.message}`);
    }

    const res = (rpcRes || {}) as {
      complaint_id?: string;
      incident_id?: string;
      was_grouped?: boolean;
      is_repeated_by_reporter?: boolean;
      complaint_count?: number;
      unique_reporters?: number;
      repeated_submissions?: number;
    };

    return {
      complaintId: res.complaint_id || complaintId,
      incidentId: res.incident_id || incidentId,
      wasGrouped: Boolean(res.was_grouped ?? isGrouping),
      isRepeatedByReporter: Boolean(res.is_repeated_by_reporter),
      duplicateStatus: match.duplicateStatus,
      confidence: match.confidence,
      distanceMeters: match.distanceMeters,
      reasons: match.reasons,
      priorityScore: scored.score,
      priorityLevel: scored.level,
      complaintCount: Number(res.complaint_count ?? 1),
      uniqueReporters: Number(res.unique_reporters ?? 1),
      repeatedSubmissions: Number(res.repeated_submissions ?? 0),
      imagePath: uploadedImagePath,
      deptCode: dept.code,
      deptName: dept.name,
    };
  } catch (err) {
    // Cleanup orphaned upload if the DB insert/RPC failed
    if (uploadedImagePath) {
      await deleteComplaintImage(uploadedImagePath);
    }
    throw err;
  }
}

function formatDbError(action: string, error: { code?: string; message?: string; hint?: string }): string {
  const code = error.code ? `[${error.code}] ` : '';
  const msg = error.message || 'Database request failed';
  const hint = error.hint ? ` (${error.hint})` : '';
  return `${action}: ${code}${msg}${hint}`;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface NearbyIncidentFilter {
  category?: string;
  locality?: string;
  lat?: number;
  lng?: number;
  radiusMeters?: number;
  limit?: number;
}

/**
 * Loads non-PII public/nearby incidents from the safe `public.nearby_incidents` view
 * (never exposes citizen names, emails, user IDs, or private image storage paths).
 */
export async function fetchPublicNearbyIncidents(
  opts: NearbyIncidentFilter = {}
): Promise<SupabaseIncidentView[]> {
  const client = requireSupabase();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);

  let query = client
    .from('nearby_incidents')
    .select('*')
    .order('priority_score', { ascending: false })
    .order('last_reported_at', { ascending: false })
    .limit(opts.lat !== undefined && opts.lng !== undefined ? 500 : limit);

  if (opts.category) {
    query = query.eq('category', opts.category);
  }
  if (opts.locality) {
    query = query.eq('locality', opts.locality);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(formatDbError('Failed to load nearby incidents', error));
  }

  let rows = (data || []).map((row) => mapIncidentRow(row as SupabaseIncidentRow));
  if (opts.lat !== undefined && opts.lng !== undefined && opts.radiusMeters) {
    rows = rows.filter(
      (inc) => haversineMeters(opts.lat!, opts.lng!, inc.latitude, inc.longitude) <= opts.radiusMeters!
    );
  }
  return rows.slice(0, limit);
}

export async function fetchAllIncidents(): Promise<SupabaseIncidentView[]> {
  const client = requireSupabase();
  const pageSize = 1000;
  const allRows: SupabaseIncidentRow[] = [];

  for (let from = 0; from < 10_000; from += pageSize) {
    const { data, error } = await client
      .from('incidents')
      .select('*')
      .order('priority_score', { ascending: false })
      .order('last_reported_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(formatDbError('Failed to fetch incidents', error));
    }
    const batch = (data || []) as SupabaseIncidentRow[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return allRows.map((row) => mapIncidentRow(row));
}

export async function fetchCitizenComplaints(userId: string): Promise<SupabaseComplaintView[]> {
  const client = requireSupabase();
  const pageSize = 500;
  const allRows: SupabaseComplaintRow[] = [];

  for (let from = 0; from < 5_000; from += pageSize) {
    const { data, error } = await client
      .from('complaints')
      .select('*')
      .eq('user_id', userId)
      .order('submitted_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(formatDbError('Failed to fetch your complaints', error));
    }
    const batch = (data || []) as SupabaseComplaintRow[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return allRows.map((row) => mapComplaintRow(row));
}

export async function fetchAdminComplaints(): Promise<SupabaseComplaintView[]> {
  const client = requireSupabase();
  const pageSize = 1000;
  const allRows: SupabaseComplaintRow[] = [];

  for (let from = 0; from < 20_000; from += pageSize) {
    const { data, error } = await client
      .from('complaints')
      .select('*')
      .order('submitted_at', { ascending: false })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(formatDbError('Failed to fetch complaints', error));
    }
    const batch = (data || []) as SupabaseComplaintRow[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return allRows.map((row) => mapComplaintRow(row));
}

export async function fetchComplaintUpdates(opts: {
  complaintId?: string;
  incidentId?: string;
  complaintOnly?: boolean;
}): Promise<ProgressUpdate[]> {
  const client = requireSupabase();
  let query = client
    .from('complaint_updates')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  const safeQuote = (val: string) => `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

  if (opts.complaintOnly && opts.complaintId) {
    query = query.eq('complaint_id', opts.complaintId);
  } else if (opts.complaintId && opts.incidentId) {
    query = query.or(
      `complaint_id.eq.${safeQuote(opts.complaintId)},incident_id.eq.${safeQuote(opts.incidentId)}`
    );
  } else if (opts.complaintId) {
    query = query.eq('complaint_id', opts.complaintId);
  } else if (opts.incidentId) {
    query = query.eq('incident_id', opts.incidentId);
  } else {
    return [];
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(formatDbError('Failed to load complaint updates', error));
  }
  return (data || []).map((row) => mapUpdateRow(row as SupabaseUpdateRow));
}

/**
 * Subscribe to live changes on `public.incidents`.
 */
export function subscribeIncidents(
  onData: (incidents: SupabaseIncidentView[]) => void,
  onError?: (err: Error) => void
): () => void {
  const client = requireSupabase();
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const load = async () => {
    try {
      const list = await fetchAllIncidents();
      if (active) onData(list);
    } catch (err) {
      if (active) onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  void load();

  const channel = client
    .channel(`incidents-live-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'incidents' },
      () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 250);
      }
    )
    .subscribe();

  const poll = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void load();
    }
  }, 15_000);

  return () => {
    active = false;
    clearInterval(poll);
    if (timer) clearTimeout(timer);
    void client.removeChannel(channel);
  };
}

/**
 * Subscribe to live changes on the logged-in citizen's own complaints (with 15s polling fallback).
 */
export function subscribeCitizenComplaints(
  userId: string,
  onData: (complaints: SupabaseComplaintView[]) => void,
  onError?: (err: Error) => void
): () => void {
  const client = requireSupabase();
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const load = async () => {
    try {
      const list = await fetchCitizenComplaints(userId);
      if (active) onData(list);
    } catch (err) {
      if (active) onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  void load();

  const channel = client
    .channel(`citizen-complaints-${userId.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'complaints', filter: `user_id=eq.${userId}` },
      () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 250);
      }
    )
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'complaint_updates' },
      () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 300);
      }
    )
    .subscribe();

  const poll = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void load();
    }
  }, 15_000);

  return () => {
    active = false;
    clearInterval(poll);
    if (timer) clearTimeout(timer);
    void client.removeChannel(channel);
  };
}

/**
 * Subscribe to live changes across all complaints (admin role only; RLS enforced).
 */
export function subscribeAdminComplaints(
  onData: (complaints: SupabaseComplaintView[]) => void,
  onError?: (err: Error) => void
): () => void {
  const client = requireSupabase();
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const load = async () => {
    try {
      const list = await fetchAdminComplaints();
      if (active) onData(list);
    } catch (err) {
      if (active) onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  void load();

  const channel = client
    .channel(`admin-complaints-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'complaints' },
      () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 250);
      }
    )
    .subscribe();

  const poll = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void load();
    }
  }, 20_000);

  return () => {
    active = false;
    clearInterval(poll);
    if (timer) clearTimeout(timer);
    void client.removeChannel(channel);
  };
}

/**
 * Subscribe to live `complaint_updates` for a specific complaint or incident.
 */
export function subscribeComplaintUpdates(
  opts: { complaintId?: string; incidentId?: string },
  onData: (updates: ProgressUpdate[]) => void,
  onError?: (err: Error) => void
): () => void {
  const client = requireSupabase();
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const load = async () => {
    try {
      const list = await fetchComplaintUpdates(opts);
      if (active) onData(list);
    } catch (err) {
      if (active) onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  void load();

  const channel = client
    .channel(`updates-live-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'complaint_updates' },
      () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(), 250);
      }
    )
    .subscribe();

  return () => {
    active = false;
    if (timer) clearTimeout(timer);
    void client.removeChannel(channel);
  };
}

export interface WorkProgressSaveResult {
  update_id: string;
  complaint_id: string;
  incident_id: string;
  previous_status: string | null;
  new_status: string;
  progress_percentage: number;
  remarks: string;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
}

/**
 * Atomic admin action via `public.admin_save_work_progress` RPC.
 * Saves status, progress percentage (auto-forced to 100 for Resolved), latest remark,
 * admin ID, timestamp, and immutable `complaint_updates` audit record in one transaction.
 * Rejects unauthorized callers at the database layer via `public.is_admin()`.
 */
export async function adminSaveWorkProgress(params: {
  complaintId: string;
  newStatus: 'Submitted' | 'Under Review' | 'Assigned' | 'In Progress' | 'Resolved' | 'Rejected';
  progressPercentage: number;
  remarks: string;
}): Promise<WorkProgressSaveResult> {
  const client = requireSupabase();
  const cleanRemark = params.remarks.trim();
  if (params.newStatus === 'Rejected' && cleanRemark.length < 3) {
    throw new Error('A remark (at least 3 characters) is required when rejecting a complaint.');
  }
  const effectiveProgress =
    params.newStatus === 'Resolved'
      ? 100
      : Math.max(0, Math.min(100, Math.round(Number(params.progressPercentage) || 0)));

  const { data, error } = await client.rpc('admin_save_work_progress', {
    p_complaint_id: params.complaintId,
    p_new_status: params.newStatus,
    p_progress_percentage: effectiveProgress,
    p_remarks: cleanRemark,
  });

  if (error) {
    if (error.code === 'PGRST202' || error.code === '42703') {
      throw new Error(
        `Database migration required (${error.code}): run supabase/add_work_progress.sql in the Supabase SQL Editor to enable work progress tracking.`
      );
    }
    throw new Error(formatDbError('Failed to save work progress', error));
  }

  return data as WorkProgressSaveResult;
}

/**
 * Admin action: updates an incident and its linked complaints, and appends an immutable
 * `complaint_updates` row with previous/new status and remarks.
 */
export async function adminUpdateComplaintAndIncident(params: {
  incidentId: string;
  complaintId?: string;
  previousStatus?: string | null;
  status: string;
  progressPercentage?: number;
  priorityLevel?: 'Low' | 'Medium' | 'High' | 'Critical';
  departmentCode?: string;
  departmentName?: string;
  remarks?: string;
  adminUid: string;
  adminName: string;
}): Promise<void> {
  const client = requireSupabase();
  const note = (params.remarks || `Status updated to ${params.status}.`).trim().slice(0, 1000);
  if (params.status === 'Rejected' && note.length < 3) {
    throw new Error('A rejection remark is required.');
  }
  const effectiveProgress =
    params.status === 'Resolved' || params.status === 'Closed'
      ? 100
      : typeof params.progressPercentage === 'number'
      ? Math.max(0, Math.min(100, Math.round(params.progressPercentage)))
      : undefined;

  const incidentPatch: Record<string, unknown> = {
    status: params.status,
    latest_public_update: note.slice(0, 600),
  };
  if (typeof effectiveProgress === 'number') {
    incidentPatch.progress_percentage = effectiveProgress;
  }
  if (params.priorityLevel) {
    incidentPatch.priority_level = params.priorityLevel;
    incidentPatch.priority_score =
      params.priorityLevel === 'Critical'
        ? 90
        : params.priorityLevel === 'High'
        ? 68
        : params.priorityLevel === 'Medium'
        ? 42
        : 20;
  }
  if (params.departmentCode) incidentPatch.assigned_department_code = params.departmentCode;
  if (params.departmentName) incidentPatch.department_name = params.departmentName;
  if (params.status === 'Resolved' || params.status === 'Closed') {
    incidentPatch.resolution_notes = note;
  }

  const { error: incErr } = await client
    .from('incidents')
    .update(incidentPatch)
    .eq('id', params.incidentId);
  if (incErr) {
    throw new Error(formatDbError('Failed to update incident status', incErr));
  }

  const complaintPatch: Record<string, unknown> = {
    status: params.status,
    latest_admin_remark: note,
  };
  if (typeof effectiveProgress === 'number') {
    complaintPatch.progress_percentage = effectiveProgress;
  }
  if (params.priorityLevel) complaintPatch.priority = params.priorityLevel;

  const complaintQuery = client.from('complaints').update(complaintPatch);
  const { error: cmpErr } = params.complaintId
    ? await complaintQuery.eq('id', params.complaintId)
    : await complaintQuery.eq('incident_id', params.incidentId);
  if (cmpErr) {
    throw new Error(formatDbError('Failed to update complaint', cmpErr));
  }

  const updateRow: Record<string, unknown> = {
    complaint_id: params.complaintId || null,
    incident_id: params.incidentId,
    updated_by: params.adminUid,
    updated_by_name: (params.adminName || 'Administrator').slice(0, 120),
    previous_status: params.previousStatus || null,
    new_status: params.status,
    remarks: note,
  };
  if (typeof effectiveProgress === 'number') {
    updateRow.progress_percentage = effectiveProgress;
  }

  const { error: updErr } = await client.from('complaint_updates').insert(updateRow);
  if (updErr) {
    throw new Error(formatDbError('Status updated, but failed to log history', updErr));
  }
}

/**
 * Admin action: recalculates priority scores for all open incidents in Supabase using custom weights.
 */
export async function adminSavePriorityConfig(config: PriorityConfig): Promise<number> {
  const client = requireSupabase();
  const { data: incidents, error } = await client
    .from('incidents')
    .select('id, unique_reporters, reports_last_24h, reports_last_7d, safety_flag, first_reported_at, status, is_recurring')
    .limit(1000);

  if (error) {
    throw new Error(`Failed to load incidents for rescoring: ${error.message}`);
  }

  let updated = 0;
  for (const row of incidents || []) {
    const scored = calculatePriorityScore(
      {
        uniqueReporters: Number(row.unique_reporters ?? 1),
        reportsLast24h: Number(row.reports_last_24h ?? 0),
        reportsLast7d: Number(row.reports_last_7d ?? 0),
        severity: row.safety_flag ? 5 : 3,
        safetyFlag: Boolean(row.safety_flag),
        firstReportedAt: String(row.first_reported_at),
        status: String(row.status),
        isRecurring: Boolean(row.is_recurring),
      },
      config
    );
    const { error: uErr } = await client
      .from('incidents')
      .update({
        priority_score: scored.score,
        priority_level: scored.level,
        priority_breakdown: scored.breakdown,
      })
      .eq('id', row.id);
    if (!uErr) updated += 1;
  }
  return updated;
}
