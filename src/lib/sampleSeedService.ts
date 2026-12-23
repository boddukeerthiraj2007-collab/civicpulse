import {
  SAMPLE_SEED_BATCH_ID,
  generateSampleDataset500,
  type SampleComplaintRecord,
  type SampleGroundTruthRecord,
} from '../../shared/sampleDataset500';
import {
  DEFAULT_PRIORITY_CONFIG,
  calculatePriorityScore,
  evaluateDuplicateMatch,
  getDeptForCategory,
  type MatchCandidate,
} from './complaintScoring';
import { requireSupabase } from './supabase';

export interface EvaluatedIncidentOutput {
  incidentId: string;
  title: string;
  summary: string;
  category: string;
  issueType: string;
  street: string;
  locality: string;
  landmark: string;
  address: string;
  latitude: number;
  longitude: number;
  status: SampleComplaintRecord['status'];
  priorityScore: number;
  priorityLevel: 'Low' | 'Medium' | 'High' | 'Critical';
  priorityBreakdown: Record<string, unknown>;
  safetyFlag: boolean;
  isRecurring: boolean;
  assignedDeptCode: string;
  departmentName: string;
  totalComplaints: number;
  uniqueReporters: number;
  repeatedSubmissions: number;
  reportsLast24h: number;
  reportsLast7d: number;
  firstReportedAt: string;
  lastReportedAt: string;
  reporters: Map<string, { reportCount: number; firstAt: string; lastAt: string }>;
}

export interface EvaluatedReportOutput {
  report: SampleComplaintRecord;
  assignedIncidentId: string;
  duplicateStatus: 'separate_incident' | 'possible_duplicate' | 'likely_duplicate';
  matchConfidence: number;
  reviewStatus: 'auto' | 'needs_review' | 'confirmed';
  isRepeatedByReporter: boolean;
}

/**
 * Runs CivicPulse AI's REAL duplicate detection & priority scoring pipeline independently
 * over raw complaint records. NEVER inspects groundTruth, expectedIncidentId, or sampleGroup.
 */
