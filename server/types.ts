export type UserRole = 'citizen' | 'admin';

export const COMPLAINT_CATEGORIES = [
  'Roads and potholes',
  'Water leakage',
  'Drainage and sewage',
  'Garbage and sanitation',
  'Streetlights',
  'Electricity',
  'Public infrastructure',
  'Other civic issues',
] as const;

export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];

export const INCIDENT_STATUSES = [
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Closed',
  'Rejected',
  'Reopened',
  'Duplicate Linked',
] as const;

export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const DUPLICATE_DECISIONS = [
  'likely_duplicate',
  'possible_duplicate',
  'separate_incident',
] as const;

export type DuplicateDecision = (typeof DUPLICATE_DECISIONS)[number];

export const IMAGE_VERIFICATION_STATUSES = [
  'no_suspicious_signals',
  'needs_review',
  'high_suspicion',
  'not_performed',
] as const;

export type ImageVerificationStatus = (typeof IMAGE_VERIFICATION_STATUSES)[number];

export const GENERATED_SAMPLE_IMAGES = {
  pothole: '/src/assets/images/civic_pothole_road_1797941477814.jpg',
  water: '/src/assets/images/civic_water_leak_1797941477650.jpg',
  drainage: '/src/assets/images/civic_drainage_overflow_1797941477791.jpg',
  garbage: '/src/assets/images/civic_garbage_pile_1797941480118.jpg',
  streetlight: '/src/assets/images/civic_broken_streetlight_1797941480190.jpg',
} as const;

export const DEFAULT_MATCHING_CONFIG = {
  name: 'Default Hybrid v1',
  semantic_threshold: 0.78,
  max_distance_meters: 55,
  max_time_window_days: 7,
  image_similarity_threshold: 0.85,
  min_cluster_size: 1,
  require_same_category: true,
  prevent_resolved_merge: true,
};

export const DEFAULT_PRIORITY_WEIGHTS = {
  unique_reporters: 35,
  recent_frequency: 15,
  severity_safety: 30,
  time_unresolved: 10,
  recurrence: 10,
};

export interface PriorityConfig {
  weights: {
    unique_reporters: number;
    recent_frequency: number;
    severity_safety: number;
    time_unresolved: number;
    recurrence: number;
  };
  thresholds: {
    medium_min: number; // default 25 (0-24 Low)
    high_min: number; // default 50 (25-49 Medium)
    critical_min: number; // default 75 (50-74 High, 75-100 Critical)
  };
  reporter_cap: number; // default 12 unique reporters for max 35 pts
}

export const DEFAULT_PRIORITY_CONFIG: PriorityConfig = {
  weights: { ...DEFAULT_PRIORITY_WEIGHTS },
  thresholds: {
    medium_min: 25,
    high_min: 50,
    critical_min: 75,
  },
  reporter_cap: 12,
};

// Category-specific spatial & temporal thresholds for false-duplicate prevention
export const CATEGORY_MATCH_THRESHOLDS: Record<string, { max_distance_meters: number; max_time_window_days: number }> = {
  'Roads and potholes': { max_distance_meters: 55, max_time_window_days: 14 },
  'Water leakage': { max_distance_meters: 45, max_time_window_days: 7 },
  'Drainage and sewage': { max_distance_meters: 60, max_time_window_days: 10 },
  'Garbage and sanitation': { max_distance_meters: 65, max_time_window_days: 5 },
  Streetlights: { max_distance_meters: 30, max_time_window_days: 14 },
  Electricity: { max_distance_meters: 40, max_time_window_days: 5 },
  'Public infrastructure': { max_distance_meters: 60, max_time_window_days: 14 },
  'Other civic issues': { max_distance_meters: 55, max_time_window_days: 7 },
};

export interface MatchingConfig {
  id?: number;
  name: string;
  semantic_threshold: number;
  max_distance_meters: number;
  max_time_window_days: number;
  image_similarity_threshold: number;
  min_cluster_size: number;
  require_same_category: boolean;
  prevent_resolved_merge: boolean;
  is_active?: boolean;
  created_by?: string | null;
  created_at?: string;
}

export interface PriorityBreakdown {
  total: number;
  level: 'Low' | 'Medium' | 'High' | 'Critical';
  components: {
    unique_reporters: number;
    recent_frequency: number;
    severity_safety: number;
    time_unresolved: number;
    recurrence: number;
    // Legacy aliases for compatibility
    severity?: number;
    community_confirmations?: number;
    community_severity?: number;
    age_days?: number;
    public_safety?: number;
    critical_infrastructure?: number;
    evidence_quality?: number;
  };
  reports_24h: number;
  reports_7d: number;
  is_recurring: boolean;
  safety_flag: boolean;
  explanation: string[];
  reporter_cap_applied: boolean;
}

export interface AIProcessingResult {
  language: string;
  translated_text: string;
  category: ComplaintCategory;
  keywords: string[];
  entities: {
    street: string | null;
    landmark: string | null;
    issue_type: string | null;
    area?: string | null;
  };
  severity: number;
  public_safety_impact: number;
  critical_infrastructure: boolean;
  recommended_department_code: string;
  department_reason: string;
  embedding: number[] | null;
  processing_source: 'gemini' | 'local_fallback' | 'queued_retry';
  processing_error?: string | null;
}

export const DEPARTMENT_SEED = [
  {
    code: 'ROADS',
    name: 'Roads and Public Works',
    categories: ['Roads and potholes'],
    contact_email: 'roads@civicpulse.local',
    lead_name: 'S. Venkateswara Rao',
    sla_hours: 72,
  },
  {
    code: 'WATER',
    name: 'Water Supply Department',
    categories: ['Water leakage'],
    contact_email: 'water@civicpulse.local',
    lead_name: 'P. Anitha Reddy',
    sla_hours: 24,
  },
  {
    code: 'DRAINAGE',
    name: 'Drainage Department',
    categories: ['Drainage and sewage'],
    contact_email: 'drainage@civicpulse.local',
    lead_name: 'M. Srinivasulu',
    sla_hours: 48,
  },
  {
    code: 'SANITATION',
    name: 'Sanitation Department',
    categories: ['Garbage and sanitation'],
    contact_email: 'sanitation@civicpulse.local',
    lead_name: 'K. Kavitha Devi',
    sla_hours: 36,
  },
  {
    code: 'ELECTRICAL',
    name: 'Electrical Maintenance',
    categories: ['Streetlights', 'Electricity'],
    contact_email: 'electrical@civicpulse.local',
    lead_name: 'R. Rajeshwar Goud',
    sla_hours: 24,
  },
  {
    code: 'INFRA',
    name: 'Public Infrastructure Cell',
    categories: ['Public infrastructure', 'Other civic issues'],
    contact_email: 'infra@civicpulse.local',
    lead_name: 'V. Lakshmi Narayana',
    sla_hours: 96,
  },
] as const;

export function getCategoryDepartmentCode(category: string): string {
  const lower = category.toLowerCase();
  if (lower.includes('pothole') || lower.includes('road')) return 'ROADS';
  if (lower.includes('water')) return 'WATER';
  if (lower.includes('drain') || lower.includes('sewage')) return 'DRAINAGE';
  if (lower.includes('garbage') || lower.includes('sanitation') || lower.includes('waste')) return 'SANITATION';
  if (lower.includes('streetlight') || lower.includes('electric') || lower.includes('power')) return 'ELECTRICAL';
  return 'INFRA';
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
