import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { analyzeComplaintWithAI, analyzeImageWithAI, buildLocalEmbedding } from './server/ai.ts';
import {
  hashPassword,
  optionalAuth,
  requireAdmin,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import { getPublicSupabaseConfig, testSupabaseConnection } from './server/supabaseConfig.ts';
import {
  POSTGRES_POSTGIS_SCHEMA_SQL,
  UPLOAD_DIR,
  db,
  getActiveMatchingConfig,
  getActivePriorityConfig,
  getAppSetting,
  initSchema,
  logAudit,
  savePriorityConfig,
  setAppSetting,
} from './server/db.ts';
import {
  buildDeterministicRecommendation,
  generateAIRecommendationsBatch,
  interpretVoiceComplaint,
  synthesizeSpeech,
  transcribeVoiceAudio,
  translateProgressText,
  type IncidentRecInput,
} from './server/voiceAndRecs.ts';
import { getLanguagePack, type SupportedLangCode } from './shared/languages.ts';
import {
  evaluateClusteringAgainstGroundTruth,
  evaluatePairMatch,
  haversineDistanceMeters,
  phashSimilarity,
  runAntiChainClustering,
  runTextOnlyBaselineClustering,
  safeParseVec,
} from './server/engine.ts';
import { recomputeIncidentMetrics, seedDatabaseIfEmpty } from './server/seed.ts';
import {
  broadcastToAdmins,
  broadcastToUser,
  broadcastToUsers,
  registerSseClient,
} from './server/events.ts';
import { VIZAG_AREAS, findVizagArea } from './shared/visakhapatnam.ts';
import {
  COMPLAINT_CATEGORIES,
  DEFAULT_MATCHING_CONFIG,
  DEFAULT_PRIORITY_CONFIG,
  INCIDENT_STATUSES,
  getCategoryDepartmentCode,
  getPriorityLevel,
  type MatchingConfig,
} from './server/types.ts';

// Initialize schema and seed 520-record synthetic database
initSchema();
seedDatabaseIfEmpty();

// Backfill new frequency-based priority metrics (35/15/30/10/10) for existing incidents once
{
  const needsBackfill = db
    .prepare("SELECT id FROM incidents WHERE priority_breakdown_json NOT LIKE '%recent_frequency%'")
    .all() as Array<{ id: string }>;
  if (needsBackfill.length > 0) {
    const backfillTx = db.transaction(() => {
      for (const row of needsBackfill) {
        recomputeIncidentMetrics(row.id);
      }
    });
    backfillTx();
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));

// Safe image storage helper
const ALLOWED_IMAGE_MIME = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

function saveDataUrlImage(dataUrl: string, prefix = 'cmp'): { url: string; base64: string; mimeType: string; sha256: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const mimeType = match[1];
  const base64 = match[2];
  const ext = ALLOWED_IMAGE_MIME.get(mimeType);
  if (!ext) return null;
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0 || buffer.length > 4 * 1024 * 1024) return null;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const resolved = path.resolve(UPLOAD_DIR, filename);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) return null;
  fs.writeFileSync(resolved, buffer);
  return { url: `/api/uploads/${filename}`, base64, mimeType, sha256 };
}

// Serve uploaded images safely
app.get('/api/uploads/:filename', (req: Request, res: Response) => {
  const name = path.basename(String(req.params.filename || ''));
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) {
    res.status(400).json({ error: 'Invalid filename' });
    return;
  }
  const resolved = path.resolve(UPLOAD_DIR, name);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File not found' });
    return;
  }
  res.sendFile(resolved);
});

// CSV formula neutralization helper
function csvCell(value: unknown): string {
  const s = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

// Safe JSON parse helper
function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (typeof val !== 'string') return fallback;
  try {
    return JSON.parse(val) as T;
  } catch {
    return fallback;
  }
}

// Approximate coordinates for public privacy
function approxCoord(val: number): number {
  return Number((Math.round(val * 1000) / 1000).toFixed(4));
}

// Notification & progress helpers
function createNotification(opts: {
  userId: string;
  incidentId?: string | null;
  complaintId?: string | null;
  eventType: string;
  title: string;
  message: string;
}): Record<string, unknown> {
  const id = `NTF-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO notifications (id, user_id, incident_id, complaint_id, event_type, title, message, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    opts.userId,
    opts.incidentId || null,
    opts.complaintId || null,
    opts.eventType,
    opts.title,
    opts.message,
    now
  );
  const payload = {
    id,
    user_id: opts.userId,
    incident_id: opts.incidentId || null,
    complaint_id: opts.complaintId || null,
    event_type: opts.eventType,
    title: opts.title,
    message: opts.message,
    is_read: 0,
    created_at: now,
  };
  broadcastToUser(opts.userId, 'notification:created', payload);
  return payload;
}

function getIncidentReporterIds(incidentId: string): string[] {
  const rows = db
    .prepare('SELECT DISTINCT reporter_id FROM complaints WHERE incident_id = ?')
    .all(incidentId) as Array<{ reporter_id: string }>;
  return rows.map((r) => r.reporter_id);
}

function getIncidentPrimaryComplaintForUser(incidentId: string, userId: string): string | null {
  const row = db
    .prepare('SELECT id FROM complaints WHERE incident_id = ? AND reporter_id = ? ORDER BY submitted_at DESC LIMIT 1')
    .get(incidentId, userId) as { id: string } | undefined;
  return row ? row.id : null;
}

function notifyIncidentCitizens(opts: {
  incidentId: string;
  eventType: string;
  title: string;
  message: string;
  status?: string;
}): string[] {
  const reporterIds = getIncidentReporterIds(opts.incidentId);
  for (const uid of reporterIds) {
    createNotification({
      userId: uid,
      incidentId: opts.incidentId,
      complaintId: getIncidentPrimaryComplaintForUser(opts.incidentId, uid),
      eventType: opts.eventType,
      title: opts.title,
      message: opts.message,
    });
  }
  broadcastToUsers(reporterIds, 'incident:updated', {
    incident_id: opts.incidentId,
    event_type: opts.eventType,
    status: opts.status,
    title: opts.title,
    message: opts.message,
    updated_at: new Date().toISOString(),
  });
  return reporterIds;
}

function notifyAdmins(opts: {
  incidentId?: string | null;
  complaintId?: string | null;
  eventType: string;
  title: string;
  message: string;
}): void {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all() as Array<{ id: string }>;
  for (const admin of admins) {
    createNotification({
      userId: admin.id,
      incidentId: opts.incidentId,
      complaintId: opts.complaintId,
      eventType: opts.eventType,
      title: opts.title,
      message: opts.message,
    });
  }
}

function addIncidentProgressUpdate(opts: {
  incidentId: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  visibility: 'public' | 'private_admin';
  statusSnapshot?: string | null;
  note: string;
  imageUrl?: string | null;
}): string {
  const id = `PRG-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO incident_progress_updates (
      id, incident_id, author_id, author_name, author_role, visibility, status_snapshot, note, image_url, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    opts.incidentId,
    opts.authorId,
    opts.authorName,
    opts.authorRole,
    opts.visibility,
    opts.statusSnapshot || null,
    opts.note,
    opts.imageUrl || null,
    now
  );
  if (opts.visibility === 'public') {
    db.prepare('UPDATE incidents SET latest_public_update = ?, latest_public_update_at = ?, updated_at = ? WHERE id = ?').run(
      opts.note,
      now,
      now,
      opts.incidentId
    );
  }
  return id;
}

function statusToEventType(status: string): string {
  switch (status) {
    case 'Under Review': return 'complaint_reviewed';
    case 'Assigned': return 'department_assigned';
    case 'In Progress': return 'work_started';
    case 'Resolved':
    case 'Closed': return 'complaint_resolved';
    case 'Reopened': return 'complaint_reopened';
    case 'Rejected': return 'complaint_rejected';
    default: return 'status_changed';
  }
}

// ==================== AUTH ROUTES ====================

app.get('/api/auth/status', (_req: Request, res: Response) => {
  const envAdminSet = Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
  const claimedHash = getAppSetting('admin_override_hash');
  const supabaseCfg = getPublicSupabaseConfig();
  res.json({
    admin_configured: envAdminSet || Boolean(claimedHash),
    env_admin_override: envAdminSet,
    demo_mode_enabled: true,
    gemini_configured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    supabase_configured: supabaseCfg.configured,
  });
});

// Safe runtime Supabase config for browser clients (URL + RLS-protected publishable key only)
app.get('/api/config/supabase', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(getPublicSupabaseConfig());
});

// Secret-safe server-side Supabase connectivity probe (never returns keys or tokens)
app.get('/api/supabase/health', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const report = await testSupabaseConnection();
    res.json(report);
  } catch (err) {
    res.status(500).json({
      configured: false,
      error: err instanceof Error ? err.message.slice(0, 160) : 'Supabase health check failed',
    });
  }
});

const registerSchema = z.object({
  name: z.string().min(2).max(100),
  email: z.string().email().max(160),
  phone: z.string().max(32).optional(),
  locality: z.string().min(2).max(100),
  password: z.string().min(6).max(128),
});

app.post('/api/auth/register', (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details', details: parsed.error.flatten() });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) {
    res.status(409).json({ error: 'An account with this email already exists' });
    return;
  }
  const id = `USR-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const hash = hashPassword(parsed.data.password);
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO users (id, name, email, phone, locality, password_hash, role, is_demo, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'citizen', 0, ?)
  `).run(id, parsed.data.name.trim(), email, parsed.data.phone?.trim() || null, parsed.data.locality.trim(), hash, now);

  const token = signToken({
    sub: id,
    email,
    name: parsed.data.name.trim(),
    role: 'citizen',
    locality: parsed.data.locality.trim(),
  });
  res.status(201).json({
    token,
    user: { id, name: parsed.data.name.trim(), email, locality: parsed.data.locality.trim(), role: 'citizen' },
  });
});

const loginSchema = z.object({
  email: z.string().min(3).max(160),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email and password are required' });
    return;
  }
  const identifier = parsed.data.email.trim().toLowerCase();
  const row = db
    .prepare('SELECT * FROM users WHERE lower(email) = ? OR phone = ? LIMIT 1')
    .get(identifier, parsed.data.email.trim()) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  // If admin account, also respect ADMIN_PASSWORD env override or claimed admin hash
  let valid = verifyPassword(parsed.data.password, String(row.password_hash));
  if (row.role === 'admin') {
    const envPwd = process.env.ADMIN_PASSWORD?.trim();
    const claimedHash = getAppSetting('admin_override_hash');
    if (envPwd && parsed.data.password === envPwd) {
      valid = true;
    } else if (!envPwd && claimedHash && verifyPassword(parsed.data.password, claimedHash)) {
      valid = true;
    }
  }

  if (!valid) {
    res.status(401).json({ error: 'Invalid credentials' });
    return;
  }

  const user = {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    locality: String(row.locality),
    role: String(row.role) as 'citizen' | 'admin',
    is_demo: Boolean(row.is_demo),
  };

  const token = signToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    locality: user.locality,
    is_demo: user.is_demo,
  });
  res.json({ token, user });
});

app.post('/api/auth/claim-admin', (req: Request, res: Response) => {
  const envPwd = process.env.ADMIN_PASSWORD?.trim();
  const claimedHash = getAppSetting('admin_override_hash');
  if (envPwd || claimedHash) {
    res.status(403).json({ error: 'Admin password has already been configured' });
    return;
  }
  const parsed = z.object({ password: z.string().min(8).max(128) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Password must be at least 8 characters' });
    return;
  }
  const hash = hashPassword(parsed.data.password);
  setAppSetting('admin_override_hash', hash);
  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' LIMIT 1").get() as Record<string, unknown> | undefined;
  const adminId = admin ? String(admin.id) : 'USR-DEMO-ADMIN';
  logAudit(adminId, 'Admin Setup', 'CLAIM_ADMIN_PASSWORD', 'settings', 'admin_override_hash', {});
  const user = {
    id: adminId,
    name: admin ? String(admin.name) : 'Municipal Administrator',
    email: admin ? String(admin.email) : 'admin@demo.civicpulse.local',
    locality: admin ? String(admin.locality) : 'Banjara Hills',
    role: 'admin' as const,
  };
  const token = signToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: 'admin',
    locality: user.locality,
  });
  res.json({ token, user });
});

// Clearly labeled Hackathon Demo Mode switcher
app.post('/api/auth/demo', (req: Request, res: Response) => {
  const roleSchema = z.object({ role: z.enum(['citizen', 'admin']) });
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select citizen or admin demo role' });
    return;
  }
  const targetEmail = parsed.data.role === 'admin' ? 'admin@demo.civicpulse.local' : 'citizen@demo.civicpulse.local';
  const row = db.prepare('SELECT * FROM users WHERE email = ? LIMIT 1').get(targetEmail) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Demo account not found' });
    return;
  }
  const user = {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    locality: String(row.locality),
    role: String(row.role) as 'citizen' | 'admin',
    is_demo: true,
  };
  const token = signToken({
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    locality: user.locality,
    is_demo: true,
  });
  res.json({ token, user });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ user: req.user });
});

// ==================== PUBLIC & CITIZEN ROUTES ====================

app.get('/api/departments', (_req: Request, res: Response) => {
  const rows = db.prepare('SELECT code, name, categories_json, lead_name, sla_hours FROM departments ORDER BY name').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      code: r.code,
      name: r.name,
      categories: parseJsonSafe(r.categories_json, []),
      lead_name: r.lead_name,
      sla_hours: r.sla_hours,
    }))
  );
});

app.get('/api/incidents/public', optionalAuth, (req: AuthedRequest, res: Response) => {
  const category = req.query.category ? String(req.query.category) : '';
  const locality = req.query.locality ? String(req.query.locality) : '';
  const status = req.query.status ? String(req.query.status) : '';
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));

  const conditions: string[] = ['1=1'];
  const params: unknown[] = [];
  if (category) {
    conditions.push('i.category = ?');
    params.push(category);
  }
  if (locality) {
    conditions.push('i.locality = ?');
    params.push(locality);
  }
  if (status) {
    conditions.push('i.status = ?');
    params.push(status);
  }

  const rows = db
    .prepare(`
      SELECT
        i.id, i.title, i.summary, i.category, i.street, i.locality, i.landmark,
        i.latitude, i.longitude, i.status, i.priority_score, i.priority_level,
        i.assigned_department_code, d.name as department_name,
        i.first_reported_at, i.last_reported_at, i.total_complaints,
        i.unique_reporters, i.community_confirmations, i.community_resolved_votes,
        i.avg_community_severity, i.target_date,
        (SELECT c.image_url FROM complaints c WHERE c.incident_id = i.id AND c.image_url IS NOT NULL LIMIT 1) as image_url
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE ${conditions.join(' AND ')}
      ORDER BY i.priority_score DESC, i.last_reported_at DESC
      LIMIT ?
    `)
    .all(...params, limit) as Array<Record<string, unknown>>;

  const myVers = new Map<string, { verification_type: string; severity_rating: number | null }>();
  if (req.user) {
    const vRows = db
      .prepare('SELECT incident_id, verification_type, severity_rating FROM community_verifications WHERE user_id = ?')
      .all(req.user.sub) as Array<{ incident_id: string; verification_type: string; severity_rating: number | null }>;
    for (const v of vRows) myVers.set(v.incident_id, v);
  }

  res.json(
    rows.map((r) => ({
      ...r,
      latitude: approxCoord(Number(r.latitude)),
      longitude: approxCoord(Number(r.longitude)),
      my_verification: myVers.get(String(r.id)) || null,
    }))
  );
});

