import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, Copy, Download, RotateCcw, Sliders, Upload } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { formatShortDate, type MatchingConfig } from '../types';

// ==================== MATCHING LAB ====================

interface SimResultSide {
  config: MatchingConfig;
  incident_count: number;
  precision: number;
  recall: number;
  f1: number;
  false_merge_rate: number;
  missed_duplicate_rate: number;
  possible_incorrect_merges: number;
  possible_missed_duplicates: number;
  merged_complaints: number;
  separate_complaints: number;
  sample_clusters: Array<{
    clusterId: string;
    category: string;
    locality: string;
    street: string;
    complaintIds: string[];
    uniqueReporters: number;
    sampleTitle: string;
  }>;
}

export function MatchingLabTab({ onNotify }: { onNotify: (m: string, t?: 'success' | 'error') => void }) {
  const [activeConfig, setActiveConfig] = useState<MatchingConfig | null>(null);
  const [history, setHistory] = useState<MatchingConfig[]>([]);
  const [semantic, setSemantic] = useState(0.78);
  const [distance, setDistance] = useState(55);
  const [timeWindow, setTimeWindow] = useState(7);
  const [imageSim, setImageSim] = useState(0.85);
  const [minCluster, setMinCluster] = useState(1);
  const [sameCategory, setSameCategory] = useState(true);
  const [preventResolved, setPreventResolved] = useState(true);
  const [simResult, setSimResult] = useState<{ complaints_evaluated: number; current: SimResultSide; proposed: SimResultSide } | null>(null);
  const [running, setRunning] = useState(false);

  const loadConfig = async () => {
    const res = await apiFetch<{ active: MatchingConfig; history: MatchingConfig[] }>('/api/admin/matching-config');
    setActiveConfig(res.active);
    setHistory(res.history);
    setSemantic(res.active.semantic_threshold);
    setDistance(res.active.max_distance_meters);
    setTimeWindow(res.active.max_time_window_days);
    setImageSim(res.active.image_similarity_threshold);
    setMinCluster(res.active.min_cluster_size);
    setSameCategory(res.active.require_same_category);
    setPreventResolved(res.active.prevent_resolved_merge);
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  const runSimulation = async () => {
    setRunning(true);
    try {
      const res = await apiFetch<{ complaints_evaluated: number; current: SimResultSide; proposed: SimResultSide }>(
        '/api/admin/matching-lab/simulate',
        {
          method: 'POST',
          body: JSON.stringify({
            semantic_threshold: semantic,
            max_distance_meters: distance,
            max_time_window_days: timeWindow,
            image_similarity_threshold: imageSim,
            min_cluster_size: minCluster,
            require_same_category: sameCategory,
            prevent_resolved_merge: preventResolved,
          }),
        }
      );
      setSimResult(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Simulation failed', 'error');
    } finally {
      setRunning(false);
    }
  };

  const applyConfig = async () => {
    try {
      await apiFetch('/api/admin/matching-lab/apply', {
        method: 'POST',
        body: JSON.stringify({
          name: `Threshold sim (${semantic.toFixed(2)} / ${distance}m / ${timeWindow}d)`,
          semantic_threshold: semantic,
          max_distance_meters: distance,
          max_time_window_days: timeWindow,
          image_similarity_threshold: imageSim,
          min_cluster_size: minCluster,
          require_same_category: sameCategory,
          prevent_resolved_merge: preventResolved,
        }),
      });
      onNotify('Proposed thresholds applied as active configuration.', 'success');
      await loadConfig();
      await runSimulation();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Apply failed', 'error');
    }
  };

  const restoreConfig = async (id: number) => {
    try {
      await apiFetch(`/api/admin/matching-lab/restore/${id}`, { method: 'POST' });
      onNotify('Previous matching configuration restored.', 'success');
      await loadConfig();
      setSimResult(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Restore failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sliders Panel */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Sliders className="w-4 h-4 text-teal-700" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Hybrid Threshold Controls</h3>
              <p className="text-xs text-slate-500">Preview clustering without changing production incidents</p>
            </div>
          </div>

          {[
            { label: 'Semantic similarity threshold', val: semantic, set: setSemantic, min: 0.4, max: 0.96, step: 0.02, fmt: `${Math.round(semantic * 100)}%` },
            { label: 'Maximum GPS distance', val: distance, set: setDistance, min: 15, max: 300, step: 5, fmt: `${distance} m` },
            { label: 'Maximum time window', val: timeWindow, set: setTimeWindow, min: 1, max: 30, step: 1, fmt: `${timeWindow} days` },
            { label: 'Image similarity threshold', val: imageSim, set: setImageSim, min: 0.6, max: 1, step: 0.02, fmt: `${Math.round(imageSim * 100)}%` },
            { label: 'Minimum cluster size', val: minCluster, set: setMinCluster, min: 1, max: 6, step: 1, fmt: `${minCluster}` },
          ].map((ctl) => (
            <div key={ctl.label} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-slate-700">{ctl.label}</span>
                <span className="font-mono font-semibold text-teal-700 tabular-nums">{ctl.fmt}</span>
              </div>
              <input
                type="range"
                min={ctl.min}
                max={ctl.max}
                step={ctl.step}
                value={ctl.val}
                onChange={(e) => ctl.set(Number(e.target.value))}
                className="w-full accent-teal-600"
              />
            </div>
          ))}

          <div className="space-y-2 pt-2 border-t border-slate-100 text-xs text-slate-700">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={sameCategory} onChange={(e) => setSameCategory(e.target.checked)} />
              Require same category (prevents pothole + water leak merges)
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={preventResolved} onChange={(e) => setPreventResolved(e.target.checked)} />
              Prevent merging new reports into resolved incidents
            </label>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              disabled={running}
              onClick={runSimulation}
              className="flex-1 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer disabled:opacity-60"
            >
              {running ? 'Simulating...' : 'Run Simulation Preview'}
            </button>
            <button
              type="button"
              onClick={applyConfig}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer whitespace-nowrap"
            >
              Apply Config
            </button>
          </div>

          {activeConfig && (
            <div className="text-[11px] text-slate-500 pt-1">
              Active: <span className="font-medium text-slate-700">{activeConfig.name}</span>
            </div>
          )}
        </div>

        {/* Comparison Results */}
        <div className="lg:col-span-7 space-y-4">
          {!simResult ? (
            <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Ready to simulate hybrid clustering</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Adjust semantic similarity, GPS distance, or time window thresholds, then run a live preview across all 520+ database complaints.
              </p>
              <button
                type="button"
                onClick={runSimulation}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-lg cursor-pointer"
              >
                Run First Simulation
              </button>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-sm font-semibold text-slate-900">Side-by-Side Comparison</h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {simResult.complaints_evaluated} complaints evaluated
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-2 font-medium">Metric</th>
                      <th className="py-2 text-right font-medium">Current Active</th>
                      <th className="py-2 text-right font-medium">Proposed Preview</th>
                      <th className="py-2 text-right font-medium">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {[
                      { label: 'Incidents formed', a: simResult.current.incident_count, b: simResult.proposed.incident_count, suffix: '' },
                      { label: 'Merged complaints', a: simResult.current.merged_complaints, b: simResult.proposed.merged_complaints, suffix: '' },
                      { label: 'Separate complaints', a: simResult.current.separate_complaints, b: simResult.proposed.separate_complaints, suffix: '' },
                      { label: 'Possible incorrect merges', a: simResult.current.possible_incorrect_merges, b: simResult.proposed.possible_incorrect_merges, suffix: '' },
                      { label: 'Possible missed duplicates', a: simResult.current.possible_missed_duplicates, b: simResult.proposed.possible_missed_duplicates, suffix: '' },
                      { label: 'Precision', a: simResult.current.precision, b: simResult.proposed.precision, suffix: '%' },
                      { label: 'Recall', a: simResult.current.recall, b: simResult.proposed.recall, suffix: '%' },
                      { label: 'F1 Score', a: simResult.current.f1, b: simResult.proposed.f1, suffix: '%' },
                    ].map((row) => {
                      const diff = Number((row.b - row.a).toFixed(1));
                      return (
                        <tr key={row.label}>
                          <td className="py-2.5 text-slate-700 font-medium">{row.label}</td>
                          <td className="py-2.5 text-right text-slate-600">{row.a}{row.suffix}</td>
                          <td className="py-2.5 text-right font-semibold text-slate-900">{row.b}{row.suffix}</td>
                          <td className="py-2.5 text-right font-mono text-slate-500">
                            {diff > 0 ? `+${diff}${row.suffix}` : `${diff}${row.suffix}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700">Current Top Clusters</div>
                  {simResult.current.sample_clusters.slice(0, 4).map((cl) => (
                    <div key={cl.clusterId} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                      <div className="font-semibold text-slate-900 truncate">{cl.category} · {cl.locality}</div>
                      <div className="text-slate-500 tabular-nums">{cl.complaintIds.length} reports · {cl.uniqueReporters} unique</div>
                    </div>
                  ))}
                </div>
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-teal-700">Proposed Top Clusters</div>
                  {simResult.proposed.sample_clusters.slice(0, 4).map((cl) => (
                    <div key={cl.clusterId} className="p-2.5 rounded-lg bg-teal-50/50 border border-teal-200 text-xs">
                      <div className="font-semibold text-slate-900 truncate">{cl.category} · {cl.locality}</div>
                      <div className="text-slate-600 tabular-nums">{cl.complaintIds.length} reports · {cl.uniqueReporters} unique</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Saved Configuration History */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Configuration History & Rollback</h3>
            <div className="divide-y divide-slate-100">
              {history.map((cfg) => (
                <div key={cfg.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {cfg.name} {cfg.is_active ? '· Active' : ''}
                    </div>
                    <div className="text-slate-500 tabular-nums">
                      Semantic {Math.round(cfg.semantic_threshold * 100)}% · {cfg.max_distance_meters}m · {cfg.max_time_window_days}d · {formatShortDate(cfg.created_at)}
                    </div>
                  </div>
                  {!cfg.is_active && cfg.id && (
                    <button
                      type="button"
                      onClick={() => restoreConfig(cfg.id!)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restore
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==================== IMAGE VERIFICATION QUEUE ====================

interface ImageQueueItem {
  id: string;
  complaint_id: string;
  incident_id: string;
  image_url: string;
  matched_image_url?: string | null;
  matched_locality?: string | null;
  matched_street?: string | null;
  verification_status: string;
  suspicion_score: number;
  ai_detector_performed: number;
  ai_detector_summary: string;
  perceptual_similarity: number;
  phash: string;
  source_type: string;
  category: string;
  street: string;
  locality: string;
  original_text: string;
  reporter_name?: string;
  reasons: string[];
  admin_reviewed: number;
  admin_decision?: string | null;
}

export function ImageQueueTab({ onNotify }: { onNotify: (m: string, t?: 'success' | 'error') => void }) {
  const [filter, setFilter] = useState<'flagged' | 'high_suspicion' | 'not_performed' | 'reviewed' | 'all'>('flagged');
  const [items, setItems] = useState<ImageQueueItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<ImageQueueItem[]>(`/api/admin/image-queue?status=${filter}`);
      setItems(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [filter]);

  const review = async (id: string, decision: 'cleared' | 'flagged_confirmed' | 'request_reupload') => {
    try {
      await apiFetch(`/api/admin/image-queue/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, notes: `Admin review decision: ${decision}` }),
      });
      onNotify('Image verification decision logged.', 'success');
      void load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Review failed', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'flagged', label: 'Needs Review' },
              { id: 'high_suspicion', label: 'High Suspicion' },
              { id: 'not_performed', label: 'Check Not Run' },
              { id: 'reviewed', label: 'Reviewed' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                filter === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500">
          Human-in-the-loop review — no complaint is auto-rejected by an image detector
        </span>
      </div>

      {loading ? (
        <div className="h-48 bg-white rounded-xl border border-slate-200 animate-pulse" />
      ) : items.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
          No images match this filter.
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => (
            <div key={item.id} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-col lg:flex-row gap-5">
                <div className="flex gap-3 shrink-0">
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 mb-1">Submitted Image</div>
                    <img
                      src={item.image_url}
                      alt={item.complaint_id}
                      referrerPolicy="no-referrer"
                      className="w-40 h-28 object-cover rounded-lg border border-slate-200"
                    />
                  </div>
                  {item.matched_image_url && (
                    <div>
                      <div className="text-[11px] font-medium text-amber-700 mb-1">
                        Matched Prior ({Math.round(item.perceptual_similarity * 100)}%)
                      </div>
                      <img
                        src={item.matched_image_url}
                        alt="Matched prior image"
                        referrerPolicy="no-referrer"
                        className="w-40 h-28 object-cover rounded-lg border border-amber-300"
                      />
                    </div>
                  )}
                </div>

                <div className="flex-1 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-mono font-semibold text-slate-900">
                      {item.complaint_id} · {item.category} · {item.locality}
                    </div>
                    <div className={`font-semibold tabular-nums ${item.suspicion_score >= 65 ? 'text-red-700' : item.suspicion_score >= 30 ? 'text-amber-700' : 'text-slate-600'}`}>
                      {item.verification_status.replace(/_/g, ' ')} · Score {item.suspicion_score}/100
                    </div>
                  </div>
                  <div className="text-slate-700">{item.original_text}</div>
                  <div className="text-slate-500 font-mono">
                    dHash: {item.phash} · Source: {item.source_type} · AI Vision Detector: {item.ai_detector_performed ? 'Performed' : 'Not performed'}
                  </div>
                  <div className="text-slate-600 bg-slate-50 rounded p-2.5 border border-slate-100">
                    {item.ai_detector_summary}
                  </div>
                  <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                    {item.reasons.map((r, idx) => (
                      <li key={idx}>{r}</li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => review(item.id, 'cleared')}
                      className="px-3 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer"
                    >
                      Clear Flag
                    </button>
                    <button
                      type="button"
                      onClick={() => review(item.id, 'request_reupload')}
                      className="px-3 py-1.5 text-xs font-medium text-amber-800 border border-amber-200 bg-amber-50 hover:bg-amber-100 rounded-lg cursor-pointer"
                    >
                      Needs Fresh Photo
                    </button>
                    <button
                      type="button"
                      onClick={() => review(item.id, 'flagged_confirmed')}
                      className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded-lg cursor-pointer"
                    >
                      Confirm Reused/Suspicious
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ==================== EVALUATION LAB ====================

interface EvalPayload {
  dataset_size: number;
  non_english_complaints: number;
  text_only_baseline: {
    incident_count: number;
    precision: number;
    recall: number;
    f1: number;
    false_merge_rate: number;
    missed_duplicate_rate: number;
  };
  hybrid_engine: {
    incident_count: number;
    precision: number;
    recall: number;
    f1: number;
    false_merge_rate: number;
    missed_duplicate_rate: number;
  };
  multilingual_matching_accuracy: number;
  department_mapping_accuracy: number;
  image_reuse_flagged: number;
  exact_image_reuses_detected: number;
  reporter_accounting: {
    total_submissions: number;
    sum_unique_per_incident: number;
    repeated_submissions_isolated: number;
  };
  language_breakdown: Array<{ language: string; count: number }>;
}

export function EvaluationLabTab() {
  const [data, setData] = useState<EvalPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        setData(await apiFetch<EvalPayload>('/api/admin/evaluation'));
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  if (loading || !data) {
    return <div className="h-64 bg-white rounded-xl border border-slate-200 animate-pulse" />;
  }

  const comparison = [
    { metric: 'Precision', textOnly: data.text_only_baseline.precision, hybrid: data.hybrid_engine.precision },
    { metric: 'Recall', textOnly: data.text_only_baseline.recall, hybrid: data.hybrid_engine.recall },
    { metric: 'F1 Score', textOnly: data.text_only_baseline.f1, hybrid: data.hybrid_engine.f1 },
    { metric: 'False Merge Rate', textOnly: data.text_only_baseline.false_merge_rate, hybrid: data.hybrid_engine.false_merge_rate },
    { metric: 'Missed Dup Rate', textOnly: data.text_only_baseline.missed_duplicate_rate, hybrid: data.hybrid_engine.missed_duplicate_rate },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Ground-Truth Records', value: data.dataset_size },
          { label: 'Multilingual Matching', value: `${data.multilingual_matching_accuracy}%` },
          { label: 'Hybrid F1 Score', value: `${data.hybrid_engine.f1}%` },
          { label: 'Repeated Reports Isolated', value: data.reporter_accounting.repeated_submissions_isolated },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="text-xs text-slate-500">{kpi.label}</div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">{kpi.value}</div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="text-sm font-semibold text-slate-900 mb-1">
          Text-Only Baseline vs Hybrid Semantic + Geographic Engine
        </h3>
        <p className="text-xs text-slate-500 mb-4">
          Calculated live against ground_truth_incident_id labels stored in the database
        </p>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={comparison}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="metric" tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="textOnly" name="Text-Only Baseline (%)" fill="#64748b" radius={[4, 4, 0, 0]} />
              <Bar dataKey="hybrid" name="Hybrid Semantic + Geo (%)" fill="#0d9488" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Language Coverage</h3>
          <div className="divide-y divide-slate-100 text-xs tabular-nums">
            {data.language_breakdown.map((l) => (
              <div key={l.language} className="py-2 flex justify-between">
                <span className="text-slate-700">{l.language}</span>
                <span className="font-semibold text-slate-900">{l.count} complaints</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Unique Reporter & Reuse Verification</h3>
          <div className="divide-y divide-slate-100 text-xs tabular-nums">
            <div className="py-2 flex justify-between">
              <span className="text-slate-700">Total complaint submissions</span>
              <span className="font-semibold text-slate-900">{data.reporter_accounting.total_submissions}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-700">Unique reporters counted across incidents</span>
              <span className="font-semibold text-slate-900">{data.reporter_accounting.sum_unique_per_incident}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-700">Repeated submissions excluded from boost</span>
              <span className="font-semibold text-teal-700">{data.reporter_accounting.repeated_submissions_isolated}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-700">Flagged image records</span>
              <span className="font-semibold text-amber-700">{data.image_reuse_flagged}</span>
            </div>
            <div className="py-2 flex justify-between">
              <span className="text-slate-700">Exact / near-exact image reuses detected</span>
              <span className="font-semibold text-slate-900">{data.exact_image_reuses_detected}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==================== DATASET & HACKATHON DEMO ====================

const DEMO_STEPS = [
  { num: 1, title: 'Citizen submits a Telugu complaint with GPS', detail: 'Open Citizen Portal → Report Issue → click the Telugu preset (RTC Bus Stand pothole).' },
  { num: 2, title: 'AI translates, classifies & embeds it', detail: 'Original Telugu text is preserved alongside English translation, entities, and department recommendation.' },
  { num: 3, title: 'Second citizen submits the same issue in English/Hindi', detail: 'Use the Hindi or Mixed preset at the exact same Station Road coordinates.' },
  { num: 4, title: 'System groups both into one incident', detail: 'Hybrid engine combines multilingual similarity, Haversine distance (<55m), and time window.' },
  { num: 5, title: 'Different street complaint remains separate', detail: 'Try the "Different Street" preset (Parade Ground Metro) — kept distinct despite identical wording.' },
  { num: 6, title: 'Community confirmations update evidence separately', detail: 'Verify an incident in Nearby Issues; confirmation count rises separately from complaint count.' },
  { num: 7, title: 'Reused images flagged in verification queue', detail: 'Inspect 6 seeded reused images in Image Verification without auto-rejecting citizen reports.' },
  { num: 8, title: 'Admin tunes thresholds in Matching Lab', detail: 'Slide GPS distance or semantic threshold to preview false merges & missed duplicates side-by-side.' },
  { num: 9, title: 'Hotspot map & charts stay database-driven', detail: 'Click chart segments in Analytics to cross-filter the complaints table.' },
  { num: 10, title: 'Assign department, staff & target completion date', detail: 'Click any incident row to open the details drawer and dispatch a municipal team.' },
  { num: 11, title: 'Upload resolution evidence', detail: 'Attach repair photo and mark the incident Resolved with timestamped audit history.' },
  { num: 12, title: 'Citizen confirms whether issue is resolved', detail: 'If the citizen reports the issue persists, it flags the incident for review instead of auto-reopening.' },
];

export function DatasetAndDemoTab({
  onNotify,
  onOpenCitizenDemo,
}: {
  onNotify: (m: string, t?: 'success' | 'error') => void;
  onOpenCitizenDemo: () => void;
}) {
  const [sqlSchema, setSqlSchema] = useState('');
  const [csvText, setCsvText] = useState('');
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    fetch('/api/dataset/sql-schema')
      .then((r) => r.text())
      .then(setSqlSchema)
      .catch(() => {});
  }, []);

  const handleDownloadCsv = async () => {
    try {
      const res = await fetch('/api/dataset/export-csv', {
        headers: { Authorization: `Bearer ${getAuthToken() || ''}` },
      });
      if (!res.ok) throw new Error('Failed to export CSV');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'civicpulse_complaints_dataset.csv';
      a.click();
      URL.revokeObjectURL(url);
      onNotify('Exported complete CSV complaint dataset.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed', 'error');
    }
  };

  const handleImportCsv = async () => {
    setImporting(true);
    try {
      const res = await apiFetch<{ imported: number }>('/api/admin/dataset/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csv_text: csvText }),
      });
      setCsvText('');
      onNotify(`Imported ${res.imported} complaint rows into the database.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed', 'error');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* CSV Export / Import */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Export Synthetic Sample Database (520+ Rows)</h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Includes original text, English translation, language, street, locality, lat/lng, timestamp, image reference, ground-truth incident ID, expected duplicate status, and resolution status.
          </p>
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download CSV Dataset
          </button>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Import CSV Complaints</h3>
          <textarea
            rows={3}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'original_text,category,locality,street,latitude,longitude\n"Water pipe leaking near junction",Water leakage,Gajuwaka,NH-16 Gajuwaka Main Road,17.6989,83.2185'}
            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <button
            type="button"
            disabled={importing || !csvText.trim()}
            onClick={handleImportCsv}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'Importing...' : 'Import Into Database'}
          </button>
        </div>
      </div>

      {/* Guided Hackathon Demo */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Guided 12-Step Hackathon Demonstration</h3>
            <p className="text-xs text-slate-500">Clearly labeled synthetic demonstration workflow operating on the live database</p>
          </div>
          <button
            type="button"
            onClick={onOpenCitizenDemo}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer"
          >
            Start at Step 1 (Citizen Portal) →
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {DEMO_STEPS.map((s) => (
            <div key={s.num} className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <span>{s.num}. {s.title}</span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed pl-5">{s.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* PostgreSQL + PostGIS Reference DDL */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">PostgreSQL + PostGIS Reference Schema</h3>
            <p className="text-xs text-slate-500">Production migration DDL matching the live relational SQLite schema</p>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(sqlSchema);
              onNotify('SQL schema copied to clipboard.', 'success');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy SQL
          </button>
        </div>
        <pre className="p-4 rounded-lg bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-72 leading-relaxed">
          {sqlSchema}
        </pre>
      </div>
    </div>
  );
}
