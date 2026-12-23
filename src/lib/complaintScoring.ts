import type { PriorityConfig } from '../types';

export const DEFAULT_PRIORITY_CONFIG: PriorityConfig = {
  weights: {
    unique_reporters: 35,
    recent_frequency: 15,
    severity_safety: 30,
    time_unresolved: 10,
    recurrence: 10,
  },
  thresholds: {
    medium_min: 25,
    high_min: 50,
    critical_min: 75,
  },
  reporter_cap: 12,
};

export const CATEGORY_MATCH_THRESHOLDS: Record<string, { maxMeters: number; maxDays: number }> = {
  'Roads and potholes': { maxMeters: 160, maxDays: 21 },
  'Water leakage': { maxMeters: 130, maxDays: 14 },
  'Drainage and sewage': { maxMeters: 180, maxDays: 21 },
  'Garbage and sanitation': { maxMeters: 140, maxDays: 7 },
  Streetlights: { maxMeters: 100, maxDays: 14 },
  Electricity: { maxMeters: 120, maxDays: 10 },
  'Public infrastructure': { maxMeters: 160, maxDays: 30 },
  'Other civic issues': { maxMeters: 140, maxDays: 14 },
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'near', 'with', 'from', 'this', 'that', 'have', 'been', 'are', 'was',
  'were', 'very', 'our', 'your', 'here', 'there', 'please', 'fix', 'issue', 'problem', 'report',
  'visakhapatnam', 'vizag', 'area', 'road', 'street', 'main', 'lane', 'stop', 'colony', 'nagar',
]);

const SAFETY_PATTERNS = [
  /exposed\s*(live\s*)?wire/i,
  /live\s*wire/i,
  /electric(al)?\s*(shock|spark|hazard|pole\s*fallen|cable)/i,
  /open\s*manhole/i,
  /broken\s*manhole/i,
  /missing\s*(manhole|drain)\s*cover/i,
  /fallen\s*tree/i,
  /gas\s*leak/i,
  /collapsed\s*(wall|bridge|footpath|road|culvert)/i,
  /sewage.*(school|hospital|clinic|drinking\s*water)/i,
  /(school|hospital|clinic).*sewage/i,
  /sinkhole/i,
  /electrocution/i,
  /fire\s*hazard/i,
];