app.get('/api/incidents/nearby', optionalAuth, (req: AuthedRequest, res: Response) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radius = Math.min(5000, Math.max(50, Number(req.query.radius) || 600));
  const category = req.query.category ? String(req.query.category) : '';

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: 'Valid lat and lng query parameters are required' });
    return;
  }

  const rows = db
    .prepare(`
      SELECT
        i.id, i.title, i.summary, i.category, i.street, i.locality, i.landmark,
        i.latitude, i.longitude, i.status, i.priority_score, i.priority_level,
        i.first_reported_at, i.last_reported_at, i.total_complaints,
        i.unique_reporters, i.community_confirmations, i.community_resolved_votes,
        d.name as department_name,
        (SELECT c.image_url FROM complaints c WHERE c.incident_id = i.id AND c.image_url IS NOT NULL LIMIT 1) as image_url
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE (? = '' OR i.category = ?)
      ORDER BY i.last_reported_at DESC
    `)
    .all(category, category) as Array<Record<string, unknown>>;

  const nearby = rows
    .map((r) => {
      const dist = haversineDistanceMeters(lat, lng, Number(r.latitude), Number(r.longitude));
      return {
        ...r,
        distance_meters: Math.round(dist),
        latitude: approxCoord(Number(r.latitude)),
        longitude: approxCoord(Number(r.longitude)),
      };
    })
    .filter((r) => r.distance_meters <= radius)
    .sort((a, b) => a.distance_meters - b.distance_meters)
    .slice(0, 12);

  res.json(nearby);
});

const submitComplaintSchema = z.object({
  category: z.enum(COMPLAINT_CATEGORIES),
  description: z.string().min(5).max(2000),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  gps_accuracy_meters: z.number().min(0).max(5000).optional(),
  location_manually_adjusted: z.boolean().optional(),
  street: z.string().min(1).max(160),
  locality: z.string().min(1).max(120),
  landmark: z.string().max(160).optional(),
  address: z.string().max(300).optional(),
  force_separate: z.boolean().optional(),
  link_incident_id: z.string().max(64).optional(),
  input_mode: z.enum(['text', 'voice']).optional(),
  preferred_language: z.enum(['te', 'hi', 'en', 'ta', 'kn']).optional(),
  voice_confirmed: z.boolean().optional(),
  issue_type: z.string().max(120).optional(),
  images: z
    .array(
      z.object({
        data_url: z.string().min(20),
        source_type: z.enum(['camera_capture', 'upload']).optional(),
        phash: z.string().max(64).optional(),
        exif_timestamp: z.string().optional(),
      })
    )
    .max(3)
    .optional(),
});

// ==================== MULTILINGUAL VOICE, TTS & TRANSLATION ROUTES ====================

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
]);

app.post('/api/voice/analyze', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      audio_base64: z.string().max(11_000_000).optional(),
      mime_type: z.string().max(64).optional(),
      transcript: z.string().max(2000).optional(),
      preferred_language: z.enum(['te', 'hi', 'en', 'ta', 'kn']).default('en'),
      fallback_area: z.string().max(120).optional(),
      consent_confirmed: z.boolean(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid voice complaint payload.', details: parsed.error.flatten() });
    return;
  }
  if (!parsed.data.consent_confirmed) {
    res.status(400).json({ error: 'Please confirm consent before processing voice audio.' });
    return;
  }

  const lang = parsed.data.preferred_language as SupportedLangCode;
  let transcript = (parsed.data.transcript || '').trim();
  let transcriptionError: string | null = null;

  // Audio is processed transiently in memory only — never stored on disk or in DB
  if (parsed.data.audio_base64 && parsed.data.audio_base64.length > 0) {
    const cleanMime = (parsed.data.mime_type || 'audio/webm').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_MIMES.has(cleanMime)) {
      res.status(400).json({ error: 'Unsupported audio format. Please record using WebM, WAV, MP3, OGG, or M4A.' });
      return;
    }
    const cleanBase64 = parsed.data.audio_base64.replace(/^data:audio\/[^;]+;base64,/, '');
    const tr = await transcribeVoiceAudio({
      base64Audio: cleanBase64,
      mimeType: cleanMime === 'audio/x-wav' ? 'audio/wav' : cleanMime === 'audio/m4a' ? 'audio/mp4' : cleanMime,
      preferredLang: lang,
    });
    if (tr.transcript) {
      transcript = tr.transcript;
    } else if (!transcript) {
      transcriptionError = tr.error || 'Could not transcribe audio. Please try again closer to the microphone.';
      res.status(422).json({
        error: transcriptionError,
        code: tr.source === 'unavailable' ? 'STT_UNAVAILABLE' : 'AUDIO_UNCLEAR',
      });
      return;
    }
  }

  if (transcript.length < 3) {
    res.status(400).json({ error: 'No clear speech detected. Please record your complaint again.' });
    return;
  }

  const interpreted = await interpretVoiceComplaint({
    transcript,
    preferredLang: lang,
    fallbackArea: parsed.data.fallback_area || null,
  });

  res.json(interpreted);
});

app.post('/api/tts', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      text: z.string().min(1).max(700),
      lang: z.enum(['te', 'hi', 'en', 'ta', 'kn']).default('en'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Text and valid language code are required.' });
    return;
  }
  const result = await synthesizeSpeech({
    text: parsed.data.text,
    lang: parsed.data.lang as SupportedLangCode,
  });
  res.json(result);
});

