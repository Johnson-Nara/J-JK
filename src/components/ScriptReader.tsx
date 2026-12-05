import { useMemo, useState } from 'react';
import { BookOpen, Check, Copy, FileText, LayoutList, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

type SceneBlockItem =
  | { type: 'action'; text: string }
  | { type: 'fact'; text: string }
  | { type: 'sfx'; text: string }
  | { type: 'dialogue'; speaker: string; expression?: string; text: string };

interface ParsedScene {
  sceneLabel: string;
  title: string;
  beatTag?: string;
  timestamp?: string;
  items: SceneBlockItem[];
}

const SPEAKER_TOKEN_REGEX =
  /(?:^|\s)((?:J|JK|NARRATOR|VOICEOVER|VO|GUIDE|TOUR GUIDE|LOCAL|VENDOR|SHOPKEEPER|DRIVER|HOST|CHEF|PASSERBY|KID)(?:\s*\([^)]{1,45}\))?\s*:)/g;

const CUE_PREFIX_REGEX =
  /^(ACTION|VISUAL|CAMERA|BG|BACKGROUND|SETTING|FACT|REAL FACT|DID YOU KNOW|SFX|SOUND|AUDIO|MUSIC|BGM|TRANSITION)\s*:\s*(.+)$/i;

function splitInlineBodyIntoLines(body: string): string[] {
  const expanded = body
    // Break before inline ACTION:/FACT:/SFX: labels
    .replace(/\s+(?=(?:ACTION|VISUAL|CAMERA|FACT|REAL FACT|SFX|SOUND|MUSIC|BGM)\s*:)/gi, '\n')
    // Break before inline speaker labels like "J (Smile):" or "JK:"
    .replace(SPEAKER_TOKEN_REGEX, (_match, token: string, offset: number) =>
      offset === 0 ? token : `\n${token}`,
    );

  return expanded
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function parseSingleLine(line: string): SceneBlockItem {
  const cueMatch = line.match(CUE_PREFIX_REGEX);
  if (cueMatch) {
    const key = cueMatch[1].toUpperCase();
    const val = cueMatch[2].trim();
    if (key === 'FACT' || key === 'REAL FACT' || key === 'DID YOU KNOW') {
      return { type: 'fact', text: val };
    }
    if (key === 'SFX' || key === 'SOUND' || key === 'AUDIO' || key === 'MUSIC' || key === 'BGM') {
      return { type: 'sfx', text: val };
    }
    return { type: 'action', text: key === 'CAMERA' ? `Camera: ${val}` : val };
  }

  const speakerMatch = line.match(
    /^(J|JK|Narrator|Voiceover|VO|Guide|Tour Guide|Local|Vendor|Shopkeeper|Driver|Host|Chef|Passerby|Kid|[A-Z][a-zA-Z]{1,18})(?:\s*\(([^)]{1,60})\))?\s*:\s*(.+)$/i,
  );
  if (speakerMatch) {
    const rawSpeaker = speakerMatch[1].trim();
    const upper = rawSpeaker.toUpperCase();
    const normalizedSpeaker =
      upper === 'J'
        ? 'J'
        : upper === 'JK'
          ? 'JK'
          : upper === 'VO' || upper === 'VOICEOVER'
            ? 'Narrator'
            : rawSpeaker.charAt(0).toUpperCase() + rawSpeaker.slice(1);
    return {
      type: 'dialogue',
      speaker: normalizedSpeaker,
      expression: speakerMatch[2]?.trim() || undefined,
      text: speakerMatch[3].trim(),
    };
  }

  return { type: 'action', text: line };
}

function parseSceneHeader(
  headerLine: string,
  fallbackIndex: number,
): { sceneLabel: string; title: string; beatTag?: string; timestamp?: string; inlineRemainder?: string } {
  let remaining = headerLine.trim();
  let timestamp: string | undefined;

  const tsMatch = remaining.match(/^\[?\s*(\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2})\s*\]?\s*/);
  if (tsMatch) {
    timestamp = tsMatch[1].replace(/\s*[-–—]\s*/, ' – ');
    remaining = remaining.slice(tsMatch[0].length).trim();
  }

  // Strip optional leading markdown bold/hashes
  remaining = remaining.replace(/^[#*\s]+/, '').replace(/\*+$/, '').trim();

  let sceneLabel = `Scene ${String(fallbackIndex + 1).padStart(2, '0')}`;
  const sceneNumMatch = remaining.match(/^SCENE\s+(\d+)\s*(?:[-–—:]\s*)?/i);
  if (sceneNumMatch) {
    sceneLabel = `Scene ${sceneNumMatch[1].padStart(2, '0')}`;
    remaining = remaining.slice(sceneNumMatch[0].length).trim();
  }

  // Handle legacy inline header format: "Interior Car (Hook): Close-up on J..."
  let inlineRemainder: string | undefined;
  const colonIdx = remaining.indexOf(':');
  if (colonIdx > 0 && colonIdx < 90) {
    const after = remaining.slice(colonIdx + 1).trim();
    if (after.length > 0) {
      remaining = remaining.slice(0, colonIdx).trim();
      inlineRemainder = after;
    }
  }

  let beatTag: string | undefined;
  const beatMatch = remaining.match(/\(([^)]{2,48})\)\s*$/);
  if (beatMatch) {
    beatTag = beatMatch[1].trim();
    remaining = remaining.slice(0, beatMatch.index).trim();
  }

  const title = remaining.replace(/[-–—:\s]+$/, '').trim() || sceneLabel;
  return { sceneLabel, title, beatTag, timestamp, inlineRemainder };
}