export function runIndependentDetectionPipeline(
  complaints: SampleComplaintRecord[],
  referenceNowMs: number = Date.now()
): {
  incidents: EvaluatedIncidentOutput[];
  reports: EvaluatedReportOutput[];
} {
  const ordered = [...complaints].sort(
    (a, b) => new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime()
  );

  const incidentMap = new Map<string, EvaluatedIncidentOutput>();
  const incidentSeverities = new Map<string, number>();
  const candidates: MatchCandidate[] = [];
  const candidateById = new Map<string, MatchCandidate>();
  const reportsOut: EvaluatedReportOutput[] = [];

  for (const cmp of ordered) {
    const submittedMs = new Date(cmp.submittedAt).getTime();
    const match = evaluateDuplicateMatch(
      {
        category: cmp.category,
        description: cmp.description,
        street: cmp.street,
        locality: cmp.area,
        landmark: cmp.landmark,
        latitude: cmp.latitude,
        longitude: cmp.longitude,
        submittedAt: cmp.submittedAt,
      },
      candidates,
      submittedMs
    );

    if (match.matchedIncident && match.duplicateStatus === 'likely_duplicate') {
      const incId = match.matchedIncident.id;
      const inc = incidentMap.get(incId)!;
      const existingRep = inc.reporters.get(cmp.citizenId);
      const isRepeat = Boolean(existingRep);

      inc.totalComplaints += 1;
      if (isRepeat && existingRep) {
        inc.repeatedSubmissions += 1;
        existingRep.reportCount += 1;
        existingRep.lastAt = cmp.submittedAt;
      } else {
        inc.uniqueReporters += 1;
        inc.reporters.set(cmp.citizenId, {
          reportCount: 1,
          firstAt: cmp.submittedAt,
          lastAt: cmp.submittedAt,
        });
      }

      if (cmp.safetyFlag) inc.safetyFlag = true;
      incidentSeverities.set(incId, Math.max(incidentSeverities.get(incId) || 1, cmp.severity));
      inc.lastReportedAt = cmp.submittedAt;

      const cand = candidateById.get(incId);
      if (cand) cand.last_reported_at = cmp.submittedAt;

      reportsOut.push({
        report: cmp,
        assignedIncidentId: incId,
        duplicateStatus: 'likely_duplicate',
        matchConfidence: match.confidence,
        reviewStatus: 'auto',
        isRepeatedByReporter: isRepeat,
      });
    } else {
      const incId = `SMP-INC-${cmp.complaintId}`;
      const dept = getDeptForCategory(cmp.category);
      const reporters = new Map<string, { reportCount: number; firstAt: string; lastAt: string }>();
      reporters.set(cmp.citizenId, {
        reportCount: 1,
        firstAt: cmp.submittedAt,
        lastAt: cmp.submittedAt,
      });

      const address = [cmp.street, cmp.landmark, cmp.area, 'Visakhapatnam']
        .filter(Boolean)
        .join(', ')
        .slice(0, 320);

      const newInc: EvaluatedIncidentOutput = {
        incidentId: incId,
        title: cmp.title.slice(0, 200),
        summary: cmp.description.slice(0, 1000),
        category: cmp.category,
        issueType: cmp.issueType,
        street: cmp.street,
        locality: cmp.area,
        landmark: cmp.landmark,
        address,
        latitude: cmp.latitude,
        longitude: cmp.longitude,
        status: cmp.status,
        priorityScore: 0,
        priorityLevel: cmp.priority,
        priorityBreakdown: {},
        safetyFlag: cmp.safetyFlag,
        isRecurring: false,
        assignedDeptCode: dept.code,
        departmentName: dept.name,
        totalComplaints: 1,
        uniqueReporters: 1,
        repeatedSubmissions: 0,
        reportsLast24h: 0,
        reportsLast7d: 0,
        firstReportedAt: cmp.submittedAt,
        lastReportedAt: cmp.submittedAt,
        reporters,
      };
      incidentMap.set(incId, newInc);
      incidentSeverities.set(incId, cmp.severity);

      const cand: MatchCandidate = {
        id: incId,
        category: cmp.category,
        title: newInc.title,
        summary: newInc.summary,
        street: newInc.street,
        locality: newInc.locality,
        landmark: newInc.landmark,
        latitude: newInc.latitude,
        longitude: newInc.longitude,
        status: newInc.status,
        last_reported_at: cmp.submittedAt,
      };
      candidates.push(cand);
      candidateById.set(incId, cand);

      reportsOut.push({
        report: cmp,
        assignedIncidentId: incId,
        duplicateStatus: match.duplicateStatus === 'possible_duplicate' ? 'possible_duplicate' : 'separate_incident',
        matchConfidence: match.confidence,
        reviewStatus: match.reviewStatus,
        isRepeatedByReporter: false,
      });
    }
  }

  const reportsByIncident = new Map<string, EvaluatedReportOutput[]>();
  for (const r of reportsOut) {
    const list = reportsByIncident.get(r.assignedIncidentId) || [];
    list.push(r);
    reportsByIncident.set(r.assignedIncidentId, list);
  }

  for (const inc of incidentMap.values()) {
    const linked = reportsByIncident.get(inc.incidentId) || [];
    const last24h = linked.filter((r) => referenceNowMs - new Date(r.report.submittedAt).getTime() <= 24 * 3_600_000).length;
    const last7d = linked.filter((r) => referenceNowMs - new Date(r.report.submittedAt).getTime() <= 7 * 86_400_000).length;
    inc.reportsLast24h = last24h;
    inc.reportsLast7d = last7d;

    const scored = calculatePriorityScore(
      {
        uniqueReporters: inc.uniqueReporters,
        reportsLast24h: last24h,
        reportsLast7d: last7d,
        severity: incidentSeverities.get(inc.incidentId) || 3,
        safetyFlag: inc.safetyFlag,
        firstReportedAt: inc.firstReportedAt,
        status: inc.status,
        isRecurring: inc.isRecurring,
      },
      DEFAULT_PRIORITY_CONFIG
    );
    inc.priorityScore = scored.score;
    inc.priorityLevel = scored.level;
    inc.priorityBreakdown = scored.breakdown;
  }

  return {
    incidents: Array.from(incidentMap.values()),
    reports: reportsOut,
  };
}

