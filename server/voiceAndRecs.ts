import { GoogleGenAI } from '@google/genai';
import { VIZAG_AREA_NAMES, findVizagArea } from '../shared/visakhapatnam.ts';
import { getLanguagePack, type SupportedLangCode } from '../shared/languages.ts';
import {
  analyzeComplaintLocal,
  detectLanguageLocal,
} from './ai.ts';
import { detectSafetyHazard } from './engine.ts';
import {
  COMPLAINT_CATEGORIES,
  getCategoryDepartmentCode,
  type ComplaintCategory,
} from './types.ts';

function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

// Module-scope shared client for text/JSON reasoning
const textAi = isGeminiConfigured()
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY!.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Dedicated module-scope audio client using v1beta for gemini-3.5-transcribe & gemini-3.8-flash-lite-tts
const audioAi = isGeminiConfigured()
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY!.trim(),
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

function getTextClient(): GoogleGenAI | null {
  if (textAi) return textAi;
  if (!isGeminiConfigured()) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!.trim(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getAudioClient(): GoogleGenAI | null {
  if (audioAi) return audioAi;
  if (!isGeminiConfigured()) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY!.trim(),
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface VoiceInterpretation {
  transcript: string;
  detected_language: string;
  language_code: SupportedLangCode;
  translated_text: string;
  category: ComplaintCategory;
  issue_type: string;
  area: string | null;
  street: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  location_unclear: boolean;
  meaning_unclear: boolean;
  clarification_question: string | null;
  severity: number;
  public_safety_impact: number;
  safety_flag: boolean;
  recommended_department_code: string;
  summary_in_language: string;
  processing_source: 'gemini' | 'local_fallback';
  processing_error?: string | null;
}

function findMentionedVizagArea(text: string): string | null {
  const lower = text.toLowerCase();
  const aliases: Array<[string, string]> = [
    ['గాజువాక', 'Gajuwaka'],
    ['गाजुवाका', 'Gajuwaka'],
    ['మధురవాడ', 'Madhurawada'],
    ['मधुरवाड़ा', 'Madhurawada'],
    ['ఎంవీపీ', 'MVP Colony'],
    ['mvp', 'MVP Colony'],
    ['పెందుర్తి', 'Pendurthi'],
    ['పెండుర్తి', 'Pendurthi'],
    ['గోపాలపట్నం', 'Gopalapatnam'],
    ['సీతమ్మధార', 'Seethammadhara'],
    ['ద్వారకా నగర్', 'Dwaraka Nagar'],
    ['జగదాంబ', 'Jagadamba Junction'],
    ['ఆర్కే బీచ్', 'RK Beach'],
    ['రుషికొండ', 'Rushikonda'],
    ['సింహాచలం', 'Simhachalam'],
    ['భీమిలి', 'Bheemili'],
    ['అనకాపల్లి', 'Anakapalle'],
    ['కొమ్మాది', 'Kommadi'],
  ];
  for (const [alias, canonical] of aliases) {
    if (lower.includes(alias.toLowerCase())) return canonical;
  }
  for (const area of VIZAG_AREA_NAMES) {
    if (lower.includes(area.toLowerCase())) return area;
  }
  return null;
}

export async function transcribeVoiceAudio(params: {
  base64Audio: string;
  mimeType: string;
  preferredLang: SupportedLangCode;
}): Promise<{ transcript: string; source: 'gemini' | 'unavailable'; error?: string }> {
  const client = getAudioClient();
  if (!client) {
    return {
      transcript: '',
      source: 'unavailable',
      error: 'Voice transcription service is not configured on the server.',
    };
  }
  const pack = getLanguagePack(params.preferredLang);
  try {
    const interaction = await client.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: params.base64Audio,
          mime_type: params.mimeType,
        },
        {
          type: 'text',
          text: `Transcribe this civic complaint audio accurately in its original spoken language (expected language: ${pack.name}, native script preferred). Do not translate or invent words. Return only the spoken transcript.`,
        },
      ],
      store: false,
    });
    const transcript = interaction.output_text?.trim() || '';
    if (!transcript) {
      return {
        transcript: '',
        source: 'gemini',
        error: 'Audio was too quiet or unclear to transcribe. Please re-record closer to the microphone.',
      };
    }
    return { transcript, source: 'gemini' };
  } catch (err) {
    return {
      transcript: '',
      source: 'unavailable',
      error: err instanceof Error ? err.message : 'Speech-to-text failed',
    };
  }
}

