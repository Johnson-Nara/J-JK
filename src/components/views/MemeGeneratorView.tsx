import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Laugh,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Send,
  Shuffle,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  apiGenerateMemeComic,
  apiPublishYouTubeCommunityPost,
  type PublishCommunityPostResult,
  type ShortAIModel,
} from '@/lib/api';
import {
  deleteMemeComicDoc,
  listUserMemeComics,
  saveMemeComic,
} from '@/lib/firestore';
import {
  ASSET_MEME_REFERENCE,
  DEFAULT_TARGET_HANDLE,
  MEME_CAST_OPTIONS,
  MEME_CATEGORIES,
  MEME_LAYOUT_OPTIONS,
  type MemeBubble,
  type MemeBubbleStyle,
  type MemeCastOption,
  type MemeCharacterCode,
  type MemeCharacterSlot,
  type MemeComicDoc,
  type MemeComicStatus,
  type MemeDialogueLanguage,
  type MemeExpression,
  type MemeLayoutType,
  type MemePanelSpec,
  type MemePose,
  type MemePropType,
  type MemeSpeaker,
  type ProviderStatusMap,
  type YouTubeStatusResponse,
} from '@/types/studio';

export interface MemeToShortSeed {
  title: string;
  category: string;
  topic: string;
  suggestedDurationSec: number;
}

interface MemeGeneratorViewProps {
  uid: string;
  targetHandle: string;
  ytStatus: YouTubeStatusResponse | null;
  providerStatus: ProviderStatusMap;
  onConnectYouTube: () => void;
  onUseForShort?: (seed: MemeToShortSeed) => void;
}

const CAST_BY_CODE = new Map<MemeCharacterCode, MemeCastOption>(
  MEME_CAST_OPTIONS.map((c) => [c.code, c]),
);
const ALL_MEME_CODES: MemeCharacterCode[] = MEME_CAST_OPTIONS.map((c) => c.code);

const MAX_WORDS_PER_BUBBLE = 8;
const MAX_BUBBLES_PER_PANEL = 2;
const MAX_TOTAL_COMIC_WORDS = 32;

const STARTER_COMEDY_PANELS: MemePanelSpec[] = [
  {
    panelNumber: 1,
    storyBeat: 'Panel 1 – Setup',
    storyPurpose: 'SETUP',
    visualAction:
      'Ram proudly places red checkers pieces onto a Monopoly board on a simple table while smiling big.',
    cameraFraming: 'Medium shot — characters fill 65% of panel height',
    background: 'Pure white #FFFFFF with simple minimal table line',
    pastelBg: 'white',
    characters: [
      {
        code: 'RAM',
        pose: 'talking',
        expression: 'smile',
        position: 'center-right',
        bodyLanguage: 'proud hand on hip, placing piece with other hand',
      },
      {
        code: 'J',
        pose: 'front',
        expression: 'normal',
        position: 'left',
        bodyLanguage: 'leaning slightly in, staring at board',
      },
    ],
    speaker: 'RAM',
    dialogue: "I'm a tactical genius!",
    bubbleStyle: 'speech',
    bubblePosition: 'top-right clear space above Ram',
    bubbles: [
      {
        speaker: 'RAM',
        text: "I'm a tactical genius!",
        bubbleStyle: 'speech',
        position: 'top-right clear space above Ram',
      },
    ],
    sfxMarks: ['sparkles'],
    comicEffects: ['sparkles'],
    propType: 'Monopoly board with checkers pieces',
    actionCaption: '',
  },
  {
    panelNumber: 2,
    storyBeat: 'Panel 2 – Reaction',
    storyPurpose: 'REACTION',
    visualAction:
      'John points confusedly at the board while Ram crosses his arms proudly.',
    cameraFraming: 'Medium close-up — big clear expressions, 70% panel height',
    background: 'Pure white #FFFFFF with minimal table edge',
    pastelBg: 'white',
    characters: [
      {
        code: 'J',
        pose: 'talking',
        expression: 'abnormal',
        position: 'left',
        bodyLanguage: 'one hand pointing down at board, eyebrows raised',
      },
      {
        code: 'RAM',
        pose: 'front',
        expression: 'smile',
        position: 'right',
        bodyLanguage: 'arms crossed smugly, chin up',
      },
    ],
    speaker: 'J',
    dialogue: "That's Monopoly, bro!",
    bubbleStyle: 'speech',
    bubblePosition: 'top-left clear space directly above John',
    bubbles: [
      {
        speaker: 'J',
        text: "That's Monopoly, bro!",
        bubbleStyle: 'speech',
        position: 'top-left clear space directly above John',
      },
    ],
    sfxMarks: ['?'],
    comicEffects: ['?'],
    propType: 'Monopoly board with checkers pieces',
    actionCaption: '',
  },
  {
    panelNumber: 3,
    storyBeat: 'Panel 3 – Twist',
    storyPurpose: 'TWIST',
    visualAction:
      'Siva enters calmly smiling with hands relaxed while John rubs his forehead behind him.',
    cameraFraming: 'Medium shot — characters fill 65% of panel height',
    background: 'Pure white #FFFFFF',
    pastelBg: 'white',
    characters: [
      {
        code: 'SIVA',
        pose: 'talking',
        expression: 'laughing',
        position: 'left',
        bodyLanguage: 'relaxed smirk, casual wave toward Ram',
      },
      {
        code: 'RAM',
        pose: 'front',
        expression: 'normal',
        position: 'right',
        bodyLanguage: 'still holding red checker piece confidently',
      },
    ],
    speaker: 'SIVA',
    dialogue: 'Let him cook.',
    bubbleStyle: 'speech',
    bubblePosition: 'top-left clear space directly above Siva',
    bubbles: [
      {
        speaker: 'SIVA',
        text: 'Let him cook.',
        bubbleStyle: 'speech',
        position: 'top-left clear space directly above Siva',
      },
    ],
    sfxMarks: ['sweat'],
    comicEffects: ['sweat'],
    propType: 'red checker piece',
    actionCaption: '',
  },
  {
    panelNumber: 4,
    storyBeat: 'Panel 4 – Punchline',
    storyPurpose: 'PUNCHLINE',
    visualAction:
      'John calmly munches a red chip from a snack bag while Ram and Siva freeze wide-eyed in shock.',
    cameraFraming: 'Medium close-up punchline framing — 70% panel height',
    background: 'Pure white #FFFFFF with subtle shock action ticks',
    pastelBg: 'white',
    characters: [
      {
        code: 'RAM',
        pose: 'front',
        expression: 'abnormal',
        position: 'left',
        bodyLanguage: 'frozen jaw-drop shock',
      },
      {
        code: 'SIVA',
        pose: 'front',
        expression: 'abnormal',
        position: 'center',
        bodyLanguage: 'eyes wide in disbelief',
      },
      {
        code: 'J',
        pose: 'talking',
        expression: 'smile',
        position: 'right',
        bodyLanguage: 'calmly eating a red chip, smug grin',
      },
    ],
    speaker: 'J',
    dialogue: 'Checkmate!',
    bubbleStyle: 'shout',
    bubblePosition: 'top-right clear space directly above John',
    bubbles: [
      {
        speaker: 'J',
        text: 'Checkmate!',
        bubbleStyle: 'shout',
        position: 'top-right clear space directly above John',
      },
    ],
    sfxMarks: ['?!', 'shock'],
    comicEffects: ['?!', 'shock'],
    propType: 'snack bag and red chip',
    actionCaption: '',
  },
];

const POSE_OPTIONS: Array<{ value: MemePose; label: string }> = [
  { value: 'front', label: 'Front Standing' },
  { value: 'talking', label: 'Talking Gesture' },
  { value: 'walking', label: 'Walking' },
  { value: 'running', label: 'Running' },
  { value: 'left', label: 'Left Profile' },
  { value: 'right', label: 'Right Profile' },
];

const EXPRESSION_OPTIONS: Array<{ value: MemeExpression; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'smile', label: 'Smile' },
  { value: 'laughing', label: 'Laughing' },
  { value: 'angry', label: 'Angry' },
  { value: 'cry', label: 'Crying' },
  { value: 'sad', label: 'Sad' },
  { value: 'abnormal', label: 'Shocked / Goofy' },
];

const SFX_QUICK_TAGS = [
  '?',
  '??',
  '?!',
  'WHAT?!',
  'HOW?!',
  'sparkles',
  'anger',
  'scribble',
  'shock',
  'sweat',
  'motion_dust',
];

const FREE_MEME_MODELS: Array<{
  id: ShortAIModel;
  label: string;
  sublabel: string;
  statusKey: keyof ProviderStatusMap;
}> = [
  {
    id: 'gemini',
    label: 'Gemini 4 Hydrogen (Free)',
    sublabel: 'Default free model with comic story timing',
    statusKey: 'gemini',
  },
  {
    id: 'gemini-lite',
    label: 'Gemini 3.5 Flash Lite (Free)',
    sublabel: 'Fast free backup during high demand',
    statusKey: 'gemini',
  },
];

