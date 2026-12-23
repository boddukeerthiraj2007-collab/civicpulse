import { GoogleGenAI } from '@google/genai';
import {
  COMPLAINT_CATEGORIES,
  getCategoryDepartmentCode,
  type AIProcessingResult,
  type ComplaintCategory,
  type ImageVerificationStatus,
} from './types.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Local deterministic semantic concept map for multilingual fallback & benchmarking
const CONCEPT_GROUPS: Record<string, string[]> = {
  pothole: ['pothole', 'pit', 'crater', 'hole', 'guntha', 'gunta', 'gadda', 'gaddha', 'గుంత', 'గుంతలు', 'गड्ढा', 'गड्ढे', 'broken road', 'damaged road', 'cracked asphalt', 'road damage'],
  road: ['road', 'street', 'asphalt', 'highway', 'tarmac', 'lane', 'sadak', 'roadu', 'రోడ్డు', 'దారి', 'सड़क', 'रास्ता'],
  busstop: ['bus stop', 'bus stand', 'rtc', 'stop', 'station', 'bustop', 'బస్టాప్', 'బస్ స్టాండ్', 'बस स्टॉप', 'बस स्टैंड'],
  water_leak: ['water leak', 'pipeline', 'pipe', 'burst', 'leaking water', 'clean water', 'tap', 'neellu', 'neeru', 'paani', 'pani', 'నీరు', 'నీటి లీకేజీ', 'పైప్', 'పైప్‌లైన్', 'पानी', 'पाइप', 'लीक', 'रिसाव'],
  drainage: ['drain', 'drainage', 'sewage', 'gutter', 'manhole', 'overflow', 'clogged', 'blocked drain', 'naala', 'nala', 'mori', 'డ్రైనేజీ', 'మురుగు', 'మురుగునీరు', 'మ్యాన్‌హోల్', 'नाली', 'सीवेज', 'नाला', 'मैनहोल', 'ఓవర్‌ఫ్లో'],
  garbage: ['garbage', 'trash', 'waste', 'rubbish', 'dump', 'bin', 'dustbin', 'litter', 'smell', 'stink', 'chetha', 'kachra', 'చెత్త', 'డస్ట్‌బిన్', 'దుర్వాసన', 'कचरा', 'कूड़ा', 'डस्टबिन', 'बदबू'],
  streetlight: ['streetlight', 'street light', 'lamp', 'pole', 'dark', 'bulb', 'led', 'not glowing', 'veluguthaledu', 'andhera', 'స్ట్రీట్ లైట్', 'వీధి దీపం', 'లైట్', 'చీకటి', 'स्ट्रीट लाइट', 'लाइट', 'अंधेरा', 'खंभा'],
  electricity: ['electricity', 'power', 'transformer', 'wire', 'spark', 'shock', 'outage', 'current', 'bijli', 'కరెంట్', 'వైర్', 'ట్రాన్స్‌ఫార్మర్', 'విద్యుత్', 'बिजली', 'तार', 'ट्रांसफार्मर'],
  infra: ['footpath', 'bridge', 'bench', 'park', 'divider', 'railing', 'signboard', 'signal', 'traffic', 'ఫుట్‌పాత్', 'సిగ్నల్', 'पार्क', 'फुटपाथ', 'ट्रैफिक'],
  urgent: ['large', 'big', 'huge', 'deep', 'dangerous', 'accident', 'hazard', 'severe', 'pedda', 'bada', 'badi', 'పెద్ద', 'ప్రమాదం', 'లోతైన', 'बड़ा', 'गहरा', 'खतरनाक', 'दुर्घटना'],
  hospital_school: ['school', 'hospital', 'clinic', 'college', 'children', 'ambulance', 'స్కూల్', 'ఆసుపత్రి', 'स्कूल', 'अस्पताल'],
};

