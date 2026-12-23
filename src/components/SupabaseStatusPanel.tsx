import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { COMPLAINT_IMAGES_BUCKET } from '../lib/supabase';
import { useSupabase } from '../lib/SupabaseContext';

interface HealthReport {
  configured: boolean;
  has_supabase_url: boolean;
  has_publishable_key: boolean;
  has_anon_key_fallback: boolean;
  url_valid: boolean;
  project_ref: string | null;
  auth: { reachable: boolean; error?: string };
  database: {
    connected: boolean;
    tables: Array<{ table: string; status: string; code?: string; message?: string }>;
    missing_tables: string[];
  };
  storage: {
    bucket: string;
    status: string;
    is_public?: boolean;
    message?: string;
  };
  checked_at: string;
}

interface SupabaseStatusPanelProps {
  supabaseIncidentCount: number;
  supabaseComplaintCount: number;
  isSupabaseAdmin: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export default function SupabaseStatusPanel({
  supabaseIncidentCount,
  supabaseComplaintCount,
  isSupabaseAdmin,
  onNotify,
}: SupabaseStatusPanelProps) {
  const { isConfigured, projectRef } = useSupabase();
  const [testing, setTesting] = useState(false);
  const [health, setHealth] = useState<HealthReport | null>(null);

  const runHealthCheck = async () => {
    setTesting(true);
    try {
      const res = await fetch('/api/supabase/health', { cache: 'no-store' });
      const data = (await res.json()) as HealthReport;
      setHealth(data);
      if (data.configured && data.auth.reachable && data.database.connected && data.database.missing_tables.length === 0) {
        onNotify('Supabase connection verified successfully.', 'success');
      } else if (!data.configured) {
        onNotify('Supabase runtime secrets were not detected on the server.', 'error');
      } else if (data.database.missing_tables.length > 0) {
        onNotify(`Connected, but ${data.database.missing_tables.length} database table(s) still need setup via supabase/schema.sql.`, 'error');
      } else {
        onNotify('Connection check completed with warnings.', 'error');
      }
    } catch {
      onNotify('Unable to reach server health check endpoint.', 'error');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-bold text-slate-900">
              Supabase PostgreSQL, Storage &amp; Realtime
            </h3>
          </div>
          <p className="text-xs text-slate-500 max-w-2xl">
            Primary database, authentication, private photo storage (<code className="font-mono">{COMPLAINT_IMAGES_BUCKET}</code>), and live updates powered by Supabase.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={runHealthCheck}
            disabled={testing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Test Connection
          </button>

          {isConfigured ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Configured{projectRef ? ` (${projectRef})` : ''}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
              <AlertTriangle className="w-3.5 h-3.5" />
              Secrets Required
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
          <p className="text-slate-500">Live Incidents</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {isConfigured ? supabaseIncidentCount : '—'}
          </p>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
          <p className="text-slate-500">Live Complaints</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
            {isConfigured ? supabaseComplaintCount : '—'}
          </p>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-start gap-2">
          <HardDrive className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-slate-500">Storage Bucket</p>
            <p className="font-semibold text-slate-900 mt-0.5">Private · 5 MB max</p>
          </div>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-start gap-2">
          <Radio className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-slate-500">Realtime Feed</p>
            <p className="font-semibold text-slate-900 mt-0.5">
              {isConfigured && isSupabaseAdmin ? 'Subscribed' : 'Standby'}
            </p>
          </div>
        </div>
      </div>

      {health && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <span className="text-slate-500">Auth API: </span>
              <span className={health.auth.reachable ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
                {health.auth.reachable ? 'Reachable' : health.auth.error || 'Unavailable'}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Database: </span>
              <span
                className={
                  health.database.connected && health.database.missing_tables.length === 0
                    ? 'font-semibold text-emerald-700'
                    : 'font-semibold text-amber-700'
                }
              >
                {health.database.connected
                  ? health.database.missing_tables.length === 0
                    ? 'All tables ready'
                    : `Missing: ${health.database.missing_tables.join(', ')}`
                  : 'Not connected'}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Storage: </span>
              <span
                className={
                  health.storage.status === 'exists' || health.storage.status === 'restricted_or_private'
                    ? 'font-semibold text-emerald-700'
                    : 'font-semibold text-amber-700'
                }
              >
                {health.storage.status === 'exists'
                  ? 'Bucket ready'
                  : health.storage.status === 'restricted_or_private'
                    ? 'API reachable (private)'
                    : health.storage.status === 'missing'
                      ? 'Bucket missing'
                      : 'Check unavailable'}
              </span>
            </div>
          </div>
          {health.database.missing_tables.length > 0 && (
            <p className="text-amber-800 pt-1 border-t border-slate-200">
              Run <code className="font-mono bg-amber-100 px-1 rounded">supabase/schema.sql</code> in the Supabase SQL Editor to create the missing tables, RLS policies, RPC function, and private bucket policies.
            </p>
          )}
        </div>
      )}

      {!isConfigured ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
          <p className="font-semibold flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            Manual Supabase Setup Needed
          </p>
          <ol className="list-decimal list-inside space-y-1 text-amber-900 leading-relaxed">
            <li>Create a Supabase project and open the <strong>SQL Editor</strong>.</li>
            <li>Paste and run <code className="font-mono bg-amber-100 px-1 rounded">supabase/schema.sql</code> to create tables, RLS policies, private bucket <code className="font-mono bg-amber-100 px-1 rounded">{COMPLAINT_IMAGES_BUCKET}</code>, and Realtime.</li>
            <li>In <strong>Settings → Secrets</strong>, add <code className="font-mono bg-amber-100 px-1 rounded">SUPABASE_URL</code> and <code className="font-mono bg-amber-100 px-1 rounded">SUPABASE_PUBLISHABLE_KEY</code> (read automatically by the server runtime).</li>
            <li>Reload the app and sign in with your Supabase Admin account to manage live data.</li>
          </ol>
        </div>
      ) : !isSupabaseAdmin ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          You are viewing the local workspace session. Sign in via <strong>Supabase Auth</strong> with an account whose <code className="font-mono">profiles.role</code> is <code className="font-mono">admin</code> to enable live Realtime syncing and dataset writes.
        </div>
      ) : null}
    </div>
  );
}
