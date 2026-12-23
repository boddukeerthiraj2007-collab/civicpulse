import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ClipboardList,
  Image as ImageIcon,
  LocateFixed,
  MapPin,
  Plus,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useSupabase } from '../lib/SupabaseContext';
import {
  fetchCitizenComplaints,
  fetchPublicNearbyIncidents,
  submitComplaintToSupabase,
} from '../lib/supabaseService';
import { getDeptForCategory } from '../lib/complaintScoring';
import { validateComplaintImage } from '../lib/supabaseStorage';
import { compressFileToDataUrl, computePerceptualHash } from '../lib/imageHash';
import {
  VIZAG_AREAS,
  findVizagArea,
} from '../../shared/visakhapatnam';
import {
  getLocalizedPriority,
  getLocalizedStatus,
  type SupportedLangCode,
} from '../../shared/languages';
import { speakText } from '../lib/speech';
import {
  CATEGORIES,
  formatRelativeAge,
  formatShortDate,
  getPriorityTextClass,
  getStatusTextClass,
  type ComplaintItem,
  type IncidentSummary,
  type User,
  type VoiceAnalysisResult,
} from '../types';
import ComplaintImage from './ComplaintImage';
import LeafletMap from './LeafletMap';
import VoiceComplaintPanel from './VoiceComplaintPanel';

interface CitizenPortalProps {
  user: User | null;
  onRequestAuth: (tab?: 'demo' | 'login' | 'register') => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  externalSubTab?: 'nearby' | 'report' | 'mine';
  onSubTabChange?: (tab: 'nearby' | 'report' | 'mine') => void;
  hideHeaderTabs?: boolean;
  onTrackComplaint?: (complaintId: string) => void;
  onSubmitted?: (complaintId: string) => void;
}

interface SubmissionResult {
  complaint_id: string;
  incident_id: string;
  was_grouped?: boolean;
  duplicate_message?: string | null;
  incident?: {
    status?: string;
    priority_level?: string;
    priority_score?: number;
    total_complaints?: number;
    unique_reporters?: number;
    department_name?: string;
  };
  ai_analysis: {
    language: string;
    original_text: string;
    translated_text: string;
    category: string;
    keywords: string[];
    severity: number;
    recommended_department_code: string;
    department_reason: string;
    processing_source: string;
    processing_error?: string | null;
  };
  duplicate_check: {
    decision: string;
    matched_incident_id: string | null;
    matched_incident_title: string | null;
    combined_score: number;
    semantic_score: number;
    distance_meters: number;
    reasons: string[];
  };
  image_verification: {
    status: string;
    suspicion_score: number;
    ai_detector_performed: boolean;
    summary: string;
    reasons: string[];
  };
}

const CITY_AREAS = VIZAG_AREAS.filter((a) => a.zone === 'city');
const OUTER_AREAS = VIZAG_AREAS.filter((a) => a.zone === 'outer');

const MULTILINGUAL_PRESETS = [
  {
    label: 'Telugu',
    category: 'Roads and potholes',
    street: 'NH-16 Gajuwaka Main Road',
    locality: 'Gajuwaka',
    landmark: 'Gajuwaka Junction',
    lat: 17.69893,
    lng: 83.21852,
    text: 'గాజువాక జంక్షన్ దగ్గర రోడ్డుపై పెద్ద గుంత ఉంది, వర్షపు నీరు నిండి ప్రమాదంగా ఉంది.',
  },
  {
    label: 'Hindi',
    category: 'Roads and potholes',
    street: 'NH-16 Gajuwaka Main Road',
    locality: 'Gajuwaka',
    landmark: 'Gajuwaka Junction',
    lat: 17.69894,
    lng: 83.21854,
    text: 'गाजुवाका जंक्शन के पास बड़ा गड्ढा है, आने-जाने वालों को बहुत खतरा है।',
  },
  {
    label: 'Mixed',
    category: 'Roads and potholes',
    street: 'NH-16 Gajuwaka Main Road',
    locality: 'Gajuwaka',
    landmark: 'Gajuwaka Junction',
    lat: 17.69891,
    lng: 83.21849,
    text: 'Gajuwaka junction daggara pedda pothole undi, bikes slip avthunnayi please fix soon.',
  },
  {
    label: 'Different Street',
    category: 'Roads and potholes',
    street: 'BC Road',
    locality: 'Gajuwaka',
    landmark: 'Old Gajuwaka Bus Stop',
    lat: 17.6948,
    lng: 83.2155,
    text: 'There is a large pothole near Old Gajuwaka Bus Stop on BC Road causing traffic slowdowns.',
  },
];