const STOP_WORDS = new Set([
  'the', 'is', 'at', 'near', 'a', 'an', 'of', 'in', 'on', 'and', 'to', 'for', 'with', 'there', 'this', 'that',
  'from', 'since', 'very', 'please', 'kindly', 'are', 'was', 'has', 'have', 'been', 'here', 'it', 'by', 'undi',
  'hai', 'mein', 'ke', 'paas', 'daggara', 'nunchi', 'se', 'lo', 'ki', 'ka',
]);

export function detectLanguageLocal(text: string): string {
  const hasTelugu = /[\u0C00-\u0C7F]/.test(text);
  const hasHindi = /[\u0900-\u097F]/.test(text);
  const hasTamil = /[\u0B80-\u0BFF]/.test(text);
  const hasKannada = /[\u0C80-\u0CFF]/.test(text);
  const lower = text.toLowerCase();
  const hasLatin = /[a-z]/.test(lower);
  const mixedTokens = ['daggara', 'undi', 'pedda', 'guntha', 'chetha', 'neellu', 'chala', 'baga', 'paas', 'bada', 'gaddha', 'pani', 'kachra', 'nahi', 'bahut', 'jaldi', 'roadu'];
  const hasMixedKeyword = mixedTokens.some((t) => lower.includes(t));

  if (hasTelugu && hasLatin) return 'Telugu-English (Mixed)';
  if (hasTelugu) return 'Telugu';
  if (hasHindi && hasLatin) return 'Hindi-English (Mixed)';
  if (hasHindi) return 'Hindi';
  if (hasTamil && hasLatin) return 'Tamil-English (Mixed)';
  if (hasTamil) return 'Tamil';
  if (hasKannada && hasLatin) return 'Kannada-English (Mixed)';
  if (hasKannada) return 'Kannada';
  if (hasMixedKeyword) return 'Mixed (Tenglish/Hinglish)';
  return 'English';
}

export function extractLocalKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  const found = new Set<string>();
  for (const [concept, terms] of Object.entries(CONCEPT_GROUPS)) {
    if (terms.some((t) => lower.includes(t))) {
      found.add(concept);
    }
  }
  const tokens = lower
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  for (const tok of tokens.slice(0, 8)) {
    found.add(tok);
  }
  return Array.from(found).slice(0, 10);
}

export function classifyCategoryLocal(text: string): ComplaintCategory {
  const lower = text.toLowerCase();
  if (CONCEPT_GROUPS.pothole.some((t) => lower.includes(t)) || lower.includes('asphalt') || lower.includes('road crater')) {
    return 'Roads and potholes';
  }
  if (CONCEPT_GROUPS.water_leak.some((t) => lower.includes(t)) || lower.includes('water supply')) {
    return 'Water leakage';
  }
  if (CONCEPT_GROUPS.drainage.some((t) => lower.includes(t))) {
    return 'Drainage and sewage';
  }
  if (CONCEPT_GROUPS.garbage.some((t) => lower.includes(t))) {
    return 'Garbage and sanitation';
  }
  if (CONCEPT_GROUPS.streetlight.some((t) => lower.includes(t))) {
    return 'Streetlights';
  }
  if (CONCEPT_GROUPS.electricity.some((t) => lower.includes(t))) {
    return 'Electricity';
  }
  if (CONCEPT_GROUPS.infra.some((t) => lower.includes(t))) {
    return 'Public infrastructure';
  }
  return 'Other civic issues';
}

