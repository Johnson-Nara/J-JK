import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** idx;
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatTimestamp(value: unknown, timezone?: string): string {
  if (!value) return '—';
  let date: Date | null = null;
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  } else if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    date = (value as { toDate: () => Date }).toDate();
  }
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone || undefined,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function formatDurationLabel(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs === 0 ? `${mins} min` : `${mins}m ${secs}s`;
}

/**
 * Extracts only spoken dialogue words from a screenplay script (supports both
 * clean newline-separated format and legacy pipe-delimited single-line scripts).
 * Excludes timestamps, SCENE headings, ACTION:, FACT:, SFX:, CAMERA:, and (expression) tags.
 */
export function extractSpokenDialogue(fullScript: string): string {
  const raw = (fullScript || '').trim();
  if (!raw) return '';

  // Normalize legacy pipe-delimited scenes onto separate lines
  const normalized = raw
    .replace(/\s*\|\s*(?=\[\d{1,2}:\d{2}|SCENE\s+\d+)/gi, '\n')
    .replace(/\s+(?=(?:J|JK|NARRATOR|GUIDE|LOCAL|DRIVER|VENDOR|HOST)(?:\s*\([^)]*\))?\s*:)/gi, '\n');

  const spokenParts: string[] = [];
  const lines = normalized.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Skip non-spoken structural lines
    if (
      /^\[?\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\]?/i.test(line) ||
      /^SCENE\s+\d+/i.test(line) ||
      /^(ACTION|VISUAL|CAMERA|BG|BACKGROUND|SETTING|FACT|REAL FACT|SFX|SOUND|MUSIC|BGM|TRANSITION|NOTE|CUT TO|TITLE|HOOK)\s*:/i.test(
        line,
      )
    ) {
      continue;
    }

    const speakerMatch = line.match(
      /^(J|JK|NARRATOR|VOICEOVER|VO|GUIDE|LOCAL|VENDOR|HOST|DRIVER|SHOPKEEPER|TOUR GUIDE|KID|GRANDMA|GRANDPA|CHEF|[A-Z][a-zA-Z]{1,18})(?:\s*\([^)]*\))?\s*:\s*(.+)$/,
    );
    if (speakerMatch) {
      const cleanedLine = speakerMatch[2]
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanedLine) spokenParts.push(cleanedLine);
    }
  }

  // Fallback for plain unstructured dialogue text (e.g., individual scene.dialogue fields)
  if (spokenParts.length === 0) {
    return raw
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  return spokenParts.join(' ');
}

export function estimateSpeechSeconds(text: string, language: 'English' | 'Tamil'): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const words = cleaned.split(/\s+/).filter(Boolean).length;
  // Average natural animation pacing (including comedic beats & pauses):
  // ~2.25 words/sec English, ~1.85 words/sec Tamil
  const wps = language === 'Tamil' ? 1.85 : 2.25;
  return Math.max(1, Math.round((words / wps) * 10) / 10);
}