function getPanelCharacters(panel: MemePanelSpec): MemeCharacterSlot[] {
  if (Array.isArray(panel.characters) && panel.characters.length > 0) {
    return panel.characters.filter((slot) => CAST_BY_CODE.has(slot.code));
  }
  // Legacy fallback: convert old saved J/JK comics without ever reintroducing JK
  const converted: MemeCharacterSlot[] = [];
  if (panel.jPresent) {
    converted.push({
      code: 'J',
      pose: panel.jPose || 'front',
      expression: panel.jExpression || 'normal',
    });
  }
  if (panel.jkPresent) {
    converted.push({
      code: 'RAM',
      pose: panel.jkPose || 'front',
      expression: panel.jkExpression || 'normal',
    });
  }
  if (converted.length === 0) {
    converted.push({ code: 'J', pose: 'front', expression: 'normal' });
  }
  return converted;
}

function normalizeSpeaker(raw: unknown, chars: MemeCharacterSlot[]): MemeSpeaker {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'NONE') return 'NONE';
  if (s === 'GROUP' || s === 'BOTH' || s === 'ALL') return 'GROUP';
  if (s === 'JK') return chars.find((c) => c.code !== 'J')?.code || chars[0]?.code || 'RAM';
  if (CAST_BY_CODE.has(s as MemeCharacterCode)) return s as MemeCharacterCode;
  return chars[0]?.code || 'J';
}

function formatSpeakerLabel(speaker: MemeSpeaker): string {
  if (speaker === 'GROUP' || speaker === 'BOTH') return 'Group';
  if (speaker === 'NONE') return 'None';
  return CAST_BY_CODE.get(speaker as MemeCharacterCode)?.shortName || String(speaker);
}

function formatSpeakerBubbleColor(speaker: MemeSpeaker): string {
  if (speaker === 'GROUP' || speaker === 'BOTH') return 'charcoal (#262A34)';
  if (speaker === 'NONE') return 'none';
  const def = CAST_BY_CODE.get(speaker as MemeCharacterCode);
  return def ? `${def.bubbleColorName} (${def.bubbleHex})` : 'dark navy (#1E3A5F)';
}

function countDialogueWords(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

function getPanelBubbles(panel: MemePanelSpec): MemeBubble[] {
  if (Array.isArray(panel.bubbles)) {
    return panel.bubbles.filter((b) => b.speaker !== 'NONE').slice(0, MAX_BUBBLES_PER_PANEL);
  }
  if (panel.speaker !== 'NONE' && panel.dialogue.trim()) {
    return [
      {
        speaker: panel.speaker,
        text: panel.dialogue.trim(),
        bubbleStyle: panel.bubbleStyle || 'speech',
        position: panel.bubblePosition || 'top clear space above speaker',
      },
    ];
  }
  return [];
}

function countComicWords(panels: MemePanelSpec[]): number {
  return panels.reduce(
    (sum, p) => sum + getPanelBubbles(p).reduce((ps, b) => ps + countDialogueWords(b.text), 0),
    0,
  );
}

function getDefaultStoryPurpose(idx: number, total: number): string {
  if (idx === 0) return 'SETUP';
  if (idx === total - 1) return 'PUNCHLINE';
  if (total === 3) return 'TWIST';
  if (idx === 1) return 'REACTION';
  if (idx === total - 2) return 'TWIST';
  return 'ESCALATION';
}

function getLayoutMeta(layout: Exclude<MemeLayoutType, 'auto'>): {
  aspectRatio: '1:1' | '4:5';
  resolution: string;
  width: number;
  height: number;
  layoutDesc: string;
  shortLabel: string;
} {
  switch (layout) {
    case 'vertical_3_4x5':
      return {
        aspectRatio: '4:5',
        resolution: '1080×1350',
        width: 1080,
        height: 1350,
        layoutDesc: '3 equal stacked panels (1 column × 3 rows)',
        shortLabel: '3-Panel 4:5',
      };
    case 'vertical_4_4x5':
      return {
        aspectRatio: '4:5',
        resolution: '1080×1350',
        width: 1080,
        height: 1350,
        layoutDesc: '4 equal stacked panels (1 column × 4 rows)',
        shortLabel: '4-Panel 4:5',
      };
    case 'grid_6_square':
      return {
        aspectRatio: '1:1',
        resolution: '1080×1080',
        width: 1080,
        height: 1080,
        layoutDesc: '6 equally sized panels (2 columns × 3 rows)',
        shortLabel: '6-Panel 1:1',
      };
    case 'grid_2x2_square':
    default:
      return {
        aspectRatio: '1:1',
        resolution: '1080×1080',
        width: 1080,
        height: 1080,
        layoutDesc: '4 equally sized panels in a crisp 2×2 grid (2 columns × 2 rows)',
        shortLabel: '4-Panel 1:1',
      };
  }
}

function inferLayoutFromPanelCount(count: number): Exclude<MemeLayoutType, 'auto'> {
  if (count === 3) return 'vertical_3_4x5';
  if (count === 6) return 'grid_6_square';
  return 'grid_2x2_square';
}

function normalizePanelsStrictWhite(list: MemePanelSpec[]): MemePanelSpec[] {
  const capped = list.slice(0, 6);
  const total = capped.length;
  return capped.map((p, idx) => {
    const characters = getPanelCharacters(p);
    const rawBubbles = getPanelBubbles(p).map((b) => ({
      speaker: normalizeSpeaker(b.speaker, characters),
      text: b.text || '',
      bubbleStyle: b.bubbleStyle || (idx === total - 1 ? 'shout' : 'speech'),
      position: b.position || p.bubblePosition || 'top clear space above speaker',
    }));
    const first = rawBubbles[0];
    const effects = Array.isArray(p.comicEffects)
      ? p.comicEffects
      : Array.isArray(p.sfxMarks)
        ? p.sfxMarks
        : [];
    const sfxMarks = Array.isArray(p.sfxMarks) ? p.sfxMarks : effects;
    return {
      panelNumber: idx + 1,
      storyBeat: p.storyBeat || `Panel ${idx + 1}`,
      storyPurpose: p.storyPurpose || getDefaultStoryPurpose(idx, total),
      visualAction: p.visualAction || '',
      cameraFraming:
        p.cameraFraming || 'Medium shot / medium close-up, characters fill 55–75% of panel height',
      background: p.background || 'Clean pure white #FFFFFF with minimal essential line hint',
      pastelBg: 'white',
      characters,
      speaker: first ? first.speaker : 'NONE',
      dialogue: first ? first.text : '',
      bubbleStyle: first?.bubbleStyle || p.bubbleStyle || 'speech',
      bubblePosition: first?.position || p.bubblePosition || 'top clear space above speaker',
      bubbles: rawBubbles,
      sfxMarks,
      comicEffects: effects,
      propType: p.propType || 'none',
      actionCaption: '',
    };
  });
}

function safeParsePanels(raw: string | undefined): MemePanelSpec[] {
  if (!raw) return STARTER_COMEDY_PANELS;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 2 && parsed.length <= 8) {
      return normalizePanelsStrictWhite(parsed as MemePanelSpec[]);
    }
  } catch {
    // fallback below
  }
  return STARTER_COMEDY_PANELS;
}