export interface SeedWriteSummary {
  seedBatchId: string;
  incidentsWritten: number;
  reportersWritten: number;
  reportsWritten: number;
  groundTruthWritten: number;
  historyWritten: number;
  imagesUploaded: number;
  imagesUnavailable: number;
  failedOps: number;
  errors: string[];
}

async function upsertInChunks(
  table: string,
  rows: Array<Record<string, unknown>>,
  conflictTarget: string,
  label: string,
  onProgress?: (msg: string) => void
): Promise<{ written: number; failed: number; errors: string[] }> {
  const client = requireSupabase();
  const CHUNK_SIZE = 100;
  let written = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const slice = rows.slice(i, i + CHUNK_SIZE);
    const { error } = await client
      .from(table)
      .upsert(slice, { onConflict: conflictTarget });

    if (error) {
      failed += slice.length;
      errors.push(`${label} batch ${Math.floor(i / CHUNK_SIZE) + 1}: ${error.message}`);
    } else {
      written += slice.length;
      onProgress?.(`${label}: ${written} / ${rows.length}`);
    }
  }
  return { written, failed, errors };
}

export async function seedSampleDataset500ToSupabase(
  adminUid: string,
  adminName: string,
  onProgress?: (msg: string) => void
): Promise<SeedWriteSummary> {
  onProgress?.('Generating 500 realistic Visakhapatnam complaints...');
  const nowMs = Date.now();
  const dataset = generateSampleDataset500(nowMs);

  onProgress?.('Running independent duplicate detection pipeline...');
  const evaluated = runIndependentDetectionPipeline(dataset.complaints, nowMs);

  const incidentRows = evaluated.incidents.map((inc) => ({
    id: inc.incidentId,
    title: inc.title,
    summary: inc.summary,
    category: inc.category,
    issue_type: inc.issueType.slice(0, 100),
    latitude: inc.latitude,
    longitude: inc.longitude,
    address: inc.address,
    street: inc.street.slice(0, 160),
    locality: inc.locality.slice(0, 80),
    landmark: inc.landmark.slice(0, 160),
    complaint_count: inc.totalComplaints,
    unique_reporters: inc.uniqueReporters,
    repeated_submissions: inc.repeatedSubmissions,
    reports_last_24h: inc.reportsLast24h,
    reports_last_7d: inc.reportsLast7d,
    priority_score: inc.priorityScore,
    priority_level: inc.priorityLevel,
    priority_breakdown: inc.priorityBreakdown,
    safety_flag: inc.safetyFlag,
    is_recurring: inc.isRecurring,
    assigned_department_code: inc.assignedDeptCode,
    department_name: inc.departmentName,
    status: inc.status,
    image_url: null, // No fabricated external URLs
    is_sample_data: true,
    seed_batch_id: dataset.seedBatchId,
    first_reported_at: inc.firstReportedAt,
    last_reported_at: inc.lastReportedAt,
  }));

  const reporterRows: Array<Record<string, unknown>> = [];
  for (const inc of evaluated.incidents) {
    for (const [reporterId, stats] of inc.reporters.entries()) {
      reporterRows.push({
        incident_id: inc.incidentId,
        reporter_id: reporterId,
        report_count: stats.reportCount,
        first_reported_at: stats.firstAt,
        last_reported_at: stats.lastAt,
      });
    }
  }

  const complaintRows = evaluated.reports.map((er) => {
    const r = er.report;
    const address = [r.street, r.landmark, r.area, 'Visakhapatnam']
      .filter(Boolean)
      .join(', ')
      .slice(0, 320);
    return {
      id: r.complaintId,
      user_id: r.citizenId,
      citizen_name: r.citizenName.slice(0, 120),
      title: r.title.slice(0, 200),
      description: r.description.slice(0, 2000),
      translated_text: r.description.slice(0, 2000),
      language: 'en',
      preferred_language: 'en',
      input_mode: 'text',
      voice_confirmed: false,
      category: r.category.slice(0, 80),
      issue_type: r.issueType.slice(0, 100),
      latitude: r.latitude,
      longitude: r.longitude,
      address,
      area: r.area.slice(0, 80),
      street: r.street.slice(0, 160),
      landmark: r.landmark.slice(0, 160),
      image_url: null, // Sample dataset contains text records only; no local image files exist
      status: r.status,
      priority: r.priority,
      severity: r.severity,
      safety_flag: r.safetyFlag,
      duplicate_status: er.duplicateStatus,
      match_confidence: er.matchConfidence,
      is_repeated_by_reporter: er.isRepeatedByReporter,
      incident_id: er.assignedIncidentId,
      is_sample_data: true,
      seed_batch_id: dataset.seedBatchId,
      submitted_at: r.submittedAt,
    };
  });

  const gtRows = dataset.groundTruth.map((g: SampleGroundTruthRecord) => ({
    complaint_id: g.complaintId,
    expected_incident_id: g.expectedIncidentId,
    sample_group: g.sampleGroup,
    expected_duplicate_type: g.expectedDuplicateType,
    expected_unique_citizen_count: g.expectedUniqueCitizenCount,
    expected_total_reports_in_incident: g.expectedTotalReportsInIncident,
    seed_batch_id: g.seedBatchId,
  }));

  const historyRows = evaluated.incidents.map((inc) => ({
    id: `UPD-${inc.incidentId}`,
    complaint_id: null,
    incident_id: inc.incidentId,
    updated_by: adminUid,
    updated_by_name: (adminName || 'Administrator').slice(0, 120),
    previous_status: null,
    new_status: inc.status,
    remarks: `Initial sample dataset incident (${inc.totalComplaints} report(s), ${inc.uniqueReporters} unique citizen(s)).`,
    is_sample_data: true,
    seed_batch_id: dataset.seedBatchId,
  }));

  const incRes = await upsertInChunks('incidents', incidentRows, 'id', 'Writing master incidents', onProgress);
  const repRes = await upsertInChunks('incident_reporters', reporterRows, 'incident_id,reporter_id', 'Writing reporter trackers', onProgress);
  const cmpRes = await upsertInChunks('complaints', complaintRows, 'id', 'Writing 500 complaints', onProgress);
  const gtRes = await upsertInChunks('sample_ground_truth', gtRows, 'complaint_id', 'Writing ground-truth metadata', onProgress);
  const histRes = await upsertInChunks('complaint_updates', historyRows, 'id', 'Writing update history', onProgress);

  return {
    seedBatchId: dataset.seedBatchId,
    incidentsWritten: incRes.written,
    reportersWritten: repRes.written,
    reportsWritten: cmpRes.written,
    groundTruthWritten: gtRes.written,
    historyWritten: histRes.written,
    imagesUploaded: 0,
    imagesUnavailable: dataset.complaints.length,
    failedOps: incRes.failed + repRes.failed + cmpRes.failed + gtRes.failed + histRes.failed,
    errors: [...incRes.errors, ...repRes.errors, ...cmpRes.errors, ...gtRes.errors, ...histRes.errors],
  };
}