export async function interpretVoiceComplaint(params: {
  transcript: string;
  preferredLang: SupportedLangCode;
  fallbackArea?: string | null;
}): Promise<VoiceInterpretation> {
  const pack = getLanguagePack(params.preferredLang);
  const cleanTranscript = params.transcript.trim();
  const client = getTextClient();

  if (!client) {
    const local = analyzeComplaintLocal(cleanTranscript);
    const area = findMentionedVizagArea(cleanTranscript) || null;
    const areaObj = area ? findVizagArea(area) : null;
    const safetyFlag = detectSafetyHazard(local.translated_text, local.category);
    return {
      transcript: cleanTranscript,
      detected_language: detectLanguageLocal(cleanTranscript) || pack.name,
      language_code: params.preferredLang,
      translated_text: local.translated_text,
      category: local.category,
      issue_type: local.entities.issue_type || local.category,
      area,
      street: null,
      landmark: null,
      latitude: areaObj?.lat ?? null,
      longitude: areaObj?.lng ?? null,
      location_unclear: !area,
      meaning_unclear: cleanTranscript.length < 8,
      clarification_question: !area ? pack.unclearLocationPrompt : null,
      severity: safetyFlag ? Math.max(local.severity, 4) : local.severity,
      public_safety_impact: safetyFlag ? 5 : local.public_safety_impact,
      safety_flag: safetyFlag,
      recommended_department_code: local.recommended_department_code,
      summary_in_language: `${pack.statusLabels.Submitted}: ${local.category}${area ? ` (${area})` : ''}.`,
      processing_source: 'local_fallback',
      processing_error: 'Server AI translation key not configured; used local multilingual NLP fallback.',
    };
  }

  try {
    const prompt = [
      `A citizen in Visakhapatnam, Andhra Pradesh, India submitted a spoken civic complaint.`,
      `Selected language: ${pack.name} (${pack.nativeName})`,
      `Original transcript: """${cleanTranscript}"""`,
      params.fallbackArea ? `Citizen profile/map hint (only if helpful, do NOT fabricate): ${params.fallbackArea}` : '',
      `Known Visakhapatnam areas: ${VIZAG_AREA_NAMES.join(', ')}`,
      `Allowed categories: ${COMPLAINT_CATEGORIES.join(' | ')}`,
      `Allowed department codes: ROADS, WATER, DRAINAGE, SANITATION, ELECTRICAL, INFRA.`,
      `STRICT RULES:`,
      `- Translate accurately into clear English preserving every detail.`,
      `- NEVER invent an area, street, or landmark that the citizen did NOT explicitly mention in the transcript.`,
      `- If no area/street/landmark was spoken, set area/street/landmark to "" and set location_unclear=true.`,
      `- If the speech is fragmentary or ambiguous, set meaning_unclear=true and write a short clarification_question in ${pack.name}.`,
      `- Write summary_in_language in ${pack.name} (1-2 simple sentences so it can be read aloud back to the citizen for confirmation).`,
      `- Flag safety_flag=true for exposed wires, live electricity, open manholes, collapsing structures, gas leaks, or sewage near schools/hospitals.`,
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await client.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction:
        'You are a careful multilingual municipal intake interpreter for Visakhapatnam (GVMC). Never hallucinate locations or details not present in the citizen transcript.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            detected_language: { type: 'string' },
            translated_text: { type: 'string' },
            category: { type: 'string' },
            issue_type: { type: 'string' },
            area: { type: 'string' },
            street: { type: 'string' },
            landmark: { type: 'string' },
            location_unclear: { type: 'boolean' },
            meaning_unclear: { type: 'boolean' },
            clarification_question: { type: 'string' },
            severity: { type: 'integer' },
            public_safety_impact: { type: 'integer' },
            safety_flag: { type: 'boolean' },
            recommended_department_code: { type: 'string' },
            summary_in_language: { type: 'string' },
          },
          required: [
            'detected_language',
            'translated_text',
            'category',
            'issue_type',
            'area',
            'street',
            'landmark',
            'location_unclear',
            'meaning_unclear',
            'severity',
            'public_safety_impact',
            'safety_flag',
            'recommended_department_code',
            'summary_in_language',
          ],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) throw new Error('Empty interpretation response');
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    const validCategory: ComplaintCategory = (COMPLAINT_CATEGORIES as readonly string[]).includes(String(parsed.category))
      ? (String(parsed.category) as ComplaintCategory)
      : analyzeComplaintLocal(String(parsed.translated_text || cleanTranscript)).category;

    const rawArea = String(parsed.area || '').trim();
    const canonicalArea = rawArea ? findVizagArea(rawArea)?.name || findMentionedVizagArea(rawArea) || null : findMentionedVizagArea(cleanTranscript);
    const areaObj = canonicalArea ? findVizagArea(canonicalArea) : null;
    const street = String(parsed.street || '').trim() || null;
    const landmark = String(parsed.landmark || '').trim() || null;
    const locationUnclear = Boolean(parsed.location_unclear) || (!canonicalArea && !street && !landmark);
    const allowedDepts = new Set(['ROADS', 'WATER', 'DRAINAGE', 'SANITATION', 'ELECTRICAL', 'INFRA']);
    const deptRaw = String(parsed.recommended_department_code || '');
    const deptCode = allowedDepts.has(deptRaw) ? deptRaw : getCategoryDepartmentCode(validCategory);
    const translated = String(parsed.translated_text || cleanTranscript);
    const safetyFlag = Boolean(parsed.safety_flag) || detectSafetyHazard(translated, validCategory);

    return {
      transcript: cleanTranscript,
      detected_language: String(parsed.detected_language || pack.name),
      language_code: params.preferredLang,
      translated_text: translated,
      category: validCategory,
      issue_type: String(parsed.issue_type || validCategory),
      area: canonicalArea,
      street,
      landmark,
      latitude: areaObj?.lat ?? null,
      longitude: areaObj?.lng ?? null,
      location_unclear: locationUnclear,
      meaning_unclear: Boolean(parsed.meaning_unclear),
      clarification_question: parsed.clarification_question
        ? String(parsed.clarification_question)
        : locationUnclear
          ? pack.unclearLocationPrompt
          : null,
      severity: Math.min(5, Math.max(1, Number(parsed.severity) || (safetyFlag ? 5 : 3))),
      public_safety_impact: Math.min(5, Math.max(1, Number(parsed.public_safety_impact) || (safetyFlag ? 5 : 3))),
      safety_flag: safetyFlag,
      recommended_department_code: deptCode,
      summary_in_language: String(parsed.summary_in_language || translated),
      processing_source: 'gemini',
      processing_error: null,
    };
  } catch (err) {
    const local = analyzeComplaintLocal(cleanTranscript);
    const area = findMentionedVizagArea(cleanTranscript) || null;
    const areaObj = area ? findVizagArea(area) : null;
    const safetyFlag = detectSafetyHazard(local.translated_text, local.category);
    return {
      transcript: cleanTranscript,
      detected_language: detectLanguageLocal(cleanTranscript) || pack.name,
      language_code: params.preferredLang,
      translated_text: local.translated_text,
      category: local.category,
      issue_type: local.entities.issue_type || local.category,
      area,
      street: null,
      landmark: null,
      latitude: areaObj?.lat ?? null,
      longitude: areaObj?.lng ?? null,
      location_unclear: !area,
      meaning_unclear: cleanTranscript.length < 8,
      clarification_question: !area ? pack.unclearLocationPrompt : null,
      severity: safetyFlag ? Math.max(local.severity, 4) : local.severity,
      public_safety_impact: safetyFlag ? 5 : local.public_safety_impact,
      safety_flag: safetyFlag,
      recommended_department_code: local.recommended_department_code,
      summary_in_language: `${pack.statusLabels.Submitted}: ${local.category}${area ? ` (${area})` : ''}.`,
      processing_source: 'local_fallback',
      processing_error: err instanceof Error ? err.message : 'AI interpretation error',
    };
  }
}

