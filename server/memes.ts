import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type, type Part } from '@google/genai';
import { DEFAULT_TARGET_HANDLE, ROOT_DIR } from './config.ts';
import {
  callAnthropicJson,
  callOpenAIJson,
  clearProviderCooldown,
  getProviderCooldownReason,
  getProviderStatus,
  isProviderFallbackableError,
  markProviderCooldown,
  parseLooseJson,
} from './providers.ts';

export type MemeModelId = 'gemini' | 'gemini-lite' | 'openai' | 'anthropic';

export type MemeCharacterCode =
  | 'J'
  | 'RAM'
  | 'SIVA'
  | 'PRIYANKA'
  | 'SENIOR_CRUSH'
  | 'AARI';

export type MemePose = 'front' | 'left' | 'right' | 'walking' | 'talking' | 'running';
export type MemeExpression = 'normal' | 'smile' | 'laughing' | 'angry' | 'cry' | 'sad' | 'abnormal';
export type MemePastelBg = 'white';
export type MemeBubbleStyle = 'speech' | 'shout' | 'whisper';
export type MemeSpeaker = MemeCharacterCode | 'GROUP' | 'BOTH' | 'NONE';
export type MemeDialogueLanguage = 'English' | 'Tamil';
export type MemeLayoutType =
  | 'auto'
  | 'grid_2x2_square'
  | 'vertical_3_4x5'
  | 'vertical_4_4x5'
  | 'grid_6_square';

export type MemePropType =
  | 'none'
  | 'phone'
  | 'wifi_off'
  | 'wifi_on'
  | 'coffee'
  | 'snack'
  | 'remote'
  | 'alarm'
  | 'laptop'
  | 'laptop_99'
  | 'laptop_stuck'
  | 'laptop_failed'
  | 'router_plug'
  | 'bill'
  | 'controller'
  | 'headphones'
  | (string & {});

export interface MemeCharacterSlot {
  code: MemeCharacterCode;
  pose: MemePose;
  expression: MemeExpression;
  position?: string;
  bodyLanguage?: string;
}

export interface MemeBubble {
  speaker: MemeSpeaker;
  text: string;
  bubbleStyle?: MemeBubbleStyle;
  position?: string;
}

export interface MemePanelSpec {
  panelNumber: number;
  storyBeat: string;
  storyPurpose?: string;
  visualAction?: string;
  cameraFraming?: string;
  background?: string;
  pastelBg: MemePastelBg;
  characters: MemeCharacterSlot[];
  speaker: MemeSpeaker;
  dialogue: string;
  bubbleStyle: MemeBubbleStyle;
  bubblePosition?: string;
  bubbles: MemeBubble[];
  sfxMarks: string[];
  comicEffects?: string[];
  propType: MemePropType;
  actionCaption: string;
}

export interface GeneratedMemeComicResult {
  title: string;
  category: string;
  topic: string;
  punchlineSummary: string;
  layout: Exclude<MemeLayoutType, 'auto'>;
  aspectRatio: '1:1' | '4:5';
  resolution: string;
  language: MemeDialogueLanguage;
  totalWordCount: number;
  dialogueOptimized: boolean;
  panels: MemePanelSpec[];
  communityCaption: string;
  hashtags: string[];
  masterImagePrompt: string;
  generatedBy: MemeModelId;
  generatedByLabel: string;
  fallbackNotice?: string;
}

export type MemeStoryLength = 'auto' | 'short' | 'medium' | 'long';

export interface GenerateMemeComicInput {
  category: string;
  topic?: string;
  leadCharacter?: MemeCharacterCode | 'auto';
  characters?: MemeCharacterCode[];
  storyLength?: MemeStoryLength;
  layout?: MemeLayoutType;
  language?: MemeDialogueLanguage;
  channelHandle?: string;
  provider?: MemeModelId;
  recentTitles?: string[];
}

export const MAX_WORDS_PER_BUBBLE = 8;
export const PREFERRED_WORDS_PER_BUBBLE = 6;
export const MAX_BUBBLES_PER_PANEL = 2;
export const MAX_TOTAL_COMIC_WORDS = 32;

const MEME_MODEL_LABELS: Record<MemeModelId, string> = {
  gemini: 'Gemini 4 Hydrogen (Free)',
  'gemini-lite': 'Gemini 3.5 Flash Lite (Free)',
  openai: 'ChatGPT (GPT-4o mini)',
  anthropic: 'Claude (3.5 Haiku)',
};

const VALID_CHARACTER_CODES: MemeCharacterCode[] = [
  'J',
  'RAM',
  'SIVA',
  'PRIYANKA',
  'SENIOR_CRUSH',
  'AARI',
];

const VALID_POSES: MemePose[] = ['front', 'left', 'right', 'walking', 'talking', 'running'];
const VALID_EXPRESSIONS: MemeExpression[] = [
  'normal',
  'smile',
  'laughing',
  'angry',
  'cry',
  'sad',
  'abnormal',
];
const VALID_BUBBLE_STYLES: MemeBubbleStyle[] = ['speech', 'shout', 'whisper'];
const VALID_SPEAKERS: MemeSpeaker[] = [
  'J',
  'RAM',
  'SIVA',
  'PRIYANKA',
  'SENIOR_CRUSH',
  'AARI',
  'GROUP',
  'BOTH',
  'NONE',
];

interface MemeCastDefinition {
  code: MemeCharacterCode;
  name: string;
  shortName: string;
  bubbleColorName: string;
  bubbleHex: string;
  visualSpec: string;
  personalityNote: string;
  sheetFile: string;
}