export function buildLocalEmbedding(text: string, category?: string): number[] {
  const lower = `${text} ${category ?? ''}`.toLowerCase();
  const keys = Object.keys(CONCEPT_GROUPS);
  const vec: number[] = new Array(keys.length + 24).fill(0);

  // Concept dimensions (weighted heavily for cross-lingual matching)
  keys.forEach((key, idx) => {
    const terms = CONCEPT_GROUPS[key];
    let hits = 0;
    for (const term of terms) {
      if (lower.includes(term)) hits += 1;
    }
    vec[idx] = hits > 0 ? 1 + Math.min(hits * 0.25, 1) : 0;
  });

  // Character trigram hash dimensions (captures street names, landmarks, exact phrasing)
  const clean = lower.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const baseIdx = keys.length;
  for (let i = 0; i <= clean.length - 3; i++) {
    const tri = clean.slice(i, i + 3);
    if (tri.trim().length < 2) continue;
    let h = 2166136261;
    for (let j = 0; j < tri.length; j++) {
      h ^= tri.charCodeAt(j);
      h = Math.imul(h, 16777619);
    }
    const bucket = Math.abs(h) % 24;
    vec[baseIdx + bucket] += 0.35;
  }

  // L2 normalize
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm);
  if (norm > 0) {
    return vec.map((v) => Number((v / norm).toFixed(5)));
  }
  return vec;
}

export function cosineSimilarity(a: number[] | null | undefined, b: number[] | null | undefined): number {
  if (!a || !b || a.length === 0 || b.length === 0) return 0;
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB))));
}

export function simpleTokenJaccard(textA: string, textB: string): number {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    );
  const setA = tokenize(textA);
  const setB = tokenize(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const tok of setA) {
    if (setB.has(tok)) inter++;
  }
  return inter / (setA.size + setB.size - inter);
}

function localTranslateFallback(text: string, category: ComplaintCategory): string {
  const lang = detectLanguageLocal(text);
  if (lang === 'English') return text;
  const parts: string[] = [];
  const lower = text.toLowerCase();
  if (CONCEPT_GROUPS.urgent.some((t) => lower.includes(t))) parts.push('Large / severe');
  if (CONCEPT_GROUPS.pothole.some((t) => lower.includes(t))) parts.push('pothole on the road');
  else if (CONCEPT_GROUPS.water_leak.some((t) => lower.includes(t))) parts.push('water pipeline leakage');
  else if (CONCEPT_GROUPS.drainage.some((t) => lower.includes(t))) parts.push('drainage/sewage overflow');
  else if (CONCEPT_GROUPS.garbage.some((t) => lower.includes(t))) parts.push('garbage accumulation');
  else if (CONCEPT_GROUPS.streetlight.some((t) => lower.includes(t))) parts.push('non-working streetlight');
  else if (CONCEPT_GROUPS.electricity.some((t) => lower.includes(t))) parts.push('electricity / exposed wire hazard');
  else parts.push(category.toLowerCase());

  if (CONCEPT_GROUPS.busstop.some((t) => lower.includes(t))) parts.push('near the bus stop');
  if (CONCEPT_GROUPS.hospital_school.some((t) => lower.includes(t))) parts.push('close to a school/hospital');

  return `${parts.join(' ')} (local translation summary — original: ${text.slice(0, 80)})`;
}

export function analyzeComplaintLocal(
  text: string,
  hintCategory?: string,
  street?: string,
  landmark?: string
): AIProcessingResult {
  const language = detectLanguageLocal(text);
  const inferred = classifyCategoryLocal(text);
  const category: ComplaintCategory =
    hintCategory && (COMPLAINT_CATEGORIES as readonly string[]).includes(hintCategory)
      ? (hintCategory as ComplaintCategory)
      : inferred;
  const keywords = extractLocalKeywords(text);
  const lower = text.toLowerCase();
  const isUrgent = CONCEPT_GROUPS.urgent.some((t) => lower.includes(t));
  const isSensitive = CONCEPT_GROUPS.hospital_school.some((t) => lower.includes(t));
  const isElectric = category === 'Electricity';
  const severity = Math.min(5, Math.max(1, (isUrgent ? 4 : 3) + (isElectric || isSensitive ? 1 : 0)));
  const publicSafety = Math.min(5, Math.max(1, isElectric ? 5 : isUrgent || isSensitive ? 4 : 2));
  const criticalInfra = isSensitive || CONCEPT_GROUPS.busstop.some((t) => lower.includes(t)) || lower.includes('main road') || lower.includes('highway');
  const translated = localTranslateFallback(text, category);
  const deptCode = getCategoryDepartmentCode(category);

  return {
    language,
    translated_text: translated,
    category,
    keywords,
    entities: {
      street: street || null,
      landmark: landmark || null,
      issue_type: category,
    },
    severity,
    public_safety_impact: publicSafety,
    critical_infrastructure: criticalInfra,
    recommended_department_code: deptCode,
    department_reason: `Mapped from category "${category}" and detected entities (${keywords.slice(0, 3).join(', ') || 'general civic issue'}).`,
    embedding: buildLocalEmbedding(translated, category),
    processing_source: 'local_fallback',
    processing_error: null,
  };
}