export async function synthesizeSpeech(params: {
  text: string;
  lang: SupportedLangCode;
}): Promise<{ audio_base64: string; mime_type: string; source: 'gemini' | 'unavailable'; error?: string }> {
  const client = getAudioClient();
  if (!client) {
    return { audio_base64: '', mime_type: 'audio/wav', source: 'unavailable', error: 'Server TTS not configured' };
  }
  const pack = getLanguagePack(params.lang);
  try {
    const interaction = await client.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: params.text.slice(0, 600),
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, clear, easy-to-understand civic helpline voice',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: pack.speechCode,
            voice: 'Kore',
          },
        ],
      },
      store: false,
    });
    const data = interaction.output_audio?.data;
    if (!data) {
      return { audio_base64: '', mime_type: 'audio/wav', source: 'unavailable', error: 'No audio returned' };
    }
    return {
      audio_base64: data,
      mime_type: interaction.output_audio?.mime_type || 'audio/wav',
      source: 'gemini',
    };
  } catch (err) {
    return {
      audio_base64: '',
      mime_type: 'audio/wav',
      source: 'unavailable',
      error: err instanceof Error ? err.message : 'TTS generation failed',
    };
  }
}

export async function translateProgressText(params: {
  text: string;
  targetLang: SupportedLangCode;
}): Promise<{ translated: string; source: 'gemini' | 'original' }> {
  if (params.targetLang === 'en' || !params.text.trim()) {
    return { translated: params.text, source: 'original' };
  }
  const client = getTextClient();
  if (!client) return { translated: params.text, source: 'original' };
  const pack = getLanguagePack(params.targetLang);
  try {
    const interaction = await client.interactions.create({
      model: 'gemini-helium',
      input: `Translate this short municipal civic complaint update into clear, polite, everyday ${pack.name} (${pack.nativeName}). Preserve IDs like CMP-123 or INC-123 as-is. Return ONLY the translated text.\n\nText: """${params.text}"""`,
      store: false,
    });
    const out = interaction.output_text?.trim();
    return out ? { translated: out, source: 'gemini' } : { translated: params.text, source: 'original' };
  } catch {
    return { translated: params.text, source: 'original' };
  }
}