app.post('/api/translate', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = z
    .object({
      text: z.string().min(1).max(2000),
      target_language: z.enum(['te', 'hi', 'en', 'ta', 'kn']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Text and target language required.' });
    return;
  }
  const result = await translateProgressText({
    text: parsed.data.text,
    targetLang: parsed.data.target_language as SupportedLangCode,
  });
  res.json(result);
});

app.post('/api/complaints', requireAuth, async (req: AuthedRequest, res: Response) => {
  const parsed = submitComplaintSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required complaint fields.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const user = req.user!;
  const now = new Date().toISOString();
  const complaintId = `CMP-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  // 1. Run AI multilingual processing pipeline (Gemini with local fallback)
  const aiResult = await analyzeComplaintWithAI({
    text: data.description,
    hintCategory: data.category,
    street: data.street,
    locality: data.locality,
    landmark: data.landmark,
  });

  // 2. Save uploaded/camera images safely & check perceptual hash reuse
  const savedImages: Array<{
    imgId: string;
    url: string;
    sourceType: string;
    mimeType: string;
    sha256: string;
    phash: string;
    base64: string;
  }> = [];

  for (const img of data.images || []) {
    const saved = saveDataUrlImage(img.data_url, complaintId);
    if (saved) {
      const phash = img.phash && /^[0-9a-f]{8,32}$/i.test(img.phash)
        ? img.phash.toLowerCase()
        : saved.sha256.slice(0, 16);
      savedImages.push({
        imgId: `IMG-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        url: saved.url,
        sourceType: img.source_type || 'upload',
        mimeType: saved.mimeType,
        sha256: saved.sha256,
        phash,
        base64: saved.base64,
      });
    }
  }

  const primaryImage = savedImages[0] || null;

  // Check image reuse against existing images in DB
  let imageVerificationStatus: 'no_suspicious_signals' | 'needs_review' | 'high_suspicion' | 'not_performed' = 'not_performed';
  let imageSuspicionScore = 0;
  let imageReuseMatchId: string | null = null;
  let imageReuseSim = 0;
  let imageReasons: string[] = [];
  let aiVisionPerformed = false;
  let aiVisionSummary = 'No image uploaded.';

  if (primaryImage) {
    const existingImgs = db
      .prepare(`
        SELECT ci.id, ci.phash, ci.sha256, c.latitude, c.longitude, c.category, c.incident_id
        FROM complaint_images ci
        JOIN complaints c ON c.id = ci.complaint_id
        WHERE ci.phash IS NOT NULL
      `)
      .all() as Array<Record<string, unknown>>;

    for (const ex of existingImgs) {
      const sim = ex.sha256 === primaryImage.sha256 ? 1 : phashSimilarity(primaryImage.phash, String(ex.phash));
      if (sim >= 0.88 && sim > imageReuseSim) {
        const dist = haversineDistanceMeters(data.latitude, data.longitude, Number(ex.latitude), Number(ex.longitude));
        if (dist > 100 || String(ex.category) !== aiResult.category) {
          imageReuseSim = sim;
          imageReuseMatchId = String(ex.id);
          imageSuspicionScore = sim >= 0.98 ? 78 : 54;
          imageVerificationStatus = sim >= 0.98 ? 'high_suspicion' : 'needs_review';
          imageReasons.push(
            `Image perceptual similarity ${(sim * 100).toFixed(0)}% with prior image ${ex.id} submitted ${Math.round(dist)}m away (${ex.category}).`
          );
        }
      }
    }

    // Optional AI vision inspection (honestly marked not_performed if unavailable)
    const vision = await analyzeImageWithAI({
      base64Data: primaryImage.base64,
      mimeType: primaryImage.mimeType,
      category: aiResult.category,
      description: aiResult.translated_text,
    });
    aiVisionPerformed = vision.performed;
    aiVisionSummary = vision.summary;
    imageReasons = [...imageReasons, ...vision.reasons];
    if (vision.performed) {
      imageSuspicionScore = Math.max(imageSuspicionScore, vision.suspicion_score);
      if (vision.status === 'high_suspicion' || imageVerificationStatus === 'high_suspicion') {
        imageVerificationStatus = 'high_suspicion';
      } else if (vision.status === 'needs_review' || imageVerificationStatus === 'needs_review') {
        imageVerificationStatus = 'needs_review';
      } else {
        imageVerificationStatus = 'no_suspicious_signals';
      }
    } else if (imageVerificationStatus === 'not_performed') {
      imageVerificationStatus = 'not_performed';
    }
  }

  // 3. Hybrid duplicate detection against existing incidents
  const config = getActiveMatchingConfig();
  const candidates = db
    .prepare(`
      SELECT
        i.id, i.category, i.title, i.street, i.locality, i.latitude, i.longitude,
        i.status, i.resolved_at, i.last_reported_at,
        (SELECT c.translated_text FROM complaints c WHERE c.incident_id = i.id ORDER BY c.submitted_at ASC LIMIT 1) as sample_translated,
        (SELECT c.original_text FROM complaints c WHERE c.incident_id = i.id ORDER BY c.submitted_at ASC LIMIT 1) as sample_original,
        (SELECT c.embedding_json FROM complaints c WHERE c.incident_id = i.id ORDER BY c.submitted_at ASC LIMIT 1) as sample_emb,
        (SELECT c.image_phash FROM complaints c WHERE c.incident_id = i.id AND c.image_phash IS NOT NULL LIMIT 1) as sample_phash
      FROM incidents i
      ORDER BY i.last_reported_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  let bestMatch: {
    incidentId: string;
    title: string;
    eval: ReturnType<typeof evaluatePairMatch>;
  } | null = null;

  for (const cand of candidates) {
    const dist = haversineDistanceMeters(data.latitude, data.longitude, Number(cand.latitude), Number(cand.longitude));
    if (dist > Math.max(config.max_distance_meters * 3, 250)) continue;

    const evalRes = evaluatePairMatch(
      {
        id: complaintId,
        category: aiResult.category,
        translated_text: aiResult.translated_text,
        original_text: data.description,
        street: data.street,
        locality: data.locality,
        latitude: data.latitude,
        longitude: data.longitude,
        timestamp: now,
        embedding: aiResult.embedding,
        image_phash: primaryImage?.phash ?? null,
      },
      {
        id: String(cand.id),
        category: String(cand.category),
        translated_text: String(cand.sample_translated || cand.title),
        original_text: String(cand.sample_original || cand.title),
        street: String(cand.street),
        locality: String(cand.locality),
        latitude: Number(cand.latitude),
        longitude: Number(cand.longitude),
        timestamp: String(cand.last_reported_at),
        status: String(cand.status),
        resolved_at: cand.resolved_at ? String(cand.resolved_at) : null,
        embedding: safeParseVec(cand.sample_emb ? String(cand.sample_emb) : null),
        image_phash: cand.sample_phash ? String(cand.sample_phash) : null,
      },
      config
    );

    if (!bestMatch || evalRes.combined_score > bestMatch.eval.combined_score) {
      bestMatch = { incidentId: String(cand.id), title: String(cand.title), eval: evalRes };
    }
  }

  // Decide final incident linkage in a DB transaction
  let targetIncidentId = '';
  let duplicateDecision: 'likely_duplicate' | 'possible_duplicate' | 'separate_incident' = 'separate_incident';
  let matchReasons: string[] = ['No matching nearby incident within configured thresholds — created new incident.'];
  let matchCombined = 0;
  let matchSemantic = 0;
  let matchDistance = 0;

  if (bestMatch) {
    duplicateDecision = bestMatch.eval.decision;
    matchReasons = bestMatch.eval.reasons;
    matchCombined = bestMatch.eval.combined_score;
    matchSemantic = bestMatch.eval.semantic_score;
    matchDistance = bestMatch.eval.distance_meters;
  }

  const tx = db.transaction(() => {
    if (data.link_incident_id) {
      const explicit = db.prepare('SELECT id FROM incidents WHERE id = ?').get(data.link_incident_id);
      if (explicit) {
        targetIncidentId = data.link_incident_id;
        duplicateDecision = 'likely_duplicate';
        matchReasons = ['Citizen linked report to existing nearby incident.'];
      }
    }

    if (!targetIncidentId && !data.force_separate && bestMatch && bestMatch.eval.decision === 'likely_duplicate') {
      targetIncidentId = bestMatch.incidentId;
    }

    if (!targetIncidentId) {
      targetIncidentId = `INC-${Date.now().toString().slice(-5)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const deptCode = aiResult.recommended_department_code || getCategoryDepartmentCode(aiResult.category);
      const title = `${aiResult.category}: ${data.landmark ? `near ${data.landmark}` : data.street}`;
      db.prepare(`
        INSERT INTO incidents (
          id, title, summary, category, street, locality, landmark, latitude, longitude,
          status, priority_score, priority_level, priority_breakdown_json,
          recommended_department_code, department_reason, assigned_department_code,
          first_reported_at, last_reported_at, is_synthetic, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', 25, 'Medium', '{}', ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        targetIncidentId,
        title,
        aiResult.translated_text,
        aiResult.category,
        data.street,
        data.locality,
        data.landmark || null,
        data.latitude,
        data.longitude,
        deptCode,
        aiResult.department_reason,
        deptCode,
        now,
        now,
        now,
        now
      );
      db.prepare(`
        INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
        VALUES (?, ?, NULL, 'Submitted', ?, 'citizen', 'Complaint submitted and new incident created.', ?)
      `).run(`HST-${Date.now()}`, targetIncidentId, user.name, now);
    }

    const priorBySameReporter = db
      .prepare('SELECT COUNT(*) as count FROM complaints WHERE incident_id = ? AND reporter_id = ?')
      .get(targetIncidentId, user.sub) as { count: number };
    const isRepeat = priorBySameReporter.count > 0;

    db.prepare(`
      INSERT INTO complaints (
        id, incident_id, reporter_id, category, title, original_text, language, translated_text,
        keywords_json, entities_json, street, locality, landmark, address,
        latitude, longitude, gps_accuracy_meters, location_manually_adjusted,
        severity_estimate, public_safety_impact, critical_infrastructure,
        embedding_json, processing_source, processing_status, processing_error,
        duplicate_status, image_url, image_phash, image_verification_status,
        is_repeated_by_reporter, input_mode, preferred_language, voice_confirmed, issue_type, review_status,
        is_synthetic, submitted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      complaintId,
      targetIncidentId,
      user.sub,
      aiResult.category,
      `${aiResult.category} — ${data.landmark || data.street}`,
      data.description,
      aiResult.language,
      aiResult.translated_text,
      JSON.stringify(aiResult.keywords),
      JSON.stringify(aiResult.entities),
      data.street,
      data.locality,
      data.landmark || null,
      data.address || `${data.street}, ${data.locality}`,
      data.latitude,
      data.longitude,
      data.gps_accuracy_meters ?? null,
      data.location_manually_adjusted ? 1 : 0,
      aiResult.severity,
      aiResult.public_safety_impact,
      aiResult.critical_infrastructure ? 1 : 0,
      JSON.stringify(aiResult.embedding || buildLocalEmbedding(aiResult.translated_text, aiResult.category)),
      aiResult.processing_source,
      aiResult.processing_source === 'queued_retry' ? 'queued_retry' : 'processed',
      aiResult.processing_error || null,
      duplicateDecision,
      primaryImage?.url || null,
      primaryImage?.phash || null,
      imageVerificationStatus,
      isRepeat ? 1 : 0,
      data.input_mode || 'text',
      data.preferred_language || 'en',
      data.voice_confirmed ? 1 : 0,
      data.issue_type || aiResult.entities.issue_type || aiResult.category,
      duplicateDecision === 'possible_duplicate' ? 'needs_review' : 'auto_grouped',
      now,
      now
    );

    if (duplicateDecision === 'possible_duplicate' || duplicateDecision === 'likely_duplicate') {
      db.prepare(`
        UPDATE incidents
        SET matching_confidence = ?,
            issue_type = COALESCE(issue_type, ?),
            review_status = CASE WHEN ? = 'possible_duplicate' THEN 'needs_review' ELSE review_status END
        WHERE id = ?
      `).run(
        matchCombined,
        data.issue_type || aiResult.entities.issue_type || aiResult.category,
        duplicateDecision,
        targetIncidentId
      );
    }

    for (const img of savedImages) {
      db.prepare(`
        INSERT INTO complaint_images (id, complaint_id, image_url, source_type, mime_type, sha256, phash, exif_timestamp, exif_lat, exif_lng, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(img.imgId, complaintId, img.url, img.sourceType, img.mimeType, img.sha256, img.phash, now, data.latitude, data.longitude, now);
    }

    if (primaryImage) {
      db.prepare(`
        INSERT INTO image_analysis_results (
          id, complaint_image_id, complaint_id, verification_status, suspicion_score,
          ai_detector_performed, ai_detector_summary, duplicate_image_match_id,
          perceptual_similarity, reasons_json, admin_reviewed, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        `IAR-${complaintId}`,
        primaryImage.imgId,
        complaintId,
        imageVerificationStatus,
        imageSuspicionScore,
        aiVisionPerformed ? 1 : 0,
        aiVisionSummary,
        imageReuseMatchId,
        imageReuseSim,
        JSON.stringify(imageReasons.length ? imageReasons : ['No duplicate image hash detected locally.']),
        now
      );
    }

    db.prepare(`
      INSERT INTO duplicate_match_results (
        id, complaint_id, matched_incident_id, decision, combined_score, semantic_score,
        distance_meters, time_diff_hours, image_similarity, category_match, reasons_json, config_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `MAT-${complaintId}`,
      complaintId,
      bestMatch?.incidentId || targetIncidentId,
      duplicateDecision,
      matchCombined,
      matchSemantic,
      matchDistance,
      bestMatch?.eval.time_diff_hours ?? 0,
      bestMatch?.eval.image_similarity ?? 0,
      bestMatch?.eval.category_match ? 1 : 0,
      JSON.stringify(matchReasons),
      config.id || 1,
      now
    );

    // Clear stale cached AI recommendation for this incident so admin sees updated counts/reason
    db.prepare('DELETE FROM ai_recommendations WHERE incident_id = ?').run(targetIncidentId);

    recomputeIncidentMetrics(targetIncidentId);
    logAudit(user.sub, user.name, 'SUBMIT_COMPLAINT', 'complaint', complaintId, {
      incident_id: targetIncidentId,
      duplicate_decision: duplicateDecision,
      input_mode: data.input_mode || 'text',
      processing_source: aiResult.processing_source,
    });
  });

  tx();

  // Save initial public progress update if incident is new, notify citizen & admins, and broadcast live
  addIncidentProgressUpdate({
    incidentId: targetIncidentId,
    authorId: user.sub,
    authorName: user.name,
    authorRole: 'citizen',
    visibility: 'public',
    statusSnapshot: 'Submitted',
    note: `Complaint ${complaintId} received via ${data.input_mode === 'voice' ? 'voice' : 'text'} (${aiResult.language}).`,
  });

  const incident = db.prepare(`
    SELECT i.*, d.name as department_name
    FROM incidents i
    LEFT JOIN departments d ON d.code = i.assigned_department_code
    WHERE i.id = ?
  `).get(targetIncidentId) as Record<string, unknown>;

  const langPack = getLanguagePack(data.preferred_language || aiResult.language);
  const wasGrouped = duplicateDecision === 'likely_duplicate' && Number(incident?.total_complaints || 1) > 1;
  const duplicateMessage = wasGrouped ? langPack.duplicateNotice : null;

  createNotification({
    userId: user.sub,
    incidentId: targetIncidentId,
    complaintId,
    eventType: 'complaint_received',
    title: wasGrouped ? 'Report added to existing incident' : 'Complaint received',
    message: wasGrouped
      ? langPack.duplicateNotice
      : `Your complaint ${complaintId} (${aiResult.category}) at ${data.street} has been received and linked to ${targetIncidentId}.`,
  });

  notifyAdmins({
    incidentId: targetIncidentId,
    complaintId,
    eventType: 'complaint_received',
    title: wasGrouped
      ? `Report grouped into ${targetIncidentId} (${incident?.total_complaints} total)`
      : 'New citizen complaint submitted',
    message: `${complaintId}${data.input_mode === 'voice' ? ' [Voice]' : ''}: ${aiResult.category} at ${data.street}, ${data.locality} (${duplicateDecision.replace(/_/g, ' ')}).`,
  });

  broadcastToAdmins('complaint:created', {
    complaint_id: complaintId,
    incident_id: targetIncidentId,
    category: aiResult.category,
    locality: data.locality,
    street: data.street,
    duplicate_status: duplicateDecision,
    was_grouped: wasGrouped,
    total_complaints: incident?.total_complaints,
    priority_score: incident?.priority_score,
    safety_flag: incident?.safety_flag,
    input_mode: data.input_mode || 'text',
    submitted_at: now,
  });

  res.status(201).json({
    complaint_id: complaintId,
    incident_id: targetIncidentId,
    was_grouped: wasGrouped,
    duplicate_message: duplicateMessage,
    incident: {
      ...incident,
      priority_breakdown: parseJsonSafe(incident?.priority_breakdown_json, {}),
    },
    ai_analysis: {
      language: aiResult.language,
      original_text: data.description,
      translated_text: aiResult.translated_text,
      category: aiResult.category,
      keywords: aiResult.keywords,
      entities: aiResult.entities,
      severity: aiResult.severity,
      recommended_department_code: aiResult.recommended_department_code,
      department_reason: aiResult.department_reason,
      processing_source: aiResult.processing_source,
      processing_error: aiResult.processing_error,
    },
    duplicate_check: {
      decision: duplicateDecision,
      matched_incident_id: bestMatch?.incidentId || null,
      matched_incident_title: bestMatch?.title || null,
      combined_score: matchCombined,
      semantic_score: matchSemantic,
      distance_meters: matchDistance,
      reasons: matchReasons,
    },
    image_verification: {
      status: imageVerificationStatus,
      suspicion_score: imageSuspicionScore,
      ai_detector_performed: aiVisionPerformed,
      summary: aiVisionSummary,
      reasons: imageReasons,
    },
  });
});

app.get('/api/complaints/mine', requireAuth, (req: AuthedRequest, res: Response) => {
  const rows = db
    .prepare(`
      SELECT
        c.id, c.incident_id, c.category, c.title, c.original_text, c.language, c.translated_text,
        c.street, c.locality, c.landmark, c.latitude, c.longitude, c.duplicate_status,
        c.image_url, c.image_verification_status, c.processing_source, c.submitted_at,
        c.reopen_requested, c.reopen_request_reason,
        i.title as incident_title, i.status as incident_status, i.priority_level,
        i.priority_score, i.target_date, i.resolution_evidence_url, i.resolution_notes,
        i.assigned_staff, i.latest_public_update, i.latest_public_update_at,
        i.rejection_reason, i.reopen_reason,
        d.name as department_name
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE c.reporter_id = ?
      ORDER BY c.submitted_at DESC
    `)
    .all(req.user!.sub) as Array<Record<string, unknown>>;

  const histStmt = db.prepare(`
    SELECT from_status, to_status, changed_by, note, created_at
    FROM incident_status_history
    WHERE incident_id = ?
    ORDER BY created_at ASC
  `);

  res.json(
    rows.map((r) => ({
      ...r,
      timeline: r.incident_id ? histStmt.all(String(r.incident_id)) : [],
    }))
  );
});

// ==================== LIVE SSE & NOTIFICATIONS ====================

app.get('/api/events/stream', requireAuth, (req: AuthedRequest, res: Response) => {
  registerSseClient(req.user!.sub, req.user!.role, res);
});

app.get('/api/notifications', requireAuth, (req: AuthedRequest, res: Response) => {
  const items = db
    .prepare(`
      SELECT id, user_id, incident_id, complaint_id, event_type, title, message, is_read, created_at
      FROM notifications
      WHERE user_id = ?
      ORDER BY created_at DESC
      LIMIT 60
    `)
    .all(req.user!.sub);
  const unreadRow = db
    .prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0')
    .get(req.user!.sub) as { c: number };
  res.json({ items, unread_count: unreadRow.c });
});

app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const info = db
    .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
    .run(id, req.user!.sub);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Notification not found' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res: Response) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.sub);
  res.json({ ok: true });
});

// ==================== CITIZEN DASHBOARD, TRACKING & PROFILE ====================

app.get('/api/citizen/summary', requireAuth, (req: AuthedRequest, res: Response) => {
  const row = db
    .prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') IN ('Submitted', 'Under Review') THEN 1 ELSE 0 END) as submitted,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') IN ('Assigned', 'In Progress', 'Reopened') THEN 1 ELSE 0 END) as in_progress,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) as resolved
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      WHERE c.reporter_id = ?
    `)
    .get(req.user!.sub) as Record<string, number | null>;

  const unread = (
    db.prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user!.sub) as { c: number }
  ).c;

  res.json({
    total_complaints: Number(row.total || 0),
    submitted_complaints: Number(row.submitted || 0),
    in_progress_complaints: Number(row.in_progress || 0),
    resolved_complaints: Number(row.resolved || 0),
    unread_notifications: unread,
  });
});

app.get('/api/citizen/complaints/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const c = db
    .prepare(`
      SELECT
        c.id, c.incident_id, c.reporter_id, c.category, c.title, c.original_text,
        c.language, c.translated_text, c.street, c.locality, c.landmark, c.address,
        c.latitude, c.longitude, c.duplicate_status, c.image_url, c.submitted_at,
        c.reopen_requested, c.reopen_request_reason, c.input_mode, c.preferred_language, c.issue_type,
        i.title as incident_title, i.status as incident_status, i.priority_level,
        i.priority_score, i.target_date, i.assigned_staff, i.resolution_evidence_url,
        i.resolution_notes, i.resolved_at, i.rejection_reason, i.reopen_reason,
        i.latest_public_update, i.latest_public_update_at,
        i.total_complaints, i.unique_reporters, i.community_confirmations,
        i.reports_last_24h, i.reports_last_7d, i.safety_flag,
        d.name as department_name
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE c.id = ?
    `)
    .get(id) as Record<string, unknown> | undefined;

  if (!c) {
    res.status(404).json({ error: 'Complaint not found' });
    return;
  }

  // Strictly enforce ownership for citizens
  if (req.user!.role !== 'admin' && String(c.reporter_id) !== req.user!.sub) {
    res.status(403).json({ error: 'You do not have permission to view this complaint.' });
    return;
  }

  const incidentId = c.incident_id ? String(c.incident_id) : null;
  const timeline = incidentId
    ? db
        .prepare(`
          SELECT id, from_status, to_status, changed_by_role, note, created_at
          FROM incident_status_history
          WHERE incident_id = ?
          ORDER BY created_at ASC
        `)
        .all(incidentId)
    : [];

  // STRICT: Only PUBLIC progress updates are ever returned to citizens
  const publicUpdates = incidentId
    ? db
        .prepare(`
          SELECT id, author_name, author_role, status_snapshot, note, image_url, created_at
          FROM incident_progress_updates
          WHERE incident_id = ? AND visibility = 'public'
          ORDER BY created_at DESC
        `)
        .all(incidentId)
    : [];

  // Exclude reporter_id from response if unnecessary
  res.json({
    ...c,
    timeline,
    public_updates: publicUpdates,
  });
});