const MEME_CAST_DEFINITIONS: MemeCastDefinition[] = [
  {
    code: 'J',
    name: 'John (J)',
    shortName: 'John',
    bubbleColorName: 'dark navy blue',
    bubbleHex: '#1E3A5F',
    visualSpec:
      'John (adult male cartoon engineer): Messy dark brown hair, light trimmed beard/stubble, orange long-sleeve crewneck sweatshirt with small black palm tree emblem on chest, blue knee-length shorts, dark slide sandals with red stripe.',
    personalityNote: 'Practical, overthinks everyday things, gets unlucky in funny ways.',
    sheetFile: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'J__2__1e188ffb.png'),
  },
  {
    code: 'RAM',
    name: 'Ram',
    shortName: 'Ram',
    bubbleColorName: 'plum purple',
    bubbleHex: '#6D2C6E',
    visualSpec:
      'Ram (adult male cartoon engineer): Styled dark brown hair, full trimmed beard, dark rectangular glasses, dusty pink/mauve short-sleeve polo shirt, light-blue jeans, black wristwatch, light-blue bracelet, taupe sneakers with white soles.',
    personalityNote: 'Overconfident, food-loving, causes unnecessary chaos with pride.',
    sheetFile: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'Ram_character_3c9fd0a3.png'),
  },
  {
    code: 'SIVA',
    name: 'Siva',
    shortName: 'Siva',
    bubbleColorName: 'dark red',
    bubbleHex: '#8B1E24',
    visualSpec:
      'Siva (adult male cartoon engineer): Curly messy dark brown-black hair, light trimmed beard and moustache, thin silver chain, white wired earphones, red-and-black plaid flannel shirt with rolled sleeves, black cargo pants, black crossbody bag, black wristwatch, white sneakers.',
    personalityNote: 'Stylish, calm, sarcastic, lands sharp one-line punchlines.',
    sheetFile: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'Siva_Characters_8effd08a.png'),
  },
  {
    code: 'PRIYANKA',
    name: 'Priyanka',
    shortName: 'Priyanka',
    bubbleColorName: 'deep rose pink',
    bubbleHex: '#9B2C68',
    visualSpec:
      'Priyanka (adult female cartoon character): Long wavy dark brown hair partially tied back, pastel floral-print midi dress with puff sleeves and waist tie, white over-ear headphones around neck, dark charcoal backpack, gold jewellery, white sneakers.',
    personalityNote: 'Playful, mischievous, exposes friends’ secrets at the worst moment.',
    sheetFile: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'Priyanka_Character_8748583b.png'),
  },
  {
    code: 'SENIOR_CRUSH',
    name: 'Senior Crush (Akka)',
    shortName: 'Senior Crush (Akka)',
    bubbleColorName: 'rich burgundy',
    bubbleHex: '#6B1D2C',
    visualSpec:
      'Senior Crush / Akka (adult female cartoon senior): Long wavy black hair half-up, maroon/burgundy traditional long gown with gold embroidered cuffs and geometric gold border hem, gold necklace, gold jhumka earrings, maroon flats with gold detail.',
    personalityNote: 'Confident, sharp, witty senior; John gets hilariously nervous around her.',
    sheetFile: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'Senior_Crush_Character_d42b7a5a.png'),
  },
  {
    code: 'AARI',
    name: 'Aari',
    shortName: 'Aari',
    bubbleColorName: 'deep slate teal',
    bubbleHex: '#1E4E5F',
    visualSpec:
      'Aari (adult male cartoon character): Thick voluminous black hair with faded sides, full trimmed beard, color-block long-sleeve shirt (sky-blue upper chest, white horizontal stripe, black lower torso and sleeves), light-blue slim jeans, white sneakers.',
    personalityNote: 'Cool, bold, deadpan sarcastic friend delivering honest reality checks.',
    sheetFile: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'Aari_Character_ffbff61f.png'),
  },
];

const CAST_BY_CODE = new Map<MemeCharacterCode, MemeCastDefinition>(
  MEME_CAST_DEFINITIONS.map((c) => [c.code, c]),
);

const RANDOM_CATEGORY_POOL = [
  'Friendship comedy',
  'Engineering and IT life',
  'Office comedy',
  'School and college memories',
  'Relationship comedy',
  'Family comedy',
  'Food and shopping',
  'Technology and mobile phones',
  'Gaming',
  'Everyday misunderstandings',
  'Tamil Nadu lifestyle',
  'Unexpected situations',
  'Trending relatable comedy',
] as const;

const RANDOM_COMEDY_SPARKS: Record<string, string[]> = {
  'Friendship comedy': [
    'Ram proudly plays checkers on a Monopoly board while John stares in confusion and Siva smirks',
    'One friend says "not hungry" and eats the entire plate of fries in two seconds',
    'Taking 30 photos for "one candid shot" while Aari’s smile freezes solid',
    'Priyanka casually reads a private screenshot aloud while John panics',
    'Splitting one samosa with ruler-level math and instant betrayal',
  ],
  'Engineering and IT life': [
    'Fixing one tiny typo and triggering 99 red error lines',
    'Saying "quick 2-minute deploy" right before leaving office at 6 PM',
    'Copy-pasting code confidently until Senior Crush (Akka) asks how it works',
    'Production works fine until the exact second the demo starts',
    'Celebrating "bug fixed" while a hidden bug pops out behind the chair',
  ],
  'Office comedy': [
    'Looking super focused at a blank laptop screen when the boss walks by',
    'Rehearsing a bold leave request and immediately saying "just checking email!"',
    'Surviving a 1-hour meeting that ends with "let us discuss tomorrow"',
    'Saying "I am muted" while accidentally singing into the live call',
    'Hiding snacks in the desk drawer during an "office diet" week',
  ],
  'School and college memories': [
    'Studying only page 1 all night and realizing the exam starts at page 2',
    'Entering class late trying to walk invisibly while squeaky shoes echo loudly',
    'Promising "we will share notes" when nobody wrote a single line',
    'Acting confident during a viva question by using big random words',
    'Getting hilariously nervous trying to hold books stylishly near Senior Crush (Akka)',
  ],
  'Relationship comedy': [
    'John tries to act cool near Senior Crush (Akka) and walks straight into a chair',
    'Priyanka playfully exposes John’s blushing reaction in front of everyone',
    'Asking "is everything okay?" and getting the deadliest calm smile back',
    'Planning a dramatic surprise coffee and grabbing the wrong cup',
    'Sending a cool text that autocorrects into pure embarrassment',
  ],
  'Family comedy': [
    'Mom calls for a "2-minute help" that turns into rearranging the entire living room',
    'Hiding the last sweet behind vegetables and getting caught instantly',
    'Trying to explain why you are unemployed as a "startup strategy"',
    'Guests knock while everyone shoves clutter behind the sofa in 3 seconds',
    'Checking the AC temperature wars with deadly silent glare',
  ],
  'Food and shopping': [
    'Walking into the store for one milk packet and leaving with three snack bags and zero milk',
    'Adding ₹500 of junk just to save a ₹40 delivery fee',
    'Bragging about extra-spicy tolerance and instantly sweating over mild chutney',
    'Ordering a giant gourmet burger online and opening a tiny flat pancake',
    'Claiming "strict Monday diet" at 9 AM and guarding biryani by 1 PM',
  ],
  'Technology and mobile phones': [
    'Panicking at 1% battery before realizing the charger switch was off',
    'Holding the phone in weird yoga poses for signal next to full bars',
    'Swearing to sleep early at 10 PM and blinking straight to 3 AM scrolling',
    'Accidentally liking a 4-year-old photo while zooming in',
    'Deleting 50 apps to free space for one blurry meme screenshot',
  ],
  Gaming: [
    'Blaming "lag" every time you miss an easy shot while sitting next to the router',
    'Saying "last match, promise" as the sunrise hits the window',
    'Giving overly dramatic squad tactics and getting eliminated first',
    'Celebrating early victory while the opponent quietly sneaks up behind',
    'Controller dies at the exact final boss pixel',
  ],
  'Everyday misunderstandings': [
    'Waving happily back at someone waving at the person behind you',
    'Nodding politely three times because you still did not hear the question',
    'Opening a stubborn jar with heroic effort until someone twists it effortlessly',
    'Pushing a clearly labeled PULL door with absolute confidence',
    'Walking into the kitchen and immediately forgetting your entire life purpose',
  ],
  'Tamil Nadu lifestyle': [
    'Asking for "less sugar" tea and receiving pure sweet syrup anyway',
    'Waiting at the tea kadai for one quick sip and solving world politics for an hour',
    'Dressing sharp in Chennai heat and melting in two steps outside',
    'Checking "0% rain" and immediately meeting a monsoon puddle on the bike',
    'Fighting over who gets the single working fan seat during power cut',
  ],
  'Unexpected situations': [
    'Trying a cool bottle flip and accidentally launching snacks everywhere',
    'Bragging about knowing a secret shortcut and ending up right back at start',
    'Putting on sunglasses dramatically and dropping them instantly',
    'Giving a big victory speech right before reading the fine print',
    'Trying to kill a tiny mosquito with a giant pillow while it watches calmly',
  ],
  'Trending relatable comedy': [
    'Comparing "salary credited" smile vs "bills paid" face 10 seconds later',
    'Buying fancy gym wear just to take one selfie and order pizza',
    'Writing a giant motivational to-do list and getting tired after reading item 1',
    'Expecting "work from home chill" vs juggling calls in pajamas',
    'Saying "I am saving money this month" beside a giant 50% OFF sign',
  ],
};