export interface IncidentRecInput {
  id: string;
  title: string;
  category: string;
  locality: string;
  street: string;
  landmark: string | null;
  total_complaints: number;
  unique_reporters: number;
  reports_last_24h: number;
  reports_last_7d: number;
  priority_score: number;
  priority_level: string;
  safety_flag: boolean;
  is_recurring: boolean;
  status: string;
  first_reported_at: string;
  recommended_department_code: string;
}

export function buildDeterministicRecommendation(inc: IncidentRecInput): {
  reason: string;
  suggested_action: string;
  suggested_department_code: string;
} {
  const dept = inc.recommended_department_code || getCategoryDepartmentCode(inc.category);
  const ageDays = Math.max(0, Math.round((Date.now() - new Date(inc.first_reported_at).getTime()) / (1000 * 60 * 60 * 24)));
  const reasons: string[] = [];

  if (inc.safety_flag) {
    reasons.push('flagged as an urgent public safety risk requiring immediate inspection');
  }
  if (inc.unique_reporters >= 5) {
    reasons.push(`${inc.unique_reporters} unique citizens (${inc.total_complaints} total reports) have reported this issue`);
  } else if (inc.unique_reporters > 1) {
    reasons.push(`${inc.unique_reporters} unique citizens confirmed this issue (${inc.total_complaints} reports)`);
  } else {
    reasons.push(`reported by ${inc.unique_reporters} citizen`);
  }
  if (inc.reports_last_24h > 0) {
    reasons.push(`${inc.reports_last_24h} new report(s) arrived in the last 24 hours`);
  }
  if (inc.is_recurring) {
    reasons.push('it appears to be recurring after previous action');
  }
  if (ageDays > 0) {
    reasons.push(`it has remained unresolved for ${ageDays} day(s)`);
  }

  const actionByDept: Record<string, string> = {
    ROADS: `Dispatch the Roads & Public Works crew to inspect ${inc.landmark || inc.street}, barricade any hazard zone, and complete pothole/surface repair.`,
    WATER: `Send the Water Supply team to ${inc.landmark || inc.street} to isolate the valve, stop water loss, and repair the damaged pipeline.`,
    DRAINAGE: `Assign the Drainage Department urgently to clear the blockage/overflow at ${inc.landmark || inc.street}, sanitize the surroundings, and secure any open cover.`,
    SANITATION: `Deploy the Sanitation team to clear accumulated waste at ${inc.landmark || inc.street}, disinfect the site, and verify bin pickup schedule.`,
    ELECTRICAL: `Immediately assign Electrical Maintenance to secure any live wiring or fault near ${inc.landmark || inc.street}, make the area safe, and restore lighting/power.`,
    INFRA: `Assign Public Infrastructure Cell engineers to inspect ${inc.landmark || inc.street} and schedule repair with safety signage.`,
  };

  return {
    reason: `Ranked ${inc.priority_level} (${inc.priority_score}/100) because ${reasons.join(', ')}.`,
    suggested_action: actionByDept[dept] || actionByDept.INFRA,
    suggested_department_code: dept,
  };
}

