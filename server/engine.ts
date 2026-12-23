import {
  buildLocalEmbedding,
  cosineSimilarity,
  simpleTokenJaccard,
} from './ai.ts';
import {
  CATEGORY_MATCH_THRESHOLDS,
  DEFAULT_PRIORITY_CONFIG,
  getPriorityLevel,
  type DuplicateDecision,
  type MatchingConfig,
  type PriorityBreakdown,
  type PriorityConfig,
} from './types.ts';

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function phashSimilarity(hashA: string | null | undefined, hashB: string | null | undefined): number {
  if (!hashA || !hashB) return 0;
  if (hashA === hashB) return 1;
  const a = hashA.replace(/[^0-9a-f]/gi, '').toLowerCase();
  const b = hashB.replace(/[^0-9a-f]/gi, '').toLowerCase();
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let matchingBits = 0;
  const totalBits = a.length * 4;
  for (let i = 0; i < a.length; i++) {
    const xor = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    const diffBits = xor.toString(2).split('1').length - 1;
    matchingBits += 4 - diffBits;
  }
  return Number((matchingBits / totalBits).toFixed(4));
}

export function normalizeStreet(street: string | null | undefined): string {
  return (street || '')
    .toLowerCase()
    .replace(/\b(road|rd|street|st|lane|ln|avenue|ave|main|cross|near)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export interface MatchCandidate {
  id: string;
  category: string;
  translated_text: string;
  original_text: string;
  street: string;
  locality: string;
  latitude: number;
  longitude: number;
  timestamp: string;
  status?: string;
  resolved_at?: string | null;
  embedding?: number[] | null;
  image_phash?: string | null;
}

export interface HybridMatchEvaluation {
  decision: DuplicateDecision;
  combined_score: number;
  semantic_score: number;
  distance_meters: number;
  time_diff_hours: number;
  image_similarity: number;
  category_match: boolean;
  street_match: boolean;
  reasons: string[];
}

export function evaluatePairMatch(
  incoming: MatchCandidate,
  existing: MatchCandidate,
  config: MatchingConfig
): HybridMatchEvaluation {
  const reasons: string[] = [];
  const distance = haversineDistanceMeters(
    incoming.latitude,
    incoming.longitude,
    existing.latitude,
    existing.longitude
  );
  const timeDiffMs = Math.abs(
    new Date(incoming.timestamp).getTime() - new Date(existing.timestamp).getTime()
  );
  const timeDiffHours = timeDiffMs / (1000 * 60 * 60);
  // Category-specific radius & window guardrails (takes the stricter of category default and global config when global is default-like)
  const catRule = CATEGORY_MATCH_THRESHOLDS[incoming.category];
  const effectiveMaxDistance = catRule
    ? Math.min(config.max_distance_meters, catRule.max_distance_meters)
    : config.max_distance_meters;
  const effectiveMaxDays = catRule
    ? Math.min(config.max_time_window_days, catRule.max_time_window_days)
    : config.max_time_window_days;
  const maxTimeHours = effectiveMaxDays * 24;

  const categoryMatch = incoming.category.toLowerCase() === existing.category.toLowerCase();
  const streetA = normalizeStreet(incoming.street);
  const streetB = normalizeStreet(existing.street);
  const streetMatch = streetA.length > 0 && streetB.length > 0 && streetA === streetB;
  const localityMatch =
    incoming.locality.trim().toLowerCase() === existing.locality.trim().toLowerCase();

  // Compute semantic similarity using embeddings (falling back to local concept vector when dimensions differ)
  let semantic = 0;
  if (
    incoming.embedding &&
    existing.embedding &&
    incoming.embedding.length === existing.embedding.length &&
    incoming.embedding.length > 0
  ) {
    semantic = cosineSimilarity(incoming.embedding, existing.embedding);
  } else {
    const embA = buildLocalEmbedding(incoming.translated_text || incoming.original_text, incoming.category);
    const embB = buildLocalEmbedding(existing.translated_text || existing.original_text, existing.category);
    semantic = cosineSimilarity(embA, embB);
  }

  const imageSim = phashSimilarity(incoming.image_phash, existing.image_phash);
  const wasResolved =
    existing.status === 'Resolved' || existing.status === 'Closed';
  const newAfterResolution =
    wasResolved &&
    existing.resolved_at &&
    new Date(incoming.timestamp).getTime() > new Date(existing.resolved_at).getTime();

  // Hard false-duplicate prevention gates
  if (config.require_same_category && !categoryMatch) {
    reasons.push(`Category mismatch (${incoming.category} vs ${existing.category}) — kept separate.`);
    return {
      decision: 'separate_incident',
      combined_score: Number((semantic * 0.25).toFixed(3)),
      semantic_score: Number(semantic.toFixed(3)),
      distance_meters: Number(distance.toFixed(1)),
      time_diff_hours: Number(timeDiffHours.toFixed(1)),
      image_similarity: imageSim,
      category_match: false,
      street_match: streetMatch,
      reasons,
    };
  }

  if (config.prevent_resolved_merge && newAfterResolution) {
    reasons.push('Previous incident was already resolved before this new report — treated as a new incident.');
    return {
      decision: 'separate_incident',
      combined_score: 0.2,
      semantic_score: Number(semantic.toFixed(3)),
      distance_meters: Number(distance.toFixed(1)),
      time_diff_hours: Number(timeDiffHours.toFixed(1)),
      image_similarity: imageSim,
      category_match: categoryMatch,
      street_match: streetMatch,
      reasons,
    };
  }

  if (!localityMatch && distance > effectiveMaxDistance) {
    reasons.push(`Different locality (${incoming.locality} vs ${existing.locality}) and ${Math.round(distance)}m apart.`);
    return {
      decision: 'separate_incident',
      combined_score: Number((semantic * 0.3).toFixed(3)),
      semantic_score: Number(semantic.toFixed(3)),
      distance_meters: Number(distance.toFixed(1)),
      time_diff_hours: Number(timeDiffHours.toFixed(1)),
      image_similarity: imageSim,
      category_match: categoryMatch,
      street_match: false,
      reasons,
    };
  }

  if (distance > effectiveMaxDistance * 1.8) {
    reasons.push(`GPS distance ${Math.round(distance)}m exceeds ${effectiveMaxDistance}m threshold for ${incoming.category}.`);
    return {
      decision: 'separate_incident',
      combined_score: Number((semantic * 0.35).toFixed(3)),
      semantic_score: Number(semantic.toFixed(3)),
      distance_meters: Number(distance.toFixed(1)),
      time_diff_hours: Number(timeDiffHours.toFixed(1)),
      image_similarity: imageSim,
      category_match: categoryMatch,
      street_match: streetMatch,
      reasons,
    };
  }

  // Soft hybrid scoring
  const geoScore = Math.max(0, 1 - distance / Math.max(effectiveMaxDistance, 1));
  const timeScore = Math.max(0, 1 - timeDiffHours / Math.max(maxTimeHours, 1));
  const streetBonus = streetMatch ? 0.1 : -0.05;
  const imageBonus = imageSim >= config.image_similarity_threshold ? 0.1 : 0;

  const combined = Math.max(
    0,
    Math.min(
      1,
      semantic * 0.45 +
        geoScore * 0.32 +
        timeScore * 0.13 +
        streetBonus +
        imageBonus
    )
  );

  if (categoryMatch) reasons.push(`Same category: ${incoming.category}`);
  if (distance <= effectiveMaxDistance) {
    reasons.push(`Close GPS proximity: ${Math.round(distance)}m (limit ${effectiveMaxDistance}m for ${incoming.category})`);
  } else {
    reasons.push(`Borderline GPS distance: ${Math.round(distance)}m (limit ${effectiveMaxDistance}m)`);
  }
  if (streetMatch) reasons.push(`Same street (${incoming.street})`);
  else if (streetA && streetB) reasons.push(`Different street (${incoming.street} vs ${existing.street})`);
  if (semantic >= config.semantic_threshold) {
    reasons.push(`High semantic similarity: ${(semantic * 100).toFixed(0)}%`);
  } else {
    reasons.push(`Moderate/low semantic similarity: ${(semantic * 100).toFixed(0)}%`);
  }
  if (timeDiffHours <= maxTimeHours) {
    reasons.push(`Within time window (${(timeDiffHours / 24).toFixed(1)}d vs ${effectiveMaxDays}d)`);
  } else {
    reasons.push(`Outside time window (${(timeDiffHours / 24).toFixed(1)}d old vs ${effectiveMaxDays}d)`);
  }
  if (imageSim >= config.image_similarity_threshold) {
    reasons.push(`Strong image perceptual match (${(imageSim * 100).toFixed(0)}%)`);
  }

  let decision: DuplicateDecision = 'separate_incident';
  if (
    categoryMatch &&
    distance <= effectiveMaxDistance &&
    timeDiffHours <= maxTimeHours &&
    semantic >= config.semantic_threshold &&
    (streetMatch || distance <= Math.min(28, effectiveMaxDistance * 0.6))
  ) {
    decision = 'likely_duplicate';
  } else if (
    categoryMatch &&
    distance <= effectiveMaxDistance * 1.45 &&
    timeDiffHours <= maxTimeHours * 1.3 &&
    (semantic >= Math.max(0.55, config.semantic_threshold - 0.16) ||
      imageSim >= config.image_similarity_threshold) &&
    combined >= 0.56
  ) {
    decision = 'possible_duplicate';
  }

  return {
    decision,
    combined_score: Number(combined.toFixed(3)),
    semantic_score: Number(semantic.toFixed(3)),
    distance_meters: Number(distance.toFixed(1)),
    time_diff_hours: Number(timeDiffHours.toFixed(1)),
    image_similarity: Number(imageSim.toFixed(3)),
    category_match: categoryMatch,
    street_match: streetMatch,
    reasons,
  };
}

export function detectSafetyHazard(text: string | null | undefined, category?: string): boolean {
  const lower = `${text || ''} ${category || ''}`.toLowerCase();
  const hazardTerms = [
    'exposed wire', 'live wire', 'electric shock', 'sparking', 'short circuit', 'transformer blast',
    'open manhole', 'missing manhole', 'manhole cover', 'uncovered manhole',
    'collapsed bridge', 'wall collapse', 'building collapse', 'gas leak',
    'sewage near school', 'sewage near hospital', 'danger to children', 'school', 'hospital',
    'కరెంట్ వైర్', 'మ్యాన్‌హోల్', 'బహిర్గత వైర్', 'ప్రమాదం',
    'खुला तार', 'बिजली का तार', 'खुला मैनहोल', 'करंट',
  ];
  return hazardTerms.some((t) => lower.includes(t));
}

export function calculatePriorityScore(input: {
  maxSeverity: number; // 1-5
  uniqueReporters: number;
  repeatedSubmissions: number;
  communityConfirmations: number;
  avgCommunitySeverity: number | null; // 1-5
  ageDays: number;
  publicSafetyImpact: number; // 1-5
  criticalInfrastructure: boolean;
  hasEvidenceImage: boolean;
  hasSuspiciousFlags: boolean;
  reportsLast24h?: number;
  reportsLast7d?: number;
  isRecurring?: boolean;
  isUnresolved?: boolean;
  safetyHazardText?: string;
  category?: string;
  config?: PriorityConfig;
}): PriorityBreakdown {
  const cfg = input.config || DEFAULT_PRIORITY_CONFIG;
  const w = cfg.weights;
  const totalWeight =
    w.unique_reporters + w.recent_frequency + w.severity_safety + w.time_unresolved + w.recurrence || 100;
  const scale = 100 / totalWeight;

  const rep24h = Math.max(0, input.reportsLast24h ?? 0);
  const rep7d = Math.max(0, input.reportsLast7d ?? 0);
  const isUnresolved = input.isUnresolved !== false;
  const isRecurring = Boolean(input.isRecurring);
  const textHazard = detectSafetyHazard(input.safetyHazardText, input.category);
  const safetyFlag =
    input.publicSafetyImpact >= 5 ||
    (input.category === 'Electricity' && input.maxSeverity >= 4) ||
    textHazard;

  // 1. Unique citizen report count (default 35 pts, capped logarithmically at reporter_cap)
  const cap = Math.max(2, cfg.reporter_cap || 12);
  const reporterCapApplied = input.uniqueReporters > cap;
  const effReporters = Math.min(input.uniqueReporters, cap);
  // Community confirmations contribute modestly (0.35 each) without letting repeated submissions inflate unique reporters
  const combinedReach = Math.min(cap, effReporters + Math.min(input.communityConfirmations, 6) * 0.35);
  const repNorm = Math.min(1, Math.log1p(combinedReach) / Math.log1p(cap));
  const repPts = Number((repNorm * w.unique_reporters * scale).toFixed(1));

  // 2. Recent reporting frequency (default 15 pts: 24h velocity + 7d momentum)
  const freq24Norm = Math.min(1, rep24h / 5);
  const freq7Norm = Math.min(1, rep7d / 10);
  const freqNorm = Math.min(1, freq24Norm * 0.65 + freq7Norm * 0.35);
  const freqPts = Number((freqNorm * w.recent_frequency * scale).toFixed(1));

  // 3. Severity & public safety risk (default 30 pts)
  const sevNorm = Math.min(1, Math.max(0, (input.maxSeverity - 1) / 4));
  const commSevBoost = input.avgCommunitySeverity !== null ? Math.max(0, (input.avgCommunitySeverity - 1) / 4) * 0.15 : 0;
  const safeNorm = Math.min(1, Math.max(0, (input.publicSafetyImpact - 1) / 4));
  const infraBoost = input.criticalInfrastructure ? 0.15 : 0;
  const hazardBoost = textHazard ? 0.2 : 0;
  const evidenceDiscount = input.hasSuspiciousFlags ? 0.85 : 1;
  const severitySafetyNorm = Math.min(
    1,
    (sevNorm * 0.45 + safeNorm * 0.4 + commSevBoost + infraBoost + hazardBoost) * evidenceDiscount
  );
  const sevSafetyPts = Number((severitySafetyNorm * w.severity_safety * scale).toFixed(1));

  // 4. Time unresolved (default 10 pts, 0 once resolved/closed)
  const ageNorm = isUnresolved ? Math.min(1, Math.max(0, input.ageDays / 21)) : 0;
  const timePts = Number((ageNorm * w.time_unresolved * scale).toFixed(1));

  // 5. Recurrence (default 10 pts: reopened or repeats after earlier resolved incident nearby)
  const recurPts = Number(((isRecurring ? 1 : 0) * w.recurrence * scale).toFixed(1));

  let rawTotal = repPts + freqPts + sevSafetyPts + timePts + recurPts;

  // Life-safety safeguard: dangerous single-report hazard is flagged and stays High/Critical for immediate review
  if (safetyFlag && isUnresolved && rawTotal < cfg.thresholds.critical_min) {
    rawTotal = Math.max(rawTotal, input.publicSafetyImpact >= 5 || textHazard ? cfg.thresholds.critical_min + 1 : cfg.thresholds.high_min + 15);
  }

  const total = Math.round(Math.min(100, Math.max(0, rawTotal)));
  const level = getPriorityLevel(total, cfg.thresholds);

  const explanation: string[] = [];
  explanation.push(
    `Unique citizens (${input.uniqueReporters}${reporterCapApplied ? `, capped at ${cap}` : ''}): ${repPts}/${w.unique_reporters} pts.`
  );
  explanation.push(
    `Recent frequency (${rep24h} in 24h, ${rep7d} in 7d): ${freqPts}/${w.recent_frequency} pts.`
  );
  explanation.push(
    `Severity ${input.maxSeverity}/5 & safety impact ${input.publicSafetyImpact}/5: ${sevSafetyPts}/${w.severity_safety} pts.`
  );
  explanation.push(
    isUnresolved
      ? `Time unresolved (${Math.round(input.ageDays)}d): ${timePts}/${w.time_unresolved} pts.`
      : `Resolved/closed: 0/${w.time_unresolved} pts.`
  );
  if (isRecurring) {
    explanation.push(`Recurring/reopened issue: +${recurPts}/${w.recurrence} pts.`);
  }
  if (safetyFlag && isUnresolved) {
    explanation.push('Immediate public safety review flag triggered (urgent even with 1 report).');
  }
  if (input.repeatedSubmissions > 0) {
    explanation.push(`${input.repeatedSubmissions} repeat report(s) from same citizen excluded from unique-reporter boost.`);
  }
  if (input.hasSuspiciousFlags) {
    explanation.push('Severity weight slightly discounted pending image verification.');
  }

  return {
    total,
    level,
    components: {
      unique_reporters: repPts,
      recent_frequency: freqPts,
      severity_safety: sevSafetyPts,
      time_unresolved: timePts,
      recurrence: recurPts,
      severity: sevSafetyPts,
      public_safety: sevSafetyPts,
      age_days: timePts,
      community_confirmations: input.communityConfirmations,
    },
    reports_24h: rep24h,
    reports_7d: rep7d,
    is_recurring: isRecurring,
    safety_flag: safetyFlag && isUnresolved,
    explanation,
    reporter_cap_applied: reporterCapApplied,
  };
}

export interface SimulatableComplaint {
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
}

export interface SimulatedCluster {
  clusterId: string;
  category: string;
  locality: string;
  street: string;
  centroidLat: number;
  centroidLng: number;
  complaintIds: string[];
  uniqueReporters: number;
  sampleTitle: string;
}

// Anti-chain complete-linkage style centroid clustering
export function runAntiChainClustering(
  complaints: SimulatableComplaint[],
  config: MatchingConfig
): SimulatedCluster[] {
  const sorted = [...complaints].sort(
    (a, b) => new Date(a.submitted_at).getTime() - new Date(b.submitted_at).getTime()
  );

  const clusters: Array<SimulatedCluster & { anchor: SimulatableComplaint; lastAt: string }> = [];

  for (const c of sorted) {
    const emb = c.embedding_json ? safeParseVec(c.embedding_json) : null;
    let bestIdx = -1;
    let bestScore = -1;

    for (let i = 0; i < clusters.length; i++) {
      const cluster = clusters[i];
      // Anti-chain guard: compare against cluster CENTROID & ANCHOR, never any trailing edge node
      const distToCentroid = haversineDistanceMeters(
        c.latitude,
        c.longitude,
        cluster.centroidLat,
        cluster.centroidLng
      );
      if (distToCentroid > config.max_distance_meters) continue;

      const anchorEmb = cluster.anchor.embedding_json ? safeParseVec(cluster.anchor.embedding_json) : null;
      const evalRes = evaluatePairMatch(
        {
          id: c.id,
          category: c.category,
          translated_text: c.translated_text,
          original_text: c.original_text,
          street: c.street,
          locality: c.locality,
          latitude: c.latitude,
          longitude: c.longitude,
          timestamp: c.submitted_at,
          embedding: emb,
          image_phash: c.image_phash,
        },
        {
          id: cluster.anchor.id,
          category: cluster.anchor.category,
          translated_text: cluster.anchor.translated_text,
          original_text: cluster.anchor.original_text,
          street: cluster.anchor.street,
          locality: cluster.anchor.locality,
          latitude: cluster.centroidLat,
          longitude: cluster.centroidLng,
          timestamp: cluster.lastAt,
          embedding: anchorEmb,
          image_phash: cluster.anchor.image_phash,
        },
        config
      );

      if (evalRes.decision === 'likely_duplicate' && evalRes.combined_score > bestScore) {
        bestScore = evalRes.combined_score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const target = clusters[bestIdx];
      const n = target.complaintIds.length;
      target.centroidLat = (target.centroidLat * n + c.latitude) / (n + 1);
      target.centroidLng = (target.centroidLng * n + c.longitude) / (n + 1);
      target.complaintIds.push(c.id);
      if (new Date(c.submitted_at).getTime() > new Date(target.lastAt).getTime()) {
        target.lastAt = c.submitted_at;
      }
    } else {
      clusters.push({
        clusterId: `SIM-${String(clusters.length + 1).padStart(4, '0')}`,
        category: c.category,
        locality: c.locality,
        street: c.street,
        centroidLat: c.latitude,
        centroidLng: c.longitude,
        complaintIds: [c.id],
        uniqueReporters: 0,
        sampleTitle: c.translated_text.slice(0, 72),
        anchor: c,
        lastAt: c.submitted_at,
      });
    }
  }

  const reporterMap = new Map(complaints.map((c) => [c.id, c.reporter_id]));
  return clusters.map((cl) => ({
    clusterId: cl.clusterId,
    category: cl.category,
    locality: cl.locality,
    street: cl.street,
    centroidLat: Number(cl.centroidLat.toFixed(6)),
    centroidLng: Number(cl.centroidLng.toFixed(6)),
    complaintIds: cl.complaintIds,
    uniqueReporters: new Set(cl.complaintIds.map((id) => reporterMap.get(id))).size,
    sampleTitle: cl.sampleTitle,
  }));
}

export function safeParseVec(json: string | null): number[] | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.map(Number) : null;
  } catch {
    return null;
  }
}

export function evaluateClusteringAgainstGroundTruth(
  complaints: SimulatableComplaint[],
  clusters: SimulatedCluster[]
): {
  precision: number;
  recall: number;
  f1: number;
  false_merge_rate: number;
  missed_duplicate_rate: number;
  possible_incorrect_merges: number;
  possible_missed_duplicates: number;
  merged_complaints: number;
  separate_complaints: number;
} {
  const gtMap = new Map<string, string>();
  for (const c of complaints) {
    if (c.ground_truth_incident_id) gtMap.set(c.id, c.ground_truth_incident_id);
  }
  const predMap = new Map<string, string>();
  let merged = 0;
  let separate = 0;
  for (const cl of clusters) {
    if (cl.complaintIds.length > 1) merged += cl.complaintIds.length;
    else separate += cl.complaintIds.length;
    for (const cid of cl.complaintIds) predMap.set(cid, cl.clusterId);
  }

  // Pairwise confusion matrix on labeled complaints
  const labeled = complaints.filter((c) => gtMap.has(c.id));
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  for (let i = 0; i < labeled.length; i++) {
    const a = labeled[i];
    const gtA = gtMap.get(a.id)!;
    const pA = predMap.get(a.id)!;
    for (let j = i + 1; j < labeled.length; j++) {
      const b = labeled[j];
      const gtSame = gtA === gtMap.get(b.id)!;
      const predSame = pA === predMap.get(b.id)!;
      if (gtSame && predSame) tp++;
      else if (!gtSame && predSame) fp++;
      else if (gtSame && !predSame) fn++;
      else tn++;
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const falseMergeRate = tp + fp > 0 ? fp / (tp + fp) : 0;
  const missedDupRate = tp + fn > 0 ? fn / (tp + fn) : 0;

  // Cluster-level human-friendly counts
  let impureClusters = 0;
  for (const cl of clusters) {
    const gts = new Set(cl.complaintIds.map((id) => gtMap.get(id)).filter(Boolean));
    if (gts.size > 1) impureClusters++;
  }
  const gtToPreds = new Map<string, Set<string>>();
  for (const c of labeled) {
    const gt = gtMap.get(c.id)!;
    const p = predMap.get(c.id)!;
    if (!gtToPreds.has(gt)) gtToPreds.set(gt, new Set());
    gtToPreds.get(gt)!.add(p);
  }
  let splitGtIncidents = 0;
  for (const preds of gtToPreds.values()) {
    if (preds.size > 1) splitGtIncidents++;
  }

  void tn;
  return {
    precision: Number((precision * 100).toFixed(1)),
    recall: Number((recall * 100).toFixed(1)),
    f1: Number((f1 * 100).toFixed(1)),
    false_merge_rate: Number((falseMergeRate * 100).toFixed(1)),
    missed_duplicate_rate: Number((missedDupRate * 100).toFixed(1)),
    possible_incorrect_merges: impureClusters,
    possible_missed_duplicates: splitGtIncidents,
    merged_complaints: merged,
    separate_complaints: separate,
  };
}

// Baseline text-only duplicate detector (ignores geo, category, time) for honest comparison
export function runTextOnlyBaselineClustering(
  complaints: SimulatableComplaint[],
  textThreshold = 0.55
): SimulatedCluster[] {
  const clusters: SimulatedCluster[] = [];
  for (const c of complaints) {
    const text = c.original_text;
    let bestIdx = -1;
    let bestSim = 0;
    for (let i = 0; i < clusters.length; i++) {
      const sim = simpleTokenJaccard(text, clusters[i].sampleTitle);
      if (sim >= textThreshold && sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      clusters[bestIdx].complaintIds.push(c.id);
    } else {
      clusters.push({
        clusterId: `TXT-${String(clusters.length + 1).padStart(4, '0')}`,
        category: c.category,
        locality: c.locality,
        street: c.street,
        centroidLat: c.latitude,
        centroidLng: c.longitude,
        complaintIds: [c.id],
        uniqueReporters: 1,
        sampleTitle: text,
      });
    }
  }
  return clusters;
}
