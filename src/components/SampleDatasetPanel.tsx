import { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Database,
  Play,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { SAMPLE_SEED_BATCH_ID } from '../../shared/sampleDataset500';
import { useSupabase } from '../lib/SupabaseContext';
import {
  getSampleDatasetStats,
  removeSampleDatasetFromSupabase,
  seedSampleDataset500ToSupabase,
  validateSampleDatasetInSupabase,
  type SampleDatasetStats,
  type SampleValidationResult,
  type SeedWriteSummary,
} from '../lib/sampleSeedService';

interface SampleDatasetPanelProps {
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export default function SampleDatasetPanel({ onNotify }: SampleDatasetPanelProps) {
  const { supabaseUser, isSupabaseAdmin, isConfigured, profile } = useSupabase();
  const [busyAction, setBusyAction] = useState<'seed' | 'stats' | 'validate' | 'remove' | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [seedResult, setSeedResult] = useState<SeedWriteSummary | null>(null);
  const [stats, setStats] = useState<SampleDatasetStats | null>(null);
  const [validation, setValidation] = useState<SampleValidationResult | null>(null);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  const canManage = Boolean(isConfigured && supabaseUser && isSupabaseAdmin);

  const handleSeed = async () => {
    if (!canManage || !supabaseUser) {
      onNotify('Sign in via Supabase Auth as an authorized administrator first.', 'error');
      return;
    }
    setBusyAction('seed');
    setSeedResult(null);
    setProgress('Starting idempotent 500-record seed...');
    try {
      const res = await seedSampleDataset500ToSupabase(
        supabaseUser.id,
        profile?.name || supabaseUser.email || 'Admin',
        setProgress
      );
      setSeedResult(res);
      setProgress(null);
      if (res.failedOps > 0) {
        onNotify(
          `Seeded ${res.reportsWritten} reports with ${res.failedOps} failed write(s). See details below.`,
          'error'
        );
      } else {
        onNotify(
          `Seeded ${res.reportsWritten} sample complaints into ${res.incidentsWritten} master incidents in Supabase.`,
          'success'
        );
      }
      const [st, val] = await Promise.all([
        getSampleDatasetStats(SAMPLE_SEED_BATCH_ID),
        validateSampleDatasetInSupabase(SAMPLE_SEED_BATCH_ID),
      ]);
      setStats(st);
      setValidation(val);
    } catch (err) {
      setProgress(null);
      onNotify(err instanceof Error ? err.message : 'Failed to seed sample dataset', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleViewStats = async () => {
    if (!canManage) {
      onNotify('Supabase Administrator sign-in required.', 'error');
      return;
    }
    setBusyAction('stats');
    try {
      const st = await getSampleDatasetStats(SAMPLE_SEED_BATCH_ID);
      setStats(st);
      onNotify('Sample dataset statistics refreshed from Supabase.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load sample stats', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleValidate = async () => {
    if (!canManage) {
      onNotify('Supabase Administrator sign-in required.', 'error');
      return;
    }
    setBusyAction('validate');
    try {
      const res = await validateSampleDatasetInSupabase(SAMPLE_SEED_BATCH_ID);
      setValidation(res);
      onNotify(
        res.allPassed
          ? 'Validation passed: 500 complaints, 318 incidents, 0 false merges, 0 missed duplicates.'
          : 'Validation completed — check expected vs actual table below.',
        res.allPassed ? 'success' : 'error'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Validation failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!canManage) return;
    setConfirmRemoveOpen(false);
    setBusyAction('remove');
    setProgress('Removing sample dataset batch...');
    try {
      const res = await removeSampleDatasetFromSupabase(SAMPLE_SEED_BATCH_ID, setProgress);
      setProgress(null);
      setSeedResult(null);
      setValidation(null);
      const st = await getSampleDatasetStats(SAMPLE_SEED_BATCH_ID);
      setStats(st);
      onNotify(
        `Removed ${res.reportsDeleted} sample complaints and ${res.incidentsDeleted} sample incidents. Real citizen data preserved.`,
        'success'
      );
    } catch (err) {
      setProgress(null);
      onNotify(err instanceof Error ? err.message : 'Failed to remove sample dataset', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-teal-600" />
            Sample Dataset Management (500 Complaints Evaluation)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Seed batch <span className="font-mono text-slate-700">{SAMPLE_SEED_BATCH_ID}</span> · Group A (50 unique), Group B (95 unique), Group C (40 repeats, 1 citizen), Group D (315 independent)
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          Admin-only · Idempotent deterministic IDs
        </div>
      </div>

      {!canManage && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          {isConfigured
            ? 'Sign in via Supabase Auth using an authorized administrator account to seed, validate, or remove the 500-record dataset in PostgreSQL.'
            : 'Configure Supabase environment variables and run supabase/schema.sql first. You can also run supabase/seed_500_sample_complaints.sql directly in Supabase SQL Editor.'}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={!canManage || busyAction !== null}
          onClick={() => void handleSeed()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-50"
        >
          {busyAction === 'seed' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          {busyAction === 'seed' ? 'Seeding 500...' : 'Seed 500 Sample Complaints'}
        </button>

        <button
          type="button"
          disabled={!canManage || busyAction !== null}
          onClick={() => void handleViewStats()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
        >
          {busyAction === 'stats' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />}
          View Sample Dataset Statistics
        </button>

        <button
          type="button"
          disabled={!canManage || busyAction !== null}
          onClick={() => void handleValidate()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-800 border border-teal-300 bg-teal-50/50 hover:bg-teal-50 rounded-lg cursor-pointer disabled:opacity-50"
        >
          {busyAction === 'validate' ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
          Validate Dataset
        </button>

        <button
          type="button"
          disabled={!canManage || busyAction !== null}
          onClick={() => setConfirmRemoveOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Remove Sample Dataset
        </button>
      </div>

      {confirmRemoveOpen && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-red-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <span>
              Delete only rows belonging to seed batch <strong className="font-mono">{SAMPLE_SEED_BATCH_ID}</strong> where <span className="font-mono">is_sample_data = true</span>? Real citizen complaints will NOT be touched.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmRemoveOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmRemove()}
              className="px-3 py-1.5 rounded-lg bg-red-700 text-white font-semibold hover:bg-red-800 cursor-pointer"
            >
              Confirm Delete Sample Batch
            </button>
          </div>
        </div>
      )}

      {progress && (
        <div className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2">
          {progress}
        </div>
      )}

      {seedResult && (
        <div
          className={`text-xs rounded-lg border px-3.5 py-2.5 space-y-1 ${
            seedResult.failedOps > 0
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="font-semibold">
            Seed Summary ({seedResult.seedBatchId}): {seedResult.reportsWritten} complaints · {seedResult.incidentsWritten} master incidents · {seedResult.reportersWritten} reporter trackers · {seedResult.groundTruthWritten} ground-truth rows · {seedResult.historyWritten} update rows
          </div>
          <div className="text-[11px] opacity-90">
            Images uploaded: {seedResult.imagesUploaded} · Text-only records without local images: {seedResult.imagesUnavailable} (no external URLs spoofed).
          </div>
          {seedResult.failedOps > 0 && (
            <div className="text-[11px] space-y-0.5">
              <div>Failed ops: {seedResult.failedOps}</div>
              {seedResult.errors.slice(0, 5).map((e, i) => (
                <div key={i} className="font-mono break-all">{e}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
          {[
            { label: 'Sample Complaints', value: stats.sampleReports, tone: 'text-slate-900' },
            { label: 'Sample Incidents', value: stats.sampleIncidents, tone: 'text-teal-700' },
            { label: 'Ground-Truth Rows', value: stats.groundTruthDocs, tone: 'text-slate-700' },
            { label: 'Real Complaints', value: stats.realReports, tone: 'text-emerald-700' },
            { label: 'Real Incidents', value: stats.realIncidents, tone: 'text-emerald-700' },
          ].map((c) => (
            <div key={c.label} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-[11px] text-slate-500">{c.label}</div>
              <div className={`text-lg font-bold tabular-nums mt-0.5 ${c.tone}`}>{c.value}</div>
            </div>
          ))}
        </div>
      )}

      {validation && (
        <div className="space-y-2.5 pt-1">
          <div
            className={`text-xs font-medium px-3.5 py-2 rounded-lg border ${
              validation.allPassed
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {validation.notes.join(' ')}
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3 font-semibold">Metric</th>
                  <th className="py-2 px-3 font-semibold text-right">Expected</th>
                  <th className="py-2 px-3 font-semibold text-right">Actual (Supabase)</th>
                  <th className="py-2 px-3 font-semibold text-right">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {validation.rows.map((r) => (
                  <tr key={r.label} className={r.pass ? 'bg-white' : 'bg-red-50/40'}>
                    <td className="py-2 px-3 text-slate-800">{r.label}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-600">{r.expected}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold text-slate-900">{r.actual}</td>
                    <td className={`py-2 px-3 text-right font-semibold ${r.pass ? 'text-emerald-700' : 'text-red-700'}`}>
                      {r.pass ? 'PASS' : 'DIFF'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-100 pt-3">
        <strong>Independent Evaluation Guarantee:</strong> The duplicate detection pipeline only reads complaint description, category, street, locality, landmark, coordinates, and arrival timestamp. Ground-truth labels are stored separately in <span className="font-mono">public.sample_ground_truth</span> (admin-only RLS) and used solely inside <em>Validate Dataset</em> to measure actual vs expected results.
      </div>
    </section>
  );
}