export async function generateAIRecommendationsBatch(
  incidents: IncidentRecInput[]
): Promise<Array<{ incident_id: string; reason: string; suggested_action: string; suggested_department_code: string; source: 'gemini' | 'priority_engine' }>> {
  if (incidents.length === 0) return [];
  const client = getTextClient();
  if (!client) {
    return incidents.map((inc) => ({
      incident_id: inc.id,
      ...buildDeterministicRecommendation(inc),
      source: 'priority_engine',
    }));
  }

  try {
    const compact = incidents.map((inc) => ({
      id: inc.id,
      title: inc.title,
      category: inc.category,
      area: inc.locality,
      location: inc.landmark ? `${inc.landmark}, ${inc.street}` : inc.street,
      total_reports: inc.total_complaints,
      unique_reporters: inc.unique_reporters,
      reports_24h: inc.reports_last_24h,
      priority_score: inc.priority_score,
      priority_level: inc.priority_level,
      safety_flag: inc.safety_flag,
      is_recurring: inc.is_recurring,
      status: inc.status,
      dept: inc.recommended_department_code,
    }));

    const interaction = await client.interactions.create({
      model: 'gemini-helium',
      input: `Analyze ONLY these real unresolved civic incidents from Visakhapatnam and write a crisp, practical recommendation for each.\nDo NOT invent new incidents, counts, or locations.\nReturn JSON array with incident_id, reason (1-2 clear sentences referencing real report counts/safety/age), suggested_action (1 actionable sentence for municipal staff), suggested_department_code (ROADS|WATER|DRAINAGE|SANITATION|ELECTRICAL|INFRA).\n\nIncidents:\n${JSON.stringify(compact)}`,
      system_instruction:
        'You are a municipal operations advisor for Visakhapatnam (GVMC). Provide concise, factual recommendations strictly based on the supplied database records. Never claim to auto-resolve or auto-assign.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              incident_id: { type: 'string' },
              reason: { type: 'string' },
              suggested_action: { type: 'string' },
              suggested_department_code: { type: 'string' },
            },
            required: ['incident_id', 'reason', 'suggested_action', 'suggested_department_code'],
          },
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) throw new Error('Empty AI recommendations');
    const parsed = JSON.parse(raw) as Array<{
      incident_id: string;
      reason: string;
      suggested_action: string;
      suggested_department_code: string;
    }>;
    const byId = new Map(parsed.map((p) => [p.incident_id, p]));
    const allowedDepts = new Set(['ROADS', 'WATER', 'DRAINAGE', 'SANITATION', 'ELECTRICAL', 'INFRA']);

    return incidents.map((inc) => {
      const aiRec = byId.get(inc.id);
      if (aiRec && aiRec.reason && aiRec.suggested_action) {
        return {
          incident_id: inc.id,
          reason: aiRec.reason,
          suggested_action: aiRec.suggested_action,
          suggested_department_code: allowedDepts.has(aiRec.suggested_department_code)
            ? aiRec.suggested_department_code
            : inc.recommended_department_code || getCategoryDepartmentCode(inc.category),
          source: 'gemini',
        };
      }
      return {
        incident_id: inc.id,
        ...buildDeterministicRecommendation(inc),
        source: 'priority_engine',
      };
    });
  } catch {
    return incidents.map((inc) => ({
      incident_id: inc.id,
      ...buildDeterministicRecommendation(inc),
      source: 'priority_engine',
    }));
  }
}
