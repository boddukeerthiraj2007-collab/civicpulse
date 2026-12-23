import { buildLocalEmbedding, extractLocalKeywords } from './ai.ts';
import { hashPassword } from './auth.ts';
import { db, getActivePriorityConfig, logAudit } from './db.ts';
import { calculatePriorityScore } from './engine.ts';
import {
  GENERATED_SAMPLE_IMAGES,
  getCategoryDepartmentCode,
  type ComplaintCategory,
  type IncidentStatus,
} from './types.ts';
import { VIZAG_AREAS, type VizagArea } from '../shared/visakhapatnam.ts';

// Deterministic pseudo-random generator so the 520-record Visakhapatnam dataset is reproducible
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Weighted picker so core high-density hubs (Gajuwaka, MVP Colony, Madhurawada, etc.) naturally have more complaints
function pickWeightedArea(rng: () => number): VizagArea {
  const totalWeight = VIZAG_AREAS.reduce((acc, a) => acc + a.weight, 0);
  let r = rng() * totalWeight;
  for (const a of VIZAG_AREAS) {
    r -= a.weight;
    if (r <= 0) return a;
  }
  return VIZAG_AREAS[0];
}

interface MultilingualTemplate {
  category: ComplaintCategory;
  titlePrefix: string;
  imageUrl: string | null;
  phash: string | null;
  variants: Array<{
    lang: string;
    orig: (loc: string, st: string, lm: string) => string;
    en: (loc: string, st: string, lm: string) => string;
  }>;
}

const TEMPLATES: MultilingualTemplate[] = [
  {
    category: 'Roads and potholes',
    titlePrefix: 'Large pothole',
    imageUrl: GENERATED_SAMPLE_IMAGES.pothole,
    phash: 'f0e8c4c0a2b0d8f0',
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `There is a large deep pothole on ${st} near ${lm} causing danger to two-wheelers and buses.`,
        en: (_l, st, lm) => `There is a large deep pothole on ${st} near ${lm} causing danger to two-wheelers and buses.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర రోడ్డుపై పెద్ద లోతైన గుంత ఉంది. బైక్‌లు మరియు బస్సులకు చాలా ప్రమాదంగా ఉంది.`,
        en: (_l, st, lm) => `Large deep pothole on the road near ${lm} (${st}) posing danger to bikes and buses.`,
      },
      {
        lang: 'Hindi',
        orig: (_l, _st, lm) => `${lm} के पास सड़क पर बहुत बड़ा और गहरा गड्ढा है, दुर्घटना का खतरा है।`,
        en: (_l, st, lm) => `Very large deep pothole on the road near ${lm} (${st}), risk of accidents.`,
      },
      {
        lang: 'Mixed (Tenglish/Hinglish)',
        orig: (_l, _st, lm) => `${lm} daggara roadu meeda pedda pothole undi, daily accidents avthunnayi please repair.`,
        en: (_l, st, lm) => `Large pothole near ${lm} on ${st}, causing daily accidents, please repair.`,
      },
      {
        lang: 'English',
        orig: (_l, st, lm) => `Severe road damage and rainwater-filled crater near ${lm} on ${st}. Traffic slowing badly.`,
        en: (_l, st, lm) => `Severe road damage and rainwater-filled crater near ${lm} on ${st}. Traffic slowing badly.`,
      },
    ],
  },
  {
    category: 'Water leakage',
    titlePrefix: 'Water pipeline leakage',
    imageUrl: GENERATED_SAMPLE_IMAGES.water,
    phash: 'a4b89c2e1f0872c4',
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `GVMC drinking water pipeline leaking heavily on ${st} near ${lm} since morning.`,
        en: (_l, st, lm) => `GVMC drinking water pipeline leaking heavily on ${st} near ${lm} since morning.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర మంచినీటి పైప్‌లైన్ లీకేజీ వల్ల చాలా నీరు వృథా అవుతోంది.`,
        en: (_l, st, lm) => `Drinking water pipeline leaking near ${lm} (${st}) wasting large amounts of water.`,
      },
      {
        lang: 'Hindi',
        orig: (_l, _st, lm) => `${lm} के पास पीने के पानी की पाइप लाइन फट गई है, बहुत पानी बह रहा है।`,
        en: (_l, st, lm) => `Drinking water pipeline burst near ${lm} (${st}), heavy water flow on street.`,
      },
      {
        lang: 'Mixed (Tenglish/Hinglish)',
        orig: (_l, _st, lm) => `${lm} daggara water pipe leak undi, road mottam neellu pothunnayi morning nunchi.`,
        en: (_l, st, lm) => `Water pipe leaking near ${lm} (${st}), flooding the road since morning.`,
      },
    ],
  },
  {
    category: 'Drainage and sewage',
    titlePrefix: 'Blocked storm drain overflow',
    imageUrl: GENERATED_SAMPLE_IMAGES.drainage,
    phash: '3c7e5a1289b0e4a1',
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `Clogged drainage grate causing sewage overflow and waterlogging near ${lm} on ${st}.`,
        en: (_l, st, lm) => `Clogged drainage grate causing sewage overflow and waterlogging near ${lm} on ${st}.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర డ్రైనేజీ మ్యాన్‌హోల్ ఓవర్‌ఫ్లో అవుతోంది, రోడ్డుపై మురుగునీరు నిలిచిపోయింది.`,
        en: (_l, st, lm) => `Drainage manhole overflowing near ${lm} (${st}), stagnant sewage water on road.`,
      },
      {
        lang: 'Hindi',
        orig: (_l, _st, lm) => `${lm} के पास नाली जाम हो गई है और गंदा सीवेज पानी सड़क पर बह रहा है।`,
        en: (_l, st, lm) => `Blocked drain near ${lm} (${st}) with dirty sewage overflowing onto the road.`,
      },
      {
        lang: 'Mixed (Tenglish/Hinglish)',
        orig: (_l, _st, lm) => `${lm} paas naala block hai, drainage water road pe overflow ho raha hai bahut bad smell.`,
        en: (_l, st, lm) => `Drain blocked near ${lm} (${st}), sewage overflowing onto street with strong odor.`,
      },
    ],
  },
  {
    category: 'Garbage and sanitation',
    titlePrefix: 'Uncollected garbage dump',
    imageUrl: GENERATED_SAMPLE_IMAGES.garbage,
    phash: 'c8d244e691fa22b7',
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `Overflowing municipal garbage bin with uncollected waste bags near ${lm} on ${st}.`,
        en: (_l, st, lm) => `Overflowing municipal garbage bin with uncollected waste bags near ${lm} on ${st}.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర చెత్త డస్ట్‌బిన్ నిండి రోడ్డుపై చెత్త పేరుకుపోయింది, దుర్వాసన వస్తోంది.`,
        en: (_l, st, lm) => `Garbage dustbin overflowing near ${lm} (${st}), waste piling up with bad smell.`,
      },
      {
        lang: 'Hindi',
        orig: (_l, _st, lm) => `${lm} के पास कचरा डब्बा भर गया है और कई दिनों से कूड़ा नहीं उठाया गया।`,
        en: (_l, st, lm) => `Garbage bin full near ${lm} (${st}) and waste uncollected for several days.`,
      },
      {
        lang: 'Mixed (Tenglish/Hinglish)',
        orig: (_l, _st, lm) => `${lm} daggara chetha chala undi, sanitation team 4 days nunchi pickup cheyyaledu.`,
        en: (_l, st, lm) => `Heavy garbage pile near ${lm} (${st}), sanitation team has not collected for 4 days.`,
      },
    ],
  },
  {
    category: 'Streetlights',
    titlePrefix: 'Non-functional streetlight',
    imageUrl: GENERATED_SAMPLE_IMAGES.streetlight,
    phash: '1f2e4d8c9b0a6f5e',
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `Streetlight failure — LED pole is completely dark near ${lm} on ${st} making night travel unsafe.`,
        en: (_l, st, lm) => `Streetlight failure — LED pole is completely dark near ${lm} on ${st} making night travel unsafe.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర స్ట్రీట్ లైట్ పనిచేయడం లేదు, రాత్రిపూట చాలా చీకటిగా ఉంది.`,
        en: (_l, st, lm) => `Streetlight not working near ${lm} (${st}), completely dark at night.`,
      },
      {
        lang: 'Hindi',
        orig: (_l, _st, lm) => `${lm} के पास स्ट्रीट लाइट बंद पड़ी है और रात में पूरा रास्ता अंधेरा रहता है।`,
        en: (_l, st, lm) => `Streetlight out near ${lm} (${st}), entire stretch dark at night.`,
      },
      {
        lang: 'Mixed (Tenglish/Hinglish)',
        orig: (_l, _st, lm) => `${lm} daggara street light veluguthaledu, chala andhera ga undi evening tarvata.`,
        en: (_l, st, lm) => `Streetlight not glowing near ${lm} (${st}), very dark after evening.`,
      },
    ],
  },
  {
    category: 'Electricity',
    titlePrefix: 'Hanging electrical wire hazard',
    imageUrl: null,
    phash: null,
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `Exposed live electricity wire sparking near transformer pole at ${lm} on ${st}. Urgent safety risk.`,
        en: (_l, st, lm) => `Exposed live electricity wire sparking near transformer pole at ${lm} on ${st}. Urgent safety risk.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర కరెంట్ వైర్ కిందకు వేలాడుతూ స్పార్క్స్ వస్తున్నాయి, వెంటనే సరిచేయండి.`,
        en: (_l, st, lm) => `Low-hanging live electricity wire sparking near ${lm} (${st}), needs urgent repair.`,
      },
      {
        lang: 'Hindi',
        orig: (_l, _st, lm) => `${lm} के पास बिजली का तार लटक रहा है और चिंगारी निकल रही है, बहुत खतरनाक है।`,
        en: (_l, st, lm) => `Electricity wire hanging low and sparking near ${lm} (${st}), extremely hazardous.`,
      },
    ],
  },
  {
    category: 'Public infrastructure',
    titlePrefix: 'Damaged footpath railing',
    imageUrl: null,
    phash: null,
    variants: [
      {
        lang: 'English',
        orig: (_l, st, lm) => `Damaged public infrastructure: broken footpath slabs and bent railing near ${lm} on ${st}.`,
        en: (_l, st, lm) => `Damaged public infrastructure: broken footpath slabs and bent railing near ${lm} on ${st}.`,
      },
      {
        lang: 'Telugu',
        orig: (_l, _st, lm) => `${lm} దగ్గర ఫుట్‌పాత్ స్లాబ్‌లు విరిగి నడవడానికి ఇబ్బందిగా ఉంది.`,
        en: (_l, st, lm) => `Broken footpath slabs near ${lm} (${st}) making pedestrian walking difficult.`,
      },
    ],
  },
];