app.post('/api/citizen/complaints/:id/reopen-request', requireAuth, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({ reason: z.string().min(4).max(500) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please explain why this complaint should be reopened.' });
    return;
  }
  const c = db.prepare('SELECT id, reporter_id, incident_id, category FROM complaints WHERE id = ?').get(id) as
    | { id: string; reporter_id: string; incident_id: string; category: string }
    | undefined;
  if (!c) {
    res.status(404).json({ error: 'Complaint not found' });
    return;
  }
  if (req.user!.role !== 'admin' && c.reporter_id !== req.user!.sub) {
    res.status(403).json({ error: 'Not authorized for this complaint.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE complaints SET reopen_requested = 1, reopen_request_reason = ? WHERE id = ?').run(
    parsed.data.reason.trim(),
    id
  );
  if (c.incident_id) {
    db.prepare('UPDATE incidents SET flagged_for_review = 1, updated_at = ? WHERE id = ?').run(now, c.incident_id);
    addIncidentProgressUpdate({
      incidentId: c.incident_id,
      authorId: req.user!.sub,
      authorName: req.user!.name,
      authorRole: 'citizen',
      visibility: 'public',
      statusSnapshot: 'Reopen Requested',
      note: `Citizen requested reopening: ${parsed.data.reason.trim()}`,
    });
    notifyAdmins({
      incidentId: c.incident_id,
      complaintId: id,
      eventType: 'complaint_reopened',
      title: 'Citizen requested complaint reopening',
      message: `${id} (${c.category}): ${parsed.data.reason.trim()}`,
    });
    broadcastToAdmins('incident:updated', { incident_id: c.incident_id, event_type: 'reopen_requested', complaint_id: id });
  }
  res.json({ ok: true });
});

app.get('/api/citizen/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const row = db
    .prepare('SELECT id, name, email, phone, locality, role, is_demo, created_at FROM users WHERE id = ?')
    .get(req.user!.sub);
  if (!row) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  res.json(row);
});

app.patch('/api/citizen/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const parsed = z.object({
    name: z.string().min(2).max(100),
    phone: z.string().max(32).optional(),
    locality: z.string().min(2).max(100),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile details' });
    return;
  }
  db.prepare('UPDATE users SET name = ?, phone = ?, locality = ? WHERE id = ?').run(
    parsed.data.name.trim(),
    parsed.data.phone?.trim() || null,
    parsed.data.locality.trim(),
    req.user!.sub
  );
  const updated = db
    .prepare('SELECT id, name, email, phone, locality, role, is_demo, created_at FROM users WHERE id = ?')
    .get(req.user!.sub);
  res.json(updated);
});

const verifySchema = z.object({
  verification_type: z.enum(['confirm_exists', 'appears_resolved', 'location_mismatch']),
  severity_rating: z.number().int().min(1).max(5).optional(),
  comment: z.string().max(400).optional(),
});

app.post('/api/incidents/:id/verify', requireAuth, (req: AuthedRequest, res: Response) => {
  const incidentId = String(req.params.id);
  const inc = db.prepare('SELECT id, status FROM incidents WHERE id = ?').get(incidentId) as { id: string; status: string } | undefined;
  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification payload' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO community_verifications (id, incident_id, user_id, verification_type, severity_rating, comment, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(incident_id, user_id) DO UPDATE SET
      verification_type = excluded.verification_type,
      severity_rating = excluded.severity_rating,
      comment = excluded.comment,
      updated_at = excluded.updated_at
  `).run(
    `VER-${incidentId}-${req.user!.sub}`,
    incidentId,
    req.user!.sub,
    parsed.data.verification_type,
    parsed.data.severity_rating ?? null,
    parsed.data.comment?.trim() || null,
    now,
    now
  );

  recomputeIncidentMetrics(incidentId);
  const updated = db.prepare('SELECT community_confirmations, community_resolved_votes, location_mismatch_votes, avg_community_severity, priority_score, priority_level FROM incidents WHERE id = ?').get(incidentId);
  res.json({ ok: true, incident_id: incidentId, updated });
});

app.post('/api/incidents/:id/confirm-resolution', requireAuth, (req: AuthedRequest, res: Response) => {
  const incidentId = String(req.params.id);
  const parsed = z.object({ resolved: z.boolean(), note: z.string().max(400).optional() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload' });
    return;
  }
  const inc = db.prepare('SELECT id, status FROM incidents WHERE id = ?').get(incidentId) as { id: string; status: string } | undefined;
  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }
  const now = new Date().toISOString();
  if (parsed.data.resolved) {
    db.prepare(`
      INSERT INTO community_verifications (id, incident_id, user_id, verification_type, severity_rating, comment, created_at, updated_at)
      VALUES (?, ?, ?, 'appears_resolved', 1, ?, ?, ?)
      ON CONFLICT(incident_id, user_id) DO UPDATE SET verification_type = 'appears_resolved', comment = excluded.comment, updated_at = excluded.updated_at
    `).run(`VER-${incidentId}-${req.user!.sub}`, incidentId, req.user!.sub, parsed.data.note || 'Citizen confirmed resolved.', now, now);
    db.prepare(`
      INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
      VALUES (?, ?, ?, ?, ?, 'citizen', ?, ?)
    `).run(`HST-${Date.now()}`, incidentId, inc.status, inc.status, req.user!.name, `Citizen confirmed issue appears resolved. ${parsed.data.note || ''}`.trim(), now);
  } else {
    // Flag for admin review rather than auto-reopening
    db.prepare('UPDATE incidents SET flagged_for_review = 1, updated_at = ? WHERE id = ?').run(now, incidentId);
    db.prepare(`
      INSERT INTO community_verifications (id, incident_id, user_id, verification_type, severity_rating, comment, created_at, updated_at)
      VALUES (?, ?, ?, 'confirm_exists', 4, ?, ?, ?)
      ON CONFLICT(incident_id, user_id) DO UPDATE SET verification_type = 'confirm_exists', comment = excluded.comment, updated_at = excluded.updated_at
    `).run(`VER-${incidentId}-${req.user!.sub}`, incidentId, req.user!.sub, parsed.data.note || 'Issue still persists on site.', now, now);
    db.prepare(`
      INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
      VALUES (?, ?, ?, ?, ?, 'citizen', ?, ?)
    `).run(`HST-${Date.now()}`, incidentId, inc.status, inc.status, req.user!.name, `Flagged for review: citizen reports issue persists. ${parsed.data.note || ''}`.trim(), now);
  }
  recomputeIncidentMetrics(incidentId);
  res.json({ ok: true, flagged_for_review: !parsed.data.resolved });
});

// ==================== ADMIN DASHBOARD ROUTES ====================

app.get('/api/admin/kpis', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const totalComplaints = (db.prepare('SELECT COUNT(*) as c FROM complaints').get() as { c: number }).c;
  const totalIncidents = (db.prepare('SELECT COUNT(*) as c FROM incidents').get() as { c: number }).c;
  const complaintCounts = db
    .prepare(`
      SELECT
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') IN ('Submitted', 'Under Review', 'Assigned', 'Reopened') THEN 1 ELSE 0 END) as pending_complaints,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') = 'In Progress' THEN 1 ELSE 0 END) as in_progress_complaints,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) as resolved_complaints,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') = 'Rejected' THEN 1 ELSE 0 END) as rejected_complaints
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
    `)
    .get() as Record<string, number | null>;
  const openIncidents = (db.prepare("SELECT COUNT(*) as c FROM incidents WHERE status NOT IN ('Resolved', 'Closed', 'Rejected', 'Duplicate Linked')").get() as { c: number }).c;
  const criticalIncidents = (db.prepare("SELECT COUNT(*) as c FROM incidents WHERE priority_level = 'Critical' AND status NOT IN ('Resolved', 'Closed', 'Rejected')").get() as { c: number }).c;
  const resolvedIncidents = (db.prepare("SELECT COUNT(*) as c FROM incidents WHERE status IN ('Resolved', 'Closed')").get() as { c: number }).c;
  const uniqueReporters = (db.prepare('SELECT COUNT(DISTINCT reporter_id) as c FROM complaints').get() as { c: number }).c;
  const suspiciousPending = (db.prepare("SELECT COUNT(*) as c FROM image_analysis_results WHERE verification_status IN ('needs_review', 'high_suspicion') AND admin_reviewed = 0").get() as { c: number }).c;
  const pendingGroupingReviews = (db.prepare("SELECT COUNT(*) as c FROM complaints WHERE review_status = 'needs_review'").get() as { c: number }).c;
  const safetyFlagged = (db.prepare("SELECT COUNT(*) as c FROM incidents WHERE safety_flag = 1 AND status NOT IN ('Resolved', 'Closed', 'Rejected')").get() as { c: number }).c;
  const avgResRow = db.prepare(`
    SELECT AVG((julianday(resolved_at) - julianday(first_reported_at)) * 24) as avg_hours
    FROM incidents
    WHERE resolved_at IS NOT NULL
  `).get() as { avg_hours: number | null };

  res.json({
    total_complaints: totalComplaints,
    pending_complaints: Number(complaintCounts.pending_complaints || 0),
    in_progress_complaints: Number(complaintCounts.in_progress_complaints || 0),
    resolved_complaints: Number(complaintCounts.resolved_complaints || 0),
    rejected_complaints: Number(complaintCounts.rejected_complaints || 0),
    total_incidents: totalIncidents,
    open_incidents: openIncidents,
    critical_incidents: criticalIncidents,
    resolved_incidents: resolvedIncidents,
    unique_reporters: uniqueReporters,
    suspicious_reports_awaiting_review: suspiciousPending,
    pending_grouping_reviews: pendingGroupingReviews,
    safety_flagged_incidents: safetyFlagged,
    avg_resolution_hours: avgResRow.avg_hours ? Number(avgResRow.avg_hours.toFixed(1)) : 0,
    deduplication_ratio: totalComplaints > 0 ? Number((((totalComplaints - totalIncidents) / totalComplaints) * 100).toFixed(1)) : 0,
  });
});

app.get('/api/admin/area-stats', requireAdmin, (req: AuthedRequest, res: Response) => {
  const category = req.query.category ? String(req.query.category) : '';
  const status = req.query.status ? String(req.query.status) : '';
  const priority = req.query.priority ? String(req.query.priority) : '';
  const from = req.query.from ? String(req.query.from) : '';
  const to = req.query.to ? String(req.query.to) : '';

  const cond: string[] = ['1=1'];
  const params: unknown[] = [];
  if (category) {
    cond.push('c.category = ?');
    params.push(category);
  }
  if (status) {
    cond.push("COALESCE(i.status, 'Submitted') = ?");
    params.push(status);
  }
  if (priority) {
    cond.push('i.priority_level = ?');
    params.push(priority);
  }
  if (from) {
    cond.push('c.submitted_at >= ?');
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    cond.push('c.submitted_at <= ?');
    params.push(`${to}T23:59:59.999Z`);
  }

  const rows = db
    .prepare(`
      SELECT
        c.locality as area,
        COUNT(*) as complaints,
        COUNT(DISTINCT c.incident_id) as incidents,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') NOT IN ('Resolved', 'Closed', 'Rejected') THEN 1 ELSE 0 END) as open_count,
        SUM(CASE WHEN COALESCE(i.status, 'Submitted') IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) as resolved_count
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      WHERE ${cond.join(' AND ')}
      GROUP BY c.locality
      ORDER BY complaints DESC, area ASC
    `)
    .all(...params) as Array<{
    area: string;
    complaints: number;
    incidents: number;
    open_count: number;
    resolved_count: number;
  }>;

  const statsMap = new Map<string, typeof rows[number]>();
  for (const r of rows) {
    statsMap.set(r.area, r);
  }

  // Include any known Visakhapatnam areas matching filters (count 0 only when no rows yet if unfiltered)
  const items = rows.map((r) => {
    const meta = findVizagArea(r.area);
    return {
      area: r.area,
      complaints: Number(r.complaints || 0),
      incidents: Number(r.incidents || 0),
      open: Number(r.open_count || 0),
      resolved: Number(r.resolved_count || 0),
      zone: meta?.zone || 'city',
      zone_label: meta?.zoneLabel || 'Main City',
      lat: meta?.lat ?? 17.6868,
      lng: meta?.lng ?? 83.2185,
    };
  });

  // Sort strictly descending by complaint count
  items.sort((a, b) => b.complaints - a.complaints || a.area.localeCompare(b.area));

  const totalMatching = items.reduce((sum, x) => sum + x.complaints, 0);
  res.json({
    items,
    total_complaints: totalMatching,
    known_areas: VIZAG_AREAS.map((a) => ({
      name: a.name,
      lat: a.lat,
      lng: a.lng,
      zone: a.zone,
      zone_label: a.zoneLabel,
    })),
  });
});

app.get('/api/admin/recent-complaints', requireAdmin, (req: AuthedRequest, res: Response) => {
  const limit = Math.min(100, Math.max(5, Number(req.query.limit) || 25));
  const locality = req.query.locality ? String(req.query.locality) : '';
  const category = req.query.category ? String(req.query.category) : '';
  const status = req.query.status ? String(req.query.status) : '';
  const from = req.query.from ? String(req.query.from) : '';
  const to = req.query.to ? String(req.query.to) : '';
  const search = req.query.search ? String(req.query.search).trim() : '';

  const cond: string[] = ['1=1'];
  const params: unknown[] = [];
  if (locality) { cond.push('c.locality = ?'); params.push(locality); }
  if (category) { cond.push('c.category = ?'); params.push(category); }
  if (status) { cond.push("COALESCE(i.status, 'Submitted') = ?"); params.push(status); }
  if (from) { cond.push('c.submitted_at >= ?'); params.push(`${from}T00:00:00.000Z`); }
  if (to) { cond.push('c.submitted_at <= ?'); params.push(`${to}T23:59:59.999Z`); }
  if (search) {
    cond.push('(c.id LIKE ? OR c.title LIKE ? OR c.original_text LIKE ? OR c.translated_text LIKE ? OR c.street LIKE ? OR c.locality LIKE ? OR i.title LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like, like);
  }

  const rows = db
    .prepare(`
      SELECT
        c.id, c.incident_id, c.category, c.title, c.original_text, c.language,
        c.translated_text, c.street, c.locality, c.landmark, c.address,
        c.latitude, c.longitude, c.duplicate_status, c.image_url,
        c.image_verification_status, c.is_repeated_by_reporter, c.processing_source,
        c.submitted_at, u.name as reporter_name,
        i.title as incident_title, COALESCE(i.status, 'Submitted') as incident_status,
        i.priority_score, COALESCE(i.priority_level, 'Medium') as priority_level,
        i.unique_reporters, i.total_complaints,
        i.assigned_department_code, i.assigned_staff, i.target_date,
        i.resolution_notes, i.latest_public_update, i.latest_public_update_at,
        d.name as department_name
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      LEFT JOIN users u ON u.id = c.reporter_id
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE ${cond.join(' AND ')}
      ORDER BY c.submitted_at DESC, c.rowid DESC
      LIMIT ?
    `)
    .all(...params, limit);

  res.json({ items: rows });
});

app.patch('/api/admin/complaints/:id/manage', requireAdmin, (req: AuthedRequest, res: Response) => {
  const complaintId = String(req.params.id);
  const parsed = z.object({
    status: z.enum(['Submitted', 'Under Review', 'Assigned', 'In Progress', 'Resolved', 'Closed', 'Rejected', 'Reopened']),
    department_code: z.string().min(2).max(32).optional(),
    staff_member: z.string().max(120).optional(),
    target_date: z.string().max(32).optional(),
    priority_level: z.enum(['Low', 'Medium', 'High', 'Critical']).optional(),
    progress_note: z.string().max(1000).optional(),
    resolution_notes: z.string().max(1000).optional(),
  }).safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status update payload.', details: parsed.error.flatten() });
    return;
  }

  const c = db
    .prepare('SELECT id, incident_id, category, reporter_id FROM complaints WHERE id = ?')
    .get(complaintId) as { id: string; incident_id: string; category: string; reporter_id: string } | undefined;
  if (!c || !c.incident_id) {
    res.status(404).json({ error: 'Complaint not found' });
    return;
  }

  const incId = c.incident_id;
  const inc = db
    .prepare('SELECT id, status, title, priority_score, priority_level, assigned_department_code, assigned_staff, target_date, resolution_notes FROM incidents WHERE id = ?')
    .get(incId) as {
    id: string;
    status: string;
    title: string;
    priority_score: number;
    priority_level: string;
    assigned_department_code: string | null;
    assigned_staff: string | null;
    target_date: string | null;
    resolution_notes: string | null;
  } | undefined;

  if (!inc) {
    res.status(404).json({ error: 'Linked incident not found' });
    return;
  }

  const data = parsed.data;
  if ((data.status === 'Rejected' || data.status === 'Reopened') && !(data.progress_note || data.resolution_notes || '').trim()) {
    res.status(400).json({ error: `A progress note/reason is required when marking a complaint ${data.status}.` });
    return;
  }

  const now = new Date().toISOString();
  const priorityScoreMap: Record<string, number> = {
    Low: 20,
    Medium: 40,
    High: 65,
    Critical: 88,
  };

  let nextDeptCode = inc.assigned_department_code;
  let nextDeptName: string | null = null;
  if (data.department_code) {
    const deptRow = db.prepare('SELECT code, name FROM departments WHERE code = ?').get(data.department_code) as { code: string; name: string } | undefined;
    if (!deptRow) {
      res.status(400).json({ error: 'Invalid department code' });
      return;
    }
    nextDeptCode = deptRow.code;
    nextDeptName = deptRow.name;
  } else if (nextDeptCode) {
    const deptRow = db.prepare('SELECT name FROM departments WHERE code = ?').get(nextDeptCode) as { name: string } | undefined;
    nextDeptName = deptRow?.name || null;
  }

  const nextPriorityLevel = data.priority_level || inc.priority_level;
  const nextPriorityScore = data.priority_level ? priorityScoreMap[data.priority_level] : inc.priority_score;
  const overrideReason = data.priority_level && data.priority_level !== inc.priority_level
    ? `Manually set to ${data.priority_level} by ${req.user!.name}`
    : null;
  const nextStaff = data.staff_member !== undefined ? (data.staff_member.trim() || null) : inc.assigned_staff;
  const nextTargetDate = data.target_date !== undefined ? (data.target_date.trim() || null) : inc.target_date;
  const nextResNotes = data.resolution_notes !== undefined ? (data.resolution_notes.trim() || null) : inc.resolution_notes;
  const resolvedAt = data.status === 'Resolved' || data.status === 'Closed' ? now : null;
  const progressText = (data.progress_note || '').trim();
  const reasonText = progressText || (data.resolution_notes || '').trim();

  db.transaction(() => {
    db.prepare(`
      UPDATE incidents
      SET
        status = ?,
        assigned_department_code = ?,
        assigned_staff = ?,
        target_date = ?,
        priority_level = ?,
        priority_score = ?,
        priority_override_reason = COALESCE(?, priority_override_reason),
        resolution_notes = ?,
        resolved_at = COALESCE(?, resolved_at),
        rejection_reason = CASE WHEN ? = 'Rejected' THEN ? ELSE rejection_reason END,
        reopen_reason = CASE WHEN ? = 'Reopened' THEN ? ELSE reopen_reason END,
        flagged_for_review = CASE WHEN ? IN ('Resolved', 'Closed', 'Rejected') THEN 0 ELSE flagged_for_review END,
        updated_at = ?
      WHERE id = ?
    `).run(
      data.status,
      nextDeptCode,
      nextStaff,
      nextTargetDate,
      nextPriorityLevel,
      nextPriorityScore,
      overrideReason,
      nextResNotes,
      resolvedAt,
      data.status,
      reasonText,
      data.status,
      reasonText,
      data.status,
      now,
      incId
    );

    if (data.department_code) {
      db.prepare(`
        INSERT INTO assignments (id, incident_id, department_code, staff_member, target_date, assigned_by, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `ASN-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        incId,
        data.department_code,
        nextStaff,
        nextTargetDate,
        req.user!.name,
        progressText || 'Manual assignment from admin complaint panel.',
        now
      );
    }

    const historyNote =
      progressText ||
      (data.status === 'Resolved' && nextResNotes
        ? nextResNotes
        : `Manually updated status to ${data.status}${nextDeptName ? ` (${nextDeptName})` : ''}.`);

    db.prepare(`
      INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
      VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
    `).run(
      `HST-${Date.now()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      incId,
      inc.status,
      data.status,
      req.user!.name,
      historyNote,
      now
    );

    addIncidentProgressUpdate({
      incidentId: incId,
      authorId: req.user!.sub,
      authorName: req.user!.name,
      authorRole: 'admin',
      visibility: 'public',
      statusSnapshot: data.status,
      note: historyNote,
    });
  })();

  notifyIncidentCitizens({
    incidentId: incId,
    eventType: statusToEventType(data.status),
    title: `Complaint status: ${data.status}`,
    message: `${inc.title} is now ${data.status}${nextDeptName ? ` · ${nextDeptName}` : ''}.${progressText ? ` Note: ${progressText}` : ''}`,
    status: data.status,
  });

  broadcastToAdmins('incident:updated', {
    incident_id: incId,
    complaint_id: complaintId,
    status: data.status,
    priority_level: nextPriorityLevel,
    department_code: nextDeptCode,
  });

  logAudit(req.user!.sub, req.user!.name, 'MANUAL_MANAGE_COMPLAINT', 'complaint', complaintId, {
    incident_id: incId,
    from_status: inc.status,
    to_status: data.status,
    department_code: nextDeptCode,
    priority_level: nextPriorityLevel,
  });

  res.json({
    ok: true,
    complaint_id: complaintId,
    incident_id: incId,
    status: data.status,
    priority_level: nextPriorityLevel,
    priority_score: nextPriorityScore,
    department_code: nextDeptCode,
    department_name: nextDeptName,
    resolution_notes: nextResNotes,
  });
});