function buildComicPromptFromPanels(
  panels: MemePanelSpec[],
  layout: Exclude<MemeLayoutType, 'auto'>,
  language: MemeDialogueLanguage,
): string {
  const count = panels.length;
  const meta = getLayoutMeta(layout);
  const layoutDesc =
    count === 4 && layout === 'grid_2x2_square'
      ? meta.layoutDesc
      : count === 3 && layout === 'vertical_3_4x5'
        ? meta.layoutDesc
        : count === 4 && layout === 'vertical_4_4x5'
          ? meta.layoutDesc
          : count === 6 && layout === 'grid_6_square'
            ? meta.layoutDesc
            : `${count} equally sized panels inside a ${meta.aspectRatio} canvas (${meta.resolution}px)`;

  const usedCodes = new Set<MemeCharacterCode>();
  for (const p of panels) {
    for (const slot of getPanelCharacters(p)) {
      usedCodes.add(slot.code);
    }
  }
  const activeDefs = MEME_CAST_OPTIONS.filter((c) => usedCodes.has(c.code));
  const castDefs = activeDefs.length > 0 ? activeDefs : MEME_CAST_OPTIONS.slice(0, 3);
  const bubblePaletteDesc = castDefs
    .map((d) => `${d.shortName}: ${d.bubbleColorName} (${d.bubbleHex})`)
    .join(' | ');

  const langLabel =
    language === 'Tamil'
      ? 'Natural spoken Tamil script (தமிழ் எழுத்துக்கள்) with bold crisp readable white font'
      : 'Simple conversational English with bold rounded white comic lettering';

  const panelLines = panels.map((p) => {
    const charLines = getPanelCharacters(p).map((slot) => {
      const label = CAST_BY_CODE.get(slot.code)?.shortName || slot.code;
      const pos = slot.position ? `position: ${slot.position}` : 'balanced foreground';
      const body = slot.bodyLanguage ? `, body: ${slot.bodyLanguage}` : '';
      return `${label} (${pos}, ${slot.pose} pose, ${slot.expression} face${body})`;
    });

    const activeBubbles = getPanelBubbles(p).filter((b) => b.text.trim());
    const dialogueDesc =
      activeBubbles.length === 0
        ? 'SILENT PANEL — NO speech bubble (pure visual comedy reaction only)'
        : activeBubbles
            .map((b, i) => {
              const spName = formatSpeakerLabel(b.speaker);
              const color = formatSpeakerBubbleColor(b.speaker);
              const pos = b.position || p.bubblePosition || 'top clear space near speaker';
              const style = b.bubbleStyle || (p.panelNumber === count ? 'shout' : 'speech');
              const tailTarget =
                b.speaker === 'GROUP' || b.speaker === 'BOTH'
                  ? 'tail points to the reacting characters'
                  : `tail MUST point directly to ${spName}'s mouth (do NOT point to any other character!)`;
              return `Bubble ${i + 1}: Speaker=${spName} | Color=${color} | Style=${style} | Pos=${pos} | Text="${b.text.trim()}" | ${tailTarget}`;
            })
            .join(' ; ');

    const effects = Array.from(new Set([...(p.comicEffects || []), ...(p.sfxMarks || [])])).filter(
      Boolean,
    );
    const prop =
      p.propType && p.propType !== 'none' ? p.propType.replace(/_/g, ' ') : 'minimal / none';

    return [
      `PANEL ${p.panelNumber} — ${p.storyPurpose || getDefaultStoryPurpose(p.panelNumber - 1, count)}:`,
      `- Characters: ${charLines.join(' | ')}`,
      `- Action: ${p.visualAction?.trim() || 'Expressive visual comedy moment.'} (DRAW only — NEVER print as caption)`,
      `- Camera: ${p.cameraFraming || 'Medium shot / medium close-up, characters fill 55–75% of panel height'}`,
      `- Background: ${p.background || 'Clean pure white #FFFFFF with minimal essential line hint'}`,
      `- Props: ${prop}`,
      `- Dialogue: ${dialogueDesc}`,
      effects.length > 0
        ? `- Comic Effects: ${effects.join(', ')}`
        : '- Comic Effects: subtle clean reaction marks',
    ].join('\n');
  });

  return [
    'IMAGE TYPE: Clean modern 2D cartoon comic strip for Triple Circuit.',
    `FORMAT & LAYOUT (STRICT): ${meta.aspectRatio} aspect ratio (${meta.resolution.replace('×', 'x')}px), ${layoutDesc}.`,
    'OUTER CANVAS & BORDER RULES (STRICT):',
    '- PURE WHITE (#FFFFFF) outer canvas edge-to-edge. NO brown background, NO dark outer frame, NO decorative borders, NO oversized rounded outer container, NO drop shadow card.',
    '- Uniform crisp black panel borders, tight consistent white gutters between panels, small balanced white outer margins.',
    '- All panels equal size with zero overlapping borders or uneven bottom strips.',
    'CHARACTER SIZE & COMPOSITION (STRICT):',
    '- Characters fill 55–75% of panel height using medium shots and medium close-ups with big readable facial expressions and clear body language.',
    '- Minimal essential props only; keep exact object positions consistent across panels. Zero clutter or tiny distant characters.',
    'CHARACTER REFERENCE LOCK (NEVER REDESIGN):',
    ...castDefs.map((d) => `- ${d.visualSpec}`),
    `Keep identical faces, hairstyles, skin tones, clothing, accessories, and proportions from the uploaded reference sheets (${castDefs.map((d) => d.shortName).join(', ')}). Keep Priyanka and Senior Crush (Akka) visually distinct if both appear. No extra characters.`,
    'SPEECH BUBBLE & TEXT RULES (STRICT):',
    `- Compact tight-fitting speech bubbles (max 2 per panel, mostly 1) sized ONLY to fit the short text with clean internal padding. NEVER oversized balloons.`,
    `- Speaker bubble colors: ${bubblePaletteDesc}.`,
    `- Text language & font: ${langLabel}.`,
    '- Every bubble tail MUST point accurately to its named speaker. Bubbles must NEVER cover character faces or key props.',
    '- Allowed comic marks only: ?, !, ?!, sweat drops, surprise ticks, sparkles, motion lines.',
    '- STRICTLY NO comic title header, NO panel captions, NO explanatory text, NO watermarks, NO logos.',
    '',
    ...panelLines,
  ].join('\n');
}