function jitterPhash(base: string, rng: () => number, hammingFlips = 1): string {
  const chars = base.split('');
  for (let i = 0; i < hammingFlips; i++) {
    const idx = Math.floor(rng() * chars.length);
    const val = parseInt(chars[idx], 16) ^ (1 << Math.floor(rng() * 4));
    chars[idx] = val.toString(16);
  }
  return chars.join('');
}

export function recomputeIncidentMetrics(incidentId: string): void {
  const incident = db.prepare('SELECT * FROM incidents WHERE id = ?').get(incidentId) as Record<string, unknown> | undefined;
  if (!incident) return;

  const nowMs = Date.now();
  const iso24h = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
  const iso7d = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

  const stats = db
    .prepare(`
      SELECT
        COUNT(*) as total_complaints,
        COUNT(DISTINCT reporter_id) as unique_reporters,
        SUM(CASE WHEN submitted_at >= ? THEN 1 ELSE 0 END) as reports_24h,
        SUM(CASE WHEN submitted_at >= ? THEN 1 ELSE 0 END) as reports_7d,
        MAX(severity_estimate) as max_severity,
        MAX(public_safety_impact) as max_safety,
        MAX(critical_infrastructure) as any_critical,
        MAX(CASE WHEN image_url IS NOT NULL THEN 1 ELSE 0 END) as has_image,
        MAX(CASE WHEN image_verification_status IN ('needs_review', 'high_suspicion') THEN 1 ELSE 0 END) as has_suspicious,
        MIN(submitted_at) as first_at,
        MAX(submitted_at) as last_at
      FROM complaints
      WHERE incident_id = ?
    `)
    .get(iso24h, iso7d, incidentId) as Record<string, number | string | null>;

  const verStats = db
    .prepare(`
      SELECT
        SUM(CASE WHEN verification_type = 'confirm_exists' THEN 1 ELSE 0 END) as confirm_exists,
        SUM(CASE WHEN verification_type = 'appears_resolved' THEN 1 ELSE 0 END) as appears_resolved,
        SUM(CASE WHEN verification_type = 'location_mismatch' THEN 1 ELSE 0 END) as location_mismatch,
        AVG(severity_rating) as avg_sev
      FROM community_verifications
      WHERE incident_id = ?
    `)
    .get(incidentId) as Record<string, number | null>;

  // Detect recurrence: either status is Reopened, has reopen_reason, or a resolved same-category incident existed within ~0.001 deg (~100m)
  const priorResolved = db
    .prepare(`
      SELECT COUNT(*) as c FROM incidents
      WHERE id != ?
        AND category = ?
        AND status IN ('Resolved', 'Closed')
        AND resolved_at IS NOT NULL
        AND abs(latitude - ?) < 0.001
        AND abs(longitude - ?) < 0.001
    `)
    .get(incidentId, String(incident.category), Number(incident.latitude), Number(incident.longitude)) as { c: number };

  const isRecurring =
    incident.status === 'Reopened' ||
    Boolean(incident.reopen_reason) ||
    priorResolved.c > 0;

  const totalComplaints = Number(stats.total_complaints || 0);
  const uniqueReporters = Number(stats.unique_reporters || 0);
  const reports24h = Number(stats.reports_24h || 0);
  const reports7d = Number(stats.reports_7d || 0);
  const repeated = Math.max(0, totalComplaints - uniqueReporters);
  const confirmations = Number(verStats.confirm_exists || 0);
  const resolvedVotes = Number(verStats.appears_resolved || 0);
  const mismatchVotes = Number(verStats.location_mismatch || 0);
  const avgCommSev = verStats.avg_sev !== null ? Number(Number(verStats.avg_sev).toFixed(2)) : null;

  const firstAt = String(stats.first_at || incident.first_reported_at);
  const lastAt = String(stats.last_at || incident.last_reported_at);
  const ageDays = Math.max(0, (nowMs - new Date(firstAt).getTime()) / (1000 * 60 * 60 * 24));
  const isResolved = incident.status === 'Resolved' || incident.status === 'Closed' || incident.status === 'Rejected';

  const priorityConfig = getActivePriorityConfig();
  const breakdown = calculatePriorityScore({
    maxSeverity: Number(stats.max_severity || 3),
    uniqueReporters,
    repeatedSubmissions: repeated,
    communityConfirmations: confirmations,
    avgCommunitySeverity: avgCommSev,
    ageDays: isResolved ? 0 : ageDays,
    publicSafetyImpact: Number(stats.max_safety || 2),
    criticalInfrastructure: Boolean(stats.any_critical),
    hasEvidenceImage: Boolean(stats.has_image),
    hasSuspiciousFlags: Boolean(stats.has_suspicious),
    reportsLast24h: reports24h,
    reportsLast7d: reports7d,
    isRecurring,
    isUnresolved: !isResolved,
    safetyHazardText: `${incident.title || ''} ${incident.summary || ''}`,
    category: String(incident.category || ''),
    config: priorityConfig,
  });

  // Respect explicit admin override on priority score if override reason was set
  const hasOverride = Boolean(incident.priority_override_reason);
  const finalScore = hasOverride ? Number(incident.priority_score) : breakdown.total;
  const finalLevel = hasOverride ? String(incident.priority_level) : breakdown.level;

  db.prepare(`
    UPDATE incidents
    SET
      total_complaints = ?,
      unique_reporters = ?,
      repeated_submissions = ?,
      reports_last_24h = ?,
      reports_last_7d = ?,
      is_recurring = ?,
      safety_flag = ?,
      community_confirmations = ?,
      community_resolved_votes = ?,
      location_mismatch_votes = ?,
      avg_community_severity = ?,
      has_suspicious_reports = ?,
      flagged_for_review = CASE WHEN ? >= 2 OR ? = 1 OR ? = 1 THEN 1 ELSE flagged_for_review END,
      first_reported_at = ?,
      last_reported_at = ?,
      priority_score = ?,
      priority_level = ?,
      priority_breakdown_json = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    totalComplaints,
    uniqueReporters,
    repeated,
    reports24h,
    reports7d,
    isRecurring ? 1 : 0,
    breakdown.safety_flag ? 1 : 0,
    confirmations,
    resolvedVotes,
    mismatchVotes,
    avgCommSev,
    Boolean(stats.has_suspicious) ? 1 : 0,
    resolvedVotes,
    Boolean(stats.has_suspicious) ? 1 : 0,
    breakdown.safety_flag ? 1 : 0,
    firstAt,
    lastAt,
    finalScore,
    finalLevel,
    JSON.stringify(breakdown),
    new Date().toISOString(),
    incidentId
  );
}

export function seedDatabaseIfEmpty(): void {
  const count = (db.prepare('SELECT COUNT(*) as count FROM complaints').get() as { count: number }).count;
  const hasOldHyderabad = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM complaints WHERE is_synthetic = 1 AND locality IN ('Madhapur','Kukatpally','Secunderabad','Banjara Hills','Dilsukhnagar','Gachibowli','Ameerpet','Begumpet','Jubilee Hills','LB Nagar')"
      )
      .get() as { c: number }
  ).c;

  if (count >= 100 && hasOldHyderabad === 0) return;

  if (hasOldHyderabad > 0) {
    console.log('[CivicPulse Seed] Migrating synthetic Hyderabad records to Visakhapatnam, AP...');
    db.transaction(() => {
      db.prepare('DELETE FROM notifications WHERE incident_id IN (SELECT id FROM incidents WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM incident_progress_updates WHERE incident_id IN (SELECT id FROM incidents WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM duplicate_match_results WHERE complaint_id IN (SELECT id FROM complaints WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM image_analysis_results WHERE complaint_id IN (SELECT id FROM complaints WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM complaint_images WHERE complaint_id IN (SELECT id FROM complaints WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM community_verifications WHERE incident_id IN (SELECT id FROM incidents WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM incident_status_history WHERE incident_id IN (SELECT id FROM incidents WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM assignments WHERE incident_id IN (SELECT id FROM incidents WHERE is_synthetic = 1)').run();
      db.prepare('DELETE FROM complaints WHERE is_synthetic = 1').run();
      db.prepare('DELETE FROM incidents WHERE is_synthetic = 1').run();
      // Update demo citizen & admin localities to Visakhapatnam
      db.prepare("UPDATE users SET locality = 'Gajuwaka' WHERE id = 'USR-DEMO-CITIZEN'").run();
      db.prepare("UPDATE users SET locality = 'MVP Colony' WHERE id = 'USR-DEMO-ADMIN'").run();
    })();
  }

  console.log('[CivicPulse Seed] Seeding 520-record synthetic Visakhapatnam multilingual civic complaint database...');
  const rng = createRng(20261223);
  const nowMs = Date.now();
  const daysAgoIso = (days: number, jitterHours = 0) =>
    new Date(nowMs - days * 86400_000 + jitterHours * 3600_000).toISOString();

  const tx = db.transaction(() => {
    const insertUser = db.prepare(`
      INSERT OR IGNORE INTO users (id, name, email, phone, locality, password_hash, role, is_demo, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const citizenHash = hashPassword('DemoCitizen#2026');
    const adminHash = hashPassword('CivicAdmin#2026');

    insertUser.run(
      'USR-DEMO-CITIZEN',
      'Ananya Reddy (Demo Citizen)',
      'citizen@demo.civicpulse.local',
      '+91 90000 00101',
      'Gajuwaka',
      citizenHash,
      'citizen',
      1,
      daysAgoIso(90)
    );

    insertUser.run(
      'USR-DEMO-ADMIN',
      'Arjun Rao (Demo Municipal Admin)',
      'admin@demo.civicpulse.local',
      '+91 90000 00999',
      'MVP Colony',
      adminHash,
      'admin',
      1,
      daysAgoIso(120)
    );

    const firstNames = ['Karthik', 'Divya', 'Sai', 'Priya', 'Ramesh', 'Sneha', 'Naveen', 'Swathi', 'Harish', 'Bhavana', 'Vikram', 'Lakshmi', 'Mahesh', 'Padma', 'Deepak', 'Kavya'];
    const lastNames = ['Reddy', 'Rao', 'Naidu', 'Sharma', 'Goud', 'Yadav', 'Varma', 'Kulkarni', 'Begum', 'Patel', 'Choudhary', 'Iyer'];

    const citizenIds: string[] = ['USR-DEMO-CITIZEN'];
    for (let i = 1; i <= 58; i++) {
      const uid = `USR-CIT-${String(i).padStart(3, '0')}`;
      const loc = VIZAG_AREAS[i % VIZAG_AREAS.length].name;
      const name = `${firstNames[i % firstNames.length]} ${lastNames[(i * 3) % lastNames.length]}`;
      insertUser.run(
        uid,
        name,
        `citizen${i}@synthetic.civicpulse.local`,
        `+91 98480 ${String(10000 + i).slice(-5)}`,
        loc,
        citizenHash,
        'citizen',
        1,
        daysAgoIso(30 + (i % 60))
      );
      db.prepare('UPDATE users SET locality = ? WHERE id = ?').run(loc, uid);
      citizenIds.push(uid);
    }

    const insertIncident = db.prepare(`
      INSERT INTO incidents (
        id, title, summary, category, street, locality, landmark, latitude, longitude,
        status, priority_score, priority_level, priority_breakdown_json,
        recommended_department_code, department_reason, assigned_department_code, assigned_staff,
        target_date, resolution_evidence_url, resolution_notes,
        first_reported_at, last_reported_at, resolved_at, is_synthetic, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 25, 'Medium', '{}', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const insertComplaint = db.prepare(`
      INSERT INTO complaints (
        id, incident_id, reporter_id, category, title, original_text, language, translated_text,
        keywords_json, entities_json, street, locality, landmark, address, latitude, longitude,
        gps_accuracy_meters, location_manually_adjusted, severity_estimate, public_safety_impact,
        critical_infrastructure, embedding_json, processing_source, processing_status,
        duplicate_status, image_url, image_phash, image_verification_status,
        is_repeated_by_reporter, ground_truth_incident_id, expected_duplicate_status,
        is_synthetic, submitted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local_fallback', 'processed', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const insertImage = db.prepare(`
      INSERT INTO complaint_images (id, complaint_id, image_url, source_type, mime_type, sha256, phash, exif_timestamp, exif_lat, exif_lng, created_at)
      VALUES (?, ?, ?, ?, 'image/jpeg', ?, ?, ?, ?, ?, ?)
    `);

    const insertImgAnalysis = db.prepare(`
      INSERT INTO image_analysis_results (
        id, complaint_image_id, complaint_id, verification_status, suspicion_score,
        ai_detector_performed, ai_detector_summary, duplicate_image_match_id, perceptual_similarity,
        reasons_json, admin_reviewed, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, ?)
    `);

    const insertMatch = db.prepare(`
      INSERT INTO duplicate_match_results (
        id, complaint_id, matched_incident_id, decision, combined_score, semantic_score,
        distance_meters, time_diff_hours, image_similarity, category_match, reasons_json, config_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const insertVer = db.prepare(`
      INSERT OR IGNORE INTO community_verifications (id, incident_id, user_id, verification_type, severity_rating, comment, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertHistory = db.prepare(`
      INSERT INTO incident_status_history (id, incident_id, from_status, to_status, changed_by, changed_by_role, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertAssign = db.prepare(`
      INSERT INTO assignments (id, incident_id, department_code, staff_member, target_date, assigned_by, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const staffByDept: Record<string, string[]> = {
      ROADS: ['S. Venkateswara Rao', 'T. Mahesh Kumar', 'G. Ramesh'],
      WATER: ['P. Anitha Reddy', 'B. Naveen'],
      DRAINAGE: ['M. Srinivasulu', 'J. Prasad'],
      SANITATION: ['K. Kavitha Devi', 'N. Suma'],
      ELECTRICAL: ['R. Rajeshwar Goud', 'D. Suresh'],
      INFRA: ['V. Lakshmi Narayana', 'H. Kiran'],
    };

    const incidentIds: string[] = [];
    let complaintSeq = 1;
    let incidentSeq = 1;

    const addComplaintRow = (opts: {
      incId: string;
      gtId: string;
      reporterId: string;
      tpl: MultilingualTemplate;
      variantIdx: number;
      locName: string;
      street: string;
      landmark: string;
      lat: number;
      lng: number;
      submittedAt: string;
      dupStatus: 'likely_duplicate' | 'possible_duplicate' | 'separate_incident';
      expectedDup: string;
      sev: number;
      safety: number;
      critical: boolean;
      isRepeat?: boolean;
      imageUrl?: string | null;
      phash?: string | null;
      imgStatus?: 'no_suspicious_signals' | 'needs_review' | 'high_suspicion' | 'not_performed';
      imgSuspicion?: number;
      imgReasons?: string[];
      reuseMatchImgId?: string | null;
      reuseSim?: number;
      matchScore?: number;
      matchSemantic?: number;
      matchDist?: number;
      matchReasons?: string[];
    }) => {
      const cid = `CMP-${String(complaintSeq++).padStart(4, '0')}`;
      const variant = opts.tpl.variants[opts.variantIdx % opts.tpl.variants.length];
      const origText = variant.orig(opts.locName, opts.street, opts.landmark);
      const enText = variant.en(opts.locName, opts.street, opts.landmark);
      const emb = buildLocalEmbedding(enText, opts.tpl.category);
      const keywords = extractLocalKeywords(enText);
      const imgStatus = opts.imageUrl ? opts.imgStatus || 'no_suspicious_signals' : 'not_performed';
      const title = `${opts.tpl.titlePrefix} — ${opts.landmark}`;

      insertComplaint.run(
        cid,
        opts.incId,
        opts.reporterId,
        opts.tpl.category,
        title,
        origText,
        variant.lang,
        enText,
        JSON.stringify(keywords),
        JSON.stringify({ street: opts.street, landmark: opts.landmark, issue_type: opts.tpl.category }),
        opts.street,
        opts.locName,
        opts.landmark,
        `${opts.street}, near ${opts.landmark}, ${opts.locName}, Visakhapatnam`,
        Number(opts.lat.toFixed(6)),
        Number(opts.lng.toFixed(6)),
        Number((4 + rng() * 14).toFixed(1)),
        rng() > 0.78 ? 1 : 0,
        opts.sev,
        opts.safety,
        opts.critical ? 1 : 0,
        JSON.stringify(emb),
        opts.dupStatus,
        opts.imageUrl ?? null,
        opts.phash ?? null,
        imgStatus,
        opts.isRepeat ? 1 : 0,
        opts.gtId,
        opts.expectedDup,
        opts.submittedAt,
        opts.submittedAt
      );

      if (opts.imageUrl) {
        const imgId = `IMG-${cid}`;
        insertImage.run(
          imgId,
          cid,
          opts.imageUrl,
          rng() > 0.35 ? 'camera_capture' : 'upload',
          `sha256-${cid.toLowerCase()}-${opts.phash ?? 'none'}`,
          opts.phash ?? null,
          opts.submittedAt,
          Number(opts.lat.toFixed(6)),
          Number(opts.lng.toFixed(6)),
          opts.submittedAt
        );
        insertImgAnalysis.run(
          `IAR-${cid}`,
          imgId,
          cid,
          imgStatus,
          opts.imgSuspicion ?? 8,
          'External AI-generation vision detector not run during synthetic seeding; perceptual reuse & metadata consistency checks executed.',
          opts.reuseMatchImgId ?? null,
          opts.reuseSim ?? 0,
          JSON.stringify(
            opts.imgReasons ?? ['Image category aligns with complaint record.', 'No duplicate image reuse detected in local hash index.']
          ),
          opts.submittedAt
        );
      }

      insertMatch.run(
        `MAT-${cid}`,
        cid,
        opts.incId,
        opts.dupStatus,
        opts.matchScore ?? (opts.dupStatus === 'likely_duplicate' ? 0.88 : opts.dupStatus === 'possible_duplicate' ? 0.64 : 0.22),
        opts.matchSemantic ?? (opts.dupStatus === 'likely_duplicate' ? 0.91 : opts.dupStatus === 'possible_duplicate' ? 0.72 : 0.31),
        opts.matchDist ?? (opts.dupStatus === 'likely_duplicate' ? 14 : 420),
        opts.dupStatus === 'likely_duplicate' ? 18 : 0,
        opts.reuseSim ?? (opts.dupStatus === 'likely_duplicate' && opts.imageUrl ? 0.94 : 0),
        1,
        JSON.stringify(
          opts.matchReasons ??
            (opts.dupStatus === 'likely_duplicate'
              ? [`Same category: ${opts.tpl.category}`, 'Close GPS proximity (<25m)', 'High multilingual semantic similarity']
              : ['Seeded as separate physical incident'])
        ),
        opts.submittedAt
      );

      return cid;
    };

    const createIncident = (opts: {
      tpl: MultilingualTemplate;
      loc: VizagArea;
      street: string;
      landmark: string;
      lat: number;
      lng: number;
      status: IncidentStatus;
      firstDaysAgo: number;
      resolvedDaysAgo?: number;
      customTitle?: string;
      customSummary?: string;
    }) => {
      const id = `INC-${String(incidentSeq++).padStart(4, '0')}`;
      const dept = getCategoryDepartmentCode(opts.tpl.category);
      const staffList = staffByDept[dept] || ['Field Team'];
      const staff = ['Assigned', 'In Progress', 'Resolved', 'Closed'].includes(opts.status)
        ? staffList[incidentSeq % staffList.length]
        : null;
      const firstAt = daysAgoIso(opts.firstDaysAgo);
      const resolvedAt = opts.resolvedDaysAgo !== undefined ? daysAgoIso(opts.resolvedDaysAgo) : null;
      const targetDate = ['Assigned', 'In Progress', 'Under Review'].includes(opts.status)
        ? new Date(nowMs + (2 + (incidentSeq % 6)) * 86400_000).toISOString().slice(0, 10)
        : null;

      insertIncident.run(
        id,
        opts.customTitle ?? `${opts.tpl.titlePrefix} near ${opts.landmark}`,
        opts.customSummary ??
          `Synthetic demonstration incident in ${opts.loc.name}, Visakhapatnam along ${opts.street}. Reports describe ${opts.tpl.category.toLowerCase()} impacting daily commuters.`,
        opts.tpl.category,
        opts.street,
        opts.loc.name,
        opts.landmark,
        Number(opts.lat.toFixed(6)),
        Number(opts.lng.toFixed(6)),
        opts.status,
        dept,
        `Recommended from "${opts.tpl.category}" classification and Visakhapatnam street/landmark entities.`,
        dept,
        staff,
        targetDate,
        resolvedAt ? opts.tpl.imageUrl : null,
        resolvedAt ? 'GVMC repair crew completed remediation and logged field verification.' : null,
        firstAt,
        firstAt,
        resolvedAt,
        firstAt,
        firstAt
      );

      insertHistory.run(
        `HST-${id}-1`,
        id,
        null,
        'Submitted',
        'Citizen Intake Pipeline',
        'system',
        'Initial complaint recorded and incident created.',
        firstAt
      );

      if (opts.status !== 'Submitted') {
        insertHistory.run(
          `HST-${id}-2`,
          id,
          'Submitted',
          'Under Review',
          'Arjun Rao (Demo Municipal Admin)',
          'admin',
          'Triaged and verified duplicate cluster assignment.',
          daysAgoIso(Math.max(0.2, opts.firstDaysAgo - 0.5))
        );
      }
      if (['Assigned', 'In Progress', 'Resolved', 'Closed'].includes(opts.status)) {
        insertAssign.run(
          `ASN-${id}`,
          id,
          dept,
          staff,
          targetDate,
          'Arjun Rao (Demo Municipal Admin)',
          'Auto-recommended department confirmed.',
          daysAgoIso(Math.max(0.15, opts.firstDaysAgo - 1))
        );
        insertHistory.run(
          `HST-${id}-3`,
          id,
          'Under Review',
          'Assigned',
          'Arjun Rao (Demo Municipal Admin)',
          'admin',
          `Assigned to ${dept}${staff ? ` (${staff})` : ''}.`,
          daysAgoIso(Math.max(0.15, opts.firstDaysAgo - 1))
        );
      }
      if (['In Progress', 'Resolved', 'Closed'].includes(opts.status)) {
        insertHistory.run(
          `HST-${id}-4`,
          id,
          'Assigned',
          'In Progress',
          staff || 'Field Crew',
          'admin',
          'Field team dispatched on-site with materials.',
          daysAgoIso(Math.max(0.1, opts.firstDaysAgo - 1.5))
        );
      }
      if (resolvedAt && ['Resolved', 'Closed'].includes(opts.status)) {
        insertHistory.run(
          `HST-${id}-5`,
          id,
          'In Progress',
          opts.status,
          staff || 'Field Crew',
          'admin',
          'Work completed and verified with resolution record.',
          resolvedAt
        );
      }

      incidentIds.push(id);
      return id;
    };

    // --- FLAGSHIP DEMO INCIDENT #1: Multilingual Gajuwaka Junction Pothole (12 complaints, 9 unique, 3 repeated!) ---
    const gajuwaka = VIZAG_AREAS[0]; // Gajuwaka
    const potholeTpl = TEMPLATES[0];
    const gajuwakaInc = createIncident({
      tpl: potholeTpl,
      loc: gajuwaka,
      street: 'NH-16 Gajuwaka Main Road',
      landmark: 'Gajuwaka Junction',
      lat: 17.69892,
      lng: 83.21851,
      status: 'In Progress',
      firstDaysAgo: 4,
      customTitle: 'Large pothole near Gajuwaka Junction',
      customSummary:
        'Multiple citizens reported a large rainwater-filled pothole near Gajuwaka Junction in English, Telugu, Hindi, and mixed text, creating a road safety hazard.',
    });

    const flagshipReporters = [
      'USR-DEMO-CITIZEN',
      'USR-CIT-001',
      'USR-CIT-002',
      'USR-CIT-003',
      'USR-CIT-004',
      'USR-CIT-005',
      'USR-CIT-006',
      'USR-CIT-007',
      'USR-CIT-008',
      'USR-CIT-001', // repeated
      'USR-CIT-001', // repeated
      'USR-CIT-002', // repeated
    ];
    let flagshipImgId: string | null = null;
    flagshipReporters.forEach((rep, idx) => {
      const isRep = idx >= 9;
      const cid = addComplaintRow({
        incId: gajuwakaInc,
        gtId: gajuwakaInc,
        reporterId: rep,
        tpl: potholeTpl,
        variantIdx: idx,
        locName: gajuwaka.name,
        street: 'NH-16 Gajuwaka Main Road',
        landmark: 'Gajuwaka Junction',
        lat: 17.69892 + (rng() - 0.5) * 0.00018,
        lng: 83.21851 + (rng() - 0.5) * 0.00018,
        submittedAt: daysAgoIso(4 - idx * 0.25),
        dupStatus: idx === 0 ? 'separate_incident' : 'likely_duplicate',
        expectedDup: idx === 0 ? 'separate_incident' : 'likely_duplicate',
        sev: 4 + (idx % 2),
        safety: 4,
        critical: true,
        isRepeat: isRep,
        imageUrl: idx < 5 ? GENERATED_SAMPLE_IMAGES.pothole : null,
        phash: idx < 5 ? jitterPhash(potholeTpl.phash!, rng, idx === 0 ? 0 : 1) : null,
        imgStatus: idx < 5 ? 'no_suspicious_signals' : 'not_performed',
        imgSuspicion: idx < 5 ? 6 + idx * 2 : 0,
      });
      if (idx === 0) flagshipImgId = `IMG-${cid}`;
    });

    for (let v = 1; v <= 6; v++) {
      insertVer.run(
        `VER-GAJ-${v}`,
        gajuwakaInc,
        `USR-CIT-${String(20 + v).padStart(3, '0')}`,
        'confirm_exists',
        v % 2 === 0 ? 5 : 4,
        v === 1 ? 'Still deep and hazardous during peak steel-plant rush.' : 'Confirmed on site.',
        daysAgoIso(2 - v * 0.15),
        daysAgoIso(2 - v * 0.15)
      );
    }

    // --- TRAP #1: Same-location DIFFERENT physical problem (Water leak right next to Gajuwaka Junction pothole!) ---
    const waterTpl = TEMPLATES[1];
    const gajuwakaWaterInc = createIncident({
      tpl: waterTpl,
      loc: gajuwaka,
      street: 'NH-16 Gajuwaka Main Road',
      landmark: 'Gajuwaka Junction',
      lat: 17.69896,
      lng: 83.21856, // ~7 meters away — must stay separate due to category gate
      status: 'Assigned',
      firstDaysAgo: 3,
      customTitle: 'Water pipeline leakage near Gajuwaka Junction',
      customSummary:
        'Separate infrastructure issue at the same Gajuwaka junction as the pothole. Kept distinct by category-specific duplicate matching rules.',
    });
    for (let k = 0; k < 4; k++) {
      addComplaintRow({
        incId: gajuwakaWaterInc,
        gtId: gajuwakaWaterInc,
        reporterId: citizenIds[10 + k],
        tpl: waterTpl,
        variantIdx: k,
        locName: gajuwaka.name,
        street: 'NH-16 Gajuwaka Main Road',
        landmark: 'Gajuwaka Junction',
        lat: 17.69896 + (rng() - 0.5) * 0.00014,
        lng: 83.21856 + (rng() - 0.5) * 0.00014,
        submittedAt: daysAgoIso(3 - k * 0.35),
        dupStatus: k === 0 ? 'separate_incident' : 'likely_duplicate',
        expectedDup: k === 0 ? 'separate_incident' : 'likely_duplicate',
        sev: 4,
        safety: 3,
        critical: true,
        imageUrl: k === 0 ? GENERATED_SAMPLE_IMAGES.water : null,
        phash: k === 0 ? waterTpl.phash : null,
      });
    }

    // --- TRAP #2: Similar pothole wording on a DIFFERENT street in Gajuwaka (BC Road, ~460m away) ---
    const bcRoadInc = createIncident({
      tpl: potholeTpl,
      loc: gajuwaka,
      street: 'BC Road',
      landmark: 'Old Gajuwaka Bus Stop',
      lat: 17.6948,
      lng: 83.2155,
      status: 'Under Review',
      firstDaysAgo: 3,
      customTitle: 'Road pothole near Old Gajuwaka Bus Stop',
    });
    for (let k = 0; k < 3; k++) {
      addComplaintRow({
        incId: bcRoadInc,
        gtId: bcRoadInc,
        reporterId: citizenIds[15 + k],
        tpl: potholeTpl,
        variantIdx: k,
        locName: gajuwaka.name,
        street: 'BC Road',
        landmark: 'Old Gajuwaka Bus Stop',
        lat: 17.6948 + (rng() - 0.5) * 0.00015,
        lng: 83.2155 + (rng() - 0.5) * 0.00015,
        submittedAt: daysAgoIso(3 - k * 0.4),
        dupStatus: k === 0 ? 'separate_incident' : 'likely_duplicate',
        expectedDup: k === 0 ? 'separate_incident' : 'likely_duplicate',
        sev: 3,
        safety: 3,
        critical: false,
        imageUrl: k === 0 ? GENERATED_SAMPLE_IMAGES.pothole : null,
        phash: k === 0 ? jitterPhash(potholeTpl.phash!, rng, 5) : null,
      });
    }

    // --- TRAP #3: Old Resolved incident followed by a NEW incident at the exact same location (MVP Colony) ---
    const mvp = VIZAG_AREAS[1]; // MVP Colony
    const oldResolvedInc = createIncident({
      tpl: TEMPLATES[2],
      loc: mvp,
      street: 'MVP Double Road',
      landmark: 'MVP Rythu Bazaar',
      lat: 17.7414,
      lng: 83.3387,
      status: 'Resolved',
      firstDaysAgo: 28,
      resolvedDaysAgo: 18,
      customTitle: 'Previous blocked drain at MVP Rythu Bazaar (Resolved)',
    });
    for (let k = 0; k < 3; k++) {
      addComplaintRow({
        incId: oldResolvedInc,
        gtId: oldResolvedInc,
        reporterId: citizenIds[20 + k],
        tpl: TEMPLATES[2],
        variantIdx: k,
        locName: mvp.name,
        street: 'MVP Double Road',
        landmark: 'MVP Rythu Bazaar',
        lat: 17.7414 + (rng() - 0.5) * 0.0001,
        lng: 83.3387 + (rng() - 0.5) * 0.0001,
        submittedAt: daysAgoIso(28 - k * 0.5),
        dupStatus: k === 0 ? 'separate_incident' : 'likely_duplicate',
        expectedDup: k === 0 ? 'separate_incident' : 'likely_duplicate',
        sev: 3,
        safety: 3,
        critical: true,
        imageUrl: k === 0 ? GENERATED_SAMPLE_IMAGES.drainage : null,
        phash: k === 0 ? TEMPLATES[2].phash : null,
      });
    }

    const newRecurrenceInc = createIncident({
      tpl: TEMPLATES[2],
      loc: mvp,
      street: 'MVP Double Road',
      landmark: 'MVP Rythu Bazaar',
      lat: 17.74143,
      lng: 83.33872,
      status: 'Submitted',
      firstDaysAgo: 2,
      customTitle: 'Recurring drainage overflow at MVP Rythu Bazaar',
    });
    for (let k = 0; k < 3; k++) {
      addComplaintRow({
        incId: newRecurrenceInc,
        gtId: newRecurrenceInc,
        reporterId: citizenIds[25 + k],
        tpl: TEMPLATES[2],
        variantIdx: k,
        locName: mvp.name,
        street: 'MVP Double Road',
        landmark: 'MVP Rythu Bazaar',
        lat: 17.74143 + (rng() - 0.5) * 0.0001,
        lng: 83.33872 + (rng() - 0.5) * 0.0001,
        submittedAt: daysAgoIso(2 - k * 0.2),
        dupStatus: k === 0 ? 'separate_incident' : 'likely_duplicate',
        expectedDup: k === 0 ? 'separate_incident' : 'likely_duplicate',
        sev: 4,
        safety: 3,
        critical: true,
        imageUrl: k === 0 ? GENERATED_SAMPLE_IMAGES.drainage : null,
        phash: k === 0 ? jitterPhash(TEMPLATES[2].phash!, rng, 2) : null,
      });
    }

    // --- TRAP #4: Repeated image reuse across unrelated Visakhapatnam locations ---
    for (let r = 0; r < 6; r++) {
      const loc = VIZAG_AREAS[(r * 3 + 2) % VIZAG_AREAS.length];
      const tpl = r < 3 ? TEMPLATES[0] : TEMPLATES[3];
      const st = loc.streets[0];
      const lm = loc.landmarks[0];
      const inc = createIncident({
        tpl,
        loc,
        street: st,
        landmark: lm,
        lat: loc.lat + 0.003 + r * 0.0006,
        lng: loc.lng - 0.002 + r * 0.0005,
        status: 'Under Review',
        firstDaysAgo: 2 + r,
        customTitle: `${tpl.titlePrefix} at ${lm} (Image Flagged)`,
      });
      addComplaintRow({
        incId: inc,
        gtId: inc,
        reporterId: citizenIds[32 + r],
        tpl,
        variantIdx: r,
        locName: loc.name,
        street: st,
        landmark: lm,
        lat: loc.lat + 0.003 + r * 0.0006,
        lng: loc.lng - 0.002 + r * 0.0005,
        submittedAt: daysAgoIso(2 + r),
        dupStatus: 'separate_incident',
        expectedDup: 'separate_incident',
        sev: 3 + (r % 2),
        safety: 3,
        critical: false,
        imageUrl: tpl.imageUrl,
        phash: tpl.phash,
        imgStatus: r % 2 === 0 ? 'high_suspicion' : 'needs_review',
        imgSuspicion: r % 2 === 0 ? 78 : 56,
        reuseMatchImgId: flagshipImgId,
        reuseSim: r % 2 === 0 ? 1.0 : 0.94,
        imgReasons: [
          r % 2 === 0
            ? 'Exact perceptual hash match with an earlier complaint at a distant Visakhapatnam location.'
            : 'High perceptual image similarity (94%) with another unrelated incident.',
          'Submitted coordinates differ by >400m from prior image submission.',
          'Requires manual review — do not auto-reject.',
        ],
      });
    }

    // --- Ensure every single one of the 29 Visakhapatnam areas has at least 1 incident ---
    const coveredAreas = new Set<string>(['Gajuwaka', 'MVP Colony']);
    const statusesPool: IncidentStatus[] = [
      'Submitted',
      'Under Review',
      'Assigned',
      'In Progress',
      'In Progress',
      'Resolved',
      'Resolved',
      'Rejected',
    ];

    const targetTotal = 520;
    for (const area of VIZAG_AREAS) {
      if (coveredAreas.has(area.name)) continue;
      if (complaintSeq > targetTotal) break;
      coveredAreas.add(area.name);
      const tpl = TEMPLATES[Math.floor(rng() * TEMPLATES.length)];
      const street = area.streets[0];
      const landmark = area.landmarks[0];
      const lat = area.lat + (rng() - 0.5) * 0.004;
      const lng = area.lng + (rng() - 0.5) * 0.004;
      const firstDaysAgo = 2 + Math.floor(rng() * 18);
      const status = statusesPool[Math.floor(rng() * statusesPool.length)];
      const resolvedDaysAgo = status === 'Resolved' ? Math.max(0.5, firstDaysAgo - 2) : undefined;
      const incId = createIncident({ tpl, loc: area, street, landmark, lat, lng, status, firstDaysAgo, resolvedDaysAgo });
      const size = Math.min(targetTotal - complaintSeq + 1, 1 + Math.floor(rng() * 3));
      for (let m = 0; m < size; m++) {
        addComplaintRow({
          incId,
          gtId: incId,
          reporterId: citizenIds[Math.floor(rng() * citizenIds.length)],
          tpl,
          variantIdx: m,
          locName: area.name,
          street,
          landmark,
          lat: lat + (rng() - 0.5) * 0.00018,
          lng: lng + (rng() - 0.5) * 0.00018,
          submittedAt: daysAgoIso(Math.max(0.2, firstDaysAgo - m * 0.3)),
          dupStatus: m === 0 ? 'separate_incident' : 'likely_duplicate',
          expectedDup: m === 0 ? 'separate_incident' : 'likely_duplicate',
          sev: 2 + Math.floor(rng() * 3),
          safety: 2 + Math.floor(rng() * 3),
          critical: tpl.category === 'Electricity',
          imageUrl: m === 0 ? tpl.imageUrl : null,
          phash: m === 0 && tpl.phash ? jitterPhash(tpl.phash, rng, 1) : null,
        });
      }
    }

    // --- Bulk Visakhapatnam complaints across weighted areas to reach EXACTLY 520 complaints ---
    while (complaintSeq <= targetTotal) {
      const loc = pickWeightedArea(rng);
      const tpl = TEMPLATES[Math.floor(rng() * TEMPLATES.length)];
      const street = loc.streets[Math.floor(rng() * loc.streets.length)];
      const landmark = loc.landmarks[Math.floor(rng() * loc.landmarks.length)];
      // Keep jitter tight (~600m) so markers stay accurately on land near each real Visakhapatnam area
      const lat = loc.lat + (rng() - 0.5) * 0.007;
      const lng = loc.lng + (rng() - 0.5) * 0.007;
      const firstDaysAgo = 1 + Math.floor(rng() * 26);
      const status = statusesPool[Math.floor(rng() * statusesPool.length)];
      const resolvedDaysAgo =
        status === 'Resolved'
          ? Math.max(0.5, firstDaysAgo - (1 + Math.floor(rng() * 5)))
          : undefined;

      const incId = createIncident({
        tpl,
        loc,
        street,
        landmark,
        lat,
        lng,
        status,
        firstDaysAgo,
        resolvedDaysAgo,
      });

      const remaining = targetTotal - complaintSeq + 1;
      const clusterSize = Math.min(
        remaining,
        rng() > 0.72 ? 4 + Math.floor(rng() * 3) : rng() > 0.35 ? 2 + Math.floor(rng() * 2) : 1
      );

      const usedReps = new Set<string>();
      for (let m = 0; m < clusterSize; m++) {
        const forceRepeat = m > 1 && usedReps.size > 0 && rng() > 0.8;
        const rep = forceRepeat
          ? Array.from(usedReps)[0]
          : citizenIds[Math.floor(rng() * citizenIds.length)];
        const isRepeat = usedReps.has(rep);
        usedReps.add(rep);

        const cLat = lat + (rng() - 0.5) * 0.00022;
        const cLng = lng + (rng() - 0.5) * 0.00022;
        const subDays = Math.max(0.2, firstDaysAgo - m * (0.2 + rng() * 0.45));
        const hasImg = Boolean(tpl.imageUrl) && (m === 0 || rng() > 0.55);

        addComplaintRow({
          incId,
          gtId: incId,
          reporterId: rep,
          tpl,
          variantIdx: m + Math.floor(rng() * tpl.variants.length),
          locName: loc.name,
          street,
          landmark,
          lat: cLat,
          lng: cLng,
          submittedAt: daysAgoIso(subDays),
          dupStatus: m === 0 ? 'separate_incident' : rng() > 0.14 ? 'likely_duplicate' : 'possible_duplicate',
          expectedDup: m === 0 ? 'separate_incident' : 'likely_duplicate',
          sev: tpl.category === 'Electricity' ? 5 : 2 + Math.floor(rng() * 4),
          safety: tpl.category === 'Electricity' ? 5 : 2 + Math.floor(rng() * 3),
          critical: tpl.category === 'Electricity' || landmark.includes('Junction') || landmark.includes('Bus') || landmark.includes('Hospital'),
          isRepeat,
          imageUrl: hasImg ? tpl.imageUrl : null,
          phash: hasImg && tpl.phash ? jitterPhash(tpl.phash, rng, m === 0 ? 1 : 2) : null,
          imgStatus: hasImg ? (rng() > 0.96 ? 'needs_review' : 'no_suspicious_signals') : 'not_performed',
          imgSuspicion: hasImg ? (rng() > 0.96 ? 48 : Math.floor(rng() * 18)) : 0,
        });
      }

      const verCount = rng() > 0.45 ? 1 + Math.floor(rng() * 5) : 0;
      for (let v = 0; v < verCount; v++) {
        const vUser = citizenIds[Math.floor(rng() * citizenIds.length)];
        const vType =
          status === 'Resolved'
            ? rng() > 0.25
              ? 'appears_resolved'
              : 'confirm_exists'
            : rng() > 0.92
              ? 'location_mismatch'
              : 'confirm_exists';
        insertVer.run(
          `VER-${incId}-${v}`,
          incId,
          vUser,
          vType,
          2 + Math.floor(rng() * 4),
          vType === 'appears_resolved' ? 'Issue looks fixed during evening commute.' : 'Verified while passing through.',
          daysAgoIso(Math.max(0.1, firstDaysAgo - 0.5)),
          daysAgoIso(Math.max(0.1, firstDaysAgo - 0.5))
        );
      }
    }

    for (const id of incidentIds) {
      recomputeIncidentMetrics(id);
    }

    logAudit('system', 'Database Seeder', 'SEED_SYNTHETIC_DATASET', 'database', 'civicpulse.db', {
      complaints: complaintSeq - 1,
      incidents: incidentIds.length,
      city: 'Visakhapatnam, Andhra Pradesh',
      note: 'Clearly labeled synthetic Visakhapatnam demonstration dataset covering 29 areas',
    });
  });

  tx();
  console.log(`[CivicPulse Seed] Seeded 520 Visakhapatnam complaints across ${VIZAG_AREAS.length} areas.`);
}