export interface SampleDatasetStats {
  seedBatchId: string;
  sampleReports: number;
  sampleIncidents: number;
  groundTruthDocs: number;
  realReports: number;
  realIncidents: number;
}

export async function getSampleDatasetStats(
  seedBatchId: string = SAMPLE_SEED_BATCH_ID
): Promise<SampleDatasetStats> {
  const client = requireSupabase();
  const [sampleCmp, realCmp, sampleInc, realInc, gtRes] = await Promise.all([
    client.from('complaints').select('id', { count: 'exact', head: true }).eq('is_sample_data', true).eq('seed_batch_id', seedBatchId),
    client.from('complaints').select('id', { count: 'exact', head: true }).eq('is_sample_data', false),
    client.from('incidents').select('id', { count: 'exact', head: true }).eq('is_sample_data', true).eq('seed_batch_id', seedBatchId),
    client.from('incidents').select('id', { count: 'exact', head: true }).eq('is_sample_data', false),
    client.from('sample_ground_truth').select('complaint_id', { count: 'exact', head: true }).eq('seed_batch_id', seedBatchId),
  ]);

  if (sampleCmp.error) throw new Error(sampleCmp.error.message);
  if (sampleInc.error) throw new Error(sampleInc.error.message);
  if (gtRes.error) throw new Error(gtRes.error.message);

  return {
    seedBatchId,
    sampleReports: sampleCmp.count ?? 0,
    sampleIncidents: sampleInc.count ?? 0,
    groundTruthDocs: gtRes.count ?? 0,
    realReports: realCmp.count ?? 0,
    realIncidents: realInc.count ?? 0,
  };
}

