import { useEffect, useState } from 'react';
import { ImageOff, Loader2, Maximize2, X } from 'lucide-react';
import { getSignedComplaintImageUrl, isStorageObjectPath } from '../lib/supabaseStorage';

interface ComplaintImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  showStorageBadge?: boolean;
  allowZoom?: boolean;
  fallbackText?: string;
}

/**
 * Renders complaint/incident images stored in the private Supabase Storage bucket
 * (`complaint-images`) via authorized signed URLs. Also safely displays legacy
 * `/api/uploads/` or external URLs. Never renders base64 or temporary blob URLs as stored data.
 */
export default function ComplaintImage({
  src,
  alt,
  className = 'w-full h-44 object-cover rounded-lg border border-slate-200',
  showStorageBadge = false,
  allowZoom = true,
  fallbackText = 'Image unavailable',
}: ComplaintImageProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(src));
  const [error, setError] = useState<string | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);

  useEffect(() => {
    let active = true;
    if (!src || !src.trim()) {
      setResolvedUrl(null);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    getSignedComplaintImageUrl(src)
      .then((url) => {
        if (!active) return;
        if (!url) {
          setResolvedUrl(null);
          setError(fallbackText);
        } else {
          setResolvedUrl(url);
        }
      })
      .catch((err) => {
        if (!active) return;
        setResolvedUrl(null);
        setError(err instanceof Error ? err.message : fallbackText);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [src, fallbackText]);

  if (!src || !src.trim()) return null;

  if (loading) {
    return (
      <div
        className={`${className} bg-slate-100 flex items-center justify-center text-slate-400`}
        aria-label={`Loading ${alt}`}
      >
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (error || !resolvedUrl) {
    return (
      <div
        className={`${className} bg-slate-50 flex flex-col items-center justify-center gap-1 text-slate-400 px-3 text-center`}
        title={error || fallbackText}
      >
        <ImageOff className="w-4 h-4" />
        <span className="text-[11px] leading-tight">{fallbackText}</span>
      </div>
    );
  }

  const isPrivatePath = isStorageObjectPath(src);

  return (
    <>
      <div className="relative group overflow-hidden rounded-lg">
        <img
          src={resolvedUrl}
          alt={alt}
          className={className}
          loading="lazy"
          onError={() => {
            setError(fallbackText);
            setResolvedUrl(null);
          }}
        />
        {showStorageBadge && isPrivatePath && (
          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-medium backdrop-blur-sm">
            Private Storage
          </span>
        )}
        {allowZoom && (
          <button
            type="button"
            onClick={() => setZoomOpen(true)}
            className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-900/70 text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
            aria-label={`Open full preview of ${alt}`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {zoomOpen && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={alt}
        >
          <button
            type="button"
            onClick={() => setZoomOpen(false)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
            aria-label="Close image preview"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={resolvedUrl}
            alt={alt}
            className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}
