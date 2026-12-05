import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Play, RotateCcw, Square, Volume2, X } from 'lucide-react';
import { playAudioBlob, stopActiveAudioPreview, unlockAudioContext } from '@/lib/api';

export interface RenderedAudioSample {
  id: string;
  label: string;
  text: string;
  blob: Blob;
  url: string;
  dataUrl?: string;
  sourceNote?: string;
}

interface AudioSamplePlayerProps {
  loading?: boolean;
  loadingLabel?: string;
  sample: RenderedAudioSample | null;
  error?: string | null;
  fallbackText?: string;
  fallbackLang?: 'English' | 'Tamil';
  onRetry?: () => void;
  onDismiss?: () => void;
  className?: string;
}

function stopBrowserSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * Visible inline audio sample preview player with:
 * 1. Native <audio controls> starting on blob: URL
 * 2. Automatic upgrade to data: URI if a browser/iframe blocks blob: media
 * 3. Web Audio API PCM16 fallback play button if native <audio> rejects the container
 * 4. Built-in browser speechSynthesis audition button if server TTS quota is exhausted
 */
export function AudioSamplePlayer({
  loading = false,
  loadingLabel = 'Rendering voice sample...',
  sample,
  error,
  fallbackText,
  fallbackLang = 'English',
  onRetry,
  onDismiss,
  className = '',
}: AudioSamplePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [srcStage, setSrcStage] = useState<'blob' | 'data' | 'webaudio'>('blob');
  const [fallbackPlaying, setFallbackPlaying] = useState(false);
  const [browserSpeaking, setBrowserSpeaking] = useState(false);

  const canUseBrowserSpeech =
    typeof window !== 'undefined' && 'speechSynthesis' in window && Boolean(fallbackText?.trim());

  useEffect(() => {
    setAutoplayBlocked(false);
    setSrcStage('blob');
    setFallbackPlaying(false);
    setBrowserSpeaking(false);
    stopActiveAudioPreview();
    stopBrowserSpeech();

    if (!sample) return;
    const el = audioRef.current;
    if (!el) return;

    el.currentTime = 0;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        setAutoplayBlocked(true);
      });
    }
  }, [sample?.id]);

  useEffect(() => {
    return () => {
      stopActiveAudioPreview();
      stopBrowserSpeech();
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

  const handleBrowserVoiceToggle = () => {
    if (!canUseBrowserSpeech || !fallbackText) return;
    if (browserSpeaking) {
      stopBrowserSpeech();
      setBrowserSpeaking(false);
      return;
    }
    stopActiveAudioPreview();
    stopBrowserSpeech();
    const utterance = new SpeechSynthesisUtterance(fallbackText);
    const targetLang = fallbackLang === 'Tamil' ? 'ta-IN' : 'en-US';
    utterance.lang = targetLang;
    const voices = window.speechSynthesis.getVoices();
    const match =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(fallbackLang === 'Tamil' ? 'ta' : 'en'));
    if (match) utterance.voice = match;
    utterance.onend = () => setBrowserSpeaking(false);
    utterance.onerror = () => setBrowserSpeaking(false);
    setBrowserSpeaking(true);
    window.speechSynthesis.speak(utterance);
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
        className={`rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-xs text-amber-950 space-y-2 ${className}`}
        role="alert"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-700" />
            <span className="leading-snug">{error}</span>
          </div>
          {onDismiss && (
            <button
              type="button"
              onClick={() => {
                stopBrowserSpeech();
                setBrowserSpeaking(false);
                onDismiss();
              }}
              className="text-amber-700 hover:text-amber-950 p-0.5 cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {(canUseBrowserSpeech || onRetry) && (
          <div className="flex flex-wrap items-center gap-2 pl-5">
            {canUseBrowserSpeech && (
              <button
                type="button"
                onClick={handleBrowserVoiceToggle}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-amber-100/60 cursor-pointer"
              >
                {browserSpeaking ? (
                  <>
                    <Square className="h-2.5 w-2.5 fill-current" />
                    Stop Browser Voice
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3 w-3 text-primary" />
                    Browser Voice Preview
                  </>
                )}
              </button>
            )}
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-900 hover:underline cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Retry AI voice
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!sample) return null;

  const activeSrc = srcStage === 'data' && sample.dataUrl ? sample.dataUrl : sample.url;

  return (
    <div
      className={`rounded-lg border border-border bg-[#FAFAFC] px-3 py-2.5 space-y-2 ${className}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] font-medium text-foreground">
            <Volume2 className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="truncate">{sample.label}</span>
            {sample.sourceNote && (
              <span className="text-[10.5px] font-normal text-muted-foreground">
                · {sample.sourceNote}
              </span>
            )}
            {autoplayBlocked && srcStage !== 'webaudio' && (
              <span className="text-[10.5px] font-normal text-violet-700">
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
              stopBrowserSpeech();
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

      {srcStage === 'webaudio' ? (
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
          key={`${sample.id}-${srcStage}`}
          src={activeSrc}
          controls
          preload="auto"
          className="h-8 w-full"
          onPlay={() => setAutoplayBlocked(false)}
          onError={() => {
            if (srcStage === 'blob' && sample.dataUrl) {
              setSrcStage('data');
            } else {
              setSrcStage('webaudio');
            }
          }}
        />
      )}
    </div>
  );
}
