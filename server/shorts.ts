import crypto from 'node:crypto';
import fs from 'node:fs';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { DEFAULT_TARGET_HANDLE, RENDERS_DIR, SCENES_DIR, createSignedMediaUrl, isSafeFilename, safeResolve } from './config.ts';
import { probeMediaFile } from './media.ts';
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
import {
  buildCharacterPromptBlock,
  buildVoicesSummary,
  formatVoiceForLanguage,
  resolveCastProfiles,
  type ServerCharacterProfile,
} from './characters.ts';
import {
  checkAndRepairStructuredContinuity,
  type ContinuityReport,
} from './continuity.ts';

export type ShortModelId = 'gemini' | 'gemini-lite' | 'openai' | 'anthropic';

const SHORT_MODEL_LABELS: Record<ShortModelId, string> = {
  gemini: 'Gemini Flash',
  'gemini-lite': 'Gemini Flash Lite',
  openai: 'ChatGPT (GPT-4o mini)',
  anthropic: 'Claude (3.5 Haiku)',
};

function isShortModelFallbackableError(err: unknown): boolean {
  if (isProviderFallbackableError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /high demand|temporarily unavailable|spikes in demand|unavailable|resource_exhausted|quota|503|429|500|502|504|overloaded|try again later|model.*not found|not supported/i.test(
    msg,
  );
}

function buildShortFallbackReason(requested: ShortModelId, errOrReason: unknown, used: ShortModelId): string {
  const reqLabel = SHORT_MODEL_LABELS[requested];
  const usedLabel = SHORT_MODEL_LABELS[used];
  const raw = errOrReason instanceof Error ? errOrReason.message : String(errOrReason || '');
  if (/high demand|spikes in demand|overloaded|unavailable|503/i.test(raw)) {
    return `${reqLabel} is experiencing high demand — generated your Short using ${usedLabel} instead.`;
  }
  if (/credit|quota|billing|payment|402|resource_exhausted|429|rate limit/i.test(raw)) {
    return `${reqLabel} hit a quota/credit limit — generated your Short using ${usedLabel} instead.`;
  }
  if (/not configured/i.test(raw)) {
    return `${reqLabel} is not configured — generated your Short using ${usedLabel} instead.`;
  }
  if (/key|auth|401/i.test(raw)) {
    return `${reqLabel} API key was rejected — generated your Short using ${usedLabel} instead.`;
  }
  return `${reqLabel} was temporarily unavailable — generated your Short using ${usedLabel} instead.`;
}

export const MAX_SHORT_SECONDS = 60;
export const MIN_SHORT_SECONDS = 20;
export const MAX_SHORT_CLIP_SECONDS = 10;

const MANDATORY_PROMPT_HEADER = [
  "Refer the Uploaded image, don't change the character face  appearences",
  'No water mark',
  'Neet and clean animation video',
  'Script and character actions need to match perfectly',
].join('\n');

const LOCKED_CHARACTER_SPECS = {
  J: 'J (Boy): Young man with messy dark brown hair, light trimmed beard and stubble, expressive warm smile, wearing an orange long-sleeve crewneck sweatshirt with a small black palm tree emblem centered on the chest, blue knee-length shorts, and dark slide sandals with a subtle red stripe. Keep exact original face, hairstyle, clothing colors, and body proportions from the uploaded J model sheet.',
  JK: 'JK (Girl): Young woman with long wavy dark brown hair, dark sunglasses resting on top of her head, expressive smile, wearing an open peach/coral zip-up hoodie over a black t-shirt, black biker shorts, and pastel mint-green Crocs clogs. Keep exact original face, hairstyle, clothing colors, and body proportions from the uploaded JK model sheet.',
};

export interface ShortClipPromptResult {
  clipNumber: number;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  speaker: string;
  voicePreset: string;
  dialogue: string;
  visualAction: string;
  videoPrompt: string;
}

export interface GeneratedShortScriptResult {
  title: string;
  hook: string;
  fullScript: string;
  punchline: string;
  estimatedDurationSec: number;
  seoTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  clips: ShortClipPromptResult[];
  continuityReport?: ContinuityReport;
  generatedBy?: ShortModelId;
  generatedByLabel?: string;
  fallbackNotice?: string;
}

export interface GenerateShortScriptInput {
  topic?: string;
  vibe?: string;
  language: 'English' | 'Tamil';
  targetDurationSec: number;
  voiceJ: string;
  voiceJK: string;
  characters?: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  channelHandle?: string;
  provider?: ShortModelId;
  recentTitles?: string[];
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

function planShortClipWindows(targetSec: number): Array<{ startSec: number; endSec: number; durationSec: number }> {
  const clamped = Math.min(MAX_SHORT_SECONDS, Math.max(MIN_SHORT_SECONDS, Math.round(targetSec)));
  const clipCount = Math.max(2, Math.ceil(clamped / MAX_SHORT_CLIP_SECONDS));
  const base = Math.floor(clamped / clipCount);
  const remainder = clamped % clipCount;
  const windows: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
  let cursor = 0;
  for (let i = 0; i < clipCount; i += 1) {
    const durationSec = Math.min(MAX_SHORT_CLIP_SECONDS, base + (i < remainder ? 1 : 0));
    windows.push({ startSec: cursor, endSec: cursor + durationSec, durationSec });
    cursor += durationSec;
  }
  return windows;
}

interface ShortSceneLock {
  locationName: string;
  wallsAndFloor: string;
  furnitureAndLayout: string;
  lightingAndTimeOfDay: string;
  artStyleAndPalette: string;
  cameraAnchor: string;
  characterPlacement: string;
  keyProps: string;
}

interface RawShortClipFromModel {
  clipNumber?: number;
  title?: string;
  durationSec?: number;
  speaker?: string;
  voicePreset?: string;
  dialogue?: string;
  visualAction?: string;
  cameraFraming?: string;
  startFrameState?: string;
  endFrameState?: string;
  propChanges?: string;
  sfxAndAmbience?: string;
}

interface RawShortScriptFromModel extends Partial<Omit<GeneratedShortScriptResult, 'clips'>> {
  sceneLock?: Partial<ShortSceneLock>;
  clips?: RawShortClipFromModel[];
}

function clampText(value: unknown, maxLen: number, fallback = ''): string {
  const cleaned = String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const base = cleaned || fallback;
  if (base.length <= maxLen) return base;
  const sliced = base.slice(0, maxLen - 1);
  const lastBreak = Math.max(sliced.lastIndexOf('\n'), sliced.lastIndexOf('. '), sliced.lastIndexOf(' '));
  return `${(lastBreak > maxLen * 0.65 ? sliced.slice(0, lastBreak) : sliced).trim()}…`;
}

function normalizeSceneLock(raw: Partial<ShortSceneLock> | undefined): ShortSceneLock {
  return {
    locationName: clampText(
      raw?.locationName,
      160,
      'Cozy home living room (single locked indoor location for the entire Short)',
    ),
    wallsAndFloor: clampText(
      raw?.wallsAndFloor,
      340,
      'Soft warm cream painted walls with one framed minimal artwork centered on the back wall, one wooden window on the upper-left with light teal curtains, and pale beige floor tiles with a small warm woven rug.',
    ),
    furnitureAndLayout: clampText(
      raw?.furnitureAndLayout,
      340,
      'One light-grey fabric sofa facing forward in the mid-ground; one rectangular dark teak wood coffee table centered in front of the sofa; a small green potted plant beside the left armrest.',
    ),
    lightingAndTimeOfDay: clampText(
      raw?.lightingAndTimeOfDay,
      260,
      'Warm late-afternoon natural daylight coming gently from the upper-left window, soft even indoor fill light, consistent brightness and subtle warm shadows across every frame.',
    ),
    artStyleAndPalette: clampText(
      raw?.artStyleAndPalette,
      280,
      'Clean 2D modern cartoon animation with smooth dark-brown outlines, flat cel-shading, consistent warm color palette, crisp uncluttered background, no 3D render, no photorealism, no on-screen text.',
    ),
    cameraAnchor: clampText(
      raw?.cameraAnchor,
      280,
      'Eye-level, front-facing tripod-locked medium two-shot across the table; keep the exact same back wall, sofa, window, and props visible in frame.',
    ),
    characterPlacement: clampText(
      raw?.characterPlacement,
      280,
      'J stays on the LEFT side of the frame. JK stays on the RIGHT side of the frame. Both stay clearly visible inside the vertical 9:16 frame; never swap left/right sides.',
    ),
    keyProps: clampText(
      raw?.keyProps,
      340,
      'Consistent static table items and containers resting in the exact same positions on the table (exact full/empty or held states specified per clip).',
    ),
  };
}

function resolveDefaultVoicePreset(speaker: string, voiceJ: string, voiceJK: string): string {
  const hasBoth =
    /\bBOTH\b/i.test(speaker) ||
    (/\bJ\b/i.test(speaker) && /\bJK\b/i.test(speaker)) ||
    /J\s*[&/,+]\s*JK/i.test(speaker);
  if (hasBoth) {
    return `J: ${voiceJ} | JK: ${voiceJK}`;
  }
  if (/\bJK\b/i.test(speaker)) {
    return voiceJK;
  }
  return voiceJ;
}

function formatDialogueBlock(dialogue: string): string {
  const clean = dialogue.trim();
  if (!clean) return 'No spoken line (expressive visual reaction & timing beat only).';
  return clean
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `  ${line}`)
    .join('\n');
}

function buildLockedShortVideoPrompt(params: {
  clipNumber: number;
  totalClips: number;
  durationSec: number;
  sceneLock: ShortSceneLock;
  speaker: string;
  voicePreset: string;
  voiceJ: string;
  voiceJK: string;
  dialogue: string;
  visualAction: string;
  cameraFraming: string;
  startFrameState: string;
  endFrameState: string;
  propChanges: string;
  sfxAndAmbience: string;
  prevClipEndState?: string;
  castBlockLines?: string[];
  voicesSummary?: string;
}): string {
  const safeDur = Math.min(MAX_SHORT_CLIP_SECONDS, Math.max(3, Math.round(params.durationSec)));
  const isContinuation = params.clipNumber > 1;
  const lockBanner = isContinuation
    ? `CONTINUOUS SINGLE LOCATION — MUST MATCH CLIP 1 EXACTLY. NO scene change, NO different room, NO new background location, NO wardrobe change, NO swapping J (LEFT) and JK (RIGHT). Keep the exact same walls, window, furniture, lighting, colors, and table layout as Clip 1.`
    : params.totalClips > 1
      ? `CONTINUOUS SINGLE LOCATION — Establish this exact static room, lighting, furniture, props, and J/JK positions cleanly so Clips 2–${params.totalClips} can seamlessly continue in the exact same spot.`
      : `SINGLE LOCKED LOCATION — Keep background, lighting, furniture, props, and outfits completely consistent from start to finish.`;

  const openingLine =
    isContinuation && params.prevClipEndState
      ? `EXACT continuation of Clip ${params.clipNumber - 1}'s final frame: ${params.startFrameState || params.prevClipEndState}`
      : params.startFrameState;

  const sections: string[] = [
    MANDATORY_PROMPT_HEADER,
    '',
    'FORMAT & DURATION:',
    `- 9:16 vertical portrait YouTube Short (1080x1920), clean 2D cartoon animation.`,
    `- Clip ${params.clipNumber} of ${params.totalClips} | Clip duration: exactly ${safeDur} seconds (single Google Flow generation, max 10s).`,
    `- ${lockBanner}`,
    '',
    'LOCKED BACKGROUND & SET (IDENTICAL IN EVERY CLIP — KEEP 100% UNCHANGED):',
    `- Location: ${params.sceneLock.locationName}`,
    `- Walls, Windows & Floor: ${params.sceneLock.wallsAndFloor}`,
    `- Furniture & Layout: ${params.sceneLock.furnitureAndLayout}`,
    `- Lighting & Time of Day: ${params.sceneLock.lightingAndTimeOfDay}`,
    `- Art Style & Palette: ${params.sceneLock.artStyleAndPalette}`,
    `- Persistent Props on Set: ${params.sceneLock.keyProps}`,
    '',
    'LOCKED CHARACTERS, OUTFITS & SCREEN POSITIONS (DO NOT SWAP OR REDESIGN):',
    `- Placement: ${params.sceneLock.characterPlacement}`,
    ...(params.castBlockLines && params.castBlockLines.length > 0
      ? params.castBlockLines.map((line) => `- ${line}`)
      : [`- ${LOCKED_CHARACTER_SPECS.J}`, `- ${LOCKED_CHARACTER_SPECS.JK}`]),
    '',
    isContinuation
      ? `FRAME CONTINUITY FROM CLIP ${params.clipNumber - 1} (SEAMLESS CUT — SAME EXACT PLACE):`
      : 'FRAME & PROP CONTINUITY:',
    `- Opening frame (0s): ${openingLine}`,
    `- Prop state in this clip: ${params.propChanges}`,
    `- Ending frame (${safeDur}s): ${params.endFrameState}`,
    '',
    'CAMERA (FIXED ROOM AXIS — NO LOCATION JUMP OR 180-DEGREE FLIP):',
    `- Anchor: ${params.sceneLock.cameraAnchor}`,
    `- Framing / Motion: ${params.cameraFraming}`,
    '',
    'ACTION & CHARACTER EXPRESSIONS:',
    params.visualAction,
    '',
    'VOICES, SPOKEN DIALOGUE & LIP-SYNC (EXACT VOICE MATCH):',
    `- Locked Voices: ${params.voicesSummary || `J = ${params.voiceJ} | JK = ${params.voiceJK}`}`,
    `- Speaker(s) in Clip ${params.clipNumber}: ${params.speaker} (${params.voicePreset})`,
    '- Spoken dialogue (match lip-sync strictly to the speaking character):',
    formatDialogueBlock(params.dialogue),
    `- Audio / Ambience: ${params.sfxAndAmbience}`,
  ];

  // Each sub-field is pre-clamped so the complete prompt (including dialogue) stays well under Firestore limits.
  return sections.join('\n').trim();
}

function getVibeDirection(vibe: string): string {
  const key = vibe.trim().toLowerCase();
  if (key.includes('chennai')) {
    return 'Chennai-style everyday conversational comedy: brisk colloquial rhythm, playful teasing, familiar neighborhood/daily life banter, and a sharp final reversal.';
  }
  if (key.includes('village')) {
    return 'Warm, grounded village-flavoured comedy in a cozy rural setting (tea-kadai bench, veranda, or village lane) with affectionate situational humour—zero caricature or mocking accents.';
  }
  if (key.includes('cinema') || key.includes('parody')) {
    return 'Dramatic cinema-style pauses, heroic slow-motion buildup, and hilarious parody of common movie tropes—completely original without copying any real film, comedian, or meme.';
  }
  if (key.includes('wordplay') || key.includes('double')) {
    return 'Clever, clean, easy-to-get Tamil wordplay or double-meaning mix-up between J and JK that snowballs into comedic confusion before a snappy payoff.';
  }
  if (key.includes('roast') || key.includes('banter')) {
    return 'Fast-paced playful teasing & counter-teasing between J and JK, escalating punchy verbal burns with expressive cartoon smirks and shocked reactions.';
  }
  if (key.includes('food') || key.includes('snack')) {
    return 'Centered around snacks, tea/coffee, biryani, samosas, or desserts — someone tries to guard their food while the other pulls a sneaky distraction/theft gag.';
  }
  if (key.includes('expectation')) {
    return 'Show an overconfident heroic/stylish plan vs what hilariously goes wrong two seconds later in the exact same spot.';
  }
  if (key.includes('savage') || key.includes('comeback')) {
    return 'Set up one friend bragging or setting a trap, only for the other to deliver an effortless deadpan mic-drop counter that leaves them speechless.';
  }
  if (key.includes('overreaction') || key.includes('drama')) {
    return 'Treat a tiny everyday inconvenience (a dropped spoon, mild spice, tiny bug, missing sock) like an epic cinematic disaster with exaggerated cartoon poses.';
  }
  if (key.includes('lazy') || key.includes('procrastination')) {
    return 'Absurd creative laziness — going to ridiculous lengths just to avoid standing up or doing a 5-second chore.';
  }
  if (key.includes('phone') || key.includes('wi-fi') || key.includes('battery')) {
    return 'High-stakes comedic panic over 1% battery, lagging Wi-Fi, unread messages, or charger hogging at the worst moment.';
  }
  if (key.includes('budget') || key.includes('luxury')) {
    return 'Hilarious contrast between frugal everyday shortcuts and pretending to live a VIP luxury lifestyle right at home.';
  }
  if (key.includes('misunderstanding') || key.includes('confusion')) {
    return 'Wordplay or hilarious misinterpretation where J and JK talk about completely different things before the funny realization hits.';
  }
  if (key.includes('slapstick') || key.includes('chaos')) {
    return 'Visual cartoon gags, exaggerated double-takes, clumsy props, and escalating physical comedy timing.';
  }
  if (key.includes('twist') || key.includes('loop')) {
    return 'Build a clear expectation across the clips, flip it with an unexpected final-second twist, and phrase the ending so it loops smoothly back to the start.';
  }
  if (key.includes('comparison')) {
    return 'Playful "Type A vs Type B" side-by-side reactions to the same everyday situation between J and JK.';
  }
  if (key.includes('fact')) {
    return 'Surprising, laugh-out-loud mind-blowing mini fact delivered through J & JK reacting in disbelief with comedy.';
  }
  if (key.includes('bible')) {
    return 'Uplifting, warm, wholesome Bible-inspired life thought delivered with light friendly J & JK humor and a memorable takeaway.';
  }
  if (key.includes('relatable')) {
    return 'Everyday South Indian / family / friend relatable moment that makes viewers immediately tag someone and laugh.';
  }
  return 'Snappy standalone J & JK comedy sketch with instant setup, rising banter, and a crisp final punchline.';
}

const SHORT_RANDOM_SPARKS = [
  'Going to the grocery store for "just one bottle of milk" and coming back with four bags of snacks and zero milk',
  'Starting a strict Monday diet at 9 AM and justifying a giant burger or biryani by lunch',
  'Bragging about not needing a recipe to make dosa/pancakes and feeding the ceiling on the first flip',
  'Saying "I am not hungry, do not order me fries" and eating almost the entire plate two minutes later',
  'Setting 10 alarms two minutes apart and sleeping straight through every single one',
  'Cleaning and reorganizing the desk for an hour just to avoid a 5-minute chore',
  'Checking the weather app ("0% chance of rain"), dressing up, and immediately getting soaked',
  'Insisting you know a "secret shortcut" and confidently ending up back where you started',
  'Hiding the last slice of cake behind healthy vegetables in the fridge — then catching the culprit red-handed',
  'Adding extra items to the cart just to save a tiny shipping fee',
  'Packing six suitcases for a tiny weekend trip vs packing only snacks and sunglasses',
  'Asking "does this look okay?" while the best friend tries painfully hard to stay polite',
  'Acting tough about handling extra spicy food, sweating buckets over mild chutney, and getting caught',
  'Trying a "simple 1-minute DIY" or workout pose from a video and getting hilariously tangled',
  'Taking 30 photos for "one natural candid shot" while the other friend’s smile freezes solid',
  'Splitting a tiny dessert "fairly in half" with ruler-level precision and instant betrayal',
];

const SHORT_TWIST_STYLES = [
  'Karma / Overconfidence Backfire (the bragging friend suffers the exact mishap they mocked)',
  'Role Reversal (the stressed friend stays calm while the confident helper causes pure chaos)',
  'Absurd Escalation + Unexpected Compromise (a tiny mistake snowballs into a hilarious truce)',
  'Deadpan Irony (a massive cinematic buildup reveals a hilariously tiny everyday truth)',
];

function pickRandomItem<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export async function generateShortScript(
  input: GenerateShortScriptInput,
): Promise<GeneratedShortScriptResult> {
  const targetSec = Math.min(MAX_SHORT_SECONDS, Math.max(MIN_SHORT_SECONDS, Math.round(input.targetDurationSec || 20)));
  const windows = planShortClipWindows(targetSec);
  const clipCount = windows.length;
  const maxWords = Math.max(30, Math.round(targetSec * (input.language === 'Tamil' ? 1.85 : 2.3)));
  const channelHandle = (input.channelHandle || DEFAULT_TARGET_HANDLE).trim() || DEFAULT_TARGET_HANDLE;
  const topicText = (input.topic || '').trim();
  const vibeText = (input.vibe || 'Random Comedy (Surprise Me)').trim();
  const isRandomVibe = /^random/i.test(vibeText);
  const vibeGuidance = isRandomVibe
    ? 'Surprise standalone everyday comedy sketch (cooking, snacks, shopping, sleep, diet, travel, weather, friendly teasing, etc.) — pick whichever angle makes THIS specific premise funniest!'
    : getVibeDirection(vibeText);

  const recentTitles = Array.isArray(input.recentTitles)
    ? input.recentTitles.map((t) => String(t || '').trim().slice(0, 80)).filter(Boolean).slice(0, 12)
    : [];
  const availableSparks = SHORT_RANDOM_SPARKS.filter(
    (s) => !recentTitles.some((rt) => s.toLowerCase().includes(rt.toLowerCase().slice(0, 14))),
  );
  const pickedSpark = pickRandomItem(availableSparks.length > 0 ? availableSparks : SHORT_RANDOM_SPARKS);
  const pickedTwist = pickRandomItem(SHORT_TWIST_STYLES);
  const entropyNonce = Math.floor(100000 + Math.random() * 899999);

  const windowDesc = windows
    .map((w, i) => `Clip ${i + 1}: 00:${String(w.startSec).padStart(2, '0')}–00:${String(w.endSec).padStart(2, '0')} (${w.durationSec}s, max 10s)`)
    .join('; ');

  const roleFlip = Math.random() < 0.5;
  const bestFriendRoleRule = roleFlip
    ? 'BEST-FRIEND ROLE DYNAMIC: J and JK are lifelong best friends (never romantic). Let JK start the scheme or confidently get something wrong, while J lands the clever comeback or surprise punchline!'
    : 'BEST-FRIEND ROLE DYNAMIC: J and JK are lifelong best friends (never romantic). Alternate who escalates the chaos vs who turns the tables—keep both expressive, original, and loyal.';

  const languageRule =
    input.language === 'Tamil'
      ? `Write spoken dialogue, title, hook, fullScript, and punchline in crisp, natural, speakable conversational Tamil SCRIPT (தமிழ் எழுத்துக்கள் — e.g. 'டேய் ஜே!', 'என்னாச்சு?'). NEVER write Romanized Tanglish words (never 'enoda', 'saptiya', 'pannungalen') and NEVER use textbook formal Tamil; use English words only when naturally spoken or familiar tech/product terms. ${bestFriendRoleRule} Keep 100% original (zero copied movie dialogues or memes) and clean for broad YouTube audiences. Write ALL visual/background/camera/continuity/prop fields (sceneLock, visualAction, cameraFraming, startFrameState, endFrameState, propChanges, sfxAndAmbience) in concrete, vivid English for Google Flow.`
      : `Write spoken dialogue, title, hook, fullScript, punchline, and all visual/background/camera fields in crisp, vivid English. ${bestFriendRoleRule} Keep 100% original and clean for broad YouTube audiences.`;

  const shortCast = resolveCastProfiles({
    selectedCodes: input.characters,
    characterProfiles: input.characterProfiles,
    language: input.language,
    voiceJ: input.voiceJ,
    voiceJK: input.voiceJK,
  });
  const shortCastNames = shortCast.map((c) => c.name);
  const shortCastBlock = buildCharacterPromptBlock(shortCast, input.language, {
    includeVisuals: true,
    includeCatchphrases: true,
  });
  const shortCastLines = shortCast.map(
    (c) => `${c.name}: ${c.visualTraits} (Voice: ${formatVoiceForLanguage(c, input.language)})`,
  );
  const shortVoicesSummary = buildVoicesSummary(shortCast, input.language);

  const systemInstruction = `You are the YouTube Shorts comedy writer and continuity supervisor for the 2D cartoon channel "J & JK" (${channelHandle}).
Create a COMPLETELY STANDALONE, self-contained vertical YouTube Short (9:16 portrait, 1080x1920) that is strictly ${targetSec} seconds (between 20s and 60s max — NEVER over 60 seconds!).

CRITICAL RULES:
1. STANDALONE (NO EPISODE CONTINUITY): DO NOT affect, continue, spoil, or reference the main World Explorer episode plot/continuity/cliffhangers. This is a bonus standalone mini-gag featuring ONLY the selected cast (${shortCastNames.join(', ')}) in an everyday funny situation.
2. TOPIC DIVERSITY (NO REPETITIVE WI-FI JOKES): Do NOT write a Wi-Fi, router, or 99% download joke unless the user explicitly picked a Phone/Wi-Fi vibe or wrote a Wi-Fi topic. Mix comedy styles purposefully (2–3 styles max per Short: Chennai conversational banter, village warmth when suitable, cinema-style exaggeration/parody without copying real films, situational comedy, sarcasm, misunderstanding, visual slapstick, or wordplay).
3. PROPER & COMPLETE ENDING (CRITICAL): Every Short MUST feel 100% finished with a clear beginning (hook), escalating middle, twist/reversal, and a decisive final punchline/karma payoff in the last clip. NEVER end on a cliffhanger, "to be continued", an unresolved action, or a vague reaction like "What?!" / "Oh no!".
4. STRICT DURATION LIMIT: Total runtime MUST match ${targetSec} seconds (within 20–60 seconds). Keep total spoken words around ${maxWords} words or fewer so voice acting finishes comfortably inside ${targetSec}s.
5. EXACT GOOGLE FLOW CLIP SPLIT (<= 10s per clip): Produce EXACTLY ${clipCount} clip(s): ${windowDesc}. No single clip may request more than 10 seconds.
6. SINGLE LOCKED BACKGROUND ACROSS ALL ${clipCount} CLIPS (CRITICAL FOR GOOGLE FLOW!):
   - Google Flow generates each clip (Clip 1 through Clip ${clipCount}) as SEPARATE stateless video generations with ZERO memory of each other.
   - Therefore, the ENTIRE Short MUST take place in ONE single, static, concrete location (same exact room/spot, same wall colors, same wall decor/window/curtains, same floor, same furniture colors & positions, same time of day & lighting direction, same table props, same left/right positions).
   - Fill out "sceneLock" with specific, unmistakable visual details (exact colors, materials, shapes, left-to-right placement — keep each field to 1–2 concise complete sentences under 220 characters).
   - Put temporary consumed/held prop states strictly inside each clip's "startFrameState", "propChanges", and "endFrameState".
7. EXACT FRAME-TO-FRAME & PROP CONTINUITY:
   - Specify "startFrameState", "propChanges", and "endFrameState" for every clip.
   - Each clip N (N >= 2)'s "startFrameState" MUST pick up at the EXACT split-second where Clip N-1's "endFrameState" stopped.
8. STRICT CAST LOCK (ONLY THESE ${shortCast.length} CHARACTER(S): ${shortCastNames.join(', ')} — NEVER INTRODUCE UNSELECTED CHARACTERS!):
${shortCastBlock}
9. CLEAR SPEAKER LABELS IN DIALOGUE:
   - Format every clip's "dialogue" with explicit speaker prefixes on separate lines matching the selected cast names (e.g. "${shortCastNames[0]}: '...'" ).
   - Set "speaker" to the character name(s) speaking in that clip.
10. ${languageRule}
11. Make the opening 2 seconds an instant visual + verbal scroll-stopper, build comedic escalation smoothly across all ${clipCount} clips, and end on a strong, complete comedy payoff that leaves viewers laughing.`;

  const avoidLine =
    recentTitles.length > 0
      ? `\n- Avoid repeating or sounding similar to these recent Shorts: ${recentTitles.join(' | ')}`
      : '';

  const prompt = `Generate a standalone ${targetSec}-second YouTube Short (9:16 vertical, Seed #${entropyNonce}) for J & JK (${channelHandle}).
- Category / Comedy Style: ${vibeText}
- Comedy Direction: ${vibeGuidance}
- Twist / Ending Structure: ${pickedTwist}
- Topic / Story Premise: ${
    topicText
      ? topicText
      : `Create a fresh, relatable, super-funny standalone J & JK comedy inspired by (or playfully riffing on): "${pickedSpark}" — or invent an even funnier original scenario in ONE single cozy everyday place!`
  }${avoidLine}
- Language: ${input.language}
- Target total duration: ${targetSec} seconds (MIN 20s, MAX 60s)
- Clip structure: EXACTLY ${clipCount} clip(s) -> ${windowDesc}
- Character Voices: J = ${input.voiceJ} | JK = ${input.voiceJK}
- Background Lock Rule: ONE single static room/location across ALL ${clipCount} clip(s) with exact colors, furniture, window, lighting, props, and fixed J=LEFT / JK=RIGHT positions.

Return JSON with keys:
- title, hook, fullScript, punchline (complete, satisfying final ending line!), estimatedDurationSec
- seoTitle (include #Shorts, <= 95 chars)
- description (include #Shorts and credit ${channelHandle})
- tags (8-12 concise keywords)
- hashtags (5-7 tags starting with # including #Shorts and #JandJK)
- sceneLock (object with exact visual details in English: locationName, wallsAndFloor, furnitureAndLayout, lightingAndTimeOfDay, artStyleAndPalette, cameraAnchor, characterPlacement, keyProps)
- clips (array of EXACTLY ${clipCount} objects with: clipNumber, title, durationSec, speaker, voicePreset, dialogue, visualAction, cameraFraming, startFrameState, endFrameState, propChanges, sfxAndAmbience).`;

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      hook: { type: Type.STRING },
      fullScript: { type: Type.STRING },
      punchline: { type: Type.STRING },
      estimatedDurationSec: { type: Type.NUMBER },
      seoTitle: { type: Type.STRING },
      description: { type: Type.STRING },
      tags: { type: Type.ARRAY, items: { type: Type.STRING } },
      hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
      sceneLock: {
        type: Type.OBJECT,
        properties: {
          locationName: { type: Type.STRING },
          wallsAndFloor: { type: Type.STRING },
          furnitureAndLayout: { type: Type.STRING },
          lightingAndTimeOfDay: { type: Type.STRING },
          artStyleAndPalette: { type: Type.STRING },
          cameraAnchor: { type: Type.STRING },
          characterPlacement: { type: Type.STRING },
          keyProps: { type: Type.STRING },
        },
        required: [
          'locationName',
          'wallsAndFloor',
          'furnitureAndLayout',
          'lightingAndTimeOfDay',
          'artStyleAndPalette',
          'cameraAnchor',
          'characterPlacement',
          'keyProps',
        ],
      },
      clips: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            clipNumber: { type: Type.NUMBER },
            title: { type: Type.STRING },
            durationSec: { type: Type.NUMBER },
            speaker: { type: Type.STRING },
            voicePreset: { type: Type.STRING },
            dialogue: { type: Type.STRING },
            visualAction: { type: Type.STRING },
            cameraFraming: { type: Type.STRING },
            startFrameState: { type: Type.STRING },
            endFrameState: { type: Type.STRING },
            propChanges: { type: Type.STRING },
            sfxAndAmbience: { type: Type.STRING },
          },
          required: [
            'clipNumber',
            'title',
            'durationSec',
            'speaker',
            'voicePreset',
            'dialogue',
            'visualAction',
            'cameraFraming',
            'startFrameState',
            'endFrameState',
            'propChanges',
            'sfxAndAmbience',
          ],
        },
      },
    },
    required: [
      'title',
      'hook',
      'fullScript',
      'punchline',
      'estimatedDurationSec',
      'seoTitle',
      'description',
      'tags',
      'hashtags',
      'sceneLock',
      'clips',
    ],
  };

  const jsonShapeReminder = `${prompt}\n\nIMPORTANT: Output a single valid JSON object ONLY (no markdown fences) matching this exact structure:
{
  "title": "string",
  "hook": "string",
  "fullScript": "string",
  "punchline": "string",
  "estimatedDurationSec": ${targetSec},
  "seoTitle": "string with #Shorts",
  "description": "string with #Shorts",
  "tags": ["string"],
  "hashtags": ["#Shorts", "#JandJK"],
  "sceneLock": {
    "locationName": "string",
    "wallsAndFloor": "string",
    "furnitureAndLayout": "string",
    "lightingAndTimeOfDay": "string",
    "artStyleAndPalette": "string",
    "cameraAnchor": "string",
    "characterPlacement": "string",
    "keyProps": "string"
  },
  "clips": [
    {
      "clipNumber": 1,
      "title": "string",
      "durationSec": ${windows[0]?.durationSec ?? 10},
      "speaker": "J | JK | J & JK",
      "voicePreset": "string",
      "dialogue": "J: '...'\\nJK: '...'",
      "visualAction": "string",
      "cameraFraming": "string",
      "startFrameState": "string",
      "endFrameState": "string",
      "propChanges": "string",
      "sfxAndAmbience": "string"
    }
  ]
}`;

  const requestedModel: ShortModelId =
    input.provider && ['gemini', 'gemini-lite', 'openai', 'anthropic'].includes(input.provider)
      ? input.provider
      : 'gemini';

  const status = getProviderStatus();
  const isModelConfigured = (m: ShortModelId): boolean => {
    if (m === 'gemini' || m === 'gemini-lite') return status.gemini;
    if (m === 'openai') return status.openai;
    return status.anthropic;
  };

  const defaultOrder: Record<ShortModelId, ShortModelId[]> = {
    gemini: ['gemini', 'gemini-lite', 'openai', 'anthropic'],
    'gemini-lite': ['gemini-lite', 'gemini', 'openai', 'anthropic'],
    openai: ['openai', 'gemini', 'gemini-lite', 'anthropic'],
    anthropic: ['anthropic', 'gemini', 'gemini-lite', 'openai'],
  };

  const candidates = defaultOrder[requestedModel].filter((m) => isModelConfigured(m));
  if (candidates.length === 0) {
    throw new Error('No AI script model is configured on the server. Add GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in Settings > Secrets.');
  }

  const runModel = async (modelId: ShortModelId): Promise<RawShortScriptFromModel> => {
    if (modelId === 'openai') {
      const result = await callOpenAIJson<RawShortScriptFromModel>({
        systemInstruction,
        prompt: jsonShapeReminder,
        maxTokens: 6144,
        label: 'YouTube Short script',
      });
      clearProviderCooldown('openai');
      return result;
    }
    if (modelId === 'anthropic') {
      const result = await callAnthropicJson<RawShortScriptFromModel>({
        systemInstruction,
        prompt: jsonShapeReminder,
        maxTokens: 6144,
        label: 'YouTube Short script',
      });
      clearProviderCooldown('anthropic');
      return result;
    }
    const ai = getAiClient();
    const geminiModel = modelId === 'gemini-lite' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
    const response = await ai.models.generateContent({
      model: geminiModel,
      contents: prompt,
      config: {
        systemInstruction,
        maxOutputTokens: 8192,
        ...(modelId === 'gemini' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        responseMimeType: 'application/json',
        responseSchema,
      },
    });
    return parseLooseJson<RawShortScriptFromModel>(
      response.text || '',
      SHORT_MODEL_LABELS[modelId],
      'YouTube Short script',
    );
  };

  let parsed: RawShortScriptFromModel | null = null;
  let usedModel: ShortModelId = requestedModel;
  let primaryError: unknown = null;
  let lastError: unknown = null;

  if (!isModelConfigured(requestedModel)) {
    primaryError = `${SHORT_MODEL_LABELS[requestedModel]} is not configured`;
  }

  const failedModels: string[] = [];

  for (const candidate of candidates) {
    if (candidate === 'openai' || candidate === 'anthropic') {
      const cooldown = getProviderCooldownReason(candidate);
      if (cooldown) {
        failedModels.push(`${SHORT_MODEL_LABELS[candidate]} (${cooldown})`);
        if (candidate === requestedModel && !primaryError) {
          primaryError = cooldown;
        }
        continue;
      }
    }
    try {
      parsed = await runModel(candidate);
      usedModel = candidate;
      break;
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err || '');
      const shortReason = /high demand|spikes in demand|503|unavailable|overloaded/i.test(errMsg)
        ? 'high demand'
        : /credit|quota|billing|payment|402|429|rate limit|resource_exhausted/i.test(errMsg)
          ? 'quota/credits'
          : /key|auth|401/i.test(errMsg)
            ? 'API key error'
            : 'temporarily unavailable';
      failedModels.push(`${SHORT_MODEL_LABELS[candidate]} (${shortReason})`);
      if (candidate === requestedModel && !primaryError) {
        primaryError = err;
      }
      if (candidate === 'openai' || candidate === 'anthropic') {
        markProviderCooldown(candidate, err);
      }
      if (!isShortModelFallbackableError(err) && candidate === requestedModel) {
        console.warn(`[shorts] ${SHORT_MODEL_LABELS[candidate]} failed:`, errMsg);
      }
    }
  }

  if (!parsed) {
    if (failedModels.length > 1) {
      throw new Error(
        `Could not generate Short script right now. Tried: ${failedModels.join(', ')}. Please try another model or retry in a moment.`,
      );
    }
    throw (lastError instanceof Error ? lastError : new Error('All configured AI models failed to generate the Short script. Please try again.'));
  }

  const fallbackNotice =
    usedModel !== requestedModel
      ? buildShortFallbackReason(requestedModel, primaryError || lastError, usedModel)
      : undefined;

  const sceneLock = normalizeSceneLock(parsed.sceneLock);
  const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];

  let prevEndState = '';
  const normalizedClips: ShortClipPromptResult[] = windows.map((w, idx) => {
    const src = rawClips[idx];
    const speaker = clampText(src?.speaker, 60, idx % 2 === 0 ? 'J' : 'J & JK');
    const dialogue = clampText(src?.dialogue, 420, '');
    // Infer dual speaker if dialogue explicitly contains both "J:" and "JK:" labels
    const dialogueHasBoth = /(?:^|\n)\s*J\s*:/i.test(dialogue) && /(?:^|\n)\s*JK\s*:/i.test(dialogue);
    const effectiveSpeaker = dialogueHasBoth && !/\bJK\b/i.test(speaker) ? 'J & JK' : dialogueHasBoth && !/\bJ\b/i.test(speaker.replace(/\bJK\b/gi, '')) ? 'J & JK' : speaker;
    const defaultVoice = resolveDefaultVoicePreset(effectiveSpeaker, input.voiceJ, input.voiceJK);
    const voicePreset = dialogueHasBoth
      ? `J: ${input.voiceJ} | JK: ${input.voiceJK}`
      : clampText(src?.voicePreset, 120, defaultVoice);

    const visualAction = clampText(
      src?.visualAction,
      420,
      'J and JK interact naturally with expressive 2D cartoon facial reactions matching their spoken dialogue.',
    );
    const cameraFraming = clampText(
      src?.cameraFraming,
      180,
      'Static front-facing medium two-shot keeping the exact same room background anchors, furniture, and both characters clearly visible in 9:16 frame.',
    );
    const startFrameState = clampText(
      src?.startFrameState,
      240,
      idx === 0
        ? 'Both J (left) and JK (right) settled naturally in place in the locked setting, ready for the opening beat.'
        : prevEndState || 'Exact pose, table layout, and prop state carried over directly from the final frame of Clip 1.',
    );
    const endFrameState = clampText(
      src?.endFrameState,
      240,
      idx === windows.length - 1
        ? 'Comedic reaction hold on both J (left) and JK (right) in the exact same room, ending cleanly for a natural Short loop.'
        : 'Clear pause frame holding both J (left) and JK (right) and the updated table props cleanly for Clip 2 to continue seamlessly.',
    );
    const propChanges = clampText(
      src?.propChanges,
      220,
      'All key set props stay on the exact same table spots with only story-driven changes shown clearly.',
    );
    const sfxAndAmbience = clampText(
      src?.sfxAndAmbience,
      160,
      'Consistent subtle room ambience matching every clip, clean dialogue audio, and light comedic cartoon SFX.',
    );

    const videoPrompt = buildLockedShortVideoPrompt({
      clipNumber: idx + 1,
      totalClips: windows.length,
      durationSec: w.durationSec,
      sceneLock,
      speaker: effectiveSpeaker,
      voicePreset,
      voiceJ: input.voiceJ,
      voiceJK: input.voiceJK,
      dialogue,
      visualAction,
      cameraFraming,
      startFrameState,
      endFrameState,
      propChanges,
      sfxAndAmbience,
      prevClipEndState: idx > 0 ? prevEndState : undefined,
      castBlockLines: shortCastLines,
      voicesSummary: shortVoicesSummary,
    });

    prevEndState = endFrameState;

    return {
      clipNumber: idx + 1,
      title: clampText(src?.title, 100, `Clip ${idx + 1}`),
      startSec: w.startSec,
      endSec: w.endSec,
      durationSec: w.durationSec,
      speaker: effectiveSpeaker,
      voicePreset,
      dialogue,
      visualAction,
      videoPrompt,
    };
  });

  const baseTitle = (parsed.title || topicText || 'J & JK Quick Short').trim().slice(0, 90);
  let seoTitle = (parsed.seoTitle || baseTitle).trim();
  if (!/#shorts\b/i.test(seoTitle)) {
    seoTitle = `${seoTitle.slice(0, 91).trim()} #Shorts`;
  }
  seoTitle = seoTitle.slice(0, 100);

  let description = (parsed.description || `${baseTitle}\n\nSubscribe to J & JK (${channelHandle})! #Shorts`).trim();
  if (!/#shorts\b/i.test(description)) {
    description = `${description}\n\n#Shorts #JandJK`;
  }

  const hashtags = Array.from(
    new Set(
      [
        ...(Array.isArray(parsed.hashtags) ? parsed.hashtags : []),
        '#Shorts',
        '#JandJK',
        input.language === 'Tamil' ? '#TamilShorts' : '#ComedyShorts',
      ]
        .map((h) => {
          const clean = String(h || '').trim().replace(/\s+/g, '');
          if (!clean) return '';
          return clean.startsWith('#') ? clean : `#${clean}`;
        })
        .filter((h) => h.length > 1),
    ),
  ).slice(0, 10);

  const tags = Array.from(
    new Set(
      [
        ...(Array.isArray(parsed.tags) ? parsed.tags : []),
        'shorts',
        'youtube shorts',
        'J and JK',
        '2d cartoon comedy',
        input.language === 'Tamil' ? 'tamil comedy shorts' : 'funny cartoon shorts',
      ]
        .map((t) => String(t || '').replace(/^#+/, '').replace(/[<>,]/g, '').trim().slice(0, 45))
        .filter((t) => t.length >= 2),
    ),
  ).slice(0, 18);

  const mappedForContinuity = normalizedClips.map((c) => ({
    sceneNumber: c.clipNumber,
    title: c.title,
    durationSec: c.durationSec,
    location: sceneLock.locationName,
    characters: c.speaker.split(/&|,/).map((s) => s.trim()).filter(Boolean),
    speaker: c.speaker,
    actions: c.visualAction,
    visualAction: c.visualAction,
    dialogue: c.dialogue,
  }));

  const continuityResult = await checkAndRepairStructuredContinuity({
    title: baseTitle,
    language: input.language,
    fullScript: (parsed.fullScript || '').trim().slice(0, 4000),
    scenes: mappedForContinuity,
    provider: usedModel === 'openai' || usedModel === 'anthropic' ? usedModel : 'gemini',
  }).catch(() => null);

  const finalClips = continuityResult
    ? normalizedClips.map((clip, i) => {
        const repaired = continuityResult.scenes[i];
        if (!repaired) return clip;
        return {
          ...clip,
          dialogue: repaired.dialogue || clip.dialogue,
          visualAction: repaired.visualAction || clip.visualAction,
        };
      })
    : normalizedClips;

  return {
    title: baseTitle,
    hook: (parsed.hook || '').trim().slice(0, 400),
    fullScript: (continuityResult?.fullScript || parsed.fullScript || '').trim().slice(0, 4000),
    punchline: (parsed.punchline || '').trim().slice(0, 400),
    estimatedDurationSec: Math.min(MAX_SHORT_SECONDS, Math.max(MIN_SHORT_SECONDS, targetSec)),
    seoTitle,
    description: description.slice(0, 3000),
    tags,
    hashtags,
    clips: finalClips,
    ...(continuityResult ? { continuityReport: continuityResult.report } : {}),
    generatedBy: usedModel,
    generatedByLabel: SHORT_MODEL_LABELS[usedModel],
    fallbackNotice,
  };
}

/**
 * Copies a single already-vertical (9:16 / portrait) uploaded MP4 from storage/scenes/<uid>
 * into storage/renders/<uid> so it can be previewed and uploaded via the existing
 * YouTube resumable upload pipeline with zero quality loss or re-encoding wait.
 */
export async function promoteShortClipToRender(
  uid: string,
  shortId: string,
  sceneFilename: string,
): Promise<{
  filename: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
}> {
  if (!isSafeFilename(sceneFilename)) {
    throw new Error('Invalid uploaded video filename.');
  }
  const srcPath = safeResolve(SCENES_DIR, uid, sceneFilename);
  if (!fs.existsSync(srcPath)) {
    throw new Error('Uploaded Short video file was not found on the server. Please upload it again.');
  }

  const probed = await probeMediaFile(srcPath);
  if (probed.width <= 0 || probed.height <= 0) {
    throw new Error('Could not read video dimensions from the uploaded file.');
  }
  if (probed.width >= probed.height) {
    throw new Error('This video is not vertical (9:16). Use "Convert to 9:16 Vertical" to format it for YouTube Shorts.');
  }
  if (!sceneFilename.toLowerCase().endsWith('.mp4')) {
    throw new Error('Use "Prepare 9:16 MP4" to convert non-MP4 files cleanly before uploading.');
  }

  const userRendersDir = safeResolve(RENDERS_DIR, uid);
  fs.mkdirSync(userRendersDir, { recursive: true });
  const outFilename = `short_${shortId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
  const dstPath = safeResolve(userRendersDir, outFilename);
  fs.copyFileSync(srcPath, dstPath);

  const stat = fs.statSync(dstPath);
  return {
    filename: outFilename,
    url: createSignedMediaUrl(uid, 'renders', outFilename),
    durationSec: probed.durationSec,
    width: probed.width,
    height: probed.height,
    fps: probed.fps || 30,
    sizeBytes: stat.size,
  };
}
