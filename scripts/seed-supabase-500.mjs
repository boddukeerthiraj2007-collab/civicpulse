/**
 * CivicPulse AI — 500-Record Visakhapatnam Sample Dataset CLI for Supabase
 *
 * Usage:
 *   npx tsx scripts/seed-supabase-500.mjs --dry-run
 *   npx tsx scripts/seed-supabase-500.mjs --generate-sql
 *   npx tsx scripts/seed-supabase-500.mjs                (seeds live via SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)
 *   npx tsx scripts/seed-supabase-500.mjs --validate     (validates live rows in Supabase)
 *   npx tsx scripts/seed-supabase-500.mjs --remove       (removes ONLY seed_batch_id='vizag-500-v1' sample rows)
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { SAMPLE_SEED_BATCH_ID, generateSampleDataset500 } from '../shared/sampleDataset500.ts';
import { runIndependentDetectionPipeline } from '../src/lib/sampleSeedService.ts';

const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run');
const isGenerateSql = args.has('--generate-sql');
const isValidate = args.has('--validate');
const isRemove = args.has('--remove');

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const BUCKET_NAME = 'complaint-images';

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlBool(val) {
  return val ? 'true' : 'false';
}

function sqlJson(val) {
  return `${sqlStr(JSON.stringify(val ?? {}))}::jsonb`;
}

function discoverLocalSampleImages() {
  const dirs = [
    path.resolve(process.cwd(), 'public', 'sample-images'),
    path.resolve(process.cwd(), 'data', 'uploads'),
  ];
  const found = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (!fs.statSync(full).isFile()) continue;
      const ext = path.extname(entry).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext)) {
        found.push({ fileName: entry, fullPath: full, ext });
      }
    }
  }
  return found;
}

function evaluateLocally() {
  const nowMs = Date.now();
  const dataset = generateSampleDataset500(nowMs);
  const evaluated = runIndependentDetectionPipeline(dataset.complaints, nowMs);

  const gtByReport = new Map(dataset.groundTruth.map((g) => [g.complaintId, g]));
  const groupReports = { A: 0, B: 0, C: 0, D: 0 };
  const groupCitizens = { A: new Set(), B: new Set(), C: new Set() };
  const actualToExpected = new Map();
  const expectedToActual = new Map();

  for (const er of evaluated.reports) {
    const cid = er.report.complaintId;
    const gt = gtByReport.get(cid);
    if (!gt) continue;
    groupReports[gt.sampleGroup] += 1;
    if (gt.sampleGroup !== 'D') groupCitizens[gt.sampleGroup].add(er.report.citizenId);

    if (!actualToExpected.has(er.assignedIncidentId)) actualToExpected.set(er.assignedIncidentId, new Set());
    actualToExpected.get(er.assignedIncidentId).add(gt.expectedIncidentId);

    if (!expectedToActual.has(gt.expectedIncidentId)) expectedToActual.set(gt.expectedIncidentId, new Set());
    expectedToActual.get(gt.expectedIncidentId).add(er.assignedIncidentId);
  }

  let falseMerges = 0;
  for (const s of actualToExpected.values()) if (s.size > 1) falseMerges += s.size - 1;
  let missedDuplicates = 0;
  for (const s of expectedToActual.values()) if (s.size > 1) missedDuplicates += s.size - 1;

  const grouped = evaluated.incidents.filter((i) => i.totalComplaints > 1);
  const reportsInGrouped = grouped.reduce((sum, i) => sum + i.totalComplaints, 0);
  const additional = dataset.complaints.length - evaluated.incidents.length;

  const checks = [
    ['Total complaint records', 500, dataset.complaints.length],
    ['Group A reports', 50, groupReports.A],
    ['Group B reports', 95, groupReports.B],
    ['Group C reports', 40, groupReports.C],
    ['Group D independent', 315, groupReports.D],
    ['Master incidents created', 318, evaluated.incidents.length],
    ['Reports in grouped incidents (A+B+C)', 185, reportsInGrouped],
    ['Additional reports beyond 1st', 182, additional],
    ['Unique citizens Group A', 50, groupCitizens.A.size],
    ['Unique citizens Group B', 95, groupCitizens.B.size],
    ['Unique citizens Group C', 1, groupCitizens.C.size],
    ['False merges', 0, falseMerges],
    ['Missed duplicates', 0, missedDuplicates],
  ];

  const allPassed = checks.every(([, exp, act]) => exp === act);
  return { dataset, evaluated, checks, allPassed };
}

function generateSqlFile(dataset, evaluated, localImages) {
  const outPath = path.resolve(process.cwd(), 'supabase', 'seed_500_sample_complaints.sql');
  const lines = [];
  lines.push('-- ============================================================================');
  lines.push(`-- CivicPulse AI — 500 Sample Complaints Seed Script (${dataset.seedBatchId})`);
  lines.push('-- Generated deterministically via: npx tsx scripts/seed-supabase-500.mjs --generate-sql');
  lines.push('-- Distribution: A=50 (unique), B=95 (unique), C=40 (1 citizen), D=315 (independent)');
  lines.push('-- Expected: 318 master incidents, 185 grouped reports, 182 additional, 0 false merges');
  lines.push(`-- Local image files found: ${localImages.length} (image_url left NULL; no external URLs spoofed)`);
  lines.push('-- Safe & idempotent: uses ON CONFLICT upserts. Run AFTER supabase/schema.sql.');
  lines.push('-- ============================================================================');
  lines.push('begin;');
  lines.push('');

  lines.push('-- 1. Master Incidents (318 expected)');
  for (const inc of evaluated.incidents) {
    lines.push(
      `insert into public.incidents (id, title, summary, category, issue_type, latitude, longitude, address, street, locality, landmark, complaint_count, unique_reporters, repeated_submissions, reports_last_24h, reports_last_7d, priority_score, priority_level, priority_breakdown, safety_flag, is_recurring, assigned_department_code, department_name, status, image_url, is_sample_data, seed_batch_id, first_reported_at, last_reported_at) values (` +
        [
          sqlStr(inc.incidentId),
          sqlStr(inc.title),
          sqlStr(inc.summary),
          sqlStr(inc.category),
          sqlStr(inc.issueType.slice(0, 100)),
          inc.latitude,
          inc.longitude,
          sqlStr(inc.address),
          sqlStr(inc.street.slice(0, 160)),
          sqlStr(inc.locality.slice(0, 80)),
          sqlStr(inc.landmark.slice(0, 160)),
          inc.totalComplaints,
          inc.uniqueReporters,
          inc.repeatedSubmissions,
          inc.reportsLast24h,
          inc.reportsLast7d,
          inc.priorityScore,
          sqlStr(inc.priorityLevel),
          sqlJson(inc.priorityBreakdown),
          sqlBool(inc.safetyFlag),
          sqlBool(inc.isRecurring),
          sqlStr(inc.assignedDeptCode),
          sqlStr(inc.departmentName),
          sqlStr(inc.status),
          'NULL',
          'true',
          sqlStr(dataset.seedBatchId),
          sqlStr(inc.firstReportedAt),
          sqlStr(inc.lastReportedAt),
        ].join(', ') +
        `) on conflict (id) do update set complaint_count = excluded.complaint_count, unique_reporters = excluded.unique_reporters, repeated_submissions = excluded.repeated_submissions, priority_score = excluded.priority_score, priority_level = excluded.priority_level, updated_at = now();`
    );
  }
  lines.push('');

  lines.push('-- 2. Unique Reporter Trackers');
  for (const inc of evaluated.incidents) {
    for (const [reporterId, stats] of inc.reporters.entries()) {
      lines.push(
        `insert into public.incident_reporters (incident_id, reporter_id, report_count, first_reported_at, last_reported_at) values (` +
          [
            sqlStr(inc.incidentId),
            sqlStr(reporterId),
            stats.reportCount,
            sqlStr(stats.firstAt),
            sqlStr(stats.lastAt),
          ].join(', ') +
          `) on conflict (incident_id, reporter_id) do update set report_count = excluded.report_count, last_reported_at = excluded.last_reported_at;`
      );
    }
  }
  lines.push('');

  lines.push('-- 3. Complaints (500 records)');
  for (const er of evaluated.reports) {
    const r = er.report;
    const address = [r.street, r.landmark, r.area, 'Visakhapatnam']
      .filter(Boolean)
      .join(', ')
      .slice(0, 320);
    lines.push(
      `insert into public.complaints (id, user_id, citizen_name, title, description, translated_text, language, preferred_language, input_mode, voice_confirmed, category, issue_type, latitude, longitude, address, area, street, landmark, image_url, status, priority, severity, safety_flag, duplicate_status, match_confidence, is_repeated_by_reporter, incident_id, is_sample_data, seed_batch_id, submitted_at) values (` +
        [
          sqlStr(r.complaintId),
          sqlStr(r.citizenId),
          sqlStr(r.citizenName.slice(0, 120)),
          sqlStr(r.title.slice(0, 200)),
          sqlStr(r.description.slice(0, 2000)),
          sqlStr(r.description.slice(0, 2000)),
          sqlStr('en'),
          sqlStr('en'),
          sqlStr('text'),
          'false',
          sqlStr(r.category.slice(0, 80)),
          sqlStr(r.issueType.slice(0, 100)),
          r.latitude,
          r.longitude,
          sqlStr(address),
          sqlStr(r.area.slice(0, 80)),
          sqlStr(r.street.slice(0, 160)),
          sqlStr(r.landmark.slice(0, 160)),
          'NULL',
          sqlStr(r.status),
          sqlStr(r.priority),
          r.severity,
          sqlBool(r.safetyFlag),
          sqlStr(er.duplicateStatus),
          er.matchConfidence,
          sqlBool(er.isRepeatedByReporter),
          sqlStr(er.assignedIncidentId),
          'true',
          sqlStr(dataset.seedBatchId),
          sqlStr(r.submittedAt),
        ].join(', ') +
        `) on conflict (id) do update set incident_id = excluded.incident_id, duplicate_status = excluded.duplicate_status, match_confidence = excluded.match_confidence, updated_at = now();`
    );
  }
  lines.push('');

  lines.push('-- 4. Initial Complaint Updates / Status History (318 incident creation records)');
  for (const inc of evaluated.incidents) {
    lines.push(
      `insert into public.complaint_updates (id, complaint_id, incident_id, updated_by, updated_by_name, previous_status, new_status, remarks, is_sample_data, seed_batch_id) values (` +
        [
          sqlStr(`UPD-${inc.incidentId}`),
          'NULL',
          sqlStr(inc.incidentId),
          sqlStr('system-seed'),
          sqlStr('CivicPulse Seed'),
          'NULL',
          sqlStr(inc.status),
          sqlStr(`Initial sample dataset incident (${inc.totalComplaints} report(s), ${inc.uniqueReporters} unique citizen(s)).`),
          'true',
          sqlStr(dataset.seedBatchId),
        ].join(', ') +
        `) on conflict (id) do nothing;`
    );
  }
  lines.push('');

  lines.push('-- 5. Separate Admin-Only Ground Truth Metadata (NEVER queried by duplicate detection)');
  for (const g of dataset.groundTruth) {
    lines.push(
      `insert into public.sample_ground_truth (complaint_id, expected_incident_id, sample_group, expected_duplicate_type, expected_unique_citizen_count, expected_total_reports_in_incident, seed_batch_id) values (` +
        [
          sqlStr(g.complaintId),
          sqlStr(g.expectedIncidentId),
          sqlStr(g.sampleGroup),
          sqlStr(g.expectedDuplicateType),
          g.expectedUniqueCitizenCount,
          g.expectedTotalReportsInIncident,
          sqlStr(g.seedBatchId),
        ].join(', ') +
        `) on conflict (complaint_id) do update set expected_incident_id = excluded.expected_incident_id;`
    );
  }

  lines.push('');
  lines.push('commit;');
  lines.push('');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
  return outPath;
}

function createServiceClient() {
  const url = process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    console.error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.\n' +
        'Set them in your environment (never prefix SUPABASE_SERVICE_ROLE_KEY with VITE_), or run --generate-sql to paste into Supabase SQL Editor.'
    );
    process.exit(1);
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function main() {
  const localImages = discoverLocalSampleImages();

  if (isDryRun || isGenerateSql) {
    const { dataset, evaluated, checks, allPassed } = evaluateLocally();
    console.log(`\n=== CivicPulse AI 500-Record Dry Run (${dataset.seedBatchId}) ===`);
    for (const [label, exp, act] of checks) {
      const status = exp === act ? 'PASS' : 'FAIL';
      console.log(`[${status}] ${label}: expected=${exp}, actual=${act}`);
    }
    console.log(
      `\nLocal sample images discovered: ${localImages.length}` +
        (localImages.length === 0
          ? ' (all 500 sample records are text-only; image_url will be NULL — no external URLs spoofed).'
          : '')
    );

    if (isGenerateSql) {
      const outPath = generateSqlFile(dataset, evaluated, localImages);
      console.log(`\nGenerated idempotent SQL seed script: ${outPath}`);
    }
    process.exit(allPassed ? 0 : 1);
  }

  const supabase = createServiceClient();

  if (isRemove) {
    console.log(`Removing ONLY sample batch "${SAMPLE_SEED_BATCH_ID}" (is_sample_data=true)...`);
    await supabase.from('sample_ground_truth').delete().eq('seed_batch_id', SAMPLE_SEED_BATCH_ID);
    await supabase.from('complaint_updates').delete().eq('seed_batch_id', SAMPLE_SEED_BATCH_ID).eq('is_sample_data', true);
    const { count: cmpCount, error: cErr } = await supabase
      .from('complaints')
      .delete({ count: 'exact' })
      .eq('seed_batch_id', SAMPLE_SEED_BATCH_ID)
      .eq('is_sample_data', true);
    if (cErr) throw cErr;
    const { count: incCount, error: iErr } = await supabase
      .from('incidents')
      .delete({ count: 'exact' })
      .eq('seed_batch_id', SAMPLE_SEED_BATCH_ID)
      .eq('is_sample_data', true);
    if (iErr) throw iErr;
    console.log(`Removed ${cmpCount ?? 0} sample complaints and ${incCount ?? 0} sample incidents.`);
    return;
  }

  if (isValidate) {
    const [repRes, incRes, gtRes] = await Promise.all([
      supabase.from('complaints').select('id, incident_id, user_id').eq('seed_batch_id', SAMPLE_SEED_BATCH_ID).limit(1000),
      supabase.from('incidents').select('id, complaint_count').eq('seed_batch_id', SAMPLE_SEED_BATCH_ID).limit(1000),
      supabase.from('sample_ground_truth').select('*').eq('seed_batch_id', SAMPLE_SEED_BATCH_ID).limit(1000),
    ]);
    if (repRes.error) throw repRes.error;
    if (incRes.error) throw incRes.error;
    if (gtRes.error) throw gtRes.error;
    console.log(`Validated live Supabase batch ${SAMPLE_SEED_BATCH_ID}: complaints=${repRes.data.length}, incidents=${incRes.data.length}, groundTruth=${gtRes.data.length}`);
    return;
  }

  // Live seed mode
  const { dataset, evaluated, allPassed } = evaluateLocally();
  if (!allPassed) {
    console.error('Local dry-run failed; aborting live seed.');
    process.exit(1);
  }

  // Upload any actually available local sample images to Supabase Storage first
  let uploadedCount = 0;
  const uploadedPathsByIndex = new Map();
  for (let idx = 0; idx < localImages.length; idx += 1) {
    const img = localImages[idx];
    const mime =
      img.ext === '.png' ? 'image/png' : img.ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const objectPath = `sample-seed/${SAMPLE_SEED_BATCH_ID}/${img.fileName}`;
    const buffer = fs.readFileSync(img.fullPath);
    const { error } = await supabase.storage.from(BUCKET_NAME).upload(objectPath, buffer, {
      contentType: mime,
      upsert: true,
    });
    if (!error) {
      uploadedCount += 1;
      uploadedPathsByIndex.set(idx, objectPath);
    } else {
      console.warn(`Could not upload sample image ${img.fileName}: ${error.message}`);
    }
  }

  const upsertBatch = async (table, rows, onConflict) => {
    const CHUNK = 100;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error } = await supabase.from(table).upsert(rows.slice(i, i + CHUNK), { onConflict });
      if (error) throw new Error(`[${table}] ${error.message}`);
    }
  };

  await upsertBatch(
    'incidents',
    evaluated.incidents.map((inc) => ({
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
      image_url: null,
      is_sample_data: true,
      seed_batch_id: dataset.seedBatchId,
      first_reported_at: inc.firstReportedAt,
      last_reported_at: inc.lastReportedAt,
    })),
    'id'
  );

  const reporterRows = [];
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
  await upsertBatch('incident_reporters', reporterRows, 'incident_id,reporter_id');

  await upsertBatch(
    'complaints',
    evaluated.reports.map((er, i) => {
      const r = er.report;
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
        address: [r.street, r.landmark, r.area, 'Visakhapatnam'].filter(Boolean).join(', ').slice(0, 320),
        area: r.area.slice(0, 80),
        street: r.street.slice(0, 160),
        landmark: r.landmark.slice(0, 160),
        image_url: uploadedPathsByIndex.get(i) || null,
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
    }),
    'id'
  );

  await upsertBatch(
    'complaint_updates',
    evaluated.incidents.map((inc) => ({
      id: `UPD-${inc.incidentId}`,
      complaint_id: null,
      incident_id: inc.incidentId,
      updated_by: 'system-seed',
      updated_by_name: 'CivicPulse Seed',
      previous_status: null,
      new_status: inc.status,
      remarks: `Initial sample dataset incident (${inc.totalComplaints} report(s), ${inc.uniqueReporters} unique citizen(s)).`,
      is_sample_data: true,
      seed_batch_id: dataset.seedBatchId,
    })),
    'id'
  );

  await upsertBatch(
    'sample_ground_truth',
    dataset.groundTruth.map((g) => ({
      complaint_id: g.complaintId,
      expected_incident_id: g.expectedIncidentId,
      sample_group: g.sampleGroup,
      expected_duplicate_type: g.expectedDuplicateType,
      expected_unique_citizen_count: g.expectedUniqueCitizenCount,
      expected_total_reports_in_incident: g.expectedTotalReportsInIncident,
      seed_batch_id: g.seedBatchId,
    })),
    'complaint_id'
  );

  console.log(
    `Seeded ${evaluated.reports.length} complaints into ${evaluated.incidents.length} master incidents in Supabase.\n` +
      `Sample images uploaded to private bucket "${BUCKET_NAME}": ${uploadedCount}.\n` +
      `Sample records without local image files (image_url = NULL): ${evaluated.reports.length - uploadedCount}.`
  );
}

main().catch((err) => {
  console.error('Seed script failed:', err);
  process.exit(1);
});