export async function analyzeComplaintWithAI(params: {
  text: string;
  hintCategory?: string;
  street?: string;
  locality?: string;
  landmark?: string;
}): Promise<AIProcessingResult> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ...analyzeComplaintLocal(params.text, params.hintCategory, params.street, params.landmark),
      processing_error: 'GEMINI_API_KEY not configured on server; used local multilingual NLP fallback.',
    };
  }

  try {
    const prompt = [
      'Analyze this civic complaint submitted by a citizen in Visakhapatnam, Andhra Pradesh, India.',
      `Original text: """${params.text}"""`,
      params.hintCategory ? `Citizen-selected category: ${params.hintCategory}` : '',
      params.street ? `Street: ${params.street}` : '',
      params.locality ? `Locality: ${params.locality}` : '',
      params.landmark ? `Landmark: ${params.landmark}` : '',
      'Allowed categories:',
      COMPLAINT_CATEGORIES.join(' | '),
      'Department codes: ROADS, WATER, DRAINAGE, SANITATION, ELECTRICAL, INFRA.',
      'Return structured JSON with accurate language detection (English, Telugu, Hindi, or mixed), clean English translation preserving facts, keywords, extracted street/landmark/issue_type, severity (1-5), public_safety_impact (1-5), critical_infrastructure boolean, recommended_department_code, and concise department_reason.',
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are a municipal civic complaint NLP analyzer. Translate Telugu, Hindi, Tenglish, and Hinglish accurately into natural English. Never fabricate facts not implied by the report.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            language: { type: 'string' },
            translated_text: { type: 'string' },
            category: { type: 'string' },
            keywords: { type: 'array', items: { type: 'string' } },
            street: { type: 'string' },
            landmark: { type: 'string' },
            issue_type: { type: 'string' },
            severity: { type: 'integer' },
            public_safety_impact: { type: 'integer' },
            critical_infrastructure: { type: 'boolean' },
            recommended_department_code: { type: 'string' },
            department_reason: { type: 'string' },
          },
          required: [
            'language',
            'translated_text',
            'category',
            'keywords',
            'severity',
            'public_safety_impact',
            'critical_infrastructure',
            'recommended_department_code',
            'department_reason',
          ],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) throw new Error('Empty model response');
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    const validCategory = (COMPLAINT_CATEGORIES as readonly string[]).includes(String(parsed.category))
      ? (String(parsed.category) as ComplaintCategory)
      : params.hintCategory && (COMPLAINT_CATEGORIES as readonly string[]).includes(params.hintCategory)
        ? (params.hintCategory as ComplaintCategory)
        : classifyCategoryLocal(String(parsed.translated_text ?? params.text));

    const deptCodeRaw = String(parsed.recommended_department_code || '');
    const allowedDepts = new Set(['ROADS', 'WATER', 'DRAINAGE', 'SANITATION', 'ELECTRICAL', 'INFRA']);
    const deptCode = allowedDepts.has(deptCodeRaw) ? deptCodeRaw : getCategoryDepartmentCode(validCategory);

    // Also compute local normalized embedding so it compares cleanly against seeded complaints
    // AND fetch Gemini embedding if available
    const translated = String(parsed.translated_text || params.text);
    let embedding = buildLocalEmbedding(translated, validCategory);

    try {
      const embRes = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: [`${validCategory}: ${translated}`],
      });
      const vec = embRes.embeddings?.[0]?.values;
      if (Array.isArray(vec) && vec.length > 0) {
        embedding = vec;
      }
    } catch {
      // Keep local concept embedding so duplicate matching still works smoothly
    }

    return {
      language: String(parsed.language || detectLanguageLocal(params.text)),
      translated_text: translated,
      category: validCategory,
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String).slice(0, 10) : extractLocalKeywords(translated),
      entities: {
        street: parsed.street ? String(parsed.street) : params.street || null,
        landmark: parsed.landmark ? String(parsed.landmark) : params.landmark || null,
        issue_type: parsed.issue_type ? String(parsed.issue_type) : validCategory,
      },
      severity: Math.min(5, Math.max(1, Number(parsed.severity) || 3)),
      public_safety_impact: Math.min(5, Math.max(1, Number(parsed.public_safety_impact) || 3)),
      critical_infrastructure: Boolean(parsed.critical_infrastructure),
      recommended_department_code: deptCode,
      department_reason: String(parsed.department_reason || `Assigned based on ${validCategory}.`),
      embedding,
      processing_source: 'gemini',
      processing_error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI processing failed';
    return {
      ...analyzeComplaintLocal(params.text, params.hintCategory, params.street, params.landmark),
      processing_source: 'queued_retry',
      processing_error: message,
    };
  }
}

