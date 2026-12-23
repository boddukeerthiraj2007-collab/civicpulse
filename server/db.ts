import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  DEFAULT_MATCHING_CONFIG,
  DEFAULT_PRIORITY_CONFIG,
  DEPARTMENT_SEED,
  type MatchingConfig,
  type PriorityConfig,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'civicpulse.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new Database(DB_PATH);

db.pragma('journal_mode = DELETE');
db.pragma('busy_timeout = 5000');
db.pragma('foreign_keys = ON');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT,
      locality TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('citizen', 'admin')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      categories_json TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      lead_name TEXT NOT NULL,
      sla_hours INTEGER NOT NULL DEFAULT 48,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT NOT NULL,
      street TEXT NOT NULL,
      locality TEXT NOT NULL,
      landmark TEXT,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Submitted',
      priority_score INTEGER NOT NULL DEFAULT 25,
      priority_level TEXT NOT NULL DEFAULT 'Medium',
      priority_breakdown_json TEXT NOT NULL DEFAULT '{}',
      priority_override_reason TEXT,
      recommended_department_code TEXT REFERENCES departments(code),
      department_reason TEXT,
      assigned_department_code TEXT REFERENCES departments(code),
      assigned_staff TEXT,
      target_date TEXT,
      resolution_evidence_url TEXT,
      resolution_notes TEXT,
      first_reported_at TEXT NOT NULL,
      last_reported_at TEXT NOT NULL,
      resolved_at TEXT,
      total_complaints INTEGER NOT NULL DEFAULT 0,
      unique_reporters INTEGER NOT NULL DEFAULT 0,
      repeated_submissions INTEGER NOT NULL DEFAULT 0,
      community_confirmations INTEGER NOT NULL DEFAULT 0,
      community_resolved_votes INTEGER NOT NULL DEFAULT 0,
      location_mismatch_votes INTEGER NOT NULL DEFAULT 0,
      avg_community_severity REAL,
      has_suspicious_reports INTEGER NOT NULL DEFAULT 0,
      flagged_for_review INTEGER NOT NULL DEFAULT 0,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS complaints (
      id TEXT PRIMARY KEY,
      incident_id TEXT REFERENCES incidents(id),
      reporter_id TEXT NOT NULL REFERENCES users(id),
      category TEXT NOT NULL,
      original_text TEXT NOT NULL,
      language TEXT NOT NULL,
      translated_text TEXT NOT NULL,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      entities_json TEXT NOT NULL DEFAULT '{}',
      street TEXT NOT NULL,
      locality TEXT NOT NULL,
      landmark TEXT,
      address TEXT,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      gps_accuracy_meters REAL,
      location_manually_adjusted INTEGER NOT NULL DEFAULT 0,
      severity_estimate INTEGER NOT NULL DEFAULT 3,
      public_safety_impact INTEGER NOT NULL DEFAULT 2,
      critical_infrastructure INTEGER NOT NULL DEFAULT 0,
      embedding_json TEXT,
      processing_source TEXT NOT NULL DEFAULT 'local_fallback',
      processing_status TEXT NOT NULL DEFAULT 'processed',
      processing_error TEXT,
      duplicate_status TEXT NOT NULL DEFAULT 'separate_incident',
      image_url TEXT,
      image_phash TEXT,
      image_verification_status TEXT NOT NULL DEFAULT 'not_performed',
      is_repeated_by_reporter INTEGER NOT NULL DEFAULT 0,
      ground_truth_incident_id TEXT,
      expected_duplicate_status TEXT,
      is_synthetic INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS complaint_images (
      id TEXT PRIMARY KEY,
      complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
      image_url TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'upload',
      mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
      sha256 TEXT,
      phash TEXT,
      exif_timestamp TEXT,
      exif_lat REAL,
      exif_lng REAL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_verifications (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      verification_type TEXT NOT NULL CHECK(verification_type IN ('confirm_exists', 'appears_resolved', 'location_mismatch')),
      severity_rating INTEGER CHECK(severity_rating BETWEEN 1 AND 5),
      comment TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(incident_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      department_code TEXT NOT NULL REFERENCES departments(code),
      staff_member TEXT,
      target_date TEXT,
      assigned_by TEXT,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incident_status_history (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      from_status TEXT,
      to_status TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      changed_by_role TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS image_analysis_results (
      id TEXT PRIMARY KEY,
      complaint_image_id TEXT NOT NULL REFERENCES complaint_images(id) ON DELETE CASCADE,
      complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
      verification_status TEXT NOT NULL CHECK(verification_status IN ('no_suspicious_signals', 'needs_review', 'high_suspicion', 'not_performed')),
      suspicion_score INTEGER NOT NULL DEFAULT 0,
      ai_detector_performed INTEGER NOT NULL DEFAULT 0,
      ai_detector_summary TEXT,
      duplicate_image_match_id TEXT,
      perceptual_similarity REAL DEFAULT 0,
      reasons_json TEXT NOT NULL DEFAULT '[]',
      admin_reviewed INTEGER NOT NULL DEFAULT 0,
      admin_decision TEXT,
      admin_notes TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS duplicate_match_results (
      id TEXT PRIMARY KEY,
      complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
      matched_incident_id TEXT REFERENCES incidents(id),
      decision TEXT NOT NULL CHECK(decision IN ('likely_duplicate', 'possible_duplicate', 'separate_incident')),
      combined_score REAL NOT NULL,
      semantic_score REAL NOT NULL,
      distance_meters REAL,
      time_diff_hours REAL,
      image_similarity REAL DEFAULT 0,
      category_match INTEGER NOT NULL DEFAULT 0,
      reasons_json TEXT NOT NULL DEFAULT '[]',
      config_id INTEGER,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matching_configurations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      semantic_threshold REAL NOT NULL,
      max_distance_meters REAL NOT NULL,
      max_time_window_days REAL NOT NULL,
      image_similarity_threshold REAL NOT NULL,
      min_cluster_size INTEGER NOT NULL DEFAULT 1,
      require_same_category INTEGER NOT NULL DEFAULT 1,
      prevent_resolved_merge INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      incident_id TEXT REFERENCES incidents(id) ON DELETE CASCADE,
      complaint_id TEXT REFERENCES complaints(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incident_progress_updates (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK(visibility IN ('public', 'private_admin')),
      status_snapshot TEXT,
      note TEXT NOT NULL,
      image_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_incidents_category ON incidents(category);
    CREATE INDEX IF NOT EXISTS idx_incidents_locality ON incidents(locality);
    CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
    CREATE INDEX IF NOT EXISTS idx_incidents_geo ON incidents(latitude, longitude);
    CREATE INDEX IF NOT EXISTS idx_incidents_priority ON incidents(priority_score DESC);

    CREATE INDEX IF NOT EXISTS idx_complaints_incident ON complaints(incident_id);
    CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON complaints(reporter_id);
    CREATE INDEX IF NOT EXISTS idx_complaints_category ON complaints(category);
    CREATE INDEX IF NOT EXISTS idx_complaints_locality ON complaints(locality);
    CREATE INDEX IF NOT EXISTS idx_complaints_submitted ON complaints(submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_complaints_geo ON complaints(latitude, longitude);
    CREATE INDEX IF NOT EXISTS idx_complaints_phash ON complaints(image_phash);

    CREATE TABLE IF NOT EXISTS ai_recommendations (
      incident_id TEXT PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE,
      reason TEXT NOT NULL,
      suggested_action TEXT NOT NULL,
      suggested_department_code TEXT,
      source TEXT NOT NULL DEFAULT 'priority_engine',
      generated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_progress_incident ON incident_progress_updates(incident_id, visibility, created_at DESC);
  `);

  // Safe idempotent column migrations for existing databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('incidents', 'rejection_reason', 'TEXT');
  ensureColumn('incidents', 'reopen_reason', 'TEXT');
  ensureColumn('incidents', 'latest_public_update', 'TEXT');
  ensureColumn('incidents', 'latest_public_update_at', 'TEXT');
  ensureColumn('incidents', 'reports_last_24h', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'reports_last_7d', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'is_recurring', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'safety_flag', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('incidents', 'issue_type', 'TEXT');
  ensureColumn('incidents', 'matching_confidence', 'REAL');
  ensureColumn('incidents', 'review_status', "TEXT NOT NULL DEFAULT 'verified'");

  ensureColumn('complaints', 'title', 'TEXT');
  ensureColumn('complaints', 'reopen_requested', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('complaints', 'reopen_request_reason', 'TEXT');
  ensureColumn('complaints', 'input_mode', "TEXT NOT NULL DEFAULT 'text'");
  ensureColumn('complaints', 'preferred_language', "TEXT NOT NULL DEFAULT 'en'");
  ensureColumn('complaints', 'voice_confirmed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('complaints', 'issue_type', 'TEXT');
  ensureColumn('complaints', 'review_status', "TEXT NOT NULL DEFAULT 'auto_grouped'");

  // Backfill complaint titles for existing records where null
  db.exec(`
    UPDATE complaints
    SET title = category || ' — ' || COALESCE(NULLIF(landmark, ''), street)
    WHERE title IS NULL OR trim(title) = ''
  `);

  // Seed departments idempotently
  const now = new Date().toISOString();
  const insertDept = db.prepare(`
    INSERT OR IGNORE INTO departments (code, name, categories_json, contact_email, lead_name, sla_hours, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const d of DEPARTMENT_SEED) {
    insertDept.run(d.code, d.name, JSON.stringify(d.categories), d.contact_email, d.lead_name, d.sla_hours, now);
  }

  // Ensure default matching configuration exists
  const configCount = (db.prepare('SELECT COUNT(*) as count FROM matching_configurations').get() as { count: number }).count;
  if (configCount === 0) {
    db.prepare(`
      INSERT INTO matching_configurations (
        name, semantic_threshold, max_distance_meters, max_time_window_days,
        image_similarity_threshold, min_cluster_size, require_same_category,
        prevent_resolved_merge, is_active, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'system', ?)
    `).run(
      DEFAULT_MATCHING_CONFIG.name,
      DEFAULT_MATCHING_CONFIG.semantic_threshold,
      DEFAULT_MATCHING_CONFIG.max_distance_meters,
      DEFAULT_MATCHING_CONFIG.max_time_window_days,
      DEFAULT_MATCHING_CONFIG.image_similarity_threshold,
      DEFAULT_MATCHING_CONFIG.min_cluster_size,
      DEFAULT_MATCHING_CONFIG.require_same_category ? 1 : 0,
      DEFAULT_MATCHING_CONFIG.prevent_resolved_merge ? 1 : 0,
      now
    );
  }
}

export function getActiveMatchingConfig(): MatchingConfig {
  const row = db
    .prepare('SELECT * FROM matching_configurations WHERE is_active = 1 ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined;
  if (!row) {
    return { ...DEFAULT_MATCHING_CONFIG, is_active: true };
  }
  return {
    id: Number(row.id),
    name: String(row.name),
    semantic_threshold: Number(row.semantic_threshold),
    max_distance_meters: Number(row.max_distance_meters),
    max_time_window_days: Number(row.max_time_window_days),
    image_similarity_threshold: Number(row.image_similarity_threshold),
    min_cluster_size: Number(row.min_cluster_size),
    require_same_category: Boolean(row.require_same_category),
    prevent_resolved_merge: Boolean(row.prevent_resolved_merge),
    is_active: Boolean(row.is_active),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at),
  };
}

export function getAppSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setAppSetting(key: string, value: string): void {
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, new Date().toISOString());
}

export function getActivePriorityConfig(): PriorityConfig {
  const raw = getAppSetting('priority_config_json');
  if (!raw) return DEFAULT_PRIORITY_CONFIG;
  try {
    const parsed = JSON.parse(raw) as Partial<PriorityConfig>;
    return {
      weights: {
        unique_reporters: Number(parsed.weights?.unique_reporters ?? DEFAULT_PRIORITY_CONFIG.weights.unique_reporters),
        recent_frequency: Number(parsed.weights?.recent_frequency ?? DEFAULT_PRIORITY_CONFIG.weights.recent_frequency),
        severity_safety: Number(parsed.weights?.severity_safety ?? DEFAULT_PRIORITY_CONFIG.weights.severity_safety),
        time_unresolved: Number(parsed.weights?.time_unresolved ?? DEFAULT_PRIORITY_CONFIG.weights.time_unresolved),
        recurrence: Number(parsed.weights?.recurrence ?? DEFAULT_PRIORITY_CONFIG.weights.recurrence),
      },
      thresholds: {
        medium_min: Number(parsed.thresholds?.medium_min ?? DEFAULT_PRIORITY_CONFIG.thresholds.medium_min),
        high_min: Number(parsed.thresholds?.high_min ?? DEFAULT_PRIORITY_CONFIG.thresholds.high_min),
        critical_min: Number(parsed.thresholds?.critical_min ?? DEFAULT_PRIORITY_CONFIG.thresholds.critical_min),
      },
      reporter_cap: Math.max(2, Number(parsed.reporter_cap ?? DEFAULT_PRIORITY_CONFIG.reporter_cap)),
    };
  } catch {
    return DEFAULT_PRIORITY_CONFIG;
  }
}

export function savePriorityConfig(cfg: PriorityConfig): void {
  setAppSetting('priority_config_json', JSON.stringify(cfg));
}

export function logAudit(
  actorId: string,
  actorName: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> = {}
): void {
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_name, action, entity_type, entity_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    actorId,
    actorName,
    action,
    entityType,
    entityId,
    JSON.stringify(details),
    new Date().toISOString()
  );
}

export const POSTGRES_POSTGIS_SCHEMA_SQL = `-- CivicPulse AI Reference PostgreSQL + PostGIS Schema Export
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE departments (
  code VARCHAR(32) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  categories_json JSONB NOT NULL,
  contact_email VARCHAR(160) NOT NULL,
  lead_name VARCHAR(120) NOT NULL,
  sla_hours INTEGER NOT NULL DEFAULT 48,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE users (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) UNIQUE NOT NULL,
  phone VARCHAR(32),
  locality VARCHAR(120) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(16) NOT NULL CHECK (role IN ('citizen', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE incidents (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  summary TEXT NOT NULL,
  category VARCHAR(80) NOT NULL,
  street VARCHAR(160) NOT NULL,
  locality VARCHAR(120) NOT NULL,
  landmark VARCHAR(160),
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Submitted',
  priority_score INTEGER NOT NULL CHECK (priority_score BETWEEN 0 AND 100),
  priority_level VARCHAR(16) NOT NULL,
  priority_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  assigned_department_code VARCHAR(32) REFERENCES departments(code),
  assigned_staff VARCHAR(120),
  target_date DATE,
  total_complaints INTEGER NOT NULL DEFAULT 0,
  unique_reporters INTEGER NOT NULL DEFAULT 0,
  community_confirmations INTEGER NOT NULL DEFAULT 0,
  first_reported_at TIMESTAMPTZ NOT NULL,
  last_reported_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ
);

CREATE INDEX idx_incidents_location ON incidents USING GIST (location);
CREATE INDEX idx_incidents_status_priority ON incidents (status, priority_score DESC);

CREATE TABLE complaints (
  id VARCHAR(64) PRIMARY KEY,
  incident_id VARCHAR(64) REFERENCES incidents(id),
  reporter_id VARCHAR(64) NOT NULL REFERENCES users(id),
  category VARCHAR(80) NOT NULL,
  original_text TEXT NOT NULL,
  language VARCHAR(32) NOT NULL,
  translated_text TEXT NOT NULL,
  keywords JSONB NOT NULL DEFAULT '[]'::jsonb,
  entities JSONB NOT NULL DEFAULT '{}'::jsonb,
  street VARCHAR(160) NOT NULL,
  locality VARCHAR(120) NOT NULL,
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  gps_accuracy_meters REAL,
  location_manually_adjusted BOOLEAN NOT NULL DEFAULT FALSE,
  embedding VECTOR(768),
  duplicate_status VARCHAR(32) NOT NULL,
  image_phash VARCHAR(32),
  ground_truth_incident_id VARCHAR(64),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_complaints_location ON complaints USING GIST (location);
CREATE INDEX idx_complaints_embedding ON complaints USING ivfflat (embedding vector_cosine_ops);
`;