export default function CitizenPortal({
  user,
  onRequestAuth,
  onNotify,
  externalSubTab,
  onSubTabChange,
  hideHeaderTabs = false,
  onTrackComplaint,
  onSubmitted,
}: CitizenPortalProps) {
  const { supabaseUser, isConfigured: isSupabaseConfigured } = useSupabase();
  const [subTab, setSubTab] = useState<'nearby' | 'report' | 'mine'>(externalSubTab || 'nearby');
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [myComplaints, setMyComplaints] = useState<ComplaintItem[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [filterCategory, setFilterCategory] = useState('');
  const [filterLocality, setFilterLocality] = useState('');

  // Verify Modal
  const [verifyTarget, setVerifyTarget] = useState<IncidentSummary | null>(null);
  const [verifyType, setVerifyType] = useState<'confirm_exists' | 'appears_resolved' | 'location_mismatch'>('confirm_exists');
  const [verifySeverity, setVerifySeverity] = useState(4);
  const [verifyComment, setVerifyComment] = useState('');
  const [submittingVerify, setSubmittingVerify] = useState(false);

  // Complaint Form & Voice Mode
  const [preferredLang, setPreferredLang] = useState<SupportedLangCode>('te');
  const [inputMode, setInputMode] = useState<'text' | 'voice'>('text');
  const [voiceConfirmed, setVoiceConfirmed] = useState(false);
  const [issueType, setIssueType] = useState('');
  const [category, setCategory] = useState<string>(CATEGORIES[0]);
  const [description, setDescription] = useState('');
  const [street, setStreet] = useState('NH-16 Gajuwaka Main Road');
  const [locality, setLocality] = useState<string>('Gajuwaka');
  const [landmark, setLandmark] = useState('Gajuwaka Junction');
  const [lat, setLat] = useState(17.69892);
  const [lng, setLng] = useState(83.21851);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(14);
  const [manualPin, setManualPin] = useState(false);
  const [nearbyMatches, setNearbyMatches] = useState<IncidentSummary[]>([]);
  const [forceSeparate, setForceSeparate] = useState(false);
  const [linkIncidentId, setLinkIncidentId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<
    Array<{
      data_url: string;
      preview_url: string;
      file: File;
      source_type: 'camera_capture' | 'upload';
      phash: string;
    }>
  >([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [result, setResult] = useState<SubmissionResult | null>(null);

  // Camera capture
  const [cameraOpen, setCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (externalSubTab && externalSubTab !== subTab) {
      setSubTab(externalSubTab);
    }
  }, [externalSubTab]);

  const switchTab = (next: 'nearby' | 'report' | 'mine') => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  const loadFeed = async () => {
    setLoadingFeed(true);
    try {
      if (isSupabaseConfigured) {
        const data = await fetchPublicNearbyIncidents({
          category: filterCategory || undefined,
          locality: filterLocality || undefined,
          limit: 36,
        });
        setIncidents(data);
        return;
      }
      const qs = new URLSearchParams();
      if (filterCategory) qs.set('category', filterCategory);
      if (filterLocality) qs.set('locality', filterLocality);
      qs.set('limit', '36');
      const data = await apiFetch<IncidentSummary[]>(`/api/incidents/public?${qs.toString()}`);
      setIncidents(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load nearby incidents', 'error');
    } finally {
      setLoadingFeed(false);
    }
  };

  const loadMine = async () => {
    if (!user) return;
    try {
      if (supabaseUser) {
        const data = await fetchCitizenComplaints(supabaseUser.id);
        setMyComplaints(data);
        return;
      }
      const data = await apiFetch<ComplaintItem[]>('/api/complaints/mine');
      setMyComplaints(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load your complaints', 'error');
    }
  };

  useEffect(() => {
    void loadFeed();
  }, [filterCategory, filterLocality, user?.id, isSupabaseConfigured]);

  useEffect(() => {
    if (subTab === 'mine' && user) {
      void loadMine();
    }
  }, [subTab, user?.id, supabaseUser]);

  useEffect(() => {
    if (subTab !== 'report') return;
    const timer = setTimeout(async () => {
      try {
        if (isSupabaseConfigured) {
          const data = await fetchPublicNearbyIncidents({
            lat,
            lng,
            radiusMeters: 500,
            category: category || undefined,
            limit: 12,
          });
          setNearbyMatches(data);
          return;
        }
        const data = await apiFetch<IncidentSummary[]>(
          `/api/incidents/nearby?lat=${lat}&lng=${lng}&radius=500&category=${encodeURIComponent(category)}`
        );
        setNearbyMatches(data);
      } catch (err) {
        setNearbyMatches([]);
        if (isSupabaseConfigured && err instanceof Error) {
          onNotify(err.message, 'error');
        }
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [lat, lng, category, subTab, isSupabaseConfigured]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      onNotify('Browser geolocation is unavailable on this device.', 'error');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setGpsAccuracy(Math.round(pos.coords.accuracy));
        setManualPin(false);
        onNotify(`GPS acquired (±${Math.round(pos.coords.accuracy)}m accuracy).`, 'success');
      },
      () => {
        onNotify('Location permission declined. Click directly on the map to place your pin.', 'error');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const openCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 60);
    } catch {
      onNotify('Camera access denied or unavailable. Use file upload instead.', 'error');
    }
  };

  const closeCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOpen(false);
  };

  const captureFrame = async () => {
    if (!videoRef.current) return;
    setImageError(null);
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth || 640;
    canvas.height = videoRef.current.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85)
    );
    if (!blob) {
      setImageError('Could not capture photo from camera.');
      return;
    }
    const file = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
    const previewUrl = URL.createObjectURL(file);
    const phash = await computePerceptualHash(dataUrl);
    setPhotos((prev) => [
      ...prev.slice(0, 2),
      { data_url: dataUrl, preview_url: previewUrl, file, source_type: 'camera_capture', phash },
    ]);
    closeCamera();
    onNotify('Live photo captured and ready for upload.', 'success');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImageError(null);
    try {
      validateComplaintImage(file);
      const previewUrl = URL.createObjectURL(file);
      const dataUrl = await compressFileToDataUrl(file);
      const phash = await computePerceptualHash(dataUrl);
      setPhotos((prev) => [
        ...prev.slice(0, 2),
        { data_url: dataUrl, preview_url: previewUrl, file, source_type: 'upload', phash },
      ]);
      onNotify(`Photo "${file.name}" attached (${(file.size / 1024).toFixed(0)} KB).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to attach photo';
      setImageError(msg);
      onNotify(msg, 'error');
    }
  };

  const submitComplaintPayload = async (overrides?: {
    category?: string;
    description?: string;
    street?: string;
    locality?: string;
    landmark?: string;
    lat?: number;
    lng?: number;
    inputMode?: 'text' | 'voice';
    voiceConfirmed?: boolean;
    issueType?: string;
  }) => {
    if (!user) {
      onRequestAuth('demo');
      return;
    }
    if (submittingRef.current) return; // Prevent duplicate submissions
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    setUploadProgress(null);
    setResult(null);
    try {
      const finalCategory = overrides?.category || category;
      const finalDescription = overrides?.description || description;
      const finalStreet = overrides?.street || street;
      const finalLocality = overrides?.locality || locality;
      const finalLandmark = overrides?.landmark ?? landmark;
      const finalLat = overrides?.lat ?? lat;
      const finalLng = overrides?.lng ?? lng;
      const finalInputMode = overrides?.inputMode || inputMode;
      const finalVoiceConfirmed = overrides?.voiceConfirmed ?? voiceConfirmed;
      const finalIssueType = overrides?.issueType || issueType || undefined;

      let res: SubmissionResult;
      if (supabaseUser) {
        const primaryFile = photos[0]?.file ?? null;
        if (primaryFile) setUploadProgress(2);
        const sbRes = await submitComplaintToSupabase(
          {
            category: finalCategory,
            issueType: finalIssueType,
            title: `${finalCategory} — ${finalLandmark || finalStreet}`,
            description: finalDescription,
            translatedText: finalDescription,
            language: preferredLang,
            preferredLanguage: preferredLang,
            inputMode: finalInputMode,
            voiceConfirmed: finalVoiceConfirmed,
            street: finalStreet,
            locality: finalLocality,
            landmark: finalLandmark || undefined,
            latitude: finalLat,
            longitude: finalLng,
            imageFile: primaryFile,
          },
          supabaseUser.id,
          (pct) => setUploadProgress(pct)
        );
        const dept = getDeptForCategory(finalCategory);
        res = {
          complaint_id: sbRes.complaintId,
          incident_id: sbRes.incidentId,
          was_grouped: sbRes.wasGrouped,
          duplicate_message: sbRes.wasGrouped
            ? 'Similar issue already reported nearby. Your report has been added to the existing incident.'
            : null,
          incident: {
            status: 'Submitted',
            priority_level: sbRes.priorityLevel,
            priority_score: sbRes.priorityScore,
            total_complaints: sbRes.complaintCount,
            unique_reporters: sbRes.uniqueReporters,
            department_name: dept.name,
          },
          ai_analysis: {
            language: preferredLang,
            original_text: finalDescription,
            translated_text: finalDescription,
            category: finalCategory,
            keywords: [],
            severity: sbRes.priorityLevel === 'Critical' ? 5 : 3,
            recommended_department_code: dept.code,
            department_reason: `Routed to ${dept.name} and saved to Supabase PostgreSQL.`,
            processing_source: 'supabase_rpc',
          },
          duplicate_check: {
            decision: sbRes.duplicateStatus,
            matched_incident_id: sbRes.wasGrouped ? sbRes.incidentId : null,
            matched_incident_title: null,
            combined_score: sbRes.confidence,
            semantic_score: sbRes.confidence,
            distance_meters: sbRes.distanceMeters ?? 0,
            reasons: sbRes.reasons,
          },
          image_verification: {
            status: sbRes.imagePath ? 'stored_private' : 'not_performed',
            suspicion_score: 0,
            ai_detector_performed: false,
            summary: sbRes.imagePath
              ? `Uploaded securely to private Supabase Storage (${sbRes.imagePath}).`
              : 'No photo attached.',
            reasons: [],
          },
        };
      } else {
        res = await apiFetch<SubmissionResult>('/api/complaints', {
          method: 'POST',
          body: JSON.stringify({
            category: finalCategory,
            description: finalDescription,
            street: finalStreet,
            locality: finalLocality,
            landmark: finalLandmark,
            latitude: finalLat,
            longitude: finalLng,
            gps_accuracy_meters: gpsAccuracy ?? undefined,
            location_manually_adjusted: manualPin,
            force_separate: forceSeparate,
            link_incident_id: linkIncidentId || undefined,
            input_mode: finalInputMode,
            preferred_language: preferredLang,
            voice_confirmed: finalVoiceConfirmed,
            issue_type: finalIssueType,
            images: photos.map((p) => ({
              data_url: p.data_url,
              source_type: p.source_type,
              phash: p.phash,
            })),
          }),
        });
      }
      photos.forEach((p) => URL.revokeObjectURL(p.preview_url));
      setResult(res);
      setDescription('');
      setPhotos([]);
      setUploadProgress(null);
      setForceSeparate(false);
      setLinkIncidentId(null);
      setInputMode('text');
      setVoiceConfirmed(false);
      setIssueType('');
      onNotify(
        res.was_grouped
          ? `Report added to existing incident ${res.incident_id} (${res.incident?.total_complaints || ''} total reports).`
          : `Complaint ${res.complaint_id} processed and assigned to ${res.incident_id}.`,
        'success'
      );
      if (res.duplicate_message) {
        void speakText(res.duplicate_message, preferredLang, { allowServerTts: true });
      }
      onSubmitted?.(res.complaint_id);
      void loadFeed();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Submission failed';
      setSubmitError(msg);
      setUploadProgress(null);
      onNotify(msg, 'error');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitComplaintPayload();
  };

  const handleVoiceInterpreted = (v: VoiceAnalysisResult) => {
    setInputMode('voice');
    setVoiceConfirmed(true);
    setDescription(v.transcript);
    setIssueType(v.issue_type || '');
    if ((CATEGORIES as readonly string[]).includes(v.category)) {
      setCategory(v.category);
    }
    if (v.area) {
      setLocality(v.area);
      const found = findVizagArea(v.area);
      if (found) {
        setLat(v.latitude ?? found.lat);
        setLng(v.longitude ?? found.lng);
        setStreet(v.street || found.streets[0] || street);
        setLandmark(v.landmark || found.landmarks[0] || landmark);
        setManualPin(false);
      }
    } else {
      if (v.street) setStreet(v.street);
      if (v.landmark) setLandmark(v.landmark);
    }
  };

  const handleVoiceDirectSubmit = async (v: VoiceAnalysisResult) => {
    const resolvedArea = v.area || locality;
    const found = findVizagArea(resolvedArea);
    await submitComplaintPayload({
      category: (CATEGORIES as readonly string[]).includes(v.category) ? v.category : category,
      description: v.transcript,
      locality: resolvedArea,
      street: v.street || street || found?.streets[0] || resolvedArea,
      landmark: v.landmark || landmark || '',
      lat: v.latitude ?? lat,
      lng: v.longitude ?? lng,
      inputMode: 'voice',
      voiceConfirmed: true,
      issueType: v.issue_type,
    });
  };

  const submitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequestAuth('demo');
      return;
    }
    if (!verifyTarget) return;
    setSubmittingVerify(true);
    try {
      await apiFetch(`/api/incidents/${verifyTarget.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          verification_type: verifyType,
          severity_rating: verifySeverity,
          comment: verifyComment,
        }),
      });
      onNotify('Community verification recorded separately from submissions.', 'success');
      setVerifyTarget(null);
      setVerifyComment('');
      void loadFeed();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save verification', 'error');
    } finally {
      setSubmittingVerify(false);
    }
  };

  const handleConfirmResolution = async (incidentId: string, resolved: boolean) => {
    if (!user) {
      onRequestAuth('demo');
      return;
    }
    try {
      await apiFetch(`/api/incidents/${incidentId}/confirm-resolution`, {
        method: 'POST',
        body: JSON.stringify({
          resolved,
          note: resolved ? 'Confirmed resolved from Citizen Portal.' : 'Reported issue still persists.',
        }),
      });
      onNotify(
        resolved
          ? 'Thank you for confirming the resolution.'
          : 'Incident flagged for administrator review.',
        'success'
      );
      void loadMine();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  return (
    <div className={hideHeaderTabs ? 'space-y-4' : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-12'}>
      {/* Sub-navigation bar & quick report button */}
      {!hideHeaderTabs && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Citizen Civic Portal</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Report issues in English, Telugu, Hindi, or mixed text · Synthetic Visakhapatnam demonstration dataset
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'nearby', label: 'Nearby Issues' },
                  { id: 'report', label: 'Report Issue' },
                  { id: 'mine', label: 'My Complaints' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => switchTab(t.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {subTab !== 'report' && (
              <button
                type="button"
                onClick={() => switchTab('report')}
                className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                New Report
              </button>
            )}
          </div>
        </div>
      )}

      {/* NEARBY ISSUES FEED */}
      {subTab === 'nearby' && (
        <div className="pt-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-teal-600"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={filterLocality}
              onChange={(e) => setFilterLocality(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-teal-600"
            >
              <option value="">All Visakhapatnam Areas</option>
              <optgroup label="Main City Areas">
                {CITY_AREAS.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </optgroup>
              <optgroup label="Nearby Outer Areas">
                {OUTER_AREAS.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </optgroup>
            </select>
            <div className="text-xs text-slate-500 md:ml-auto tabular-nums">
              Showing {incidents.length} public incidents in Visakhapatnam (approximate coordinates for reporter privacy)
            </div>
          </div>

          <LeafletMap
            mode="hotspots"
            incidents={incidents}
            showHeatmap
            showLegend
            showAreaSearch
            selectedArea={filterLocality}
            onAreaSelect={(area) => setFilterLocality(area)}
            heightClass="h-[320px]"
            onSelectIncident={(inc) => {
              setVerifyTarget(inc);
              setVerifyType(inc.my_verification?.verification_type || 'confirm_exists');
              setVerifySeverity(inc.my_verification?.severity_rating || 4);
            }}
          />

          {loadingFeed ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {incidents.map((inc) => (
                <article
                  key={inc.id}
                  className="bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col hover:border-slate-300 transition-colors"
                >
                  <div className="aspect-[16/9] bg-slate-100 relative overflow-hidden">
                    {inc.image_url ? (
                      <ComplaintImage
                        src={inc.image_url}
                        alt={inc.title}
                        className="w-full h-full object-cover"
                        showStorageBadge
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-slate-500 px-4 text-center">
                        <ImageIcon className="w-6 h-6 mb-1.5 opacity-60" />
                        <span className="text-xs font-medium">{inc.category}</span>
                      </div>
                    )}
                  </div>

                  <div className="p-4 flex flex-col flex-1">
                    <div className="text-xs text-slate-500 flex items-center flex-wrap gap-1.5 mb-1">
                      <span>{inc.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className={`font-medium ${getPriorityTextClass(inc.priority_level)}`}>
                        {inc.priority_level}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatRelativeAge(inc.first_reported_at)}</span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-900 leading-snug mb-1.5">
                      {inc.title}
                    </h3>
                    <p className="text-xs text-slate-600 line-clamp-2 mb-3">
                      {inc.street}, {inc.locality}
                    </p>

                    <div className="mt-auto pt-3 border-t border-slate-100 space-y-2.5">
                      <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                        <span className={`font-medium ${getStatusTextClass(inc.status)}`}>{inc.status}</span>
                        <span>
                          {inc.unique_reporters} unique · {inc.community_confirmations} confirmed
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (!user) {
                              onRequestAuth('demo');
                              return;
                            }
                            setVerifyTarget(inc);
                            setVerifyType(inc.my_verification?.verification_type || 'confirm_exists');
                            setVerifySeverity(inc.my_verification?.severity_rating || 4);
                          }}
                          className="flex-1 py-2 px-3 text-xs font-medium rounded-lg border border-slate-200 hover:border-teal-600 hover:text-teal-700 text-slate-700 transition-colors whitespace-nowrap cursor-pointer min-h-[40px]"
                        >
                          {inc.my_verification ? 'Update verification' : 'Verify issue'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCategory(inc.category);
                            setLocality(inc.locality);
                            setStreet(inc.street);
                            setLandmark(inc.landmark || '');
                            setLat(inc.latitude);
                            setLng(inc.longitude);
                            setLinkIncidentId(inc.id);
                            switchTab('report');
                          }}
                          className="py-2 px-3 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer min-h-[40px]"
                        >
                          Add report
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* REPORT COMPLAINT */}
      {subTab === 'report' && (
        <div className="pt-6 space-y-6">
          <VoiceComplaintPanel
            user={user}
            preferredLang={preferredLang}
            onLangChange={setPreferredLang}
            fallbackArea={locality}
            onRequestAuth={onRequestAuth}
            onNotify={onNotify}
            onInterpreted={handleVoiceInterpreted}
            onSubmitDirectly={handleVoiceDirectSubmit}
            submittingDirectly={submitting}
          />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form onSubmit={handleSubmitComplaint} className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Submit a Civic Complaint</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Speak above or type in Telugu, Hindi, English, Tamil, Kannada, or mixed text
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {MULTILINGUAL_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setCategory(p.category);
                      setStreet(p.street);
                      setLocality(p.locality);
                      setLandmark(p.landmark);
                      setLat(p.lat);
                      setLng(p.lng);
                      setDescription(p.text);
                      setManualPin(false);
                      setLinkIncidentId(null);
                      setForceSeparate(false);
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {linkIncidentId && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900">
                <span>Adding report linked to existing incident <strong className="font-mono">{linkIncidentId}</strong></span>
                <button
                  type="button"
                  onClick={() => setLinkIncidentId(null)}
                  className="text-teal-700 underline cursor-pointer whitespace-nowrap"
                >
                  Clear link
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Complaint Sector / Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Area / Locality (Visakhapatnam)</label>
                <select
                  value={locality}
                  onChange={(e) => {
                    const next = e.target.value;
                    setLocality(next);
                    const found = findVizagArea(next);
                    if (found) {
                      setLat(found.lat);
                      setLng(found.lng);
                      if (found.streets[0]) setStreet(found.streets[0]);
                      if (found.landmarks[0]) setLandmark(found.landmarks[0]);
                      setManualPin(false);
                    }
                  }}
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                >
                  <optgroup label="Main City Areas">
                    {CITY_AREAS.map((a) => (
                      <option key={a.name} value={a.name}>{a.name}</option>
                    ))}
                  </optgroup>
                  <optgroup label="Nearby Outer Areas">
                    {OUTER_AREAS.map((a) => (
                      <option key={a.name} value={a.name}>{a.name}</option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Description (English, తెలుగు, हिन्दी, or mixed Tenglish/Hinglish)
              </label>
              <textarea
                required
                minLength={5}
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the civic issue in your own language..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600 leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Street / Road</label>
                <input
                  type="text"
                  required
                  value={street}
                  onChange={(e) => setStreet(e.target.value)}
                  placeholder="NH-16 Gajuwaka Main Road"
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nearest Landmark (optional)</label>
                <input
                  type="text"
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="Gajuwaka Junction"
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>
            </div>

            {/* Location Picker */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-teal-700" />
                  Location Pin ({lat.toFixed(5)}, {lng.toFixed(5)})
                  {manualPin ? ' · Manually adjusted' : gpsAccuracy ? ` · ±${gpsAccuracy}m` : ''}
                </label>
                <button
                  type="button"
                  onClick={handleLocateMe}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-200 bg-teal-50/50 hover:bg-teal-50 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <LocateFixed className="w-3.5 h-3.5" />
                  Use Browser GPS
                </button>
              </div>
              <LeafletMap
                mode="picker"
                lat={lat}
                lng={lng}
                accuracyMeters={gpsAccuracy}
                showAreaSearch
                heightClass="h-[240px]"
                onChange={(newLat, newLng) => {
                  setLat(newLat);
                  setLng(newLng);
                  setManualPin(true);
                }}
              />
              <p className="text-xs text-slate-500">Click anywhere on the map to adjust the pin if GPS accuracy drifts.</p>
            </div>

            {/* Live Camera & Photos */}
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700">Photo Evidence (Live Camera Preferred)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={openCamera}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Capture Live
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    Upload Photo
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleFileUpload} />
                  </label>
                </div>
              </div>

              {cameraOpen && (
                <div className="rounded-xl overflow-hidden border border-slate-300 bg-slate-900 relative">
                  <video ref={videoRef} playsInline muted className="w-full h-56 object-cover" />
                  <div className="flex items-center justify-center gap-3 p-3 bg-slate-950">
                    <button
                      type="button"
                      onClick={captureFrame}
                      className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-500 rounded-lg cursor-pointer"
                    >
                      Take Snapshot
                    </button>
                    <button
                      type="button"
                      onClick={closeCamera}
                      className="px-4 py-2 text-xs font-medium text-slate-200 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {imageError && (
                <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {imageError}
                </div>
              )}

              {photos.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  {photos.map((p, idx) => (
                    <div key={idx} className="relative w-28 h-24 rounded-lg overflow-hidden border border-slate-200">
                      <img src={p.preview_url} alt={`Evidence preview ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(p.preview_url);
                          setPhotos((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer"
                        aria-label="Remove photo"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <div className="absolute bottom-0 inset-x-0 bg-slate-900/70 text-[10px] text-white px-1.5 py-0.5 truncate">
                        {p.source_type === 'camera_capture' ? 'Live camera' : `${(p.file.size / 1024).toFixed(0)} KB`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Accepts JPG, JPEG, PNG, or WebP up to 5 MB. Stored privately in Supabase Storage.
              </p>
            </div>

            {uploadProgress !== null && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-teal-800 font-medium">
                  <span>Uploading photo to private storage...</span>
                  <span className="tabular-nums">{uploadProgress}%</span>
                </div>
                <div className="w-full h-2 rounded-full bg-teal-100 overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {submitError && (
              <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {submitError}
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={forceSeparate}
                onChange={(e) => setForceSeparate(e.target.checked)}
                className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
              />
              Submit as a separate incident (do not auto-merge with nearby reports)
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 flex items-center justify-center gap-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            >
              <Send className="w-4 h-4" />
              {submitting
                ? uploadProgress !== null && uploadProgress < 100
                  ? `Uploading image (${uploadProgress}%)...`
                  : 'Saving complaint...'
                : user
                ? 'Submit Complaint'
                : 'Sign In & Submit Complaint'}
            </button>
          </form>

          {/* Right Column: Nearby Existing Complaints + AI Submission Result */}
          <div className="lg:col-span-5 space-y-5">
            {result && (
              <div className="bg-white rounded-2xl border border-teal-200 p-5 space-y-4">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <div className="text-xs font-medium text-teal-700">Processed Successfully</div>
                    <h3 className="text-base font-semibold text-slate-900 mt-0.5 font-mono">
                      {result.complaint_id} → {result.incident_id}
                    </h3>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-teal-600 shrink-0" />
                </div>

                {result.was_grouped && result.duplicate_message && (
                  <div className="rounded-xl bg-teal-50 border border-teal-300 px-3.5 py-2.5 text-xs text-teal-900 leading-relaxed">
                    <strong>Linked to Existing Incident:</strong> {result.duplicate_message}
                  </div>
                )}

                {result.incident && (
                  <div className="grid grid-cols-3 gap-2 text-center text-xs bg-slate-50 rounded-xl p-2.5 border border-slate-100 tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-500">Status</div>
                      <div className={`font-semibold ${getStatusTextClass(result.incident.status)}`}>
                        {getLocalizedStatus(result.incident.status, preferredLang)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Reports</div>
                      <div className="font-semibold text-slate-900">
                        {result.incident.total_complaints || 1}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Priority</div>
                      <div className={`font-semibold ${getPriorityTextClass(result.incident.priority_level)}`}>
                        {getLocalizedPriority(result.incident.priority_level, preferredLang)}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2 text-xs">
                  <div>
                    <span className="text-slate-500">Detected language:</span>{' '}
                    <span className="font-semibold text-slate-900">{result.ai_analysis.language}</span>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span className="text-slate-500">Source:</span>{' '}
                    <span className="font-mono text-slate-700">{result.ai_analysis.processing_source}</span>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[11px] font-medium text-slate-500 mb-1">Original Text</div>
                    <div className="text-slate-800">{result.ai_analysis.original_text}</div>
                  </div>
                  <div className="p-3 rounded-lg bg-teal-50/60 border border-teal-100">
                    <div className="text-[11px] font-medium text-teal-700 mb-1">Translated English Version</div>
                    <div className="text-slate-900">{result.ai_analysis.translated_text}</div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Duplicate Check: {result.duplicate_check.decision.replace(/_/g, ' ')}
                    {result.duplicate_check.combined_score > 0
                      ? ` (${Math.round(result.duplicate_check.combined_score * 100)}% score · ${Math.round(result.duplicate_check.distance_meters)}m)`
                      : ''}
                  </div>
                  <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                    {result.duplicate_check.reasons.slice(0, 4).map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">Recommended Department:</span>{' '}
                  {result.incident?.department_name || result.ai_analysis.recommended_department_code} — {result.ai_analysis.department_reason}
                </div>

                {result.image_verification.status !== 'not_performed' || result.image_verification.summary !== 'No image uploaded.' ? (
                  <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                    <span className="font-semibold text-slate-900">Image Check:</span>{' '}
                    {result.image_verification.status.replace(/_/g, ' ')} · {result.image_verification.summary}
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => {
                    if (onTrackComplaint) onTrackComplaint(result.complaint_id);
                    else switchTab('mine');
                  }}
                  className="w-full py-2.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer transition-colors"
                >
                  Track Complaint →
                </button>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Nearby Existing Incidents</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Within 500m of your selected pin for {category}. You can confirm an existing report or submit a separate complaint.
                </p>
              </div>

              {nearbyMatches.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                  No existing {category.toLowerCase()} incidents found within 500m. Your report will likely create a new incident.
                </div>
              ) : (
                <div className="space-y-3">
                  {nearbyMatches.map((m) => (
                    <div key={m.id} className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs text-slate-500 tabular-nums">
                            {m.distance_meters}m away · {m.status} · {formatShortDate(m.first_reported_at)}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{m.title}</div>
                        </div>
                      </div>
                      <div className="text-xs text-slate-600 tabular-nums">
                        {m.unique_reporters} unique reporters · {m.community_confirmations} confirmations
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (!user) {
                              onRequestAuth('demo');
                              return;
                            }
                            setVerifyTarget(m);
                            setVerifyType('confirm_exists');
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-teal-700 border border-teal-200 rounded-md hover:bg-teal-50 cursor-pointer whitespace-nowrap"
                        >
                          Confirm real
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!user) {
                              onRequestAuth('demo');
                              return;
                            }
                            setVerifyTarget(m);
                            setVerifyType('appears_resolved');
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          Mark resolved
                        </button>
                        <button
                          type="button"
                          onClick={() => setLinkIncidentId(m.id)}
                          className="ml-auto px-2.5 py-1.5 text-xs font-medium text-slate-900 hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Link mine
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* MY COMPLAINTS */}
      {subTab === 'mine' && (
        <div className="pt-6 space-y-5">
          {!user ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
              <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
              <h3 className="text-base font-semibold text-slate-900">Sign in to view your submitted complaints</h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                Your personal complaints and contact details remain private from other citizens.
              </p>
              <button
                type="button"
                onClick={() => onRequestAuth('demo')}
                className="px-5 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                Sign In or Try Demo Citizen
              </button>
            </div>
          ) : myComplaints.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
              <h3 className="text-base font-semibold text-slate-900">No complaints submitted yet</h3>
              <button
                type="button"
                onClick={() => switchTab('report')}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 rounded-lg cursor-pointer"
              >
                Submit Your First Complaint
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {myComplaints.map((c) => (
                <div key={c.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums">
                        {c.id} · Incident {c.incident_id} · {formatShortDate(c.submitted_at)}
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                        {c.incident_title || c.category}
                      </h3>
                      <div className="text-xs text-slate-600 mt-0.5">
                        {c.category} · {c.department_name || 'Pending assignment'}
                        {c.target_date ? ` · Target: ${c.target_date}` : ''}
                      </div>
                    </div>
                    <div className={`text-sm font-semibold whitespace-nowrap ${getStatusTextClass(c.incident_status)}`}>
                      {c.incident_status || 'Submitted'}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
                      <div className="text-slate-500 font-medium mb-1">Original ({c.language})</div>
                      <div className="text-slate-800">{c.original_text}</div>
                    </div>
                    <div className="p-3 rounded-lg bg-teal-50/50 border border-teal-100">
                      <div className="text-teal-700 font-medium mb-1">English Translation</div>
                      <div className="text-slate-900">{c.translated_text}</div>
                    </div>
                  </div>

                  {/* Timeline */}
                  {c.timeline && c.timeline.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="text-xs font-semibold text-slate-700">Progress Timeline</div>
                      <div className="space-y-1.5 border-l border-slate-200 pl-3 ml-1">
                        {c.timeline.map((step, i) => (
                          <div key={i} className="text-xs text-slate-600">
                            <span className="font-semibold text-slate-900">{step.to_status}</span>
                            <span className="text-slate-400 mx-1.5">·</span>
                            <span className="tabular-nums text-slate-500">{formatShortDate(step.created_at)}</span>
                            {step.note && <div className="text-slate-500 mt-0.5">{step.note}</div>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {c.resolution_evidence_url && (
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-emerald-50/60 border border-emerald-200">
                      <ComplaintImage
                        src={c.resolution_evidence_url}
                        alt="Resolution evidence"
                        className="w-16 h-12 rounded object-cover"
                      />
                      <div className="text-xs text-emerald-900">
                        <div className="font-semibold">Resolution Evidence Attached</div>
                        <div>{c.resolution_notes || 'Work completed by municipal crew.'}</div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-2">
                      {c.incident_status === 'Resolved' && (
                        <>
                          <span className="text-xs text-slate-600 mr-1">Is this issue resolved?</span>
                          <button
                            type="button"
                            onClick={() => handleConfirmResolution(c.incident_id, true)}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
                          >
                            Confirm Resolved
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmResolution(c.incident_id, false)}
                            className="px-3 py-1.5 text-xs font-medium text-amber-800 border border-amber-300 bg-amber-50 hover:bg-amber-100 rounded-lg cursor-pointer"
                          >
                            Issue Still Persists
                          </button>
                        </>
                      )}
                    </div>
                    {onTrackComplaint && (
                      <button
                        type="button"
                        onClick={() => onTrackComplaint(c.id)}
                        className="px-3.5 py-1.5 text-xs font-semibold text-teal-700 border border-teal-200 hover:bg-teal-50 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Track Complaint →
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Community Verification Modal */}
      {verifyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <form
            onSubmit={submitVerification}
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Community Verification</h3>
                <p className="text-xs text-slate-500 mt-0.5">{verifyTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setVerifyTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {(
                [
                  { id: 'confirm_exists', label: 'Confirm this issue exists' },
                  { id: 'appears_resolved', label: 'Indicate it appears resolved' },
                  { id: 'location_mismatch', label: 'Mark as not matching this location' },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-center gap-2.5 p-3 rounded-lg border text-xs font-medium cursor-pointer ${
                    verifyType === opt.id
                      ? 'border-teal-600 bg-teal-50/50 text-teal-900'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="verifyType"
                    checked={verifyType === opt.id}
                    onChange={() => setVerifyType(opt.id)}
                  />
                  {opt.label}
                </label>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5 tabular-nums">
                Observed severity rating: {verifySeverity} / 5
              </label>
              <input
                type="range"
                min={1}
                max={5}
                value={verifySeverity}
                onChange={(e) => setVerifySeverity(Number(e.target.value))}
                className="w-full accent-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Optional observation</label>
              <textarea
                rows={2}
                value={verifyComment}
                onChange={(e) => setVerifyComment(e.target.value)}
                placeholder="Share a quick field observation..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <p className="text-[11px] text-slate-500">
              One active verification per citizen per incident. Counted separately from original complaint submissions.
            </p>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingVerify}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg cursor-pointer disabled:opacity-60"
              >
                {submittingVerify ? 'Saving...' : 'Save Verification'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mobile thumb-zone bottom bar (compact <= 60px) */}
      {!hideHeaderTabs && (
        <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-3">
          {(
            [
              { id: 'nearby', label: 'Nearby', icon: MapPin },
              { id: 'report', label: 'Report', icon: Plus },
              { id: 'mine', label: 'My Reports', icon: ClipboardList },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                  active ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