export interface ValidationMetricRow {
  label: string;
  expected: number;
  actual: number;
  pass: boolean;
}

export interface SampleValidationResult {
  seedBatchId: string;
  rows: ValidationMetricRow[];
  falseMerges: number;
  missedDuplicates: number;
  allPassed: boolean;
  notes: string[];
}

export async function validateSampleDatasetInSupabase(
  seedBatchId: string = SAMPLE_SEED_BATCH_ID
): Promise<SampleValidationResult> {
  const client = requireSupabase();
  const [repRes, incRes, gtRes] = await Promise.all([
    client.from('complaints').select('id, incident_id, user_id').eq('seed_batch_id', seedBatchId).limit(1000),
    client.from('incidents').select('id, complaint_count').eq('seed_batch_id', seedBatchId).limit(1000),
    client.from('sample_ground_truth').select('*').eq('seed_batch_id', seedBatchId).limit(1000),
  ]);

  if (repRes.error) throw new Error(repRes.error.message);
  if (incRes.error) throw new Error(incRes.error.message);
  if (gtRes.error) throw new Error(gtRes.error.message);

  const complaints = repRes.data || [];
  const incidents = incRes.data || [];
  const gtRows = gtRes.data || [];

  const gtByReport = new Map<string, { expected_incident_id: string; sample_group: 'A' | 'B' | 'C' | 'D' }>();
  for (const g of gtRows) {
    gtByReport.set(String(g.complaint_id), {
      expected_incident_id: String(g.expected_incident_id),
      sample_group: g.sample_group as 'A' | 'B' | 'C' | 'D',
    });
  }

  const groupReports: Record<'A' | 'B' | 'C' | 'D', number> = { A: 0, B: 0, C: 0, D: 0 };
  const groupCitizens: Record<'A' | 'B' | 'C', Set<string>> = {
    A: new Set(),
    B: new Set(),
    C: new Set(),
  };

  const actualToExpected = new Map<string, Set<string>>();
  const expectedToActual = new Map<string, Set<string>>();

  for (const r of complaints) {
    const cid = String(r.id);
    const actualIncId = String(r.incident_id);
    const userId = String(r.user_id);
    const gt = gtByReport.get(cid);
    if (!gt) continue;

    groupReports[gt.sample_group] += 1;
    if (gt.sample_group === 'A' || gt.sample_group === 'B' || gt.sample_group === 'C') {
      groupCitizens[gt.sample_group].add(userId);
    }

    if (!actualToExpected.has(actualIncId)) actualToExpected.set(actualIncId, new Set());
    actualToExpected.get(actualIncId)!.add(gt.expected_incident_id);

    if (!expectedToActual.has(gt.expected_incident_id)) expectedToActual.set(gt.expected_incident_id, new Set());
    expectedToActual.get(gt.expected_incident_id)!.add(actualIncId);
  }

  let falseMerges = 0;
  for (const expectedSet of actualToExpected.values()) {
    if (expectedSet.size > 1) falseMerges += expectedSet.size - 1;
  }

  let missedDuplicates = 0;
  for (const actualSet of expectedToActual.values()) {
    if (actualSet.size > 1) missedDuplicates += actualSet.size - 1;
  }

  const totalComplaints = complaints.length;
  const masterIncidents = incidents.length;
  const groupedIncidents = incidents.filter((inc) => Number(inc.complaint_count || 0) > 1);
  const reportsInGrouped = groupedIncidents.reduce((sum, inc) => sum + Number(inc.complaint_count || 0), 0);
  const additionalBeyondFirst = Math.max(0, totalComplaints - masterIncidents);

  const rows: ValidationMetricRow[] = [
    { label: 'Total complaint records', expected: 500, actual: totalComplaints, pass: totalComplaints === 500 },
    { label: 'Group A reports (MVP Colony pothole)', expected: 50, actual: groupReports.A, pass: groupReports.A === 50 },
    { label: 'Group B reports (Gajuwaka water leak)', expected: 95, actual: groupReports.B, pass: groupReports.B === 95 },
    { label: 'Group C reports (Beach Road garbage repeat)', expected: 40, actual: groupReports.C, pass: groupReports.C === 40 },
    { label: 'Independent complaints (Group D)', expected: 315, actual: groupReports.D, pass: groupReports.D === 315 },
    { label: 'Master incidents created', expected: 318, actual: masterIncidents, pass: masterIncidents === 318 },
    { label: 'Reports in grouped incidents (A+B+C)', expected: 185, actual: reportsInGrouped, pass: reportsInGrouped === 185 },
    { label: 'Additional reports beyond 1st per incident', expected: 182, actual: additionalBeyondFirst, pass: additionalBeyondFirst === 182 },
    { label: 'Unique citizens in Group A', expected: 50, actual: groupCitizens.A.size, pass: groupCitizens.A.size === 50 },
    { label: 'Unique citizens in Group B', expected: 95, actual: groupCitizens.B.size, pass: groupCitizens.B.size === 95 },
    { label: 'Unique citizens in Group C', expected: 1, actual: groupCitizens.C.size, pass: groupCitizens.C.size === 1 },
    { label: 'False merges (wrongly combined incidents)', expected: 0, actual: falseMerges, pass: falseMerges === 0 },
    { label: 'Missed duplicates (split expected incidents)', expected: 0, actual: missedDuplicates, pass: missedDuplicates === 0 },
  ];

  const allPassed = rows.every((r) => r.pass);
  const notes: string[] = [];
  if (totalComplaints === 0) {
    notes.push('No sample complaints found in Supabase yet. Run the SQL seed script or click "Seed 500 Sample Complaints".');
  } else if (allPassed) {
    notes.push('All 13 evaluation checks passed against live Supabase PostgreSQL records with zero false merges and zero missed duplicates.');
  } else {
    notes.push(`Found ${falseMerges} false merge(s) and ${missedDuplicates} missed duplicate(s). Review individual rows above.`);
  }

  return {
    seedBatchId,
    rows,
    falseMerges,
    missedDuplicates,
    allPassed,
    notes,
  };
}