export function detectSafetyHazard(text: string, category?: string): boolean {
  const combined = `${category || ''} ${text || ''}`;
  return SAFETY_PATTERNS.some((rx) => rx.test(combined));
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function tokenize(text: string): Set<string> {
  return new Set(
    (text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !STOP_WORDS.has(t))
  );
}

export function tokenSimilarity(a: string, b: string): number {
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let intersect = 0;
  for (const tok of sa) {
    if (sb.has(tok)) intersect += 1;
  }
  const union = sa.size + sb.size - intersect;
  return union === 0 ? 0 : intersect / union;
}

function normalizeStreet(street: string): string {
  return (street || '')
    .toLowerCase()
    .replace(/\b(road|rd|street|st|lane|ln|avenue|ave|main|cross|near)\b/g, ' ')
    .replace(/[^a-z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface MatchCandidate {
  id: string;
  category: string;
  title: string;
  summary: string;
  street: string;
  locality: string;
  landmark?: string | null;
  latitude: number;
  longitude: number;
  status: string;
  last_reported_at: string;
}

export interface MatchEvaluation {
  matchedIncident: MatchCandidate | null;
  duplicateStatus: 'separate_incident' | 'possible_duplicate' | 'likely_duplicate';
  confidence: number;
  reviewStatus: 'auto' | 'needs_review' | 'confirmed';
  distanceMeters: number | null;
  reasons: string[];
}

export function evaluateDuplicateMatch(
  input: {
    category: string;
    description: string;
    street: string;
    locality: string;
    landmark?: string;
    latitude: number;
    longitude: number;
    submittedAt?: string;
  },
  candidates: MatchCandidate[],
  referenceTimeMs?: number
): MatchEvaluation {
  const thresholds = CATEGORY_MATCH_THRESHOLDS[input.category] || { maxMeters: 150, maxDays: 14 };
  const inStreetNorm = normalizeStreet(input.street);
  const nowMs =
    referenceTimeMs ??
    (input.submittedAt ? new Date(input.submittedAt).getTime() : Date.now());

  let best: { cand: MatchCandidate; score: number; dist: number; reasons: string[] } | null = null;

  for (const cand of candidates) {
    if (cand.category !== input.category) continue;
    if (['Resolved', 'Closed', 'Rejected', 'Duplicate Linked'].includes(cand.status)) continue;

    const ageDays = Math.max(0, (nowMs - new Date(cand.last_reported_at).getTime()) / 86_400_000);
    if (ageDays > thresholds.maxDays) continue;

    const dist = haversineMeters(input.latitude, input.longitude, cand.latitude, cand.longitude);
    if (dist > thresholds.maxMeters) continue;

    // False-duplicate prevention: if both name explicit DIFFERENT streets and are >45m apart, keep separate!
    const candStreetNorm = normalizeStreet(cand.street);
    const sameLocality = cand.locality.toLowerCase() === input.locality.toLowerCase();
    const streetMismatch =
      inStreetNorm.length >= 3 &&
      candStreetNorm.length >= 3 &&
      !inStreetNorm.includes(candStreetNorm) &&
      !candStreetNorm.includes(inStreetNorm);
    if (streetMismatch && dist > 45) continue;

    const textSim = tokenSimilarity(input.description, `${cand.title} ${cand.summary}`);
    const proximityScore = Math.max(0, 1 - dist / thresholds.maxMeters);
    const streetBonus = !streetMismatch && inStreetNorm.length >= 3 ? 0.2 : 0;
    const localityBonus = sameLocality ? 0.1 : 0;
    const combined = Math.min(1, textSim * 0.45 + proximityScore * 0.35 + streetBonus + localityBonus);

    const reasons = [
      `Same category (${cand.category})`,
      `${Math.round(dist)}m apart (limit ${thresholds.maxMeters}m)`,
      `Text similarity ${(textSim * 100).toFixed(0)}%`,
    ];
    if (!streetMismatch && inStreetNorm.length >= 3) reasons.push('Matching street/lane');
    if (ageDays <= 3) reasons.push('Reported within 3 days');

    if (!best || combined > best.score) {
      best = { cand, score: combined, dist, reasons };
    }
  }

  if (!best) {
    return {
      matchedIncident: null,
      duplicateStatus: 'separate_incident',
      confidence: 0,
      reviewStatus: 'auto',
      distanceMeters: null,
      reasons: ['No nearby open incident matches category, location, and street guardrails.'],
    };
  }

  if (best.score >= 0.52) {
    return {
      matchedIncident: best.cand,
      duplicateStatus: 'likely_duplicate',
      confidence: Number(best.score.toFixed(3)),
      reviewStatus: 'auto',
      distanceMeters: Math.round(best.dist),
      reasons: best.reasons,
    };
  }

  if (best.score >= 0.36) {
    return {
      matchedIncident: best.cand,
      duplicateStatus: 'possible_duplicate',
      confidence: Number(best.score.toFixed(3)),
      reviewStatus: 'needs_review',
      distanceMeters: Math.round(best.dist),
      reasons: [...best.reasons, 'Flagged for manual admin grouping review.'],
    };
  }

  return {
    matchedIncident: null,
    duplicateStatus: 'separate_incident',
    confidence: Number(best.score.toFixed(3)),
    reviewStatus: 'auto',
    distanceMeters: Math.round(best.dist),
    reasons: ['Below grouping confidence threshold; kept separate to prevent false duplicate.'],
  };
}

export function getPriorityLevel(
  score: number,
  thresholds: PriorityConfig['thresholds'] = DEFAULT_PRIORITY_CONFIG.thresholds
): 'Low' | 'Medium' | 'High' | 'Critical' {
  if (score >= thresholds.critical_min) return 'Critical';
  if (score >= thresholds.high_min) return 'High';
  if (score >= thresholds.medium_min) return 'Medium';
  return 'Low';
}

export function calculatePriorityScore(
  params: {
    uniqueReporters: number;
    reportsLast24h: number;
    reportsLast7d: number;
    severity: number;
    safetyFlag: boolean;
    firstReportedAt: string;
    status: string;
    isRecurring: boolean;
  },
  config: PriorityConfig = DEFAULT_PRIORITY_CONFIG
): {
  score: number;
  level: 'Low' | 'Medium' | 'High' | 'Critical';
  breakdown: {
    total: number;
    level: string;
    components: Record<string, number>;
    explanation: string[];
    reports_24h: number;
    reports_7d: number;
    is_recurring: boolean;
    safety_flag: boolean;
    reporter_cap_applied: boolean;
  };
} {
  const w = config.weights;
  const totalWeight =
    w.unique_reporters + w.recent_frequency + w.severity_safety + w.time_unresolved + w.recurrence || 100;
  const scale = (val: number, maxW: number) => (val * maxW * 100) / totalWeight;

  const cap = Math.max(2, config.reporter_cap || 12);
  const cappedReporters = Math.min(params.uniqueReporters, cap);
  const reporterNorm = Math.log1p(cappedReporters) / Math.log1p(cap);
  const reporterPts = scale(reporterNorm, w.unique_reporters);

  const freqNorm = Math.min(1, (params.reportsLast24h * 2 + params.reportsLast7d * 0.5) / 8);
  const freqPts = scale(freqNorm, w.recent_frequency);

  const sevBase = Math.min(1, Math.max(0.2, params.severity / 5));
  const sevNorm = params.safetyFlag ? Math.max(sevBase, 0.95) : sevBase;
  const sevPts = scale(sevNorm, w.severity_safety);

  const isClosed = ['Resolved', 'Closed', 'Rejected'].includes(params.status);
  const ageDays = Math.max(0, (Date.now() - new Date(params.firstReportedAt).getTime()) / 86_400_000);
  const ageNorm = isClosed ? 0 : Math.min(1, ageDays / 21);
  const agePts = scale(ageNorm, w.time_unresolved);

  const recPts = scale(params.isRecurring ? 1 : 0, w.recurrence);

  let total = Math.round(Math.min(100, Math.max(0, reporterPts + freqPts + sevPts + agePts + recPts)));
  const explanation: string[] = [
    `${params.uniqueReporters} unique citizen(s) (${Math.round(reporterPts)} pts)`,
    `${params.reportsLast24h} report(s) in 24h, ${params.reportsLast7d} in 7d (${Math.round(freqPts)} pts)`,
  ];

  // Safety hazard floor ensures urgent review even with 1 report
  if (params.safetyFlag && !isClosed && total < 75) {
    total = 75;
    explanation.unshift('Safety hazard floor applied (urgent review even with 1 report)');
  }
  if (params.isRecurring) {
    explanation.push('Recurring issue detected');
  }
  if (!isClosed && ageDays >= 1) {
    explanation.push(`Unresolved for ${Math.floor(ageDays)} day(s)`);
  }

  const level = getPriorityLevel(total, config.thresholds);
  return {
    score: total,
    level,
    breakdown: {
      total,
      level,
      components: {
        unique_reporters: Math.round(reporterPts),
        recent_frequency: Math.round(freqPts),
        severity_safety: Math.round(sevPts),
        time_unresolved: Math.round(agePts),
        recurrence: Math.round(recPts),
      },
      explanation,
      reports_24h: params.reportsLast24h,
      reports_7d: params.reportsLast7d,
      is_recurring: params.isRecurring,
      safety_flag: params.safetyFlag,
      reporter_cap_applied: params.uniqueReporters > cap,
    },
  };
}

export const CATEGORY_DEPT_MAP: Record<string, { code: string; name: string }> = {
  'Roads and potholes': { code: 'ROADS', name: 'Roads & Transport' },
  'Water leakage': { code: 'WATER', name: 'Water Supply & GVMC' },
  'Drainage and sewage': { code: 'DRAIN', name: 'Drainage & Sewage' },
  'Garbage and sanitation': { code: 'SAN', name: 'Sanitation & Waste' },
  Streetlights: { code: 'LIGHT', name: 'Street Lighting' },
  Electricity: { code: 'ELEC', name: 'Electricity & EPDCL' },
  'Public infrastructure': { code: 'INFRA', name: 'Public Infrastructure' },
  'Other civic issues': { code: 'GEN', name: 'General Civic Desk' },
};

export function getDeptForCategory(category: string): { code: string; name: string } {
  return CATEGORY_DEPT_MAP[category] || { code: 'GEN', name: 'General Civic Desk' };
}