app.get('/api/admin/analytics', requireAdmin, (req: AuthedRequest, res: Response) => {
  const localityFilter = req.query.locality ? String(req.query.locality) : '';
  const categoryFilter = req.query.category ? String(req.query.category) : '';
  const days = Number(req.query.days) || 0;

  const cCond: string[] = ['1=1'];
  const cParams: unknown[] = [];
  const iCond: string[] = ['1=1'];
  const iParams: unknown[] = [];

  if (localityFilter) {
    cCond.push('locality = ?');
    cParams.push(localityFilter);
    iCond.push('i.locality = ?');
    iParams.push(localityFilter);
  }
  if (categoryFilter) {
    cCond.push('category = ?');
    cParams.push(categoryFilter);
    iCond.push('i.category = ?');
    iParams.push(categoryFilter);
  }
  if (days > 0) {
    const cutoff = new Date(Date.now() - days * 86400_000).toISOString();
    cCond.push('submitted_at >= ?');
    cParams.push(cutoff);
    iCond.push('i.last_reported_at >= ?');
    iParams.push(cutoff);
  }

  const byLocality = db.prepare(`
    SELECT
      locality,
      COUNT(*) as complaints,
      COUNT(DISTINCT incident_id) as incidents
    FROM complaints
    WHERE ${cCond.join(' AND ')}
    GROUP BY locality
    ORDER BY complaints DESC
  `).all(...cParams);

  const byCategory = db.prepare(`
    SELECT
      category,
      COUNT(*) as complaints,
      COUNT(DISTINCT incident_id) as incidents
    FROM complaints
    WHERE ${cCond.join(' AND ')}
    GROUP BY category
    ORDER BY complaints DESC
  `).all(...cParams);

  const openVsResolved = db.prepare(`
    SELECT
      i.locality,
      SUM(CASE WHEN i.status NOT IN ('Resolved', 'Closed', 'Rejected') THEN 1 ELSE 0 END) as open,
      SUM(CASE WHEN i.status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) as resolved
    FROM incidents i
    WHERE ${iCond.join(' AND ')}
    GROUP BY i.locality
    ORDER BY (open + resolved) DESC
  `).all(...iParams);

  const overTime = db.prepare(`
    SELECT
      substr(submitted_at, 1, 10) as date,
      COUNT(*) as complaints,
      COUNT(DISTINCT incident_id) as incidents
    FROM complaints
    WHERE ${cCond.join(' AND ')}
    GROUP BY date
    ORDER BY date ASC
  `).all(...cParams);

  const byStatus = db.prepare(`
    SELECT i.status, COUNT(*) as count
    FROM incidents i
    WHERE ${iCond.join(' AND ')}
    GROUP BY i.status
    ORDER BY count DESC
  `).all(...iParams);

  const deptWorkload = db.prepare(`
    SELECT
      COALESCE(d.name, i.assigned_department_code, 'Unassigned') as department,
      SUM(CASE WHEN i.status NOT IN ('Resolved', 'Closed', 'Rejected') THEN 1 ELSE 0 END) as open,
      SUM(CASE WHEN i.status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) as resolved
    FROM incidents i
    LEFT JOIN departments d ON d.code = i.assigned_department_code
    WHERE ${iCond.join(' AND ')}
    GROUP BY department
    ORDER BY (open + resolved) DESC
  `).all(...iParams);

  const priorityDist = db.prepare(`
    SELECT i.priority_level as level, COUNT(*) as count
    FROM incidents i
    WHERE ${iCond.join(' AND ')}
    GROUP BY i.priority_level
  `).all(...iParams);

  res.json({
    by_locality: byLocality,
    by_category: byCategory,
    open_vs_resolved: openVsResolved,
    over_time: overTime,
    by_status: byStatus,
    department_workload: deptWorkload,
    priority_distribution: priorityDist,
  });
});

