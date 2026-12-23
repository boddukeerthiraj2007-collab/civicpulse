import {
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_IMAGE_MIME_TYPES,
  COMPLAINT_IMAGES_BUCKET,
  MAX_IMAGE_BYTES,
  getSupabasePublishableKey,
  getSupabaseUrl,
  requireSupabase,
} from './supabase';

export interface ValidatedImageInfo {
  mimeType: string;
  extension: string;
  size: number;
}

export interface UploadedComplaintImage {
  path: string;
  mimeType: string;
  size: number;
}

interface CachedSignedUrl {
  url: string;
  expiresAtMs: number;
}

const signedUrlCache = new Map<string, CachedSignedUrl>();

function inferExtension(file: File): string | null {
  const fromName = file.name.split('.').pop()?.toLowerCase() || '';
  if ((ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(fromName)) {
    return fromName === 'jpeg' ? 'jpg' : fromName;
  }
  switch (file.type.toLowerCase()) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return null;
  }
}

export function validateComplaintImage(file: File): ValidatedImageInfo {
  if (!file || !(file instanceof File)) {
    throw new Error('Please choose a valid image file.');
  }

  const normalizedMime = file.type.toLowerCase() === 'image/jpg' ? 'image/jpeg' : file.type.toLowerCase();
  const ext = inferExtension(file);

  const mimeOk =
    normalizedMime === ''
      ? ext !== null
      : (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(normalizedMime);

  if (!mimeOk || !ext) {
    throw new Error('Unsupported image format. Please upload a JPG, JPEG, PNG, or WebP image.');
  }

  if (file.size <= 0) {
    throw new Error('Selected image file is empty.');
  }

  if (file.size > MAX_IMAGE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`Image is too large (${mb} MB). Maximum allowed size is 5 MB.`);
  }

  const resolvedMime =
    normalizedMime || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');

  return {
    mimeType: resolvedMime,
    extension: ext,
    size: file.size,
  };
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Checks whether a stored `image_url` string is a private Supabase Storage object path
 * (as opposed to an external URL or local Express API upload path).
 */
export function isStorageObjectPath(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^(https?:|data:|blob:|\/api\/)/i.test(trimmed)) return false;
  return !trimmed.startsWith('/');
}

/**
 * Uploads the actual image File directly to the private Supabase Storage bucket
 * `complaint-images` under `<userId>/<uuid>.<ext>`, reporting real XHR upload progress (0-100%).
 * Returns the storage object path to save in `complaints.image_url`.
 */
export async function uploadComplaintImage(
  file: File,
  userId: string,
  onProgress?: (percent: number) => void
): Promise<UploadedComplaintImage> {
  const client = requireSupabase();
  const info = validateComplaintImage(file);

  const safeUserId = userId.trim();
  if (!safeUserId) {
    throw new Error('You must be signed in to upload a complaint image.');
  }

  const { data: sessionData } = await client.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (!accessToken) {
    throw new Error('Your Supabase session has expired. Please sign in again before uploading an image.');
  }

  const objectPath = `${safeUserId}/${generateUuid()}.${info.extension}`;
  const encodedPath = objectPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const activeUrl = getSupabaseUrl();
  const activeKey = getSupabasePublishableKey();
  if (!activeUrl || !activeKey) {
    throw new Error('Supabase runtime configuration is unavailable. Please reload and try again.');
  }

  const uploadUrl = `${activeUrl.replace(/\/+$/, '')}/storage/v1/object/${encodeURIComponent(
    COMPLAINT_IMAGES_BUCKET
  )}/${encodedPath}`;

  onProgress?.(5);

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', uploadUrl, true);
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('apikey', activeKey);
    xhr.setRequestHeader('Content-Type', info.mimeType);
    xhr.setRequestHeader('x-upsert', 'false');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(99, Math.max(5, Math.round((evt.loaded / evt.total) * 100)));
        onProgress?.(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
        return;
      }
      let message = `Image upload failed (${xhr.status})`;
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as { message?: string; error?: string };
        if (parsed.message) message = parsed.message;
        else if (parsed.error) message = parsed.error;
      } catch {
        if (xhr.responseText) message = xhr.responseText.slice(0, 180);
      }
      reject(new Error(message));
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading image to Supabase Storage.'));
    };

    xhr.send(file);
  });

  return {
    path: objectPath,
    mimeType: info.mimeType,
    size: info.size,
  };
}

/**
 * Deletes an orphaned object from the private `complaint-images` bucket
 * (for example when the complaint DB insert fails after upload succeeded).
 */
export async function deleteComplaintImage(objectPath: string | null | undefined): Promise<void> {
  if (!objectPath || !isStorageObjectPath(objectPath)) return;
  try {
    const client = requireSupabase();
    signedUrlCache.delete(objectPath);
    await client.storage.from(COMPLAINT_IMAGES_BUCKET).remove([objectPath]);
  } catch (err) {
    console.warn('Failed to clean up orphaned complaint image:', err);
  }
}

/**
 * Returns an authorized signed URL for a private Supabase Storage object path (cached in memory).
 * External `https://` URLs and legacy `/api/uploads/...` paths are returned as-is.
 */
export async function getSignedComplaintImageUrl(
  pathOrUrl: string | null | undefined,
  expiresInSeconds: number = 3600
): Promise<string | null> {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;

  if (!isStorageObjectPath(trimmed)) {
    // Reject ephemeral blob/data URLs from being treated as persisted images
    if (/^(blob:|data:)/i.test(trimmed)) return null;
    return trimmed;
  }

  const now = Date.now();
  const cached = signedUrlCache.get(trimmed);
  if (cached && cached.expiresAtMs - 60_000 > now) {
    return cached.url;
  }

  const client = requireSupabase();
  const { data, error } = await client.storage
    .from(COMPLAINT_IMAGES_BUCKET)
    .createSignedUrl(trimmed, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Unable to generate authorized image URL.');
  }

  signedUrlCache.set(trimmed, {
    url: data.signedUrl,
    expiresAtMs: now + expiresInSeconds * 1000,
  });

  return data.signedUrl;
}