export async function analyzeImageWithAI(params: {
  base64Data: string;
  mimeType: string;
  category: string;
  description: string;
}): Promise<{
  performed: boolean;
  status: ImageVerificationStatus;
  suspicion_score: number;
  summary: string;
  reasons: string[];
}> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      performed: false,
      status: 'not_performed',
      suspicion_score: 0,
      summary: 'AI image detector unavailable (no server API key configured). Check not performed.',
      reasons: ['External vision detector not configured; perceptual reuse check still ran locally.'],
    };
  }

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'image',
          mime_type: params.mimeType,
          data: params.base64Data,
        },
        {
          type: 'text',
          text: `Inspect this civic complaint photo for category "${params.category}" and description "${params.description}". Check: (1) Does it visually depict the reported civic issue? (2) Are there signs of synthetic AI generation, screenshots, or heavy manipulation? Remember: never definitively accuse fraud; return calibrated risk signals only.`,
        },
      ],
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            matches_category: { type: 'boolean' },
            suspicion_score: { type: 'integer' },
            status: { type: 'string' },
            summary: { type: 'string' },
            reasons: { type: 'array', items: { type: 'string' } },
          },
          required: ['matches_category', 'suspicion_score', 'status', 'summary', 'reasons'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) throw new Error('Empty image analysis response');
    const parsed = JSON.parse(raw) as {
      matches_category: boolean;
      suspicion_score: number;
      status: string;
      summary: string;
      reasons: string[];
    };

    const allowed: ImageVerificationStatus[] = ['no_suspicious_signals', 'needs_review', 'high_suspicion'];
    const score = Math.min(100, Math.max(0, Number(parsed.suspicion_score) || 0));
    const status: ImageVerificationStatus = allowed.includes(parsed.status as ImageVerificationStatus)
      ? (parsed.status as ImageVerificationStatus)
      : score >= 65
        ? 'high_suspicion'
        : score >= 30 || !parsed.matches_category
          ? 'needs_review'
          : 'no_suspicious_signals';

    return {
      performed: true,
      status,
      suspicion_score: score,
      summary: String(parsed.summary || 'Visual review completed.'),
      reasons: Array.isArray(parsed.reasons) ? parsed.reasons.map(String) : [],
    };
  } catch (err) {
    return {
      performed: false,
      status: 'not_performed',
      suspicion_score: 0,
      summary: `AI image verification could not complete: ${err instanceof Error ? err.message : 'unknown error'}`,
      reasons: ['Vision check failed and was not fabricated; queued for manual admin inspection.'],
    };
  }
}