const COMEDY_TWIST_STYLES = [
  'Karma / Overconfidence Backfire (bragging fails immediately with a crisp visual gag)',
  'Role Reversal (the calm friend breaks or the rookie wins effortlessly)',
  'Silent Escalation (one funny visual surprise flips the setup in Panel 4)',
  'Deadpan Reality Check (big hype followed by a tiny blunt punchline)',
];

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function normalizeCharacterCode(raw: unknown): MemeCharacterCode | null {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '_');
  if (s === 'J' || s === 'JOHN' || s === 'JOHN_(J)') return 'J';
  if (s === 'RAM') return 'RAM';
  if (s === 'SIVA') return 'SIVA';
  if (s === 'PRIYANKA') return 'PRIYANKA';
  if (
    s === 'SENIOR_CRUSH' ||
    s === 'SENIOR_CRUSH_(AKKA)' ||
    s === 'SENIOR' ||
    s === 'CRUSH' ||
    s === 'AKKA' ||
    s === 'SENIORCRUSH'
  ) {
    return 'SENIOR_CRUSH';
  }
  if (s === 'AARI') return 'AARI';
  // Explicitly ignore JK
  return null;
}

export function countDialogueWords(text: string): number {
  const cleaned = String(text ?? '')
    .replace(/[“”"'.,!?;:()\[\]{}…—–-]+/g, ' ')
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function countComicWords(panels: Pick<MemePanelSpec, 'bubbles' | 'dialogue' | 'speaker'>[]): number {
  let total = 0;
  for (const p of panels) {
    if (Array.isArray(p.bubbles) && p.bubbles.length > 0) {
      for (const b of p.bubbles) {
        if (b.speaker !== 'NONE' && b.text?.trim()) {
          total += countDialogueWords(b.text);
        }
      }
    } else if (p.speaker !== 'NONE' && p.dialogue?.trim()) {
      total += countDialogueWords(p.dialogue);
    }
  }
  return total;
}

function resolveLayoutSpec(
  requestedLayout: MemeLayoutType | undefined,
  storyLength: MemeStoryLength,
): {
  layout: Exclude<MemeLayoutType, 'auto'>;
  aspectRatio: '1:1' | '4:5';
  resolution: string;
  targetPanels: number;
  layoutDescription: string;
} {
  let layout: Exclude<MemeLayoutType, 'auto'>;
  if (requestedLayout && requestedLayout !== 'auto') {
    layout = requestedLayout;
  } else if (storyLength === 'short') {
    layout = 'vertical_3_4x5';
  } else if (storyLength === 'long') {
    layout = 'grid_6_square';
  } else {
    // Default format: 4-panel 2x2 square grid (1080x1080)
    layout = 'grid_2x2_square';
  }

  switch (layout) {
    case 'vertical_3_4x5':
      return {
        layout,
        aspectRatio: '4:5',
        resolution: '1080x1350',
        targetPanels: 3,
        layoutDescription:
          '3 equal stacked horizontal panels (1 column × 3 rows) filling a 4:5 VERTICAL canvas (1080×1350)',
      };
    case 'vertical_4_4x5':
      return {
        layout,
        aspectRatio: '4:5',
        resolution: '1080x1350',
        targetPanels: 4,
        layoutDescription:
          '4 equal stacked horizontal panels (1 column × 4 rows) filling a 4:5 VERTICAL canvas (1080×1350)',
      };
    case 'grid_6_square':
      return {
        layout,
        aspectRatio: '1:1',
        resolution: '1080x1080',
        targetPanels: 6,
        layoutDescription:
          '6 equally sized panels (2 columns × 3 rows) filling a 1:1 SQUARE canvas (1080×1080)',
      };
    case 'grid_2x2_square':
    default:
      return {
        layout: 'grid_2x2_square',
        aspectRatio: '1:1',
        resolution: '1080x1080',
        targetPanels: 4,
        layoutDescription:
          '4 equally sized panels in a crisp 2×2 grid (2 columns × 2 rows) filling a 1:1 SQUARE canvas (1080×1080)',
      };
  }
}

function getDefaultStoryPurpose(idx: number, total: number): string {
  if (idx === 0) return 'SETUP';
  if (idx === total - 1) return 'PUNCHLINE';
  if (total === 3) return 'TWIST';
  if (idx === 1) return 'REACTION';
  if (idx === total - 2) return 'TWIST';
  return 'ESCALATION';
}

function getDefaultPanelBeat(idx: number, total: number): string {
  const purpose = getDefaultStoryPurpose(idx, total);
  const label =
    purpose === 'SETUP'
      ? 'Setup'
      : purpose === 'REACTION'
        ? 'Reaction'
        : purpose === 'TWIST'
          ? 'Twist'
          : purpose === 'PUNCHLINE'
            ? 'Punchline'
            : 'Escalation';
  return `Panel ${idx + 1} – ${label}`;
}

const refImageCache = new Map<MemeCharacterCode, Part>();
function getReferenceImageParts(codes: MemeCharacterCode[]): Part[] {
  const parts: Part[] = [];
  for (const code of codes) {
    const cached = refImageCache.get(code);
    if (cached) {
      parts.push(cached);
      continue;
    }
    const def = CAST_BY_CODE.get(code);
    if (!def) continue;
    try {
      if (fs.existsSync(def.sheetFile)) {
        const b64 = fs.readFileSync(def.sheetFile).toString('base64');
        const part: Part = {
          inlineData: {
            mimeType: 'image/png',
            data: b64,
          },
        };
        refImageCache.set(code, part);
        parts.push(part);
      }
    } catch {
      // Skip unreadable file without crashing
    }
  }
  return parts;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function clampText(value: unknown, maxLen: number, fallback = ''): string {
  const cleaned = String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || fallback;
  if (base.length <= maxLen) return base;
  return `${base.slice(0, maxLen - 1).trim()}…`;
}

function pickEnum<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  const norm = String(raw ?? '')
    .trim()
    .toLowerCase();
  const found = allowed.find((item) => item.toLowerCase() === norm);
  return found ?? fallback;
}

function sanitizePropText(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || /^none$/i.test(cleaned)) return 'none';
  return cleaned.slice(0, 60);
}

function hardTrimToWords(text: string, maxWords: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const words = clean.split(' ').filter(Boolean);
  if (words.length <= maxWords) return clean;
  const trimmed = words.slice(0, maxWords).join(' ').replace(/[,;:\-–—]+$/, '');
  if (/[!?…"']$/.test(trimmed)) return trimmed;
  return `${trimmed}!`;
}

function formatSpeakerLabel(speaker: MemeSpeaker): string {
  if (speaker === 'GROUP' || speaker === 'BOTH') return 'Group';
  if (speaker === 'NONE') return 'None';
  return CAST_BY_CODE.get(speaker)?.shortName || speaker;
}

function formatSpeakerBubbleColor(speaker: MemeSpeaker): string {
  if (speaker === 'GROUP' || speaker === 'BOTH') return 'charcoal (#262A34)';
  if (speaker === 'NONE') return 'none';
  const def = CAST_BY_CODE.get(speaker);
  return def ? `${def.bubbleColorName} (${def.bubbleHex})` : 'dark navy (#1E3A5F)';
}

function buildMasterComicPrompt(params: {
  panels: MemePanelSpec[];
  layout: Exclude<MemeLayoutType, 'auto'>;
  aspectRatio: '1:1' | '4:5';
  resolution: string;
  language: MemeDialogueLanguage;
}): string {
  const count = params.panels.length;
  const layoutDesc =
    params.layout === 'vertical_3_4x5'
      ? '3 equal stacked panels (1 column × 3 rows)'
      : params.layout === 'vertical_4_4x5'
        ? '4 equal stacked panels (1 column × 4 rows)'
        : params.layout === 'grid_6_square'
          ? '6 equally sized panels (2 columns × 3 rows)'
          : '4 equally sized panels in a crisp 2×2 grid (2 columns × 2 rows)';

  const usedCodes = new Set<MemeCharacterCode>();
  for (const p of params.panels) {
    for (const c of p.characters) {
      usedCodes.add(c.code);
    }
  }
  const usedDefs = MEME_CAST_DEFINITIONS.filter((d) => usedCodes.has(d.code));
  const activeDefs = usedDefs.length > 0 ? usedDefs : MEME_CAST_DEFINITIONS.slice(0, 3);

  const bubblePaletteDesc = activeDefs
    .map((d) => `${d.shortName}: ${d.bubbleColorName} (${d.bubbleHex})`)
    .join(' | ');

  const langLabel =
    params.language === 'Tamil'
      ? 'Natural spoken Tamil script (தமிழ் எழுத்துக்கள்) with bold crisp readable white font'
      : 'Simple conversational English with bold rounded white comic lettering';

  const panelBlocks = params.panels.map((p) => {
    const charLines = p.characters.map((slot) => {
      const name = CAST_BY_CODE.get(slot.code)?.shortName || slot.code;
      const pos = slot.position ? `position: ${slot.position}` : 'balanced foreground';
      const body = slot.bodyLanguage ? `, body: ${slot.bodyLanguage}` : '';
      return `${name} (${pos}, ${slot.pose} pose, ${slot.expression} face${body})`;
    });

    const activeBubbles =
      p.bubbles.length > 0
        ? p.bubbles.filter((b) => b.speaker !== 'NONE' && b.text.trim())
        : p.speaker !== 'NONE' && p.dialogue.trim()
          ? [
              {
                speaker: p.speaker,
                text: p.dialogue.trim(),
                bubbleStyle: p.bubbleStyle,
                position: p.bubblePosition || 'top clear space above speaker',
              },
            ]
          : [];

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
      effects.length > 0 ? `- Comic Effects: ${effects.join(', ')}` : '- Comic Effects: subtle clean reaction marks',
    ].join('\n');
  });

  return [
    'IMAGE TYPE: Clean modern 2D cartoon comic strip for Triple Circuit.',
    `FORMAT & LAYOUT (STRICT): ${params.aspectRatio} aspect ratio (${params.resolution}px), ${layoutDesc}.`,
    'OUTER CANVAS & BORDER RULES (STRICT):',
    '- PURE WHITE (#FFFFFF) outer canvas edge-to-edge. NO brown background, NO dark outer frame, NO decorative borders, NO oversized rounded outer container, NO drop shadow card.',
    '- Uniform crisp black panel borders, tight consistent white gutters between panels, small balanced white outer margins.',
    '- All panels equal size with zero overlapping borders or uneven bottom strips.',
    'CHARACTER SIZE & COMPOSITION (STRICT):',
    '- Characters fill 55–75% of panel height using medium shots and medium close-ups with big readable facial expressions and clear body language.',
    '- Minimal essential props only; keep exact object positions consistent across panels. Zero clutter or tiny distant characters.',
    'CHARACTER REFERENCE LOCK (NEVER REDESIGN):',
    ...activeDefs.map((d) => `- ${d.visualSpec}`),
    `Keep identical faces, hairstyles, skin tones, clothing, accessories, and proportions from the uploaded reference sheets (${activeDefs.map((d) => d.shortName).join(', ')}). Keep Priyanka and Senior Crush (Akka) visually distinct if both appear. No extra characters.`,
    'SPEECH BUBBLE & TEXT RULES (STRICT):',
    `- Compact tight-fitting speech bubbles (max 2 per panel, mostly 1) sized ONLY to fit the short text with clean internal padding. NEVER oversized balloons.`,
    `- Speaker bubble colors: ${bubblePaletteDesc}.`,
    `- Text language & font: ${langLabel}.`,
    '- Every bubble tail MUST point accurately to its named speaker. Bubbles must NEVER cover character faces or key props.',
    '- Allowed comic marks only: ?, !, ?!, sweat drops, surprise ticks, sparkles, motion lines.',
    '- STRICTLY NO comic title header, NO panel captions, NO explanatory text, NO watermarks, NO logos.',
    '',
    ...panelBlocks,
  ].join('\n');
}

function buildFallbackReason(requested: MemeModelId, errOrReason: unknown, used: MemeModelId): string {
  const reqLabel = MEME_MODEL_LABELS[requested];
  const usedLabel = MEME_MODEL_LABELS[used];
  const raw = errOrReason instanceof Error ? errOrReason.message : String(errOrReason || '');
  if (/high demand|overloaded|503|unavailable/i.test(raw)) {
    return `${reqLabel} hit temporary demand — created your comic using ${usedLabel}.`;
  }
  if (/quota|429|rate limit|resource_exhausted/i.test(raw)) {
    return `${reqLabel} hit a rate limit — created your comic using ${usedLabel}.`;
  }
  return `${reqLabel} was unavailable — created your comic using ${usedLabel}.`;
}

interface RawMemeCharacterSlot {
  code?: string;
  pose?: string;
  expression?: string;
  position?: string;
  bodyLanguage?: string;
}

interface RawMemeBubble {
  speaker?: string;
  text?: string;
  bubbleStyle?: string;
  position?: string;
}

interface RawMemePanel {
  panelNumber?: number;
  storyBeat?: string;
  storyPurpose?: string;
  visualAction?: string;
  cameraFraming?: string;
  background?: string;
  characters?: RawMemeCharacterSlot[];
  speaker?: string;
  dialogue?: string;
  bubbleStyle?: string;
  bubblePosition?: string;
  bubbles?: RawMemeBubble[];
  sfxMarks?: string[];
  comicEffects?: string[];
  propType?: string;
}

interface RawMemeComic {
  title?: string;
  endingPayoff?: string;
  punchlineSummary?: string;
  communityCaption?: string;
  hashtags?: string[];
  panels?: RawMemePanel[];
}

/**
 * Automatically tightens any comic dialogue that exceeds 8 words/bubble
 * or 32 total words per comic without losing the joke's meaning.
 */
async function tightenDialogueWithAI(
  panels: MemePanelSpec[],
  language: MemeDialogueLanguage,
): Promise<boolean> {
  const ai = getAiClient();
  const payload = panels.map((p) => ({
    panelNumber: p.panelNumber,
    purpose: p.storyPurpose || '',
    visualAction: p.visualAction || '',
    bubbles: p.bubbles.map((b, bi) => ({
      index: bi,
      speaker: b.speaker,
      text: b.text,
      words: countDialogueWords(b.text),
    })),
  }));

  const rewriteInstruction =
    language === 'Tamil'
      ? `Rewrite over-length comic speech bubbles in natural, snappy spoken Tamil script (தமிழ் எழுத்துக்கள் — NOT formal Tamil, NOT Tanglish).`
      : `Rewrite over-length comic speech bubbles in super short, punchy, natural conversational English.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `Shorten these comic bubbles so EVERY bubble is 3–6 words (STRICT MAX 8 words) and ALL bubbles across the entire comic total <= ${MAX_TOTAL_COMIC_WORDS} words. Keep the exact joke, speakers, and punchline intact! Prefer silent reaction panels if needed.\n${JSON.stringify(payload)}`,
      config: {
        systemInstruction: `${rewriteInstruction} Return JSON { "panels": [{ "panelNumber": number, "bubbles": [{ "index": number, "text": string }] }] }. Never explain the joke. Never exceed 8 words per bubble.`,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            panels: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  panelNumber: { type: Type.NUMBER },
                  bubbles: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        index: { type: Type.NUMBER },
                        text: { type: Type.STRING },
                      },
                      required: ['index', 'text'],
                    },
                  },
                },
                required: ['panelNumber', 'bubbles'],
              },
            },
          },
          required: ['panels'],
        },
      },
    });
    const parsed = parseLooseJson<{
      panels?: Array<{ panelNumber?: number; bubbles?: Array<{ index?: number; text?: string }> }>;
    }>(response.text || '', 'Gemini 3.5 Flash Lite', 'dialogue tightening');

    let changed = false;
    for (const pFix of parsed.panels || []) {
      const target = panels.find((p) => p.panelNumber === Number(pFix.panelNumber));
      if (!target) continue;
      for (const bFix of pFix.bubbles || []) {
        const idx = Number(bFix.index);
        if (!Number.isInteger(idx) || idx < 0 || idx >= target.bubbles.length) continue;
        const nextText = clampText(bFix.text, 80, target.bubbles[idx].text);
        if (nextText && nextText !== target.bubbles[idx].text) {
          target.bubbles[idx].text = nextText;
          changed = true;
        }
      }
      target.dialogue = target.bubbles[0]?.text || '';
      target.speaker = target.bubbles[0]?.speaker || 'NONE';
    }
    return changed;
  } catch {
    return false;
  }
}

function deterministicTrimPanels(panels: MemePanelSpec[]): boolean {
  let changed = false;
  for (const p of panels) {
    if (p.bubbles.length > MAX_BUBBLES_PER_PANEL) {
      p.bubbles = p.bubbles.slice(0, MAX_BUBBLES_PER_PANEL);
      changed = true;
    }
    for (const b of p.bubbles) {
      if (b.speaker === 'NONE') continue;
      if (countDialogueWords(b.text) > MAX_WORDS_PER_BUBBLE) {
        b.text = hardTrimToWords(b.text, MAX_WORDS_PER_BUBBLE);
        changed = true;
      }
    }
  }
  // If total words still exceed 32, gently trim the longest non-final bubbles first
  let safety = 0;
  while (countComicWords(panels) > MAX_TOTAL_COMIC_WORDS && safety < 24) {
    safety += 1;
    let longest: { panel: MemePanelSpec; bubble: MemeBubble; words: number } | null = null;
    for (let i = 0; i < panels.length; i += 1) {
      const p = panels[i];
      for (const b of p.bubbles) {
        if (b.speaker === 'NONE') continue;
        const w = countDialogueWords(b.text);
        // Prefer shortening non-final panels or any bubble > 4 words
        const score = w + (i < panels.length - 1 ? 1.5 : 0);
        if (w > 2 && (!longest || score > longest.words)) {
          longest = { panel: p, bubble: b, words: score };
        }
      }
    }
    if (!longest) break;
    const currentWords = countDialogueWords(longest.bubble.text);
    longest.bubble.text = hardTrimToWords(longest.bubble.text, Math.max(2, currentWords - 1));
    changed = true;
  }
  for (const p of panels) {
    const firstActive = p.bubbles.find((b) => b.speaker !== 'NONE' && b.text.trim());
    p.speaker = firstActive?.speaker || 'NONE';
    p.dialogue = firstActive?.text || '';
    if (firstActive?.bubbleStyle) {
      p.bubbleStyle = firstActive.bubbleStyle;
    }
  }
  return changed;
}

export async function generateMemeComic(
  input: GenerateMemeComicInput,
): Promise<GeneratedMemeComicResult> {
  const rawCategory = clampText(input.category, 80, 'Random Comedy (Surprise Me)');
  const isRandomMode =
    !rawCategory || /^random/i.test(rawCategory) || rawCategory === 'Random Comedy (Surprise Me)';

  const effectiveCategory = isRandomMode ? pickRandom(RANDOM_CATEGORY_POOL) : rawCategory;
  const userTopic = clampText(input.topic, 260, '');
  const recentTitles = Array.isArray(input.recentTitles)
    ? input.recentTitles.map((t) => clampText(t, 80, '')).filter(Boolean).slice(0, 12)
    : [];

  const language: MemeDialogueLanguage = input.language === 'Tamil' ? 'Tamil' : 'English';
  const storyLength: MemeStoryLength =
    input.storyLength && ['auto', 'short', 'medium', 'long'].includes(input.storyLength)
      ? input.storyLength
      : 'auto';

  const layoutSpec = resolveLayoutSpec(input.layout, storyLength);
  const panelCount = layoutSpec.targetPanels;

  // Resolve allowed cast from the 6 Triple Circuit characters (never JK)
  const requestedCodes = Array.isArray(input.characters)
    ? Array.from(
        new Set(
          input.characters
            .map((c) => normalizeCharacterCode(c))
            .filter((c): c is MemeCharacterCode => c !== null),
        ),
      )
    : [];
  const allowedCodes: MemeCharacterCode[] =
    requestedCodes.length > 0 ? requestedCodes : [...VALID_CHARACTER_CODES];
  const allowedDefs = allowedCodes
    .map((code) => CAST_BY_CODE.get(code))
    .filter((d): d is MemeCastDefinition => Boolean(d));

  const categorySparks =
    RANDOM_COMEDY_SPARKS[effectiveCategory] || RANDOM_COMEDY_SPARKS['Friendship comedy'];
  const nonRepeatingSparks = categorySparks.filter(
    (spark) =>
      !recentTitles.some((title) =>
        spark.toLowerCase().includes(title.toLowerCase().slice(0, 16)),
      ),
  );
  const pickedSpark = pickRandom(nonRepeatingSparks.length > 0 ? nonRepeatingSparks : categorySparks);
  const pickedTwistStyle = pickRandom(COMEDY_TWIST_STYLES);
  const entropyNonce = Math.floor(100000 + Math.random() * 899999);

  const channelHandle = clampText(input.channelHandle, 80, DEFAULT_TARGET_HANDLE);
  const normalizedLead =
    input.leadCharacter && input.leadCharacter !== 'auto'
      ? normalizeCharacterCode(input.leadCharacter)
      : null;
  const leadPref: MemeCharacterCode | 'auto' =
    normalizedLead && allowedCodes.includes(normalizedLead) ? normalizedLead : 'auto';

  const castListBlock = allowedDefs
    .map(
      (d, idx) =>
        `${idx + 1}. Code "${d.code}" — ${d.name} (Bubble: ${d.bubbleColorName}): ${d.visualSpec} Personality: ${d.personalityNote}`,
    )
    .join('\n');

  const speakerEnumDesc = [...allowedCodes, 'GROUP', 'NONE'].map((s) => `"${s}"`).join(' | ');
  const charEnumDesc = allowedCodes.map((s) => `"${s}"`).join(' | ');

  const languageRule =
    language === 'Tamil'
      ? `Write ALL speech bubble dialogue ("bubbles[].text") and "punchlineSummary" in NATURAL, CONVERSATIONAL SPOKEN TAMIL SCRIPT (தமிழ் எழுத்துக்கள் — everyday Chennai/Tamil Nadu spoken style, e.g. "டேய் இது மோனோபொலி!", "சரி விடுங்கடா"). Do NOT write Tanglish or formal textbook Tamil. Keep title & ALL visual/camera/position/bodyLanguage/action fields in crisp English.`
      : `Write ALL speech bubble dialogue ("bubbles[].text") in simple, natural, snappy conversational English (3–6 words preferred per bubble, e.g. "I'm a tactical genius!", "That's Monopoly, bro!", "Let him cook.").`;

  const panelStructureGuide =
    panelCount === 3
      ? `- Panel 1 (SETUP): Relatable situation + 1 short line or visual action.\n- Panel 2 (TWIST): Unexpected reaction/mistake with minimal words.\n- Panel 3 (PUNCHLINE): Strongest short punchline + big facial reaction (NO explanation after).`
      : panelCount === 6
        ? `- Panel 1 (SETUP): Instant relatable setup.\n- Panel 2 (REACTION): Natural funny reaction.\n- Panels 3–4 (ESCALATION): Short crisp back-and-forth or visual gag.\n- Panel 5 (TWIST): Unexpected reversal (silent or 1–4 words).\n- Panel 6 (PUNCHLINE): Strongest short punchline + big reaction (NO explanation after).`
        : `- Panel 1 (SETUP): Immediately introduce a relatable situation with 1 short line or visual action.\n- Panel 2 (REACTION): Show another character reacting naturally (short line or confused face).\n- Panel 3 (TWIST): Unexpected action or misunderstanding — prefer visual humor with minimal words (can be silent or 3–4 words!).\n- Panel 4 (PUNCHLINE): Strongest comedy moment — 1 short punchline + exaggerated reactions (NO explanation after!).`;

  const systemInstruction = `You are the upgraded Triple Circuit (${channelHandle}) visual comic director.
Your #1 goal is SHORT, CLEAN, HIGH-IMPACT VISUAL COMEDY — NEVER wordy speech bubbles, NEVER complicated plots, NEVER explaining the joke!

ALLOWED CHARACTERS (SELECT ONLY 2–3 CHARACTERS BEST FOR THIS JOKE — DO NOT FORCE ALL 6):
${castListBlock}
Keep Priyanka and Senior Crush (Akka) completely distinct if both appear. NEVER redesign faces, hair, outfits, or proportions. ZERO legacy JK.

MANDATORY DIALOGUE BUDGET (STRICT — HARD LIMIT!):
- Preferred bubble length: 3–6 words per speech bubble.
- MAXIMUM per bubble: ${MAX_WORDS_PER_BUBBLE} words.
- MAXIMUM speech bubbles per panel: ${MAX_BUBBLES_PER_PANEL} (strongly prefer 1 bubble per panel!).
- MAXIMUM TOTAL WORDS across the entire ${panelCount}-panel comic: ${MAX_TOTAL_COMIC_WORDS} words!
- Silent reaction panels (bubbles: []) are allowed and encouraged when facial expressions tell the joke!
- NEVER write long sentences, NEVER repeat what is already visible in the drawing, NEVER repeat character names unnecessarily, NEVER explain the joke.
- ${languageRule}

EXACT ${panelCount}-PANEL STRUCTURE (${layoutSpec.layoutDescription}):
${panelStructureGuide}

REFERENCE EXAMPLE OF PERFECT SHORT PACING:
- Panel 1 (SETUP): Ram proudly puts checkers on Monopoly board. Ram: "I'm a tactical genius!" (4 words)
- Panel 2 (REACTION): John stares confused. John: "That's Monopoly, bro!" (3 words)
- Panel 3 (TWIST): Siva smirks calmly. Siva: "Let him cook." (3 words)
- Panel 4 (PUNCHLINE): John calmly eats a checker-like chip while Ram & Siva freeze in shock. John: "Checkmate!" (1 word — visual gag does the rest!)

STRUCTURED VISUAL STORYTELLING PER PANEL:
Fill ALL fields clearly for every panel:
- storyPurpose: "SETUP" | "REACTION" | "ESCALATION" | "TWIST" | "PUNCHLINE"
- visualAction: concrete physical gag to draw (never printed as caption)
- cameraFraming: prefer "Medium shot" or "Medium close-up (characters 55–75% height)"
- background: "Clean pure white #FFFFFF" (or minimal essential line hint — NO clutter)
- characters[]: 1–3 characters with code (${charEnumDesc}), pose, expression, position (e.g. "left foreground"), bodyLanguage (e.g. "arms crossed smirking")
- propType: only essential prop(s) needed to understand the joke (or "none")
- bubbles[]: 0, 1 (preferred), or max 2 compact bubbles with speaker (${speakerEnumDesc}), text (<= ${MAX_WORDS_PER_BUBBLE} words!), bubbleStyle ("speech" | "shout" | "whisper"), position (e.g. "top-left above Ram, never covering face")
- comicEffects: compact marks from ["?", "!", "?!", "sweat drops", "surprise marks", "motion lines", "sparkles", "anger vein"]

STRICT VISUAL & NO-CLUTTER RULES:
- Pure white background (#FFFFFF) edge-to-edge; NO brown outer border, NO decorative frames, NO panel title captions, NO watermarks.`;

  const avoidLine =
    recentTitles.length > 0
      ? `\n- Avoid repeating these recent comic titles: ${recentTitles.join(' | ')}`
      : '';

  const prompt = `Create an original, hilarious, ultra-concise ${panelCount}-panel Triple Circuit comic strip (Seed #${entropyNonce}).
- Layout: ${layoutSpec.layoutDescription}
- Language: ${language}
- Category: ${effectiveCategory}
- Story Premise: ${
    userTopic
      ? userTopic
      : `Create a fresh, simple everyday gag inspired by: "${pickedSpark}" — or invent an even funnier relatable situation in "${effectiveCategory}".`
  }
- Twist Approach: ${pickedTwistStyle}
- Starting Character: ${
    leadPref === 'auto'
      ? `Pick the funniest 2–3 characters from ${allowedDefs.map((d) => d.shortName).join(', ')} (prefer 2–3 max!)`
      : `Start Panel 1 with ${CAST_BY_CODE.get(leadPref)?.name || leadPref} (${leadPref}) and pair with 1–2 other characters from the allowed list`
  }${avoidLine}

Return ONLY valid JSON with: title (<= 55 chars), endingPayoff (1 short sentence describing the visual punchline), punchlineSummary (1 short line for UI), communityCaption (<= 180 chars), hashtags (4–6 tags including #TripleCircuit), and panels (EXACTLY ${panelCount} objects).`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      endingPayoff: { type: Type.STRING },
      punchlineSummary: { type: Type.STRING },
      communityCaption: { type: Type.STRING },
      hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      panels: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            panelNumber: { type: Type.NUMBER },
            storyBeat: { type: Type.STRING },
            storyPurpose: { type: Type.STRING },
            visualAction: { type: Type.STRING },
            cameraFraming: { type: Type.STRING },
            background: { type: Type.STRING },
            characters: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING },
                  pose: { type: Type.STRING },
                  expression: { type: Type.STRING },
                  position: { type: Type.STRING },
                  bodyLanguage: { type: Type.STRING },
                },
                required: ['code', 'pose', 'expression', 'position', 'bodyLanguage'],
              },
            },
            bubbles: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  speaker: { type: Type.STRING },
                  text: { type: Type.STRING },
                  bubbleStyle: { type: Type.STRING },
                  position: { type: Type.STRING },
                },
                required: ['speaker', 'text', 'bubbleStyle', 'position'],
              },
            },
            comicEffects: { type: Type.ARRAY, items: { type: Type.STRING } },
            propType: { type: Type.STRING },
          },
          required: [
            'panelNumber',
            'storyPurpose',
            'visualAction',
            'cameraFraming',
            'background',
            'characters',
            'bubbles',
            'comicEffects',
            'propType',
          ],
        },
      },
    },
    required: ['title', 'endingPayoff', 'punchlineSummary', 'communityCaption', 'hashtags', 'panels'],
  };

  const jsonPromptFallback = `${prompt}

Output a single valid JSON object (no markdown fences) with keys: title, endingPayoff, punchlineSummary, communityCaption, hashtags, panels (EXACTLY ${panelCount} items; each with panelNumber, storyPurpose, visualAction, cameraFraming, background, characters [{code, pose, expression, position, bodyLanguage}], bubbles [{speaker, text, bubbleStyle, position}], comicEffects, propType).`;

  const requestedModel: MemeModelId =
    input.provider && ['gemini', 'gemini-lite', 'openai', 'anthropic'].includes(input.provider)
      ? input.provider
      : 'gemini';

  const status = getProviderStatus();
  const isConfigured = (m: MemeModelId): boolean => {
    if (m === 'gemini' || m === 'gemini-lite') return status.gemini;
    if (m === 'openai') return status.openai;
    return status.anthropic;
  };

  const orderByRequest: Record<MemeModelId, MemeModelId[]> = {
    gemini: ['gemini', 'gemini-lite', 'openai', 'anthropic'],
    'gemini-lite': ['gemini-lite', 'gemini', 'openai', 'anthropic'],
    openai: ['openai', 'gemini', 'gemini-lite', 'anthropic'],
    anthropic: ['anthropic', 'gemini', 'gemini-lite', 'openai'],
  };

  const candidates = orderByRequest[requestedModel].filter((m) => isConfigured(m));
  if (candidates.length === 0) {
    throw new Error('Free Gemini API key is not configured on the server.');
  }

  const refParts = getReferenceImageParts(allowedCodes);

  const runModel = async (modelId: MemeModelId): Promise<RawMemeComic> => {
    if (modelId === 'openai') {
      const res = await callOpenAIJson<RawMemeComic>({
        systemInstruction,
        prompt: jsonPromptFallback,
        maxTokens: 2800,
        label: 'Triple Circuit short comic',
      });
      clearProviderCooldown('openai');
      return res;
    }
    if (modelId === 'anthropic') {
      const res = await callAnthropicJson<RawMemeComic>({
        systemInstruction,
        prompt: jsonPromptFallback,
        maxTokens: 2800,
        label: 'Triple Circuit short comic',
      });
      clearProviderCooldown('anthropic');
      return res;
    }
    const ai = getAiClient();
    const geminiModel = modelId === 'gemini-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    const contents =
      refParts.length > 0
        ? [
            {
              role: 'user',
              parts: [...refParts, { text: prompt }],
            },
          ]
        : prompt;

    const response = await ai.models.generateContent({
      model: geminiModel,
      contents,
      config: {
        systemInstruction,
        maxOutputTokens: 3500,
        ...(modelId === 'gemini' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        responseMimeType: 'application/json',
        responseSchema,
      },
    });
    return parseLooseJson<RawMemeComic>(
      response.text || '',
      MEME_MODEL_LABELS[modelId],
      'Triple Circuit short comic',
    );
  };

  let parsed: RawMemeComic | null = null;
  let usedModel: MemeModelId = requestedModel;
  let primaryError: unknown = null;
  let lastError: unknown = null;

  for (const candidate of candidates) {
    if (candidate === 'openai' || candidate === 'anthropic') {
      const cooldown = getProviderCooldownReason(candidate);
      if (cooldown) continue;
    }
    try {
      parsed = await runModel(candidate);
      usedModel = candidate;
      break;
    } catch (err) {
      lastError = err;
      if (candidate === requestedModel && !primaryError) primaryError = err;
      if (candidate === 'openai' || candidate === 'anthropic') {
        markProviderCooldown(candidate, err);
      }
      if (!isProviderFallbackableError(err)) {
        console.warn(`[memes] ${MEME_MODEL_LABELS[candidate]} error:`, err);
      }
    }
  }

  if (!parsed) {
    throw lastError instanceof Error
      ? lastError
      : new Error('Unable to generate the comedy comic right now. Please try again in a moment.');
  }

  const rawPanels = Array.isArray(parsed.panels) ? parsed.panels : [];
  const sortedRaw = [...rawPanels].sort(
    (a, b) => (Number(a?.panelNumber) || 99) - (Number(b?.panelNumber) || 99),
  );
  const clampedCount = panelCount;
  const endingPayoffText = clampText(parsed.endingPayoff, 120, '');

  const panels: MemePanelSpec[] = Array.from({ length: clampedCount }, (_, idx) => {
    const src = sortedRaw[idx] ?? {};
    const isLast = idx === clampedCount - 1;

    const rawChars = Array.isArray(src.characters) ? src.characters : [];
    const seenCodes = new Set<MemeCharacterCode>();
    const characters: MemeCharacterSlot[] = [];

    for (const entry of rawChars) {
      const code = normalizeCharacterCode(entry?.code);
      if (!code || !allowedCodes.includes(code) || seenCodes.has(code)) continue;
      seenCodes.add(code);
      characters.push({
        code,
        pose: pickEnum(entry?.pose, VALID_POSES, 'front'),
        expression: pickEnum(
          entry?.expression,
          VALID_EXPRESSIONS,
          isLast ? 'abnormal' : 'normal',
        ),
        position: clampText(
          entry?.position,
          40,
          characters.length === 0 ? 'left foreground' : characters.length === 1 ? 'right foreground' : 'center mid-ground',
        ),
        bodyLanguage: clampText(entry?.bodyLanguage, 80, ''),
      });
      if (characters.length >= 3) break;
    }

    if (characters.length === 0) {
      const fallbackCodes = allowedCodes.slice(0, Math.min(2, allowedCodes.length));
      fallbackCodes.forEach((code, cIdx) => {
        characters.push({
          code,
          pose: 'front',
          expression: isLast ? 'abnormal' : 'normal',
          position: cIdx === 0 ? 'left foreground' : 'right foreground',
          bodyLanguage: 'expressive reaction stance',
        });
      });
    }

    const presentSet = new Set<MemeCharacterCode>(characters.map((c) => c.code));
    const bubbles: MemeBubble[] = [];
    const rawBubbles = Array.isArray(src.bubbles) ? src.bubbles : [];

    for (const b of rawBubbles) {
      if (bubbles.length >= MAX_BUBBLES_PER_PANEL) break;
      const text = clampText(b?.text, 100, '');
      if (!text) continue;
      const upperSp = String(b?.speaker ?? '').trim().toUpperCase();
      if (upperSp === 'NONE') continue;
      const normCode = normalizeCharacterCode(b?.speaker);
      let speaker: MemeSpeaker;
      if (upperSp === 'GROUP' || upperSp === 'BOTH' || upperSp === 'ALL') {
        speaker = 'GROUP';
      } else if (normCode && presentSet.has(normCode)) {
        speaker = normCode;
      } else if (normCode && allowedCodes.includes(normCode)) {
        speaker = normCode;
        if (characters.length < 3) {
          characters.push({
            code: normCode,
            pose: 'talking',
            expression: isLast ? 'laughing' : 'smile',
            position: characters.length === 1 ? 'right foreground' : 'center mid-ground',
            bodyLanguage: 'speaking expressively',
          });
          presentSet.add(normCode);
        } else {
          speaker = characters[0].code;
        }
      } else {
        speaker = pickEnum(b?.speaker, VALID_SPEAKERS, characters[0].code);
        if (speaker === 'BOTH') speaker = 'GROUP';
        if (speaker === 'NONE') continue;
      }

      const defaultPos =
        bubbles.length === 0
          ? `top clear space above ${formatSpeakerLabel(speaker)}`
          : `opposite upper corner above ${formatSpeakerLabel(speaker)}`;
      bubbles.push({
        speaker,
        text,
        bubbleStyle:
          isLast && bubbles.length === 0
            ? 'shout'
            : pickEnum(b?.bubbleStyle, VALID_BUBBLE_STYLES, 'speech'),
        position: clampText(b?.position, 70, defaultPos),
      });
    }

    // Legacy fallback if model emitted speaker/dialogue instead of bubbles[]
    if (bubbles.length === 0 && src.dialogue && String(src.speaker || '').toUpperCase() !== 'NONE') {
      const normCode = normalizeCharacterCode(src.speaker);
      const speaker: MemeSpeaker =
        normCode && presentSet.has(normCode) ? normCode : characters[0].code;
      bubbles.push({
        speaker,
        text: clampText(src.dialogue, 100, ''),
        bubbleStyle: isLast ? 'shout' : pickEnum(src.bubbleStyle, VALID_BUBBLE_STYLES, 'speech'),
        position: clampText(
          src.bubblePosition,
          70,
          `top clear space above ${formatSpeakerLabel(speaker)}`,
        ),
      });
    }

    const comicEffects = Array.isArray(src.comicEffects)
      ? src.comicEffects.map((s) => clampText(s, 20, '')).filter(Boolean).slice(0, 4)
      : Array.isArray(src.sfxMarks)
        ? src.sfxMarks.map((s) => clampText(s, 20, '')).filter(Boolean).slice(0, 4)
        : [];

    const firstBubble = bubbles[0];
    const storyPurpose = clampText(
      src.storyPurpose,
      20,
      getDefaultStoryPurpose(idx, clampedCount),
    ).toUpperCase();

    return {
      panelNumber: idx + 1,
      storyBeat: clampText(src.storyBeat, 64, getDefaultPanelBeat(idx, clampedCount)),
      storyPurpose,
      visualAction: clampText(
        src.visualAction,
        150,
        isLast
          ? endingPayoffText || 'Big visual comedy aftermath with shocked expressions.'
          : 'Characters react expressively to the moment.',
      ),
      cameraFraming: clampText(
        src.cameraFraming,
        90,
        isLast ? 'Medium close-up (characters 60–75% height)' : 'Medium shot (characters 55–70% height)',
      ),
      background: clampText(src.background, 90, 'Clean pure white #FFFFFF with minimal essential line hint'),
      pastelBg: 'white',
      characters,
      speaker: firstBubble?.speaker || 'NONE',
      dialogue: firstBubble?.text || '',
      bubbleStyle: firstBubble?.bubbleStyle || (isLast ? 'shout' : 'speech'),
      bubblePosition: firstBubble?.position || '',
      bubbles,
      sfxMarks: comicEffects,
      comicEffects,
      propType: sanitizePropText(src.propType),
      actionCaption: '',
    };
  });

  // Mandatory dialogue optimization check & auto-rewrite
  let dialogueOptimized = false;
  const needsTighten =
    countComicWords(panels) > MAX_TOTAL_COMIC_WORDS ||
    panels.some((p) => p.bubbles.some((b) => countDialogueWords(b.text) > MAX_WORDS_PER_BUBBLE));

  if (needsTighten && status.gemini) {
    dialogueOptimized = await tightenDialogueWithAI(panels, language);
  }
  if (
    countComicWords(panels) > MAX_TOTAL_COMIC_WORDS ||
    panels.some(
      (p) =>
        p.bubbles.length > MAX_BUBBLES_PER_PANEL ||
        p.bubbles.some((b) => countDialogueWords(b.text) > MAX_WORDS_PER_BUBBLE),
    )
  ) {
    const trimmed = deterministicTrimPanels(panels);
    dialogueOptimized = dialogueOptimized || trimmed;
  }

  const totalWordCount = countComicWords(panels);
  const title = clampText(parsed.title, 70, `${effectiveCategory} Comic`);
  const punchlineSummary = clampText(
    parsed.punchlineSummary || endingPayoffText,
    150,
    panels[panels.length - 1]?.dialogue || 'Short, crisp visual comedy payoff!',
  );
  const communityCaption = clampText(
    parsed.communityCaption,
    240,
    `${title} — Tag a friend who does this!`,
  );
  const hashtagsRaw = Array.isArray(parsed.hashtags)
    ? parsed.hashtags
        .map((h) => {
          const clean = String(h || '').trim().replace(/\s+/g, '');
          if (!clean || /^#jandjk$/i.test(clean)) return '';
          return clean.startsWith('#') ? clean.slice(0, 40) : `#${clean.slice(0, 39)}`;
        })
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const hashtags =
    hashtagsRaw.length > 0
      ? hashtagsRaw
      : ['#TripleCircuit', '#TamilComedy', '#Comics', '#RelatableMeme'];

  const masterImagePrompt = buildMasterComicPrompt({
    panels,
    layout: layoutSpec.layout,
    aspectRatio: layoutSpec.aspectRatio,
    resolution: layoutSpec.resolution,
    language,
  });

  const fallbackNotice =
    usedModel !== requestedModel
      ? buildFallbackReason(requestedModel, primaryError || lastError, usedModel)
      : undefined;

  return {
    title,
    category: effectiveCategory,
    topic: userTopic || pickedSpark,
    punchlineSummary,
    layout: layoutSpec.layout,
    aspectRatio: layoutSpec.aspectRatio,
    resolution: layoutSpec.resolution,
    language,
    totalWordCount,
    dialogueOptimized,
    panels,
    communityCaption,
    hashtags,
    masterImagePrompt,
    generatedBy: usedModel,
    generatedByLabel: MEME_MODEL_LABELS[usedModel],
    fallbackNotice,
  };
}