export function parseScreenplay(rawText: string): ParsedScene[] {
  const cleaned = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Normalize legacy pipe-delimited single-line scripts AND ensure blank lines before scene headers
  const preSplit = cleaned
    .replace(/\s*\|\s*(?=\[?\d{1,2}:\d{2}\s*[-–—]|\**SCENE\s+\d+)/gi, '\n\n')
    .replace(/(^|\n)(?=\[\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\])/g, '\n\n')
    .replace(/(^|\n)(?=#*\s*\*{0,2}SCENE\s+\d+\b)/gi, '\n\n');

  const lines = preSplit.split('\n');
  const scenes: ParsedScene[] = [];
  let current: ParsedScene | null = null;

  const isHeaderLine = (line: string): boolean =>
    /^\[?\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\]?/.test(line) ||
    /^#*\s*\*{0,2}SCENE\s+\d+\b/i.test(line);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === '|') continue;

    if (isHeaderLine(line)) {
      const parsed = parseSceneHeader(line, scenes.length);
      current = {
        sceneLabel: parsed.sceneLabel,
        title: parsed.title,
        beatTag: parsed.beatTag,
        timestamp: parsed.timestamp,
        items: [],
      };
      scenes.push(current);

      if (parsed.inlineRemainder) {
        const subLines = splitInlineBodyIntoLines(parsed.inlineRemainder);
        for (const sub of subLines) {
          current.items.push(parseSingleLine(sub));
        }
      }
      continue;
    }

    if (!current) {
      current = {
        sceneLabel: `Scene ${String(scenes.length + 1).padStart(2, '0')}`,
        title: 'Episode Script',
        items: [],
      };
      scenes.push(current);
    }

    const subLines = splitInlineBodyIntoLines(line);
    for (const sub of subLines) {
      current.items.push(parseSingleLine(sub));
    }
  }

  return scenes;
}

function speakerStyles(speaker: string): {
  nameClass: string;
  barClass: string;
  rowBgClass: string;
} {
  const upper = speaker.toUpperCase();
  if (upper === 'J') {
    return {
      nameClass: 'text-[#C2410C]',
      barClass: 'border-l-[#F37A3A]',
      rowBgClass: 'bg-[#FFF9F5]',
    };
  }
  if (upper === 'JK') {
    return {
      nameClass: 'text-[#BE185D]',
      barClass: 'border-l-[#F2A28D]',
      rowBgClass: 'bg-[#FFF6F7]',
    };
  }
  return {
    nameClass: 'text-violet-700',
    barClass: 'border-l-violet-400',
    rowBgClass: 'bg-violet-50/40',
  };
}

export function ScriptReader({ scriptText }: { scriptText: string }) {
  const [viewMode, setViewMode] = useState<'readable' | 'raw'>('readable');
  const [copied, setCopied] = useState(false);

  const scenes = useMemo(() => parseScreenplay(scriptText), [scriptText]);

  const counts = useMemo(() => {
    let dialogueLines = 0;
    let factCount = 0;
    for (const sc of scenes) {
      for (const item of sc.items) {
        if (item.type === 'dialogue') dialogueLines++;
        if (item.type === 'fact') factCount++;
      }
    }
    return { scenes: scenes.length, dialogueLines, factCount };
  }, [scenes]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(scriptText);
    setCopied(true);
    toast.success('Full script copied to clipboard.');
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-3">
      {/* Compact reader toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground font-mono tabular-nums">
          <span>
            {counts.scenes} scene{counts.scenes === 1 ? '' : 's'}
          </span>
          <span className="text-border" aria-hidden="true">·</span>
          <span>
            {counts.dialogueLines} dialogue line{counts.dialogueLines === 1 ? '' : 's'}
          </span>
          {counts.factCount > 0 && (
            <>
              <span className="text-border" aria-hidden="true">·</span>
              <span className="text-sky-700">
                {counts.factCount} real fact{counts.factCount === 1 ? '' : 's'}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('readable')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                viewMode === 'readable'
                  ? 'bg-white text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              Readable View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                viewMode === 'raw'
                  ? 'bg-white text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Raw Text
            </button>
          </div>
          <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={() => void handleCopy()}>
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>

      {viewMode === 'raw' ? (
        <pre className="rounded-xl border border-border bg-[#FAFAFC] p-4 font-mono text-xs leading-relaxed text-foreground whitespace-pre-wrap overflow-x-auto max-h-[560px] overflow-y-auto">
          {scriptText}
        </pre>
      ) : scenes.length === 0 ? (
        <div className="rounded-xl border border-border bg-[#FAFAFC] p-6 text-center text-sm text-muted-foreground">
          No script text yet.
        </div>
      ) : (
        <div className="space-y-3.5">
          {scenes.map((scene, sIdx) => (
            <div
              key={`${scene.sceneLabel}-${sIdx}`}
              className="rounded-xl border border-border bg-white overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F7F7FA] border-b border-border px-4 py-2.5">
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                  <span className="font-mono text-xs font-semibold text-primary uppercase tracking-wide shrink-0">
                    {scene.sceneLabel}
                  </span>
                  <h4 className="font-display text-sm font-semibold text-foreground">
                    {scene.title}
                  </h4>
                  {scene.beatTag && (
                    <span className="text-xs text-muted-foreground">· {scene.beatTag}</span>
                  )}
                </div>
                {scene.timestamp && (
                  <span className="font-mono text-xs tabular-nums text-muted-foreground shrink-0">
                    {scene.timestamp}
                  </span>
                )}
              </div>

              <div className="px-4 sm:px-5 py-4 space-y-2.5">
                {scene.items.map((item, iIdx) => {
                  if (item.type === 'action') {
                    return (
                      <p
                        key={iIdx}
                        className="text-[13px] leading-relaxed text-slate-600 pl-3 border-l-2 border-slate-200 italic"
                      >
                        <span className="not-italic font-mono text-[10.5px] uppercase tracking-wider text-slate-400 mr-2">
                          Action
                        </span>
                        {item.text}
                      </p>
                    );
                  }

                  if (item.type === 'fact') {
                    return (
                      <div
                        key={iIdx}
                        className="flex items-start gap-2.5 rounded-lg bg-sky-50/80 border-l-2 border-sky-500 px-3.5 py-2.5 text-[13px] leading-relaxed text-sky-950"
                      >
                        <BookOpen className="h-3.5 w-3.5 text-sky-700 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-sky-700 mr-2">
                            Real Fact
                          </span>
                          <span>{item.text}</span>
                        </div>
                      </div>
                    );
                  }

                  if (item.type === 'sfx') {
                    return (
                      <p
                        key={iIdx}
                        className="flex items-start gap-1.5 text-[11.5px] font-mono text-muted-foreground pt-1"
                      >
                        <Volume2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                        <span>SFX: {item.text}</span>
                      </p>
                    );
                  }

                  const st = speakerStyles(item.speaker);
                  return (
                    <div
                      key={iIdx}
                      className={`grid grid-cols-1 sm:grid-cols-[136px_1fr] gap-1 sm:gap-4 items-baseline rounded-r-lg border-l-[3px] px-3.5 py-2.5 ${st.barClass} ${st.rowBgClass}`}
                    >
                      <div className="flex sm:flex-col items-baseline gap-1.5 sm:gap-0.5 shrink-0">
                        <span className={`font-display text-sm font-bold ${st.nameClass}`}>
                          {item.speaker}
                        </span>
                        {item.expression && (
                          <span className="text-[11px] text-muted-foreground leading-tight">
                            ({item.expression})
                          </span>
                        )}
                      </div>
                      <p className="text-[14.5px] leading-relaxed text-foreground">
                        {item.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Splits numbered inline or newline lists ("1. ... 2. ... 3. ...") into clean, readable vertical rows.
 */
export function NumberedBeatList({
  text,
  emptyLabel = '—',
}: {
  text?: string;
  emptyLabel?: string;
}) {
  const items = useMemo(() => {
    const cleaned = (text || '').replace(/\r\n/g, '\n').trim();
    if (!cleaned) return [];
    const normalized = cleaned
      .replace(/\s+(?=\d{1,2}\.\s+[A-Z\u0B80-\u0BFF])/g, '\n')
      .replace(/^\s*[-•*]\s+/gm, '');
    return normalized
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }, [text]);

  if (items.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyLabel}</p>;
  }

  return (
    <ul className="space-y-2">
      {items.map((item, idx) => {
        const numMatch = item.match(/^(\d{1,2})\.\s*(.+)$/);
        const num = numMatch ? numMatch[1] : String(idx + 1);
        const body = numMatch ? numMatch[2] : item;
        const colonIdx = body.indexOf(':');
        const hasLead = colonIdx > 0 && colonIdx < 48;
        return (
          <li
            key={idx}
            className="flex items-start gap-2.5 rounded-lg bg-[#FAFAFC] border border-border/70 px-3 py-2 text-[13px] leading-relaxed text-foreground"
          >
            <span className="font-mono text-[11px] font-semibold text-primary tabular-nums mt-0.5 shrink-0">
              {num.padStart(2, '0')}
            </span>
            <span className="min-w-0">
              {hasLead ? (
                <>
                  <span className="font-medium text-foreground">
                    {body.slice(0, colonIdx + 1)}
                  </span>{' '}
                  <span className="text-muted-foreground">{body.slice(colonIdx + 1).trim()}</span>
                </>
              ) : (
                <span className="text-muted-foreground">{body}</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