app.get('/api/admin/map-incidents', requireAdmin, (req: AuthedRequest, res: Response) => {
  const category = req.query.category ? String(req.query.category) : '';
  const priority = req.query.priority ? String(req.query.priority) : '';
  const status = req.query.status ? String(req.query.status) : '';
  const locality = req.query.locality ? String(req.query.locality) : '';
  const from = req.query.from ? String(req.query.from) : '';
  const to = req.query.to ? String(req.query.to) : '';
  const precise = req.query.precise !== 'false';

  const cond: string[] = ['1=1'];
  const params: unknown[] = [];
  if (category) {
    cond.push('i.category = ?');
    params.push(category);
  }
  if (priority) {
    cond.push('i.priority_level = ?');
    params.push(priority);
  }
  if (status) {
    cond.push('i.status = ?');
    params.push(status);
  }
  if (locality) {
    cond.push('i.locality = ?');
    params.push(locality);
  }
  if (from) {
    cond.push('i.last_reported_at >= ?');
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    cond.push('i.last_reported_at <= ?');
    params.push(`${to}T23:59:59.999Z`);
  }

  const rows = db
    .prepare(`
      SELECT
        i.id, i.title, i.category, i.street, i.locality, i.landmark,
        i.latitude, i.longitude, i.status, i.priority_score, i.priority_level,
        i.total_complaints, i.unique_reporters, i.community_confirmations,
        i.reports_last_24h, i.reports_last_7d, i.safety_flag, i.is_recurring,
        i.first_reported_at, i.last_reported_at, d.name as department_name,
        (SELECT c.image_url FROM complaints c WHERE c.incident_id = i.id AND c.image_url IS NOT NULL ORDER BY c.submitted_at DESC LIMIT 1) as image_url
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE ${cond.join(' AND ')}
      ORDER BY i.last_reported_at DESC, i.priority_score DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      ...r,
      latitude: precise ? Number(r.latitude) : approxCoord(Number(r.latitude)),
      longitude: precise ? Number(r.longitude) : approxCoord(Number(r.longitude)),
    }))
  );
});

app.get('/api/admin/complaints', requireAdmin, (req: AuthedRequest, res: Response) => {
  const search = String(req.query.search || '').trim();
  const category = String(req.query.category || '');
  const locality = String(req.query.locality || '');
  const street = String(req.query.street || '');
  const priority = String(req.query.priority || '');
  const status = String(req.query.status || '');
  const dept = String(req.query.department || '');
  const dupStatus = String(req.query.duplicate_status || '');
  const imgStatus = String(req.query.image_status || '');
  const sort = String(req.query.sort || 'newest');
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize) || 20));
  const offset = (page - 1) * pageSize;

  const cond: string[] = ['1=1'];
  const params: unknown[] = [];

  if (search) {
    cond.push('(c.id LIKE ? OR c.title LIKE ? OR c.original_text LIKE ? OR c.translated_text LIKE ? OR c.street LIKE ? OR c.locality LIKE ? OR i.title LIKE ? OR c.incident_id LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like, like, like, like, like);
  }
  if (category) { cond.push('c.category = ?'); params.push(category); }
  if (locality) { cond.push('c.locality = ?'); params.push(locality); }
  if (street) { cond.push('c.street LIKE ?'); params.push(`%${street}%`); }
  if (priority) { cond.push('i.priority_level = ?'); params.push(priority); }
  if (status) { cond.push('i.status = ?'); params.push(status); }
  if (dept) { cond.push('i.assigned_department_code = ?'); params.push(dept); }
  if (dupStatus) { cond.push('c.duplicate_status = ?'); params.push(dupStatus); }
  if (imgStatus) { cond.push('c.image_verification_status = ?'); params.push(imgStatus); }
  if (req.query.from) { cond.push('c.submitted_at >= ?'); params.push(`${String(req.query.from)}T00:00:00.000Z`); }
  if (req.query.to) { cond.push('c.submitted_at <= ?'); params.push(`${String(req.query.to)}T23:59:59.999Z`); }

  const orderMap: Record<string, string> = {
    priority: 'i.priority_score DESC, c.submitted_at DESC',
    age: 'c.submitted_at ASC',
    reporters: 'i.unique_reporters DESC, c.submitted_at DESC',
    newest: 'c.submitted_at DESC, c.rowid DESC',
  };
  const orderBy = orderMap[sort] || orderMap.newest;

  const whereSql = cond.join(' AND ');
  const total = (
    db
      .prepare(`
        SELECT COUNT(*) as c
        FROM complaints c
        LEFT JOIN incidents i ON i.id = c.incident_id
        WHERE ${whereSql}
      `)
      .get(...params) as { c: number }
  ).c;

  const rows = db
    .prepare(`
      SELECT
        c.id, c.incident_id, c.category, c.title, c.original_text, c.language, c.translated_text,
        c.street, c.locality, c.landmark, c.latitude, c.longitude,
        c.duplicate_status, c.image_url, c.image_verification_status,
        c.is_repeated_by_reporter, c.processing_source, c.submitted_at,
        u.name as reporter_name,
        i.title as incident_title, COALESCE(i.status, 'Submitted') as incident_status, i.priority_score,
        COALESCE(i.priority_level, 'Medium') as priority_level, i.unique_reporters, i.total_complaints,
        i.assigned_department_code, i.assigned_staff, i.target_date,
        i.resolution_notes, i.latest_public_update, d.name as department_name
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      LEFT JOIN users u ON u.id = c.reporter_id
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE ${whereSql}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `)
    .all(...params, pageSize, offset);

  res.json({
    items: rows,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  });
});

app.get('/api/admin/incidents', requireAdmin, (req: AuthedRequest, res: Response) => {
  const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 120));
  const locality = String(req.query.locality || '');
  const category = String(req.query.category || '');
  const status = String(req.query.status || '');
  const priority = String(req.query.priority || '');
  const department = String(req.query.department || '');
  const search = String(req.query.search || '').trim();
  const sort = String(req.query.sort || 'priority');

  const cond: string[] = ["i.status != 'Duplicate Linked'"];
  const params: unknown[] = [];

  if (locality) {
    cond.push('i.locality = ?');
    params.push(locality);
  }
  if (category) {
    cond.push('i.category = ?');
    params.push(category);
  }
  if (status) {
    cond.push('i.status = ?');
    params.push(status);
  }
  if (priority) {
    cond.push('i.priority_level = ?');
    params.push(priority);
  }
  if (department) {
    cond.push('i.assigned_department_code = ?');
    params.push(department);
  }
  if (search) {
    const like = `%${search}%`;
    cond.push('(i.id LIKE ? OR i.title LIKE ? OR i.summary LIKE ? OR i.locality LIKE ? OR i.street LIKE ?)');
    params.push(like, like, like, like, like);
  }

  let orderBy = 'i.priority_score DESC, i.last_reported_at DESC';
  switch (sort) {
    case 'reports':
      orderBy = 'i.total_complaints DESC, i.priority_score DESC';
      break;
    case 'unique':
      orderBy = 'i.unique_reporters DESC, i.priority_score DESC';
      break;
    case 'age':
      orderBy = 'i.first_reported_at ASC, i.priority_score DESC';
      break;
    case 'latest':
      orderBy = 'i.last_reported_at DESC, i.priority_score DESC';
      break;
    default:
      orderBy = 'i.priority_score DESC, i.safety_flag DESC, i.last_reported_at DESC';
  }

  const rows = db
    .prepare(`
      SELECT i.*, d.name as department_name,
      (SELECT c.image_url FROM complaints c WHERE c.incident_id = i.id AND c.image_url IS NOT NULL ORDER BY c.submitted_at DESC LIMIT 1) as image_url
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE ${cond.join(' AND ')}
      ORDER BY ${orderBy}
      LIMIT ?
    `)
    .all(...params, limit) as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ...r,
      priority_breakdown: parseJsonSafe(r.priority_breakdown_json, {}),
    }))
  );
});

// ==================== AI RECOMMENDATIONS & PRIORITY CONFIG ====================

async function buildRecommendationsResponse(forceRefresh = false, limit = 6) {
  const rows = db
    .prepare(`
      SELECT i.*, d.name as recommended_dept_name
      FROM incidents i
      LEFT JOIN departments d ON d.code = COALESCE(i.assigned_department_code, i.recommended_department_code)
      WHERE i.status NOT IN ('Resolved', 'Closed', 'Rejected', 'Duplicate Linked')
      ORDER BY i.safety_flag DESC, i.priority_score DESC, i.unique_reporters DESC, i.first_reported_at ASC
      LIMIT ?
    `)
    .all(limit) as Array<Record<string, unknown>>;

  const recInputs: IncidentRecInput[] = rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    category: String(r.category),
    locality: String(r.locality),
    street: String(r.street),
    landmark: r.landmark ? String(r.landmark) : null,
    total_complaints: Number(r.total_complaints || 0),
    unique_reporters: Number(r.unique_reporters || 0),
    reports_last_24h: Number(r.reports_last_24h || 0),
    reports_last_7d: Number(r.reports_last_7d || 0),
    priority_score: Number(r.priority_score || 0),
    priority_level: String(r.priority_level || 'Medium'),
    safety_flag: Boolean(r.safety_flag),
    is_recurring: Boolean(r.is_recurring),
    status: String(r.status),
    first_reported_at: String(r.first_reported_at),
    recommended_department_code: String(r.assigned_department_code || r.recommended_department_code || getCategoryDepartmentCode(String(r.category))),
  }));

  const deptRows = db.prepare('SELECT code, name FROM departments').all() as Array<{ code: string; name: string }>;
  const deptNameMap = new Map(deptRows.map((d) => [d.code, d.name]));

  const cachedMap = new Map<string, { reason: string; suggested_action: string; suggested_department_code: string; source: string; generated_at: string }>();
  if (!forceRefresh) {
    const cached = db.prepare('SELECT * FROM ai_recommendations').all() as Array<Record<string, unknown>>;
    for (const c of cached) {
      cachedMap.set(String(c.incident_id), {
        reason: String(c.reason),
        suggested_action: String(c.suggested_action),
        suggested_department_code: String(c.suggested_department_code || ''),
        source: String(c.source || 'priority_engine'),
        generated_at: String(c.generated_at),
      });
    }
  }

  const missing = recInputs.filter((inc) => forceRefresh || !cachedMap.has(inc.id));
  if (missing.length > 0) {
    const generated = forceRefresh
      ? await generateAIRecommendationsBatch(missing)
      : missing.map((inc) => ({
          incident_id: inc.id,
          ...buildDeterministicRecommendation(inc),
          source: 'priority_engine' as const,
        }));
    const now = new Date().toISOString();
    const upsert = db.prepare(`
      INSERT INTO ai_recommendations (incident_id, reason, suggested_action, suggested_department_code, source, generated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(incident_id) DO UPDATE SET
        reason = excluded.reason,
        suggested_action = excluded.suggested_action,
        suggested_department_code = excluded.suggested_department_code,
        source = excluded.source,
        generated_at = excluded.generated_at
    `);
    for (const g of generated) {
      upsert.run(g.incident_id, g.reason, g.suggested_action, g.suggested_department_code, g.source, now);
      cachedMap.set(g.incident_id, {
        reason: g.reason,
        suggested_action: g.suggested_action,
        suggested_department_code: g.suggested_department_code,
        source: g.source,
        generated_at: now,
      });
    }
  }

  return recInputs.map((inc) => {
    const rec = cachedMap.get(inc.id) || {
      ...buildDeterministicRecommendation(inc),
      source: 'priority_engine',
    };
    const deptCode = rec.suggested_department_code || inc.recommended_department_code;
    return {
      incident_id: inc.id,
      title: inc.title,
      category: inc.category,
      area: inc.locality,
      location: inc.landmark ? `${inc.landmark}, ${inc.street}` : inc.street,
      total_reports: inc.total_complaints,
      unique_reporters: inc.unique_reporters,
      reports_last_24h: inc.reports_last_24h,
      reports_last_7d: inc.reports_last_7d,
      priority_score: inc.priority_score,
      priority_level: inc.priority_level,
      safety_flag: inc.safety_flag,
      is_recurring: inc.is_recurring,
      reason: rec.reason,
      suggested_department_code: deptCode,
      suggested_department_name: deptNameMap.get(deptCode) || deptCode,
      suggested_action: rec.suggested_action,
      status: inc.status,
      first_reported_at: inc.first_reported_at,
      source: rec.source === 'gemini' ? 'gemini' : 'priority_engine',
    };
  });
}

app.get('/api/admin/recommendations', requireAdmin, async (req: AuthedRequest, res: Response) => {
  const limit = Math.min(12, Math.max(1, Number(req.query.limit) || 6));
  const items = await buildRecommendationsResponse(false, limit);
  res.json({ items, ai_configured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') });
});

app.post('/api/admin/recommendations/refresh', requireAdmin, async (req: AuthedRequest, res: Response) => {
  const limit = Math.min(12, Math.max(1, Number(req.body?.limit) || 6));
  const items = await buildRecommendationsResponse(true, limit);
  res.json({ items, refreshed: true });
});

app.get('/api/admin/priority-config', requireAdmin, (_req: AuthedRequest, res: Response) => {
  res.json(getActivePriorityConfig());
});

app.patch('/api/admin/priority-config', requireAdmin, (req: AuthedRequest, res: Response) => {
  const schema = z.object({
    weights: z.object({
      unique_reporters: z.number().min(0).max(100),
      recent_frequency: z.number().min(0).max(100),
      severity_safety: z.number().min(0).max(100),
      time_unresolved: z.number().min(0).max(100),
      recurrence: z.number().min(0).max(100),
    }),
    thresholds: z.object({
      medium_min: z.number().int().min(5).max(60),
      high_min: z.number().int().min(20).max(85),
      critical_min: z.number().int().min(40).max(99),
    }),
    reporter_cap: z.number().int().min(2).max(100),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid priority scoring settings.', details: parsed.error.flatten() });
    return;
  }
  const { thresholds } = parsed.data;
  if (!(thresholds.medium_min < thresholds.high_min && thresholds.high_min < thresholds.critical_min)) {
    res.status(400).json({ error: 'Thresholds must be strictly increasing (Medium < High < Critical).' });
    return;
  }
  const tx = db.transaction(() => {
    savePriorityConfig(parsed.data);
    const ids = db.prepare('SELECT id FROM incidents').all() as Array<{ id: string }>;
    for (const row of ids) recomputeIncidentMetrics(row.id);
    db.prepare('DELETE FROM ai_recommendations').run();
    logAudit(req.user!.sub, req.user!.name, 'UPDATE_PRIORITY_CONFIG', 'settings', 'priority_config', parsed.data);
  });
  tx();
  broadcastToAdmins('incident:updated', { reason: 'priority_config_updated' });
  res.json({ ok: true, config: parsed.data || DEFAULT_PRIORITY_CONFIG });
});

app.get('/api/admin/incidents/:id', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const inc = db
    .prepare(`
      SELECT i.*, d.name as department_name, rd.name as recommended_department_name
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      LEFT JOIN departments rd ON rd.code = i.recommended_department_code
      WHERE i.id = ?
    `)
    .get(id) as Record<string, unknown> | undefined;

  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }

  const complaints = db
    .prepare(`
      SELECT
        c.*, u.name as reporter_name, u.locality as reporter_locality,
        m.decision as match_decision, m.combined_score, m.semantic_score,
        m.distance_meters, m.reasons_json as match_reasons_json
      FROM complaints c
      LEFT JOIN users u ON u.id = c.reporter_id
      LEFT JOIN duplicate_match_results m ON m.complaint_id = c.id
      WHERE c.incident_id = ?
      ORDER BY c.submitted_at DESC
    `)
    .all(id) as Array<Record<string, unknown>>;

  const history = db
    .prepare('SELECT * FROM incident_status_history WHERE incident_id = ? ORDER BY created_at DESC')
    .all(id);

  const verifications = db
    .prepare(`
      SELECT cv.*, u.name as user_name
      FROM community_verifications cv
      LEFT JOIN users u ON u.id = cv.user_id
      WHERE cv.incident_id = ?
      ORDER BY cv.updated_at DESC
    `)
    .all(id);

  const assignments = db
    .prepare(`
      SELECT a.*, d.name as department_name
      FROM assignments a
      LEFT JOIN departments d ON d.code = a.department_code
      WHERE a.incident_id = ?
      ORDER BY a.created_at DESC
    `)
    .all(id);

  const progressUpdates = db
    .prepare(`
      SELECT * FROM incident_progress_updates
      WHERE incident_id = ?
      ORDER BY created_at DESC
    `)
    .all(id);

  res.json({
    ...inc,
    priority_breakdown: parseJsonSafe(inc.priority_breakdown_json, {}),
    complaints: complaints.map((c) => ({
      ...c,
      keywords: parseJsonSafe(c.keywords_json, []),
      entities: parseJsonSafe(c.entities_json, {}),
      match_reasons: parseJsonSafe(c.match_reasons_json, []),
    })),
    history,
    progress_updates: progressUpdates,
    verifications,
    assignments,
  });
});

app.get('/api/admin/work-tracking', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const rows = db
    .prepare(`
      SELECT
        i.id, i.title, i.category, i.street, i.locality, i.status,
        i.priority_score, i.priority_level, i.assigned_department_code,
        i.assigned_staff, i.target_date, i.total_complaints, i.unique_reporters,
        i.latest_public_update, i.updated_at, d.name as department_name
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE i.status != 'Duplicate Linked'
      ORDER BY i.priority_score DESC, i.updated_at DESC
    `)
    .all();
  res.json(rows);
});

app.get('/api/admin/priority-queue', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const rows = db
    .prepare(`
      SELECT
        i.id, i.title, i.category, i.street, i.locality, i.status,
        i.priority_score, i.priority_level, i.priority_breakdown_json,
        i.assigned_department_code, i.assigned_staff, i.target_date,
        i.total_complaints, i.unique_reporters, i.community_confirmations,
        i.flagged_for_review, i.first_reported_at, d.name as department_name
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      WHERE i.status NOT IN ('Resolved', 'Closed', 'Rejected', 'Duplicate Linked')
      ORDER BY i.flagged_for_review DESC, i.priority_score DESC
      LIMIT 60
    `)
    .all() as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({ ...r, priority_breakdown: parseJsonSafe(r.priority_breakdown_json, {}) })));
});

app.post('/api/admin/incidents/:id/progress-update', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({
    note: z.string().min(3).max(1000),
    visibility: z.enum(['public', 'private_admin']).default('public'),
    image_data_url: z.string().min(20).optional(),
    status: z.enum(INCIDENT_STATUSES).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a progress note (3-1000 characters).' });
    return;
  }
  const inc = db.prepare('SELECT id, status, title FROM incidents WHERE id = ?').get(id) as
    | { id: string; status: string; title: string }
    | undefined;
  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }
  let imageUrl: string | null = null;
  if (parsed.data.image_data_url) {
    const saved = saveDataUrlImage(parsed.data.image_data_url, `prg-${id}`);
    if (saved) imageUrl = saved.url;
  }
  const nextStatus = parsed.data.status || inc.status;
  const now = new Date().toISOString();
  if (parsed.data.status && parsed.data.status !== inc.status) {
    const resolvedAt = nextStatus === 'Resolved' || nextStatus === 'Closed' ? now : null;
    db.prepare('UPDATE incidents SET status = ?, resolved_at = COALESCE(?, resolved_at), updated_at = ? WHERE id = ?').run(
      nextStatus,
      resolvedAt,
      now,
      id
    );
    db.prepare(`
      INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
      VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
    `).run(`HST-${Date.now()}`, id, inc.status, nextStatus, req.user!.name, parsed.data.note.trim(), now);
  }

  const updateId = addIncidentProgressUpdate({
    incidentId: id,
    authorId: req.user!.sub,
    authorName: req.user!.name,
    authorRole: 'admin',
    visibility: parsed.data.visibility,
    statusSnapshot: nextStatus,
    note: parsed.data.note.trim(),
    imageUrl,
  });

  if (parsed.data.visibility === 'public') {
    notifyIncidentCitizens({
      incidentId: id,
      eventType: parsed.data.status ? statusToEventType(nextStatus) : 'progress_updated',
      title: `Progress update: ${nextStatus}`,
      message: `${inc.title}: ${parsed.data.note.trim()}`,
      status: nextStatus,
    });
  }
  broadcastToAdmins('incident:updated', { incident_id: id, event_type: 'progress_updated', status: nextStatus });
  logAudit(req.user!.sub, req.user!.name, 'POST_PROGRESS_UPDATE', 'incident', id, {
    visibility: parsed.data.visibility,
    has_image: Boolean(imageUrl),
    status: nextStatus,
  });
  res.status(201).json({ ok: true, id: updateId, image_url: imageUrl, status: nextStatus });
});

app.patch('/api/admin/incidents/:id/status', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({
    status: z.enum(INCIDENT_STATUSES),
    note: z.string().max(500).optional(),
    reason: z.string().max(500).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status' });
    return;
  }
  const inc = db.prepare('SELECT status, title FROM incidents WHERE id = ?').get(id) as
    | { status: string; title: string }
    | undefined;
  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }
  if ((parsed.data.status === 'Rejected' || parsed.data.status === 'Reopened') && !(parsed.data.reason || parsed.data.note || '').trim()) {
    res.status(400).json({ error: `A reason is required when marking an incident ${parsed.data.status}.` });
    return;
  }
  const now = new Date().toISOString();
  const reasonText = (parsed.data.reason || parsed.data.note || '').trim();
  const resolvedAt = parsed.data.status === 'Resolved' || parsed.data.status === 'Closed' ? now : null;
  db.prepare(`
    UPDATE incidents
    SET status = ?,
        resolved_at = COALESCE(?, resolved_at),
        rejection_reason = CASE WHEN ? = 'Rejected' THEN ? ELSE rejection_reason END,
        reopen_reason = CASE WHEN ? = 'Reopened' THEN ? ELSE reopen_reason END,
        flagged_for_review = CASE WHEN ? IN ('Resolved', 'Closed', 'Rejected') THEN 0 ELSE flagged_for_review END,
        updated_at = ?
    WHERE id = ?
  `).run(
    parsed.data.status,
    resolvedAt,
    parsed.data.status,
    reasonText,
    parsed.data.status,
    reasonText,
    parsed.data.status,
    now,
    id
  );
  const noteText = reasonText || `Status updated to ${parsed.data.status}.`;
  db.prepare(`
    INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
    VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
  `).run(`HST-${Date.now()}`, id, inc.status, parsed.data.status, req.user!.name, noteText, now);
  addIncidentProgressUpdate({
    incidentId: id,
    authorId: req.user!.sub,
    authorName: req.user!.name,
    authorRole: 'admin',
    visibility: 'public',
    statusSnapshot: parsed.data.status,
    note: noteText,
  });
  recomputeIncidentMetrics(id);
  notifyIncidentCitizens({
    incidentId: id,
    eventType: statusToEventType(parsed.data.status),
    title: `Status updated: ${parsed.data.status}`,
    message: `${inc.title} is now ${parsed.data.status}. ${noteText}`,
    status: parsed.data.status,
  });
  broadcastToAdmins('incident:updated', { incident_id: id, status: parsed.data.status });
  logAudit(req.user!.sub, req.user!.name, 'UPDATE_STATUS', 'incident', id, { from: inc.status, to: parsed.data.status, note: noteText });
  res.json({ ok: true });
});

app.patch('/api/admin/incidents/:id/assign', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({
    department_code: z.string().min(2).max(32),
    staff_member: z.string().max(120).optional(),
    target_date: z.string().max(32).optional(),
    note: z.string().max(400).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid assignment payload' });
    return;
  }
  const inc = db.prepare('SELECT status, title FROM incidents WHERE id = ?').get(id) as
    | { status: string; title: string }
    | undefined;
  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }
  const deptRow = db.prepare('SELECT name FROM departments WHERE code = ?').get(parsed.data.department_code) as { name: string } | undefined;
  const deptLabel = deptRow ? deptRow.name : parsed.data.department_code;
  const now = new Date().toISOString();
  const nextStatus = inc.status === 'Submitted' || inc.status === 'Under Review' ? 'Assigned' : inc.status;
  db.prepare(`
    UPDATE incidents
    SET assigned_department_code = ?, assigned_staff = ?, target_date = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(parsed.data.department_code, parsed.data.staff_member || null, parsed.data.target_date || null, nextStatus, now, id);
  db.prepare(`
    INSERT INTO assignments (id, incident_id, department_code, staff_member, target_date, assigned_by, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(`ASN-${Date.now()}`, id, parsed.data.department_code, parsed.data.staff_member || null, parsed.data.target_date || null, req.user!.name, parsed.data.note || null, now);
  const msg = `Assigned to ${deptLabel}${parsed.data.staff_member ? ` (${parsed.data.staff_member})` : ''}${parsed.data.target_date ? ` · Target ${parsed.data.target_date}` : ''}.`;
  db.prepare(`
    INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
    VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
  `).run(`HST-${Date.now()}`, id, inc.status, nextStatus, req.user!.name, msg, now);
  addIncidentProgressUpdate({
    incidentId: id,
    authorId: req.user!.sub,
    authorName: req.user!.name,
    authorRole: 'admin',
    visibility: 'public',
    statusSnapshot: nextStatus,
    note: msg,
  });
  notifyIncidentCitizens({
    incidentId: id,
    eventType: 'department_assigned',
    title: 'Department assigned',
    message: `${inc.title}: ${msg}`,
    status: nextStatus,
  });
  broadcastToAdmins('incident:updated', { incident_id: id, status: nextStatus, department_code: parsed.data.department_code });
  logAudit(req.user!.sub, req.user!.name, 'ASSIGN_INCIDENT', 'incident', id, parsed.data);
  res.json({ ok: true });
});

app.patch('/api/admin/incidents/:id/priority', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({
    priority_score: z.number().int().min(0).max(100),
    reason: z.string().min(4).max(400),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a score (0-100) and justification reason.' });
    return;
  }
  const level = getPriorityLevel(parsed.data.priority_score);
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE incidents
    SET priority_score = ?, priority_level = ?, priority_override_reason = ?, updated_at = ?
    WHERE id = ?
  `).run(parsed.data.priority_score, level, parsed.data.reason.trim(), now, id);
  broadcastToAdmins('incident:updated', { incident_id: id, priority_score: parsed.data.priority_score, priority_level: level });
  logAudit(req.user!.sub, req.user!.name, 'OVERRIDE_PRIORITY', 'incident', id, parsed.data);
  res.json({ ok: true, priority_score: parsed.data.priority_score, priority_level: level });
});

app.post('/api/admin/incidents/:id/resolution-evidence', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({
    image_data_url: z.string().min(20).optional(),
    notes: z.string().min(3).max(500),
    mark_resolved: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid resolution evidence payload' });
    return;
  }
  let url: string | null = null;
  if (parsed.data.image_data_url) {
    const saved = saveDataUrlImage(parsed.data.image_data_url, `res-${id}`);
    if (saved) url = saved.url;
  }
  const inc = db.prepare('SELECT status, title FROM incidents WHERE id = ?').get(id) as
    | { status: string; title: string }
    | undefined;
  if (!inc) {
    res.status(404).json({ error: 'Incident not found' });
    return;
  }
  const now = new Date().toISOString();
  const nextStatus = parsed.data.mark_resolved ? 'Resolved' : inc.status;
  db.prepare(`
    UPDATE incidents
    SET resolution_evidence_url = COALESCE(?, resolution_evidence_url),
        resolution_notes = ?,
        status = ?,
        resolved_at = CASE WHEN ? = 1 THEN ? ELSE resolved_at END,
        updated_at = ?
    WHERE id = ?
  `).run(url, parsed.data.notes, nextStatus, parsed.data.mark_resolved ? 1 : 0, now, now, id);
  const noteMsg = `Resolution evidence logged: ${parsed.data.notes}`;
  db.prepare(`
    INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
    VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)
  `).run(`HST-${Date.now()}`, id, inc.status, nextStatus, req.user!.name, noteMsg, now);
  addIncidentProgressUpdate({
    incidentId: id,
    authorId: req.user!.sub,
    authorName: req.user!.name,
    authorRole: 'admin',
    visibility: 'public',
    statusSnapshot: nextStatus,
    note: noteMsg,
    imageUrl: url,
  });
  recomputeIncidentMetrics(id);
  notifyIncidentCitizens({
    incidentId: id,
    eventType: parsed.data.mark_resolved ? 'complaint_resolved' : 'progress_updated',
    title: parsed.data.mark_resolved ? 'Complaint resolved' : 'Resolution evidence added',
    message: `${inc.title}: ${parsed.data.notes}`,
    status: nextStatus,
  });
  broadcastToAdmins('incident:updated', { incident_id: id, status: nextStatus });
  logAudit(req.user!.sub, req.user!.name, 'UPLOAD_RESOLUTION_EVIDENCE', 'incident', id, { notes: parsed.data.notes, mark_resolved: parsed.data.mark_resolved });
  res.json({ ok: true, resolution_evidence_url: url, status: nextStatus });
});

app.post('/api/admin/incidents/merge', requireAdmin, (req: AuthedRequest, res: Response) => {
  const parsed = z.object({
    source_incident_id: z.string().min(3),
    target_incident_id: z.string().min(3),
    reason: z.string().min(3).max(300).optional(),
  }).safeParse(req.body);
  if (!parsed.success || parsed.data.source_incident_id === parsed.data.target_incident_id) {
    res.status(400).json({ error: 'Provide two distinct incident IDs to merge.' });
    return;
  }
  const tx = db.transaction(() => {
    db.prepare('UPDATE complaints SET incident_id = ?, duplicate_status = ? WHERE incident_id = ?').run(
      parsed.data.target_incident_id,
      'likely_duplicate',
      parsed.data.source_incident_id
    );
    db.prepare("UPDATE incidents SET status = 'Duplicate Linked', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      parsed.data.source_incident_id
    );
    recomputeIncidentMetrics(parsed.data.target_incident_id);
    recomputeIncidentMetrics(parsed.data.source_incident_id);
    db.prepare('DELETE FROM ai_recommendations WHERE incident_id IN (?, ?)').run(
      parsed.data.target_incident_id,
      parsed.data.source_incident_id
    );
    logAudit(req.user!.sub, req.user!.name, 'MERGE_INCIDENTS', 'incident', parsed.data.target_incident_id, parsed.data);
  });
  tx();
  broadcastToAdmins('incident:updated', { incident_id: parsed.data.target_incident_id, action: 'merged' });
  res.json({ ok: true });
});

app.post('/api/admin/complaints/:id/split', requireAdmin, (req: AuthedRequest, res: Response) => {
  const complaintId = String(req.params.id);
  const c = db.prepare('SELECT * FROM complaints WHERE id = ?').get(complaintId) as Record<string, unknown> | undefined;
  if (!c) {
    res.status(404).json({ error: 'Complaint not found' });
    return;
  }
  const oldIncId = String(c.incident_id);
  const newIncId = `INC-SPL-${Date.now().toString().slice(-5)}`;
  const now = new Date().toISOString();
  const dept = getCategoryDepartmentCode(String(c.category));

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO incidents (
        id, title, summary, category, street, locality, landmark, latitude, longitude,
        status, priority_score, priority_level, priority_breakdown_json,
        recommended_department_code, department_reason, assigned_department_code,
        first_reported_at, last_reported_at, is_synthetic, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Under Review', 30, 'Medium', '{}', ?, 'Split into standalone incident by admin.', ?, ?, ?, 0, ?, ?)
    `).run(
      newIncId,
      `${c.category}: ${c.street} (Split)`,
      String(c.translated_text),
      String(c.category),
      String(c.street),
      String(c.locality),
      c.landmark ? String(c.landmark) : null,
      Number(c.latitude),
      Number(c.longitude),
      dept,
      dept,
      String(c.submitted_at),
      String(c.submitted_at),
      now,
      now
    );
    db.prepare("UPDATE complaints SET incident_id = ?, duplicate_status = 'separate_incident' WHERE id = ?").run(newIncId, complaintId);
    recomputeIncidentMetrics(oldIncId);
    recomputeIncidentMetrics(newIncId);
    db.prepare('DELETE FROM ai_recommendations WHERE incident_id IN (?, ?)').run(oldIncId, newIncId);
    logAudit(req.user!.sub, req.user!.name, 'SPLIT_COMPLAINT', 'complaint', complaintId, { from_incident: oldIncId, to_incident: newIncId });
  });
  tx();
  broadcastToAdmins('incident:updated', { incident_id: newIncId, from_incident_id: oldIncId, action: 'split' });
  res.json({ ok: true, new_incident_id: newIncId });
});

app.post('/api/admin/complaints/:id/move', requireAdmin, (req: AuthedRequest, res: Response) => {
  const complaintId = String(req.params.id);
  const parsed = z.object({ target_incident_id: z.string().min(3) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Target incident ID required' });
    return;
  }
  const c = db.prepare('SELECT incident_id FROM complaints WHERE id = ?').get(complaintId) as { incident_id: string } | undefined;
  if (!c) {
    res.status(404).json({ error: 'Complaint not found' });
    return;
  }
  const target = db.prepare('SELECT id FROM incidents WHERE id = ?').get(parsed.data.target_incident_id);
  if (!target) {
    res.status(404).json({ error: 'Target incident not found' });
    return;
  }
  const tx = db.transaction(() => {
    db.prepare('UPDATE complaints SET incident_id = ? WHERE id = ?').run(parsed.data.target_incident_id, complaintId);
    recomputeIncidentMetrics(c.incident_id);
    recomputeIncidentMetrics(parsed.data.target_incident_id);
    db.prepare('DELETE FROM ai_recommendations WHERE incident_id IN (?, ?)').run(c.incident_id, parsed.data.target_incident_id);
    logAudit(req.user!.sub, req.user!.name, 'MOVE_COMPLAINT', 'complaint', complaintId, { from: c.incident_id, to: parsed.data.target_incident_id });
  });
  tx();
  broadcastToAdmins('incident:updated', { incident_id: parsed.data.target_incident_id, action: 'moved' });
  res.json({ ok: true });
});

// ==================== MATCHING LAB ====================

app.get('/api/admin/matching-config', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const active = getActiveMatchingConfig();
  const history = db.prepare('SELECT * FROM matching_configurations ORDER BY id DESC LIMIT 15').all();
  res.json({ active, history });
});

const simConfigSchema = z.object({
  name: z.string().max(100).optional(),
  semantic_threshold: z.number().min(0.3).max(0.98),
  max_distance_meters: z.number().min(10).max(500),
  max_time_window_days: z.number().min(1).max(60),
  image_similarity_threshold: z.number().min(0.5).max(1),
  min_cluster_size: z.number().int().min(1).max(10),
  require_same_category: z.boolean().optional(),
  prevent_resolved_merge: z.boolean().optional(),
});

function loadSimComplaints() {
  return db
    .prepare(`
      SELECT id, incident_id, ground_truth_incident_id, category, original_text, translated_text,
             street, locality, latitude, longitude, submitted_at, embedding_json, image_phash,
             language, reporter_id, expected_duplicate_status
      FROM complaints
      ORDER BY submitted_at ASC
    `)
    .all() as Array<{
      id: string;
      incident_id: string | null;
      ground_truth_incident_id: string | null;
      category: string;
      original_text: string;
      translated_text: string;
      street: string;
      locality: string;
      latitude: number;
      longitude: number;
      submitted_at: string;
      embedding_json: string | null;
      image_phash: string | null;
      language: string;
      reporter_id: string;
      expected_duplicate_status: string | null;
    }>;
}


// ==================== IMAGE VERIFICATION QUEUE ====================

app.get('/api/admin/image-queue', requireAdmin, (req: AuthedRequest, res: Response) => {
  const filter = String(req.query.status || 'flagged');
  let whereSql = "iar.verification_status IN ('needs_review', 'high_suspicion')";
  if (filter === 'all') whereSql = '1=1';
  else if (filter === 'high_suspicion') whereSql = "iar.verification_status = 'high_suspicion'";
  else if (filter === 'not_performed') whereSql = "iar.verification_status = 'not_performed'";
  else if (filter === 'reviewed') whereSql = 'iar.admin_reviewed = 1';

  const rows = db
    .prepare(`
      SELECT
        iar.*,
        ci.image_url, ci.phash, ci.source_type, ci.exif_lat, ci.exif_lng, ci.exif_timestamp,
        c.category, c.street, c.locality, c.original_text, c.translated_text,
        c.incident_id, c.latitude, c.longitude, u.name as reporter_name,
        mci.image_url as matched_image_url,
        mc.locality as matched_locality, mc.street as matched_street, mc.category as matched_category
      FROM image_analysis_results iar
      JOIN complaint_images ci ON ci.id = iar.complaint_image_id
      JOIN complaints c ON c.id = iar.complaint_id
      LEFT JOIN users u ON u.id = c.reporter_id
      LEFT JOIN complaint_images mci ON mci.id = iar.duplicate_image_match_id
      LEFT JOIN complaints mc ON mc.id = mci.complaint_id
      WHERE ${whereSql}
      ORDER BY iar.admin_reviewed ASC, iar.suspicion_score DESC, iar.created_at DESC
      LIMIT 60
    `)
    .all() as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      ...r,
      reasons: parseJsonSafe(r.reasons_json, []),
    }))
  );
});

app.patch('/api/admin/image-queue/:id/review', requireAdmin, (req: AuthedRequest, res: Response) => {
  const id = String(req.params.id);
  const parsed = z.object({
    decision: z.enum(['cleared', 'flagged_confirmed', 'request_reupload']),
    notes: z.string().max(400).optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid review decision' });
    return;
  }
  const now = new Date().toISOString();
  const statusMap = {
    cleared: 'no_suspicious_signals',
    flagged_confirmed: 'high_suspicion',
    request_reupload: 'needs_review',
  } as const;
  const row = db.prepare('SELECT complaint_id FROM image_analysis_results WHERE id = ?').get(id) as { complaint_id: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Analysis record not found' });
    return;
  }
  db.prepare(`
    UPDATE image_analysis_results
    SET admin_reviewed = 1, admin_decision = ?, admin_notes = ?, verification_status = ?, reviewed_by = ?, reviewed_at = ?
    WHERE id = ?
  `).run(parsed.data.decision, parsed.data.notes || null, statusMap[parsed.data.decision], req.user!.name, now, id);
  db.prepare('UPDATE complaints SET image_verification_status = ? WHERE id = ?').run(statusMap[parsed.data.decision], row.complaint_id);
  logAudit(req.user!.sub, req.user!.name, 'REVIEW_IMAGE', 'image_analysis', id, parsed.data);
  res.json({ ok: true });
});

// ==================== AUDIT LOGS ====================

app.get('/api/admin/audit-logs', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const rows = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 80').all() as Array<Record<string, unknown>>;
  res.json(
    rows.map((r) => ({
      ...r,
      details: parseJsonSafe(r.details_json, {}),
    }))
  );
});

// ==================== DATASET EXPORT / IMPORT ====================

app.get('/api/dataset/sql-schema', (_req: Request, res: Response) => {
  res.type('text/plain').send(POSTGRES_POSTGIS_SCHEMA_SQL);
});

app.get('/api/dataset/export-csv', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const rows = db
    .prepare(`
      SELECT
        c.id, c.reporter_id, c.original_text, c.translated_text, c.language,
        c.category, c.street, c.locality, c.latitude, c.longitude, c.submitted_at,
        c.image_url, c.severity_estimate, c.ground_truth_incident_id,
        c.expected_duplicate_status, i.status as resolution_status, c.is_synthetic
      FROM complaints c
      LEFT JOIN incidents i ON i.id = c.incident_id
      ORDER BY c.submitted_at DESC
    `)
    .all() as Array<Record<string, unknown>>;

  const headers = [
    'complaint_id', 'reporter_id', 'original_text', 'english_translation', 'language',
    'category', 'street', 'locality', 'latitude', 'longitude', 'timestamp',
    'image_reference', 'community_rating', 'ground_truth_incident_id',
    'expected_duplicate_status', 'resolution_status', 'is_synthetic',
  ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id, r.reporter_id, r.original_text, r.translated_text, r.language,
        r.category, r.street, r.locality, r.latitude, r.longitude, r.submitted_at,
        r.image_url || '', r.severity_estimate, r.ground_truth_incident_id || '',
        r.expected_duplicate_status || '', r.resolution_status || '', r.is_synthetic,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="civicpulse_complaints_dataset.csv"');
  res.send(lines.join('\n'));
});

// ==================== FIREBASE MIGRATION EXPORT & STATELESS AI RECS ====================

app.get('/api/migration/export', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const incidents = db
    .prepare(`
      SELECT
        i.id, i.title, i.summary, i.category, i.street, i.locality, i.landmark,
        i.latitude, i.longitude, i.status, i.priority_score, i.priority_level,
        i.safety_flag, i.is_recurring, i.total_complaints, i.unique_reporters,
        i.repeated_submissions, i.reports_last_24h, i.reports_last_7d,
        i.assigned_department_code, d.name as department_name,
        i.latest_public_update, i.resolution_notes,
        i.first_reported_at, i.last_reported_at
      FROM incidents i
      LEFT JOIN departments d ON d.code = i.assigned_department_code
      ORDER BY i.last_reported_at DESC
    `)
    .all();

  const reports = db
    .prepare(`
      SELECT
        c.id, c.incident_id, c.reporter_id, c.category, c.title,
        c.original_text, c.translated_text, c.language, c.preferred_language,
        c.input_mode, c.voice_confirmed, c.street, c.locality, c.landmark,
        c.latitude, c.longitude, c.severity_estimate as severity,
        c.public_safety_impact, c.duplicate_status, c.review_status,
        c.is_repeated_by_reporter, c.image_url, c.submitted_at
      FROM complaints c
      ORDER BY c.submitted_at DESC
    `)
    .all()
    .map((r) => {
      const row = r as Record<string, unknown>;
      return {
        ...row,
        safety_flag: Number(row.public_safety_impact || 0) >= 5,
      };
    });

  const statusHistory = db
    .prepare(`
      SELECT
        id, incident_id, from_status, to_status, changed_by, note, created_at
      FROM incident_status_history
      ORDER BY created_at ASC
    `)
    .all();

  res.json({
    incidents,
    reports,
    statusHistory,
    priorityConfig: getActivePriorityConfig(),
  });
});

const recInputSchema = z.object({
  incidents: z
    .array(
      z.object({
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(240),
        category: z.string().min(1).max(100),
        locality: z.string().min(1).max(120),
        street: z.string().max(180).default(''),
        landmark: z.string().max(180).nullable().optional(),
        total_complaints: z.number().min(0).default(1),
        unique_reporters: z.number().min(0).default(1),
        reports_last_24h: z.number().min(0).default(0),
        reports_last_7d: z.number().min(0).default(0),
        priority_score: z.number().min(0).max(100).default(0),
        priority_level: z.string().default('Medium'),
        safety_flag: z.boolean().default(false),
        is_recurring: z.boolean().default(false),
        status: z.string().default('Submitted'),
        first_reported_at: z.string().default(''),
        recommended_department_code: z.string().max(32).optional(),
      })
    )
    .max(12),
});

app.post('/api/ai/recommendations', requireAdmin, async (req: AuthedRequest, res: Response) => {
  const parsed = recInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid incidents payload', details: parsed.error.flatten() });
    return;
  }

  const depts = db
    .prepare('SELECT code, name FROM departments')
    .all() as Array<{ code: string; name: string }>;
  const deptNames = new Map(depts.map((d) => [d.code, d.name]));

  const inputs: IncidentRecInput[] = parsed.data.incidents.map((inc) => ({
    id: inc.id,
    title: inc.title,
    category: inc.category,
    locality: inc.locality,
    street: inc.street,
    landmark: inc.landmark ?? null,
    total_complaints: inc.total_complaints,
    unique_reporters: inc.unique_reporters,
    reports_last_24h: inc.reports_last_24h,
    reports_last_7d: inc.reports_last_7d,
    priority_score: inc.priority_score,
    priority_level: inc.priority_level,
    safety_flag: inc.safety_flag,
    is_recurring: inc.is_recurring,
    status: inc.status,
    first_reported_at: inc.first_reported_at || new Date().toISOString(),
    recommended_department_code: inc.recommended_department_code || getCategoryDepartmentCode(inc.category),
  }));

  const recs = await generateAIRecommendationsBatch(inputs);
  const byId = new Map(inputs.map((i) => [i.id, i]));
  const items = recs.map((r) => {
    const inc = byId.get(r.incident_id);
    return {
      incident_id: r.incident_id,
      title: inc?.title || r.incident_id,
      category: inc?.category || 'Other civic issues',
      area: inc?.locality || 'MVP Colony',
      location: inc?.landmark || inc?.street || inc?.locality || 'Visakhapatnam',
      total_reports: inc?.total_complaints ?? 1,
      unique_reporters: inc?.unique_reporters ?? 1,
      reports_last_24h: inc?.reports_last_24h ?? 0,
      reports_last_7d: inc?.reports_last_7d ?? 0,
      priority_score: inc?.priority_score ?? 0,
      priority_level: (inc?.priority_level || 'Medium') as 'Low' | 'Medium' | 'High' | 'Critical',
      safety_flag: Boolean(inc?.safety_flag),
      is_recurring: Boolean(inc?.is_recurring),
      reason: r.reason,
      suggested_department_code: r.suggested_department_code,
      suggested_department_name: deptNames.get(r.suggested_department_code) || r.suggested_department_code,
      suggested_action: r.suggested_action,
      status: inc?.status || 'Submitted',
      first_reported_at: inc?.first_reported_at || new Date().toISOString(),
      source: r.source,
    };
  });

  res.json({ items });
});

// ==================== VITE / STATIC ====================

const PORT = 3000;
const isProd = process.env.NODE_ENV === 'production';

async function start() {
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[CivicPulse AI] Server listening on http://0.0.0.0:${PORT} (active config: ${DEFAULT_MATCHING_CONFIG.name})`);
  });
}

start().catch((err) => {
  console.error('Failed to start CivicPulse AI server:', err);
  process.exit(1);
});