function fitFileToCanvas(
  file: File,
  targetW: number,
  targetH: number,
): Promise<{
  rawDataUrl: string;
  fittedDataUrl: string;
  fittedBlob: Blob;
  rawBlob: Blob;
  width: number;
  height: number;
  wasExactRatio: boolean;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read uploaded image file.'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Uploaded image file is empty.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const w = img.naturalWidth || targetW;
        const h = img.naturalHeight || targetH;
        const targetRatio = targetW / targetH;
        const imgRatio = w / h;
        const wasExactRatio = Math.abs(imgRatio - targetRatio) <= 0.03;

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable for image fitting.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);

        const pad = wasExactRatio ? 0 : 20;
        const maxW = targetW - pad * 2;
        const maxH = targetH - pad * 2;
        const scale = Math.min(maxW / w, maxH / h);
        const drawW = Math.round(w * scale);
        const drawH = Math.round(h * scale);
        const dx = Math.round((targetW - drawW) / 2);
        const dy = Math.round((targetH - drawH) / 2);
        ctx.drawImage(img, dx, dy, drawW, drawH);

        const fittedDataUrl = canvas.toDataURL('image/png');
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Could not encode fitted PNG.'));
              return;
            }
            resolve({
              rawDataUrl,
              fittedDataUrl,
              fittedBlob: blob,
              rawBlob: file,
              width: w,
              height: h,
              wasExactRatio,
            });
          },
          'image/png',
        );
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function MemeGeneratorView({
  uid,
  targetHandle,
  ytStatus,
  providerStatus,
  onConnectYouTube,
  onUseForShort,
}: MemeGeneratorViewProps) {
  const [savedComics, setSavedComics] = useState<MemeComicDoc[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeComicId, setActiveComicId] = useState<string | null>(null);

  // Prompt generator options (free resources only — prompt only, no image generated)
  const [category, setCategory] = useState<string>(MEME_CATEGORIES[0]);
  const [topic, setTopic] = useState('');
  const [selectedCast, setSelectedCast] = useState<MemeCharacterCode[]>(ALL_MEME_CODES);
  const [leadCharacter, setLeadCharacter] = useState<'auto' | MemeCharacterCode>('auto');
  const [layout, setLayout] = useState<MemeLayoutType>('auto');
  const [resolvedLayout, setResolvedLayout] =
    useState<Exclude<MemeLayoutType, 'auto'>>('grid_2x2_square');
  const [language, setLanguage] = useState<MemeDialogueLanguage>('English');
  const [selectedModel, setSelectedModel] = useState<ShortAIModel>('gemini');

  // Storyboard / Prompt state
  const [title, setTitle] = useState('The Board Game Genius');
  const [punchlineSummary, setPunchlineSummary] = useState(
    'Ram plays checkers on a Monopoly board until John calmly eats a red chip and calls Checkmate.',
  );
  const [panels, setPanels] = useState<MemePanelSpec[]>(STARTER_COMEDY_PANELS);
  const [activePanelIdx, setActivePanelIdx] = useState(0);
  const [showPanelEditor, setShowPanelEditor] = useState(false);
  const [communityCaption, setCommunityCaption] = useState(
    'When Ram brings his own rules to game night 😂 #TripleCircuit',
  );
  const [hashtagsText, setHashtagsText] = useState('#TripleCircuit #FunnyComic #RelatableMeme #Comics');
  const [comicStatus, setComicStatus] = useState<MemeComicStatus>('ready');

  // User-uploaded external comic image (auto-fitted to active 1:1 or 4:5 ratio)
  const [uploadedInfo, setUploadedInfo] = useState<{
    filename: string;
    rawDataUrl: string;
    fittedDataUrl: string;
    fittedBlob: Blob;
    rawBlob: Blob;
    width: number;
    height: number;
    wasExactRatio: boolean;
    targetWidth: number;
    targetHeight: number;
  } | null>(null);
  const [autoPadFrame, setAutoPadFrame] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  // Action & YouTube Share states
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sharingToYouTube, setSharingToYouTube] = useState(false);
  const [shareResult, setShareResult] = useState<PublishCommunityPostResult | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastModelNote, setLastModelNote] = useState<string | null>(null);

  const channelHandle = targetHandle || DEFAULT_TARGET_HANDLE;

  const layoutMeta = useMemo(() => getLayoutMeta(resolvedLayout), [resolvedLayout]);
  const totalComicWords = useMemo(() => countComicWords(panels), [panels]);
  const hasOverlongBubble = useMemo(
    () =>
      panels.some((p) =>
        getPanelBubbles(p).some((b) => countDialogueWords(b.text) > MAX_WORDS_PER_BUBBLE),
      ),
    [panels],
  );
  const isDialogueOverBudget = totalComicWords > MAX_TOTAL_COMIC_WORDS || hasOverlongBubble;

  // Always live-synchronized image prompt reflecting layout, language & all panel edits
  const liveComicPrompt = useMemo(
    () => buildComicPromptFromPanels(panels, resolvedLayout, language),
    [panels, resolvedLayout, language],
  );
  const fullCommunityPost = `${communityCaption.trim()}\n\n${hashtagsText.trim()}`.trim();

  const activePreviewUrl = uploadedInfo
    ? autoPadFrame
      ? uploadedInfo.fittedDataUrl
      : uploadedInfo.rawDataUrl
    : '';
  const activeUploadBlob = uploadedInfo
    ? autoPadFrame
      ? uploadedInfo.fittedBlob
      : uploadedInfo.rawBlob
    : null;

  const refreshSaved = useCallback(async () => {
    setLoadingList(true);
    try {
      const rows = await listUserMemeComics(uid);
      setSavedComics(rows);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load saved prompts.');
    } finally {
      setLoadingList(false);
    }
  }, [uid]);

  useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  const loadComicIntoEditor = (doc: MemeComicDoc) => {
    const parsedPanels = safeParsePanels(doc.panelsJson);
    setActiveComicId(doc.id);
    setTitle(doc.title);
    setCategory(doc.category);
    setTopic(doc.topic || '');
    setPunchlineSummary(doc.punchlineSummary || '');
    setPanels(parsedPanels);
    setResolvedLayout(inferLayoutFromPanelCount(parsedPanels.length));
    setCommunityCaption(doc.communityCaption || '');
    setHashtagsText((doc.hashtags || []).join(' '));
    setComicStatus(doc.status);
    setActivePanelIdx(0);
    setLastModelNote(null);
    setShareResult(null);
  };

  const handleNewBlank = () => {
    setActiveComicId(null);
    setCategory(MEME_CATEGORIES[0]);
    setTitle('The Board Game Genius');
    setTopic('');
    setLayout('auto');
    setResolvedLayout('grid_2x2_square');
    setLanguage('English');
    setPunchlineSummary(
      'Ram plays checkers on a Monopoly board until John calmly eats a red chip and calls Checkmate.',
    );
    setPanels(STARTER_COMEDY_PANELS);
    setCommunityCaption('When Ram brings his own rules to game night 😂 #TripleCircuit');
    setHashtagsText('#TripleCircuit #FunnyComic #RelatableMeme #Comics');
    setComicStatus('ready');
    setActivePanelIdx(0);
    setLastModelNote(null);
    setShareResult(null);
  };

  const handleGeneratePrompt = async (options?: { forceRandom?: boolean }) => {
    if (!providerStatus.gemini) {
      toast.error('Free Gemini API key is not configured on the server.');
      return;
    }
    const useRandom = Boolean(options?.forceRandom);
    const requestCategory = useRandom ? 'Random Comedy (Surprise Me)' : category;
    const requestTopic = useRandom ? undefined : topic.trim() || undefined;
    if (useRandom) {
      setCategory('Random Comedy (Surprise Me)');
      setTopic('');
    }

    setGenerating(true);
    setShareResult(null);
    try {
      const recentTitles = savedComics.slice(0, 12).map((c) => c.title).filter(Boolean);
      const res = await apiGenerateMemeComic({
        category: requestCategory,
        topic: requestTopic,
        leadCharacter:
          leadCharacter === 'auto' || selectedCast.includes(leadCharacter)
            ? leadCharacter
            : 'auto',
        characters: selectedCast,
        layout,
        language,
        channelHandle,
        provider: selectedModel,
        recentTitles,
      });
      const nextPanels = normalizePanelsStrictWhite(res.panels);
      const nextLayout: Exclude<MemeLayoutType, 'auto'> =
        res.layout || inferLayoutFromPanelCount(nextPanels.length);
      const nextLang: MemeDialogueLanguage = res.language || language;
      const nextPrompt = buildComicPromptFromPanels(nextPanels, nextLayout, nextLang);
      const nextWords = res.totalWordCount ?? countComicWords(nextPanels);
      const meta = getLayoutMeta(nextLayout);

      setActiveComicId(null);
      setTitle(res.title);
      if (requestCategory !== 'Random Comedy (Surprise Me)') {
        setCategory(res.category || requestCategory);
      }
      setResolvedLayout(nextLayout);
      setLanguage(nextLang);
      setPunchlineSummary(res.punchlineSummary);
      setPanels(nextPanels);
      setCommunityCaption(res.communityCaption);
      setHashtagsText(res.hashtags.join(' '));
      setComicStatus('ready');
      setActivePanelIdx(0);

      const tightenedNote = res.dialogueOptimized ? ' · auto-trimmed for punchy bubbles' : '';
      if (res.fallbackNotice) {
        setLastModelNote(
          `${res.fallbackNotice} (${res.category} · ${meta.aspectRatio} · ${nextWords}w${tightenedNote})`,
        );
        toast.info(res.fallbackNotice);
      } else {
        setLastModelNote(
          `Created ${nextPanels.length}-panel "${res.category}" (${meta.aspectRatio} ${meta.resolution} · ${nextLang} · ${nextWords}/${MAX_TOTAL_COMIC_WORDS} words${tightenedNote}) via ${res.generatedByLabel}`,
        );
        toast.success(
          `New ${nextPanels.length}-panel comic ready (${nextWords} words${tightenedNote})!`,
        );
      }

      const saved = await saveMemeComic(uid, null, {
        title: res.title,
        topic: res.topic,
        category: res.category || requestCategory,
        punchlineSummary: res.punchlineSummary,
        panelsJson: JSON.stringify(nextPanels),
        communityCaption: res.communityCaption,
        hashtags: res.hashtags,
        masterImagePrompt: nextPrompt,
        status: 'ready',
      });
      setActiveComicId(saved.id);
      await refreshSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate comic prompt.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveComic = async (nextStatus?: MemeComicStatus) => {
    setSaving(true);
    try {
      const tags = hashtagsText
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));
      const saved = await saveMemeComic(uid, activeComicId, {
        title: title.trim() || 'Triple Circuit Funny Comic',
        topic: topic.trim(),
        category,
        punchlineSummary: punchlineSummary.trim(),
        panelsJson: JSON.stringify(panels),
        communityCaption: communityCaption.trim(),
        hashtags: tags,
        masterImagePrompt: liveComicPrompt,
        status: nextStatus || comicStatus,
      });
      setActiveComicId(saved.id);
      if (nextStatus) setComicStatus(nextStatus);
      await refreshSaved();
      toast.success('Prompt saved to your Triple Circuit series library.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save prompt.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteComic = async (id: string) => {
    try {
      await deleteMemeComicDoc(id);
      if (activeComicId === id) {
        handleNewBlank();
      }
      await refreshSaved();
      toast.success('Saved prompt removed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete saved prompt.');
    }
  };

  const updatePanel = (idx: number, patch: Partial<MemePanelSpec>) => {
    setPanels((prev) =>
      prev.map((panel, i) =>
        i === idx ? { ...panel, ...patch, pastelBg: 'white', actionCaption: '' } : panel,
      ),
    );
  };

  const syncPanelBubbles = (panel: MemePanelSpec, nextBubbles: MemeBubble[]): MemePanelSpec => {
    const clean = nextBubbles.slice(0, MAX_BUBBLES_PER_PANEL);
    const first = clean[0];
    return {
      ...panel,
      bubbles: clean,
      speaker: first ? first.speaker : 'NONE',
      dialogue: first ? first.text : '',
      bubbleStyle: first?.bubbleStyle || panel.bubbleStyle || 'speech',
      bubblePosition: first?.position || panel.bubblePosition || 'top clear space above speaker',
      pastelBg: 'white',
      actionCaption: '',
    };
  };

  const updatePanelBubble = (panelIdx: number, bubbleIdx: number, patch: Partial<MemeBubble>) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== panelIdx) return panel;
        const current = getPanelBubbles(panel);
        const next = current.map((b, bi) => (bi === bubbleIdx ? { ...b, ...patch } : b));
        return syncPanelBubbles(panel, next);
      }),
    );
  };

  const addPanelBubble = (panelIdx: number) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== panelIdx) return panel;
        const current = getPanelBubbles(panel);
        if (current.length >= MAX_BUBBLES_PER_PANEL) return panel;
        const panelChars = getPanelCharacters(panel);
        const usedSpeakers = new Set(current.map((b) => b.speaker));
        const fallbackCode =
          panelChars.find((c) => !usedSpeakers.has(c.code))?.code || panelChars[0]?.code || 'J';
        const isLast = i === prev.length - 1;
        const next: MemeBubble[] = [
          ...current,
          {
            speaker: fallbackCode,
            text: '',
            bubbleStyle: isLast ? 'shout' : 'speech',
            position:
              current.length === 0
                ? 'top clear space above speaker'
                : 'opposite top corner clear space above speaker',
          },
        ];
        return syncPanelBubbles(panel, next);
      }),
    );
  };

  const removePanelBubble = (panelIdx: number, bubbleIdx: number) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== panelIdx) return panel;
        const next = getPanelBubbles(panel).filter((_, bi) => bi !== bubbleIdx);
        return syncPanelBubbles(panel, next);
      }),
    );
  };

  const togglePanelSfx = (idx: number, mark: string) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== idx) return panel;
        const exists = panel.sfxMarks.includes(mark);
        const nextMarks = exists
          ? panel.sfxMarks.filter((m) => m !== mark)
          : [...panel.sfxMarks, mark].slice(0, 4);
        return { ...panel, sfxMarks: nextMarks, comicEffects: nextMarks };
      }),
    );
  };

  const toggleCastMember = (code: MemeCharacterCode) => {
    setSelectedCast((prev) => {
      if (prev.includes(code)) {
        if (prev.length <= 1) return prev;
        const next = prev.filter((c) => c !== code);
        if (leadCharacter === code) setLeadCharacter('auto');
        return next;
      }
      return MEME_CAST_OPTIONS.map((c) => c.code).filter(
        (c) => c === code || prev.includes(c),
      );
    });
  };

  const togglePanelCharacter = (panelIdx: number, code: MemeCharacterCode) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== panelIdx) return panel;
        const currentChars = getPanelCharacters(panel);
        const exists = currentChars.some((c) => c.code === code);
        if (exists) {
          if (currentChars.length <= 1) return panel;
          const nextChars = currentChars.filter((c) => c.code !== code);
          const fallbackSpeaker = nextChars[0]?.code || 'NONE';
          const nextBubbles = getPanelBubbles(panel).map((b) =>
            b.speaker === code ? { ...b, speaker: fallbackSpeaker } : b,
          );
          return syncPanelBubbles({ ...panel, characters: nextChars }, nextBubbles);
        }
        const nextChars: MemeCharacterSlot[] = [
          ...currentChars,
          {
            code,
            pose: 'front',
            expression: 'normal',
            position: currentChars.length === 1 ? 'right' : 'center',
            bodyLanguage: 'clear expressive posture',
          },
        ];
        return { ...panel, characters: nextChars };
      }),
    );
  };

  const updatePanelCharacter = (
    panelIdx: number,
    code: MemeCharacterCode,
    patch: Partial<Pick<MemeCharacterSlot, 'pose' | 'expression' | 'position' | 'bodyLanguage'>>,
  ) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== panelIdx) return panel;
        const nextChars = getPanelCharacters(panel).map((c) =>
          c.code === code ? { ...c, ...patch } : c,
        );
        return { ...panel, characters: nextChars };
      }),
    );
  };

  const handleAddPanel = () => {
    if (panels.length >= 6) return;
    const nextNum = panels.length + 1;
    const defaultCodes = (selectedCast.length >= 2 ? selectedCast : ALL_MEME_CODES).slice(0, 2);
    const newPanel: MemePanelSpec = {
      panelNumber: nextNum,
      storyBeat: `Panel ${nextNum} – Story Beat`,
      storyPurpose: 'TWIST',
      cameraFraming: 'Medium shot — characters fill 55–75% of panel height',
      background: 'Pure white #FFFFFF with minimal essential line hint',
      pastelBg: 'white',
      characters: defaultCodes.map((code, idx) => ({
        code,
        pose: 'front',
        expression: 'normal',
        position: idx === 0 ? 'left' : 'right',
        bodyLanguage: 'clear expressive posture',
      })),
      speaker: defaultCodes[0] || 'J',
      dialogue: '',
      bubbleStyle: 'speech',
      bubblePosition: 'top clear space above speaker',
      bubbles: [
        {
          speaker: defaultCodes[0] || 'J',
          text: '',
          bubbleStyle: 'speech',
          position: 'top clear space above speaker',
        },
      ],
      sfxMarks: [],
      comicEffects: [],
      propType: 'none',
      actionCaption: '',
    };
    setPanels((prev) => [...prev, newPanel]);
    setActivePanelIdx(nextNum - 1);
  };

  const handleRemovePanel = () => {
    if (panels.length <= 2) return;
    setPanels((prev) =>
      prev
        .filter((_, idx) => idx !== activePanelIdx)
        .map((p, idx) => ({ ...p, panelNumber: idx + 1 })),
    );
    setActivePanelIdx((prev) => Math.max(0, prev >= panels.length - 1 ? panels.length - 2 : prev));
  };

  const handleCopyText = async (id: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      toast.success(`${label} copied.`);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      toast.error('Clipboard copy blocked by browser.');
    }
  };

  const handleImageFile = async (file: File | undefined) => {
    if (!file) return;
    setShareResult(null);
    try {
      const processed = await fitFileToCanvas(file, layoutMeta.width, layoutMeta.height);
      setUploadedInfo({
        filename: file.name || `triple-circuit-comic-${layoutMeta.aspectRatio.replace(':', 'x')}.png`,
        ...processed,
        targetWidth: layoutMeta.width,
        targetHeight: layoutMeta.height,
      });
      setAutoPadFrame(true);
      if (processed.wasExactRatio) {
        toast.success(
          `Uploaded ${layoutMeta.aspectRatio} image (${processed.width}×${processed.height}). Ready to Share!`,
        );
      } else {
        toast.success(
          `Uploaded (${processed.width}×${processed.height}) — fitted cleanly onto ${layoutMeta.resolution} (${layoutMeta.aspectRatio}) pure white canvas.`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load image.');
    }
  };

  useEffect(() => {
    if (!uploadedInfo) return;
    if (
      uploadedInfo.targetWidth === layoutMeta.width &&
      uploadedInfo.targetHeight === layoutMeta.height
    ) {
      return;
    }
    let cancelled = false;
    const rawFile =
      uploadedInfo.rawBlob instanceof File
        ? uploadedInfo.rawBlob
        : new File([uploadedInfo.rawBlob], uploadedInfo.filename, {
            type: uploadedInfo.rawBlob.type || 'image/png',
          });
    void fitFileToCanvas(rawFile, layoutMeta.width, layoutMeta.height)
      .then((processed) => {
        if (cancelled) return;
        setUploadedInfo((prev) =>
          prev
            ? {
                ...prev,
                ...processed,
                targetWidth: layoutMeta.width,
                targetHeight: layoutMeta.height,
              }
            : null,
        );
      })
      .catch(() => {
        // Keep previous preview if re-fit fails
      });
    return () => {
      cancelled = true;
    };
  }, [layoutMeta.width, layoutMeta.height, uploadedInfo]);

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleImageFile(file);
  };

  const handleDownloadFittedImage = () => {
    if (!activePreviewUrl) return;
    const link = document.createElement('a');
    const slug = (title || 'triple-circuit-comic')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const ratioTag = layoutMeta.aspectRatio.replace(':', 'x');
    link.download = `${slug || 'triple-circuit-comic'}-${ratioTag}.png`;
    link.href = activePreviewUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Downloaded ${layoutMeta.aspectRatio} (${layoutMeta.resolution}) PNG!`);
  };

  const handleShareToYouTube = async () => {
    if (!activeUploadBlob || !uploadedInfo) {
      toast.error(`Upload your generated ${layoutMeta.aspectRatio} comic image first.`);
      return;
    }
    if (ytStatus?.status !== 'connected') {
      toast.info('Connect your YouTube channel first to share.');
      onConnectYouTube();
      return;
    }

    setSharingToYouTube(true);
    setShareResult(null);
    try {
      const ratioTag = layoutMeta.aspectRatio.replace(':', 'x');
      const postName = autoPadFrame ? `triple-circuit-comic-${ratioTag}.png` : uploadedInfo.filename;
      const result = await apiPublishYouTubeCommunityPost(
        activeUploadBlob,
        postName,
        fullCommunityPost || title,
      );
      setShareResult(result);

      if (result.published) {
        await handleSaveComic('posted');
        toast.success(`Posted to ${result.channelHandle} YouTube Posts tab!`);
      } else {
        // Copy post caption automatically so user can paste immediately if pilot restriction applies
        try {
          await navigator.clipboard.writeText(fullCommunityPost);
          setCopiedId('caption');
        } catch {
          // ignore clipboard denial
        }
        toast.info(result.fallbackReason || 'Open YouTube Posts tab to complete sharing.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to share to YouTube.');
    } finally {
      setSharingToYouTube(false);
    }
  };

  const currentPanel = panels[activePanelIdx] ?? panels[0];
  const ytConnected = ytStatus?.status === 'connected';
  const fallbackChannelPostsUrl =
    shareResult?.channelUrl ||
    (ytStatus?.channel?.handle?.startsWith('@')
      ? `https://www.youtube.com/${ytStatus.channel.handle}/posts`
      : ytStatus?.channel?.channelId
        ? `https://www.youtube.com/channel/${ytStatus.channel.channelId}/posts`
        : `https://www.youtube.com/${channelHandle.startsWith('@') ? channelHandle : `@${channelHandle}`}/posts`);

  return (
    <div className="space-y-6">
      {/* Header + Locked Character References */}
      <Card>
        <CardContent className="pt-5 pb-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Laugh className="h-5 w-5 text-violet-700" />
                <h1 className="font-display text-xl font-semibold tracking-tight text-foreground">
                  Triple Circuit – Funny Meme Prompt &amp; YouTube Share
                </h1>
              </div>
              <p className="text-sm text-muted-foreground max-w-2xl">
                1) Generate a punchy <strong>4-panel 2×2</strong> (or 4:5 vertical) pure-white comic prompt · 2) Create your image &amp; upload it here · 3) Share to {channelHandle} on YouTube.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
                {MEME_CAST_OPTIONS.map((char) => (
                  <img
                    key={char.code}
                    src={char.sheetUrl}
                    alt={`${char.name} character reference`}
                    title={char.name}
                    className="h-9 w-9 rounded object-cover object-top border border-border bg-white"
                  />
                ))}
                <img
                  src={ASSET_MEME_REFERENCE}
                  alt="Comic layout reference"
                  title="Comic Style Reference"
                  className="h-9 w-7 rounded object-cover border border-border bg-white ml-0.5"
                />
                <div className="text-[11px] leading-tight text-muted-foreground pl-1 pr-1 hidden sm:block">
                  <div className="font-medium text-foreground">4-Panel 2×2 Default</div>
                  <div>{layoutMeta.aspectRatio} · ≤32w · Prompt Only</div>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={handleNewBlank}>
                <Plus className="h-4 w-4" />
                Reset
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main 2-column Workspace: Left = Prompt Builder | Right = Upload 1:1 Image + Share to YouTube */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Generate 1:1 Square Comic Prompt & Copy */}
        <div className="xl:col-span-6 space-y-5">
          {/* Step 1: Story & Prompt Generator */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                1. Generate Comic Prompt (Pure White · Short Dialogue)
              </CardTitle>
              <CardDescription>
                Default 4-panel 2×2 visual comedy (3–6 words/bubble, max 8w/bubble, max 32w total). Free Gemini prompt only — no image is auto-generated.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Comedy Category</Label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MEME_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {cat}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Comic Layout</Label>
                  <Select
                    value={layout}
                    onValueChange={(v) => {
                      const next = v as MemeLayoutType;
                      setLayout(next);
                      if (next !== 'auto') setResolvedLayout(next);
                    }}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MEME_LAYOUT_OPTIONS.map((opt) => (
                        <SelectItem key={opt.id} value={opt.id}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Dialogue Language</Label>
                  <Select
                    value={language}
                    onValueChange={(v) => setLanguage(v as MemeDialogueLanguage)}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="English">English (Simple Conversational)</SelectItem>
                      <SelectItem value="Tamil">Tamil (Natural Spoken தமிழ்)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Who Starts?</Label>
                  <Select
                    value={leadCharacter}
                    onValueChange={(v) => setLeadCharacter(v as 'auto' | MemeCharacterCode)}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto (Best for Joke)</SelectItem>
                      {MEME_CAST_OPTIONS.filter((c) => selectedCast.includes(c.code)).map((c) => (
                        <SelectItem key={c.code} value={c.code}>
                          {c.name} Starts
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">
                    Character Pool ({selectedCast.length}/6 · 2–3 picked per story)
                  </Label>
                  <button
                    type="button"
                    onClick={() => setSelectedCast(ALL_MEME_CODES)}
                    className="text-[11px] font-medium text-violet-700 hover:underline"
                  >
                    Select All 6
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {MEME_CAST_OPTIONS.map((char) => {
                    const active = selectedCast.includes(char.code);
                    return (
                      <button
                        key={char.code}
                        type="button"
                        onClick={() => toggleCastMember(char.code)}
                        className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                          active
                            ? 'border-violet-600 bg-violet-50/70'
                            : 'border-border bg-background opacity-55 hover:opacity-85'
                        }`}
                      >
                        <img
                          src={char.sheetUrl}
                          alt={char.name}
                          className="h-8 w-8 rounded object-cover object-top border border-border bg-white shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-foreground truncate">
                            {char.shortName}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {active ? 'Included' : 'Excluded'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Free AI Model</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {FREE_MEME_MODELS.map((m) => {
                    const selected = selectedModel === m.id;
                    const configured = providerStatus[m.statusKey];
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedModel(m.id)}
                        disabled={!configured}
                        className={`text-left rounded-lg border px-3 py-2 transition-colors ${
                          selected
                            ? 'border-violet-600 bg-violet-50/70'
                            : 'border-border bg-background hover:bg-muted/50'
                        } ${!configured ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <div className="text-xs font-semibold text-foreground">{m.label}</div>
                        <div className="text-[11px] text-muted-foreground">{m.sublabel}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="meme-topic" className="text-xs">
                  Topic or Joke Idea (Leave empty for a completely random comedy story!)
                </Label>
                <Input
                  id="meme-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Cooking without a recipe, Monday diet vs burger, umbrella in wind, packing too much..."
                  className="text-sm"
                />
              </div>

              {lastModelNote && (
                <p className="text-xs text-muted-foreground bg-muted/50 rounded-md px-3 py-2 border border-border">
                  {lastModelNote}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button
                  onClick={() => void handleGeneratePrompt()}
                  disabled={generating}
                  className="bg-violet-700 hover:bg-violet-800 text-white"
                >
                  {generating ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Writing Visual Comedy...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Generate Comic Prompt
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleGeneratePrompt({ forceRandom: true })}
                  disabled={generating}
                >
                  <Shuffle className="h-4 w-4" />
                  Surprise Story (Random)
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void handleSaveComic()}
                  disabled={saving}
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Saving...' : 'Save Prompt'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Step 2: Copy-Ready Pure White AI Image Prompt + Editable 13-Field Storyboard */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    2. Copy Comic Prompt ({panels.length} Panels · {layoutMeta.aspectRatio})
                  </CardTitle>
                  <CardDescription>
                    Paste into your image generator alongside the selected Triple Circuit character sheets.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onUseForShort && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const panelDigest = panels
                          .map((p) => {
                            const act = p.visualAction ? ` (${p.visualAction})` : '';
                            const bubbles = getPanelBubbles(p).filter((b) => b.text.trim());
                            const line =
                              bubbles.length > 0
                                ? bubbles
                                    .map((b) => `${formatSpeakerLabel(b.speaker)}: "${b.text.trim()}"`)
                                    .join(' / ')
                                : 'silent reaction';
                            return `P${p.panelNumber}: ${line}${act}`;
                          })
                          .join(' | ');
                        const topicBrief = [
                          `Adapt this Triple Circuit funny comic ("${title}") into a tight YouTube Short with natural dialogue and a complete punchline ending:`,
                          panelDigest,
                          punchlineSummary ? `Ending payoff: ${punchlineSummary}` : '',
                        ]
                          .filter(Boolean)
                          .join(' ')
                          .slice(0, 1450);
                        const suggestedDurationSec = Math.min(
                          60,
                          Math.max(20, Math.ceil((panels.length * 8) / 10) * 10),
                        );
                        onUseForShort({
                          title,
                          category,
                          topic: topicBrief,
                          suggestedDurationSec,
                        });
                      }}
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      Create Short Script
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() =>
                      void handleCopyText(
                        'prompt',
                        liveComicPrompt,
                        `${layoutMeta.aspectRatio} comic prompt`,
                      )
                    }
                    className="bg-violet-700 hover:bg-violet-800 text-white"
                  >
                    {copiedId === 'prompt' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy Full Prompt
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-foreground">{title}</div>
                  {punchlineSummary && (
                    <div className="text-muted-foreground">
                      <span className="font-medium text-foreground/80">Ending: </span>
                      {punchlineSummary}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                      isDialogueOverBudget
                        ? 'border-amber-400 bg-amber-50 text-amber-900'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    }`}
                  >
                    {totalComicWords} / {MAX_TOTAL_COMIC_WORDS} words · max {MAX_WORDS_PER_BUBBLE}w/bubble
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-violet-700">
                    <Square className="h-3.5 w-3.5" />
                    {layoutMeta.aspectRatio} · {layoutMeta.resolution}
                  </span>
                </div>
              </div>

              {isDialogueOverBudget && (
                <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-300 rounded-md px-3 py-1.5">
                  Dialogue is over the punchy limit ({totalComicWords}/{MAX_TOTAL_COMIC_WORDS} total words or a bubble exceeds {MAX_WORDS_PER_BUBBLE} words). Shorten lines in Customize Panels for cleaner speech bubbles.
                </p>
              )}

              <Textarea
                readOnly
                value={liveComicPrompt}
                rows={13}
                className="text-xs font-mono leading-relaxed bg-muted/30"
              />

              {/* Toggleable Fine-Tune 13-Field Panel Story Editor */}
              <div className="border-t border-border pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Want to tweak bubbles, expressions, framing, or panels ({panels.length})?
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowPanelEditor((v) => !v)}
                    className="h-7 text-xs"
                  >
                    {showPanelEditor ? 'Hide Panel Editor' : 'Customize Panels'}
                  </Button>
                </div>

                {showPanelEditor && (
                  <div className="space-y-4 pt-1">
                    <div className="space-y-1.5">
                      <Label htmlFor="comic-title" className="text-xs">
                        Library Title (Not Drawn on Comic)
                      </Label>
                      <Input
                        id="comic-title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="h-8 text-xs font-medium"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {panels.map((p, idx) => (
                        <button
                          key={p.panelNumber}
                          type="button"
                          onClick={() => setActivePanelIdx(idx)}
                          className={`min-w-[44px] flex-1 rounded-md border py-1.5 text-center text-xs font-semibold transition-colors tabular-nums ${
                            activePanelIdx === idx
                              ? 'border-violet-700 bg-violet-700 text-white'
                              : 'border-border bg-background text-foreground hover:bg-muted'
                          }`}
                        >
                          P{idx + 1}
                        </button>
                      ))}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleAddPanel}
                        disabled={panels.length >= 6}
                        title="Add panel (max 6)"
                        className="h-8 px-2 text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleRemovePanel}
                        disabled={panels.length <= 2}
                        title="Remove active panel (min 2)"
                        className="h-8 px-2 text-xs"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    {currentPanel && (() => {
                      const panelBubbles = getPanelBubbles(currentPanel);
                      return (
                        <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                            <span className="text-xs font-semibold text-foreground">
                              Panel {currentPanel.panelNumber} — {currentPanel.storyPurpose || getDefaultStoryPurpose(activePanelIdx, panels.length)}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              Pure White (#FFFFFF) · 55–75% Height
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="space-y-1">
                              <Label className="text-[11px]">Story Purpose</Label>
                              <Input
                                value={currentPanel.storyPurpose || ''}
                                onChange={(e) =>
                                  updatePanel(activePanelIdx, { storyPurpose: e.target.value })
                                }
                                placeholder="SETUP / REACTION / TWIST / PUNCHLINE"
                                className="h-8 text-xs"
                              />
                            </div>
                            <div className="space-y-1 sm:col-span-2">
                              <Label className="text-[11px]">Camera Framing</Label>
                              <Input
                                value={currentPanel.cameraFraming || ''}
                                onChange={(e) =>
                                  updatePanel(activePanelIdx, { cameraFraming: e.target.value })
                                }
                                placeholder="Medium shot — characters fill 65% of panel height"
                                className="h-8 text-xs"
                              />
                            </div>
                          </div>

                          {/* Speech Bubbles (0 to 2 per panel, silent panel allowed) */}
                          <div className="space-y-2 rounded-md border border-border bg-white p-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <Label className="text-xs font-semibold">
                                Speech Bubbles ({panelBubbles.length}/{MAX_BUBBLES_PER_PANEL} · Silent allowed)
                              </Label>
                              {panelBubbles.length < MAX_BUBBLES_PER_PANEL && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => addPanelBubble(activePanelIdx)}
                                  className="h-6 px-2 text-[11px]"
                                >
                                  <Plus className="h-3 w-3" />
                                  Add Bubble
                                </Button>
                              )}
                            </div>

                            {panelBubbles.length === 0 ? (
                              <p className="text-[11px] text-muted-foreground italic py-1">
                                Silent visual reaction panel — no speech bubble drawn.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {panelBubbles.map((bubble, bIdx) => {
                                  const wCount = countDialogueWords(bubble.text);
                                  const over = wCount > MAX_WORDS_PER_BUBBLE;
                                  return (
                                    <div
                                      key={bIdx}
                                      className="rounded border border-border bg-muted/20 p-2 space-y-2"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-medium text-foreground">
                                          Bubble {bIdx + 1} · Tail points to {formatSpeakerLabel(bubble.speaker)}
                                        </span>
                                        <div className="flex items-center gap-2">
                                          <span
                                            className={`text-[10px] font-semibold tabular-nums ${
                                              over ? 'text-amber-700' : 'text-emerald-700'
                                            }`}
                                          >
                                            {wCount}/{MAX_WORDS_PER_BUBBLE}w
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => removePanelBubble(activePanelIdx, bIdx)}
                                            className="text-muted-foreground hover:text-red-600"
                                            title="Remove bubble (makes silent if none left)"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <Select
                                          value={bubble.speaker}
                                          onValueChange={(v) =>
                                            updatePanelBubble(activePanelIdx, bIdx, {
                                              speaker: v as MemeSpeaker,
                                            })
                                          }
                                        >
                                          <SelectTrigger className="h-7 text-[11px]">
                                            <SelectValue />
                                          </SelectTrigger>
                                          <SelectContent>
                                            {MEME_CAST_OPTIONS.map((c) => (
                                              <SelectItem key={c.code} value={c.code}>
                                                {c.shortName} ({c.bubbleColorName})
                                              </SelectItem>
                                            ))}
                                            <SelectItem value="GROUP">Group Reaction</SelectItem>
                                          </SelectContent>
                                        </Select>
                                        <Select
                                          value={bubble.bubbleStyle || 'speech'}
                                          onValueChange={(v) =>
                                            updatePanelBubble(activePanelIdx, bIdx, {
                                              bubbleStyle: v as MemeBubbleStyle,
                                            })
                                          }
                                        >
                                          <SelectTrigger className="h-7 text-[11px]">
                                            <SelectValue />
                                          </SelectTrigger>
                                          <SelectContent>
                                            <SelectItem value="speech">Compact Comic Oval</SelectItem>
                                            <SelectItem value="shout">Punchline Starburst</SelectItem>
                                            <SelectItem value="whisper">Outlined Whisper</SelectItem>
                                          </SelectContent>
                                        </Select>
                                      </div>
                                      <Input
                                        value={bubble.text}
                                        onChange={(e) =>
                                          updatePanelBubble(activePanelIdx, bIdx, {
                                            text: e.target.value,
                                          })
                                        }
                                        placeholder="3–6 words (max 8 words)..."
                                        maxLength={100}
                                        className={`h-7 text-xs ${over ? 'border-amber-500' : ''}`}
                                      />
                                      <Input
                                        value={bubble.position || ''}
                                        onChange={(e) =>
                                          updatePanelBubble(activePanelIdx, bIdx, {
                                            position: e.target.value,
                                          })
                                        }
                                        placeholder="Bubble placement (e.g. top-left clear space above John)"
                                        maxLength={80}
                                        className="h-7 text-[11px]"
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs">
                              Visual Scene Action (Drawn only — never printed as caption)
                            </Label>
                            <Input
                              value={currentPanel.visualAction || ''}
                              onChange={(e) =>
                                updatePanel(activePanelIdx, { visualAction: e.target.value })
                              }
                              placeholder="Describe the clear physical comedy action..."
                              maxLength={160}
                              className="h-8 text-xs"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <Label className="text-[11px]">Background (Keep Pure White)</Label>
                              <Input
                                value={currentPanel.background || ''}
                                onChange={(e) =>
                                  updatePanel(activePanelIdx, { background: e.target.value })
                                }
                                placeholder="Pure white #FFFFFF with minimal table line"
                                className="h-8 text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[11px]">Essential Prop (or &quot;none&quot;)</Label>
                              <Input
                                value={currentPanel.propType || 'none'}
                                onChange={(e) =>
                                  updatePanel(activePanelIdx, {
                                    propType: e.target.value as MemePropType,
                                  })
                                }
                                placeholder="e.g. Monopoly board, snack bag, none"
                                maxLength={60}
                                className="h-8 text-xs"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {MEME_CAST_OPTIONS.map((char) => {
                              const panelChars = getPanelCharacters(currentPanel);
                              const slot = panelChars.find((c) => c.code === char.code);
                              const isPresent = Boolean(slot);
                              return (
                                <div
                                  key={char.code}
                                  className={`rounded-md border p-2 space-y-1.5 ${
                                    isPresent
                                      ? 'border-violet-400 bg-white'
                                      : 'border-border bg-muted/30 opacity-70'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-xs font-semibold truncate">
                                      {char.shortName}
                                    </span>
                                    <label className="flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer shrink-0">
                                      <input
                                        type="checkbox"
                                        checked={isPresent}
                                        onChange={() =>
                                          togglePanelCharacter(activePanelIdx, char.code)
                                        }
                                      />
                                      Show
                                    </label>
                                  </div>
                                  <Select
                                    value={slot?.pose || 'front'}
                                    disabled={!isPresent}
                                    onValueChange={(v) =>
                                      updatePanelCharacter(activePanelIdx, char.code, {
                                        pose: v as MemePose,
                                      })
                                    }
                                  >
                                    <SelectTrigger className="h-7 text-[11px]">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {POSE_OPTIONS.map((po) => (
                                        <SelectItem key={po.value} value={po.value}>
                                          Pose: {po.label}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  <Select
                                    value={slot?.expression || 'normal'}
                                    disabled={!isPresent}
                                    onValueChange={(v) =>
                                      updatePanelCharacter(activePanelIdx, char.code, {
                                        expression: v as MemeExpression,
                                      })
                                    }
                                  >
                                    <SelectTrigger className="h-7 text-[11px]">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {EXPRESSION_OPTIONS.map((ex) => (
                                        <SelectItem key={ex.value} value={ex.value}>
                                          Face: {ex.label}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {isPresent && (
                                    <>
                                      <Input
                                        value={slot?.position || ''}
                                        onChange={(e) =>
                                          updatePanelCharacter(activePanelIdx, char.code, {
                                            position: e.target.value,
                                          })
                                        }
                                        placeholder="Position (left/center/right)"
                                        className="h-6 text-[10px]"
                                      />
                                      <Input
                                        value={slot?.bodyLanguage || ''}
                                        onChange={(e) =>
                                          updatePanelCharacter(activePanelIdx, char.code, {
                                            bodyLanguage: e.target.value,
                                          })
                                        }
                                        placeholder="Body language..."
                                        className="h-6 text-[10px]"
                                      />
                                    </>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          <div className="space-y-1.5">
                            <Label className="text-xs">Comic Effects &amp; SFX Marks (Max 4)</Label>
                            <div className="flex flex-wrap gap-1.5">
                              {SFX_QUICK_TAGS.map((mark) => {
                                const active = currentPanel.sfxMarks.includes(mark);
                                return (
                                  <button
                                    key={mark}
                                    type="button"
                                    onClick={() => togglePanelSfx(activePanelIdx, mark)}
                                    className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                                      active
                                        ? 'border-violet-700 bg-violet-700 text-white'
                                        : 'border-border bg-white text-foreground hover:bg-muted'
                                    }`}
                                  >
                                    {mark}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Saved Prompt Library */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Saved Comic Prompts ({savedComics.length})</CardTitle>
              <CardDescription>
                Prompt history for your {channelHandle} comic series.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loadingList ? (
                <p className="text-xs text-muted-foreground py-3">Loading saved prompts...</p>
              ) : savedComics.length === 0 ? (
                <p className="text-xs text-muted-foreground py-3">
                  No saved prompts yet. Click Generate Comic Prompt above to save your first one.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {savedComics.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        activeComicId === item.id
                          ? 'border-violet-600 bg-violet-50/60'
                          : 'border-border bg-background'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => loadComicIntoEditor(item)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="font-semibold text-foreground truncate">{item.title}</div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {item.category} · {item.status}
                        </div>
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleDeleteComic(item.id)}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-red-600 shrink-0"
                        aria-label={`Delete ${item.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT COLUMN: Upload Generated 1:1 Square Image + Share to YouTube */}
        <div className="xl:col-span-6 space-y-5">
          {/* Step 3: Upload User's Generated Comic Image (1:1 or 4:5) */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    3. Upload Your Comic Image ({layoutMeta.aspectRatio})
                  </CardTitle>
                  <CardDescription>
                    Upload your generated comic image. Different ratios can be auto-fitted into {layoutMeta.aspectRatio} ({layoutMeta.resolution}) pure white margins with zero cropping.
                  </CardDescription>
                </div>
                {uploadedInfo && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={handleDownloadFittedImage}>
                      <Download className="h-3.5 w-3.5" />
                      Save {layoutMeta.aspectRatio}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setUploadedInfo(null);
                        setShareResult(null);
                      }}
                      className="text-muted-foreground"
                    >
                      Clear
                    </Button>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {!uploadedInfo ? (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={`mx-auto flex w-full max-w-[460px] ${
                    layoutMeta.aspectRatio === '4:5' ? 'aspect-[4/5]' : 'aspect-square'
                  } flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
                    dragActive
                      ? 'border-violet-700 bg-violet-50/70'
                      : 'border-border bg-white hover:border-violet-500 hover:bg-muted/20'
                  }`}
                >
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-violet-100 text-violet-700 mb-3">
                    <Upload className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-semibold text-foreground">
                    Upload Generated Comic Image
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                    Drop your PNG, JPG, or WebP here or click to browse. Previewed in your {layoutMeta.aspectRatio} ({layoutMeta.resolution}) frame.
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-violet-700 px-3.5 py-2 text-xs font-medium text-white">
                    <ImagePlus className="h-3.5 w-3.5" />
                    Choose Comic Image
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleImageFile(f);
                    }}
                  />
                </label>
              ) : (
                <div className="space-y-3">
                  <div
                    className={`relative mx-auto w-full max-w-[460px] ${
                      layoutMeta.aspectRatio === '4:5' ? 'aspect-[4/5]' : 'aspect-square'
                    } rounded-lg border border-border bg-white overflow-hidden`}
                  >
                    <img
                      src={activePreviewUrl}
                      alt={`${title} uploaded ${layoutMeta.aspectRatio} comic`}
                      className="w-full h-full object-contain"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">
                      Source: {uploadedInfo.width}×{uploadedInfo.height}px
                      {uploadedInfo.wasExactRatio
                        ? ` (${layoutMeta.aspectRatio})`
                        : autoPadFrame
                          ? ` → Auto-fitted to ${layoutMeta.resolution}`
                          : ' (Original framing)'}
                    </span>
                    <div className="flex items-center gap-3">
                      {!uploadedInfo.wasExactRatio && (
                        <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={autoPadFrame}
                            onChange={(e) => setAutoPadFrame(e.target.checked)}
                          />
                          Pad to {layoutMeta.aspectRatio} (No Crop)
                        </label>
                      )}
                      <label className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted cursor-pointer">
                        <ImagePlus className="h-3.5 w-3.5" />
                        Replace
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleImageFile(f);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Step 4: Caption + Share Button -> Post on YouTube Channel */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    4. Share to YouTube Channel ({channelHandle})
                  </CardTitle>
                  <CardDescription>
                    Add your post caption &amp; hashtags, then click Share to post on your YouTube channel&apos;s Posts tab.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void handleCopyText('caption', fullCommunityPost, 'Post caption & hashtags')
                  }
                >
                  {copiedId === 'caption' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copy Caption
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs">YouTube Post Caption</Label>
                <Textarea
                  value={communityCaption}
                  onChange={(e) => setCommunityCaption(e.target.value)}
                  rows={2}
                  maxLength={500}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Hashtags</Label>
                <Input
                  value={hashtagsText}
                  onChange={(e) => setHashtagsText(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              {/* Channel Connection Bar + Share Button */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {ytConnected && ytStatus?.channel?.thumbnailUrl && (
                    <img
                      src={ytStatus.channel.thumbnailUrl}
                      alt={ytStatus.channel.title}
                      className="h-8 w-8 rounded-full border border-border object-cover shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">
                      {ytConnected
                        ? `${ytStatus?.channel?.title || 'YouTube'} (${ytStatus?.channel?.handle || channelHandle})`
                        : `YouTube Not Connected (${channelHandle})`}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {ytConnected
                        ? uploadedInfo
                          ? 'Image & caption ready to publish to your Posts tab.'
                          : 'Upload your comic image above to enable sharing.'
                        : 'Connect your YouTube channel to enable direct sharing.'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!ytConnected ? (
                    <Button size="sm" variant="outline" onClick={onConnectYouTube}>
                      Connect YouTube
                    </Button>
                  ) : (
                    <Button
                      onClick={() => void handleShareToYouTube()}
                      disabled={!uploadedInfo || sharingToYouTube}
                      className="bg-violet-700 hover:bg-violet-800 text-white"
                    >
                      {sharingToYouTube ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          Sharing to YouTube...
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          Share to YouTube
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {shareResult && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    shareResult.published
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                      : 'border-amber-300 bg-amber-50/70 text-amber-950'
                  }`}
                >
                  {shareResult.published ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        Posted directly to {shareResult.channelHandle} YouTube Posts tab!
                      </span>
                      {shareResult.postUrl && (
                        <a
                          href={shareResult.postUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold underline"
                        >
                          View Post
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <>
                      <p className="leading-relaxed">{shareResult.fallbackReason}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        {shareResult.requiresReconnect && (
                          <Button size="sm" variant="outline" onClick={onConnectYouTube} className="h-7 text-xs bg-white">
                            Reconnect YouTube Permissions
                          </Button>
                        )}
                        <a
                          href={fallbackChannelPostsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90"
                        >
                          Open YouTube Posts Tab
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleDownloadFittedImage}
                          className="h-7 text-xs bg-white"
                        >
                          <Download className="h-3 w-3" />
                          Download {layoutMeta.aspectRatio} PNG
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