export async function removeSampleDatasetFromSupabase(
  seedBatchId: string = SAMPLE_SEED_BATCH_ID,
  onProgress?: (msg: string) => void
): Promise<{
  reportsDeleted: number;
  incidentsDeleted: number;
  groundTruthDeleted: number;
  historyDeleted: number;
}> {
  const client = requireSupabase();
  onProgress?.('Removing sample ground-truth metadata...');
  const { error: gtErr, count: gtCount } = await client
    .from('sample_ground_truth')
    .delete({ count: 'exact' })
    .eq('seed_batch_id', seedBatchId);
  if (gtErr) throw new Error(`Failed to remove ground truth: ${gtErr.message}`);

  onProgress?.('Removing sample update history...');
  const { error: histErr, count: histCount } = await client
    .from('complaint_updates')
    .delete({ count: 'exact' })
    .eq('seed_batch_id', seedBatchId)
    .eq('is_sample_data', true);
  if (histErr) throw new Error(`Failed to remove update history: ${histErr.message}`);

  onProgress?.('Removing sample complaints...');
  const { error: cmpErr, count: cmpCount } = await client
    .from('complaints')
    .delete({ count: 'exact' })
    .eq('seed_batch_id', seedBatchId)
    .eq('is_sample_data', true);
  if (cmpErr) throw new Error(`Failed to remove complaints: ${cmpErr.message}`);

  onProgress?.('Removing sample incidents (cascade removes reporter trackers)...');
  const { error: incErr, count: incCount } = await client
    .from('incidents')
    .delete({ count: 'exact' })
    .eq('seed_batch_id', seedBatchId)
    .eq('is_sample_data', true);
  if (incErr) throw new Error(`Failed to remove incidents: ${incErr.message}`);

  return {
    reportsDeleted: cmpCount ?? 0,
    incidentsDeleted: incCount ?? 0,
    groundTruthDeleted: gtCount ?? 0,
    historyDeleted: histCount ?? 0,
  };
}
