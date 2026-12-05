import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Play, Square, Volume2, X } from 'lucide-react';
import { playAudioBlob, stopActiveAudioPreview, unlockAudioContext } from '@/lib/api';

export interface RenderedAudioSample {
  id: string;
  label: string;
  text: string;
  blob: Blob;
  url: string;
}

interface AudioSamplePlayerProps {
  loading?: boolean;
  loadingLabel?: string;
  sample: RenderedAudioSample | null;
  error?: string | null;
  onDismiss?: () => void;
  className?: string;
}

/**
 * Visible inline audio sample preview player with safe autoplay and Web Audio fallback.
 * Guarantees users see the rendered sample and can press play/replay even if an iframe
 * blocks delayed autoplay after an async TTS request.
 */
export function AudioSamplePlayer({
  loading = false,
  loadingLabel = 'Rendering voice sample...',
  sample,
  error,
  onDismiss,
  className = '',
}: AudioSamplePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [nativeError, setNativeError] = useState(false);
  const [fallbackPlaying, setFallbackPlaying] = useState(false);

  useEffect(() => {
    setAutoplayBlocked(false);
    setNativeError(false);
    setFallbackPlaying(false);
    stopActiveAudioPreview();

    if (!sample) return;
    const el = audioRef.current;
    if (!el) return;

    el.currentTime = 0;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Delayed autoplay was blocked by browser/iframe gesture policy;
        // the rendered <audio controls> player lets the user click Play cleanly.
        setAutoplayBlocked(true);
      });
    }
  }, [sample?.id]);

  useEffect(() => {
    return () => {
      stopActiveAudioPreview();
    };
  }, []);

  if (!loading && !sample && !error) return null;

  const handleFallbackPlay = async () => {
    if (!sample) return;
    if (fallbackPlaying) {
      stopActiveAudioPreview();
      setFallbackPlaying(false);
      return;
    }
    unlockAudioContext();
    setFallbackPlaying(true);
    try {
      await playAudioBlob(sample.blob, () => setFallbackPlaying(false));
    } catch {
      setFallbackPlaying(false);
    }
  };

  if (loading) {
    return (
      <div
        className={`flex items-center gap-2 rounded-lg border border-violet-200/80 bg-violet-50/50 px-3 py-2 text-xs text-violet-900 ${className}`}
        role="status"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-700 shrink-0" />
        <span className="truncate">{loadingLabel}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className={`flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 ${className}`}
        role="alert"
      >
        <div className="flex items-start gap-2 min-w-0">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-red-700" />
          <span className="leading-snug">{error}</span>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="text-red-600 hover:text-red-900 p-0.5 cursor-pointer shrink-0"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  }

  if (!sample) return null;

  return (
    <div
      className={`rounded-lg border border-border bg-[#FAFAFC] px-3 py-2.5 space-y-2 ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-foreground">
            <Volume2 className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="truncate">{sample.label}</span>
            {autoplayBlocked && !nativeError && (
              <span className="text-[11px] font-normal text-muted-foreground">
                · Ready — press play
              </span>
            )}
          </p>
          <p className="text-[11px] text-muted-foreground line-clamp-2 italic">
            &ldquo;{sample.text}&rdquo;
          </p>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={() => {
              stopActiveAudioPreview();
              audioRef.current?.pause();
              onDismiss();
            }}
            className="text-muted-foreground hover:text-foreground p-0.5 cursor-pointer shrink-0"
            aria-label="Close voice sample"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {nativeError ? (
        <button
          type="button"
          onClick={() => void handleFallbackPlay()}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
        >
          {fallbackPlaying ? (
            <>
              <Square className="h-3 w-3 fill-current" />
              Stop sample
            </>
          ) : (
            <>
              <Play className="h-3 w-3 fill-current" />
              Play sample
            </>
          )}
        </button>
      ) : (
        <audio
          ref={audioRef}
          key={sample.id}
          src={sample.url}
          controls
          preload="auto"
          className="h-8 w-full"
          onPlay={() => setAutoplayBlocked(false)}
          onError={() => setNativeError(true)}
        />
      )}
    </div>
  );
}
