import { spawn } from 'node:child_process';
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
import { FLOW_SAFE_HEADER, sanitizeCompleteFlowPrompt } from './flowPolicy.ts';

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

const MANDATORY_PROMPT_HEADER = FLOW_SAFE_HEADER;

const LOCKED_CHARACTER_SPECS = {
  J: 'John / J (adult male cartoon engineer): Messy dark brown hair, light trimmed beard and stubble, expressive warm smile, wearing an orange long-sleeve crewneck sweatshirt with a small black palm tree emblem centered on the chest, blue knee-length shorts, and dark slide sandals with a subtle red stripe. Consistent 2D cartoon character design.',
  RAM: 'Ram (adult male cartoon engineer): Styled dark brown hair, clean-shaven, rectangular glasses, wearing a dusty pink/mauve short-sleeve polo shirt, light-blue jeans, dark brown leather belt, and clean white sneakers. Consistent 2D cartoon character design.',
  SIVA: 'Siva (adult male cartoon engineer): Fluffy curly dark brown-black hair, neat stubble beard, wired earphones, wearing a red-and-black plaid collared shirt (sleeves rolled to forearms), black cargo pants with dark crossbody bag, wristwatch, and white sneakers. Consistent 2D cartoon character design.',
  MEERA: 'Meera (adult female cartoon character): Long voluminous wavy dark brown hair, small bindi, silver jhumka earrings, wearing a black traditional saree with geometric silver motifs over a sleeveless white blouse, silver bangles, and brown sandals. Consistent 2D cartoon character design.',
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
      'Characters keep fixed left-to-right screen positions inside the vertical 9:16 frame across every clip; never swap screen sides or teleport.',
    ),
    keyProps: clampText(
      raw?.keyProps,
      340,
      'Consistent static table items and containers resting in the exact same positions on the table (exact full/empty or held states specified per clip).',
    ),
  };
}

function resolveDefaultVoicePreset(speaker: string, voiceJ: string, voiceJK: string): string {
  const upper = speaker.toUpperCase();
  if (/\b(MEERA|PRIYANKA|SENIOR|CRUSH|JK)\b/.test(upper) && !/\b(J|JOHN|RAM|SIVA)\b/.test(upper)) {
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
  castNamesLabel?: string;
}): string {
  const safeDur = Math.min(MAX_SHORT_CLIP_SECONDS, Math.max(2, Math.round(params.durationSec)));
  const isContinuation = params.clipNumber > 1;
  const castLabel = params.castNamesLabel || 'John (J), Ram, and Siva';

  const openingLine =
    isContinuation && params.prevClipEndState
      ? params.startFrameState || params.prevClipEndState
      : params.startFrameState;

  const setAndCharactersBlock = isContinuation
    ? [
        `REFERENCE IMAGES: Attach Clip ${params.clipNumber - 1} last frame + character reference sheets for ${castLabel}.`,
        `CONTINUITY (${params.sceneLock.locationName}): Continue seamlessly from Clip ${params.clipNumber - 1}'s last frame (${openingLine}) -> end cleanly on: ${params.endFrameState}.`,
        `SCREEN POSITIONS & PROPS: ${params.sceneLock.characterPlacement} | Prop state: ${params.propChanges}`,
      ]
    : [
        `REFERENCE IMAGES: Attach character reference sheets for ${castLabel} (match designs and outfits directly from the sheets).`,
        `LOCATION (${params.sceneLock.locationName}): ${params.sceneLock.wallsAndFloor} | ${params.sceneLock.furnitureAndLayout} | ${params.sceneLock.lightingAndTimeOfDay}.`,
        `SCREEN POSITIONS & PROPS: ${params.sceneLock.characterPlacement} | Props: ${params.sceneLock.keyProps} (${params.propChanges})`,
        `FRAME BEAT: Start: ${openingLine} -> End (${safeDur}s): ${params.endFrameState}`,
      ];

  const sections: string[] = [
    MANDATORY_PROMPT_HEADER,
    `Clip ${params.clipNumber} of ${params.totalClips} | 9:16 vertical 1080x1920 | Duration: ${safeDur}s (max ${MAX_SHORT_CLIP_SECONDS}s).`,
    ...setAndCharactersBlock,
    `Camera: ${params.cameraFraming} (${params.sceneLock.cameraAnchor})`,
    `Action: ${params.visualAction}`,
    `Speaker (lip-sync only): ${params.speaker}`,
    'Dialogue:',
    formatDialogueBlock(params.dialogue),
    `Audio / SFX: ${params.sfxAndAmbience} (route voice tracks in editor).`,
  ];

  // Sanitize for Google Flow policy compliance and keep compact
  return sanitizeCompleteFlowPrompt(sections.join('\n').trim());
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
    return 'Clever, clean, easy-to-get Tamil wordplay or double-meaning mix-up among the Triple Circuit cast that snowballs into comedic confusion before a snappy payoff.';
  }
  if (key.includes('roast') || key.includes('banter')) {
    return 'Fast-paced playful teasing & counter-teasing among the Triple Circuit cast, escalating punchy verbal burns with expressive cartoon smirks and shocked reactions.';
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
    return 'Wordplay or hilarious misinterpretation where the characters talk about completely different things before the funny realization hits.';
  }
  if (key.includes('slapstick') || key.includes('chaos')) {
    return 'Visual cartoon gags, exaggerated double-takes, clumsy props, and escalating physical comedy timing.';
  }
  if (key.includes('twist') || key.includes('loop')) {
    return 'Build a clear expectation across the clips, flip it with an unexpected final-second twist, and phrase the ending so it loops smoothly back to the start.';
  }
  if (key.includes('comparison')) {
    return 'Playful "Type A vs Type B" side-by-side reactions to the same everyday situation across the cast.';
  }
  if (key.includes('fact')) {
    return 'Surprising, laugh-out-loud mind-blowing mini fact delivered through the cast reacting in disbelief with comedy.';
  }
  if (key.includes('bible')) {
    return 'Uplifting, warm, wholesome Bible-inspired life thought delivered with light friendly Triple Circuit humor and a memorable takeaway.';
  }
  if (key.includes('relatable')) {
    return 'Everyday South Indian / engineering / office / friend relatable moment that makes viewers immediately tag someone and laugh.';
  }
  return 'Snappy standalone Triple Circuit comedy sketch with instant setup, rising engineering/friendship banter, and a crisp final punchline.';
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
  const maxWords = Math.max(36, Math.round(targetSec * (input.language === 'Tamil' ? 1.85 : 2.4)));
  const perClipWordTarget = input.language === 'Tamil' ? '16–19 Tamil words' : '22–25 English words';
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
    .map((w, i) => `Clip ${i + 1}: 00:${String(w.startSec).padStart(2, '0')}–00:${String(w.endSec).padStart(2, '0')} (${w.durationSec}s, max ${MAX_SHORT_CLIP_SECONDS}s)`)
    .join('; ');

  const shortCast = resolveCastProfiles({
    selectedCodes: input.characters,
    characterProfiles: input.characterProfiles,
    language: input.language,
    voiceJ: input.voiceJ,
    voiceJK: input.voiceJK,
  });
  const shortCastNames = shortCast.map((c) => c.name);
  const castNamesLabel = shortCastNames.join(', ');
  const shortCastBlock = buildCharacterPromptBlock(shortCast, input.language, {
    includeVisuals: true,
    includeCatchphrases: true,
  });
  const shortVoicesSummary = buildVoicesSummary(shortCast, input.language);

  const roleFlip = Math.random() < 0.5;
  const bestFriendRoleRule = roleFlip
    ? `TRIPLE CIRCUIT CAST DYNAMIC (${castNamesLabel}): Let one overconfident character spark an engineering/everyday scheme while the others escalate or drop the deadpan reality-check punchline. Keep Siva & Meera as a couple if both appear, and keep Priyanka & Senior Crush separate if both appear.`
    : `TRIPLE CIRCUIT CAST DYNAMIC (${castNamesLabel}): Alternate who initiates the comedic chaos vs who lands the clever twist—keep every character expressive, original, and loyal to their personality.`;

  const languageRule =
    input.language === 'Tamil'
      ? `Write spoken dialogue, title, hook, fullScript, and punchline in crisp, natural, speakable conversational Tamil SCRIPT (தமிழ் எழுத்துக்கள் — e.g. 'டேய் ஜான்!', 'என்னாச்சு?'). NEVER write Romanized Tanglish words (never 'enoda', 'saptiya', 'pannungalen') and NEVER use textbook formal Tamil; use English words only when naturally spoken or familiar engineering/tech terms. ${bestFriendRoleRule} Keep 100% original (zero copied movie dialogues or memes) and clean for broad YouTube audiences. Write ALL visual/background/camera/continuity/prop fields (sceneLock, visualAction, cameraFraming, startFrameState, endFrameState, propChanges, sfxAndAmbience) in concrete, vivid English for Google Flow.`
      : `Write spoken dialogue, title, hook, fullScript, punchline, and all visual/background/camera fields in crisp, vivid English. ${bestFriendRoleRule} Keep 100% original and clean for broad YouTube audiences.`;

  const systemInstruction = `You are the YouTube Shorts comedy writer and continuity supervisor for the 2D cartoon channel "Triple Circuit" (${channelHandle}) — "Three Engineers. Three Minds. Unlimited Fun!".
Create a COMPLETELY STANDALONE, self-contained vertical YouTube Short (9:16 portrait, 1080x1920) that is strictly ${targetSec} seconds (between 20s and 60s max — NEVER over 60 seconds!).

CRITICAL RULES:
1. STANDALONE STORY: Create a completely standalone mini-gag featuring ONLY the selected cast (${castNamesLabel}) in an everyday, engineering, office, or friendship situation.
2. TOPIC DIVERSITY (NO REPETITIVE WI-FI JOKES): Do NOT write a Wi-Fi, router, or 99% download joke unless the user explicitly picked a Phone/Wi-Fi vibe or wrote a Wi-Fi topic. Mix comedy styles purposefully (2–3 styles max per Short: Chennai conversational banter, engineering & office life humour, cinema-style exaggeration/parody without copying real films, situational comedy, sarcasm, misunderstanding, visual slapstick, or wordplay).
3. PROPER & COMPLETE ENDING (CRITICAL): Every Short MUST feel 100% finished with a clear beginning (hook), escalating middle, twist/reversal, and a decisive final punchline/karma payoff in the last clip. NEVER end on a cliffhanger, "to be continued", an unresolved action, or a vague reaction like "What?!" / "Oh no!".
4. STRICT DURATION LIMIT & FULL 10s DIALOGUE PACKING (NO WASTED SILENCE!): Total runtime MUST match ${targetSec} seconds (within 20–60 seconds). Aim for ~${maxWords} total spoken words so voice acting fills EVERY clip naturally (~8.5–9.5 seconds of active speech + crisp reaction inside each 10s Google Flow clip — zero wasted 5s dead air!).
5. EXACT GOOGLE FLOW CLIP SPLIT (<= ${MAX_SHORT_CLIP_SECONDS}s per clip, fewer fuller clips): Produce EXACTLY ${clipCount} clip(s): ${windowDesc}. No single clip may request more than ${MAX_SHORT_CLIP_SECONDS} seconds (hard limit 2–${MAX_SHORT_CLIP_SECONDS}s per clip).
   - For each 9–10s clip, write 2–3 snappy, natural back-and-forth conversational lines (~${perClipWordTarget} per 10s clip) so the dialogue plays across ~8.5–9.5s of the clip with zero awkward silent tail.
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
   - Format every clip's "dialogue" with explicit speaker prefixes on separate lines matching the selected cast names (e.g. "${shortCastNames[0]}: '...'" followed by the next character's quick reply line).
   - Set "speaker" to the character name(s) speaking in that clip (only the active speaker moves lips during each spoken line).
10. ${languageRule}
11. Make the opening 2 seconds an instant visual + verbal scroll-stopper, build comedic escalation smoothly across all ${clipCount} clips, and end on a strong, complete comedy payoff that leaves viewers laughing.`;

  const avoidLine =
    recentTitles.length > 0
      ? `\n- Avoid repeating or sounding similar to these recent Shorts: ${recentTitles.join(' | ')}`
      : '';

  const prompt = `Generate a standalone ${targetSec}-second YouTube Short (9:16 vertical, Seed #${entropyNonce}) for Triple Circuit (${channelHandle}).
- Category / Comedy Style: ${vibeText}
- Comedy Direction: ${vibeGuidance}
- Twist / Ending Structure: ${pickedTwist}
- Topic / Story Premise: ${
    topicText
      ? topicText
      : `Create a fresh, relatable, super-funny standalone Triple Circuit comedy inspired by (or playfully riffing on): "${pickedSpark}" — or invent an even funnier original scenario in ONE single cozy everyday/office place!`
  }${avoidLine}
- Language: ${input.language}
- Target total duration: ${targetSec} seconds (MIN 20s, MAX 60s)
- Clip structure: EXACTLY ${clipCount} clip(s) -> ${windowDesc}
- Dialogue density per clip: Fill each clip naturally with 2–3 snappy back-and-forth lines (~${perClipWordTarget} per 10s clip ≈ 8.5–9.5s active speech, no wasted silent tail!).
- Character Voices: ${shortVoicesSummary}
- Background Lock Rule: ONE single static room/location across ALL ${clipCount} clip(s) with exact colors, furniture, window, lighting, props, and consistent character positions.

Return JSON with keys:
- title, hook, fullScript, punchline (complete, satisfying final ending line!), estimatedDurationSec
- seoTitle (include #Shorts, <= 95 chars)
- description (include #Shorts and credit ${channelHandle})
- tags (8-12 concise keywords)
- hashtags (5-7 tags starting with # including #Shorts and #TripleCircuit)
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
  "hashtags": ["#Shorts", "#TripleCircuit"],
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
      "durationSec": ${windows[0]?.durationSec ?? 8},
      "speaker": "${shortCastNames.slice(0, 2).join(' & ') || 'John (J)'}",
      "voicePreset": "string",
      "dialogue": "${shortCastNames[0] || 'John'}: '...'\\n${shortCastNames[1] || shortCastNames[0] || 'Ram'}: '...'",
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

  const defaultLeadSpeaker = shortCastNames[0] || 'John (J)';
  const defaultEnsembleSpeaker = shortCastNames.slice(0, 2).join(' & ') || defaultLeadSpeaker;

  let prevEndState = '';
  const normalizedClips: ShortClipPromptResult[] = windows.map((w, idx) => {
    const src = rawClips[idx];
    const speaker = clampText(src?.speaker, 60, idx % 2 === 0 ? defaultLeadSpeaker : defaultEnsembleSpeaker);
    const dialogue = clampText(src?.dialogue, 420, '');
    const matchingCast = shortCast.filter((c) => {
      const nameToken = c.name.split('(')[0].trim();
      const escaped = nameToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?:^|\\n)\\s*${escaped}(?:\\s*\\([^)]*\\))?\\s*:`, 'i').test(dialogue);
    });
    const effectiveSpeaker =
      matchingCast.length >= 2
        ? matchingCast.map((c) => c.name).join(' & ')
        : matchingCast.length === 1
          ? matchingCast[0].name
          : speaker;
    const defaultVoice =
      matchingCast.length > 0
        ? matchingCast.map((c) => `${c.name}: ${formatVoiceForLanguage(c, input.language)}`).join(' | ')
        : resolveDefaultVoicePreset(effectiveSpeaker, input.voiceJ, input.voiceJK);
    const voicePreset = clampText(src?.voicePreset, 120, defaultVoice);

    const visualAction = clampText(
      src?.visualAction,
      420,
      `${castNamesLabel} interact naturally with expressive 2D cartoon facial reactions matching their spoken dialogue.`,
    );
    const cameraFraming = clampText(
      src?.cameraFraming,
      180,
      'Static front-facing medium shot keeping the exact same room background anchors, furniture, and active characters clearly visible in 9:16 frame.',
    );
    const startFrameState = clampText(
      src?.startFrameState,
      240,
      idx === 0
        ? `${castNamesLabel} settled naturally in their locked screen positions in ${sceneLock.locationName}, ready for the opening beat.`
        : prevEndState || 'Exact pose, table layout, and prop state carried over directly from the final frame of the previous clip.',
    );
    const endFrameState = clampText(
      src?.endFrameState,
      240,
      idx === windows.length - 1
        ? `Comedic reaction hold on ${castNamesLabel} in the exact same room (${sceneLock.locationName}), ending cleanly for a natural Short loop.`
        : `Clear pause frame holding ${castNamesLabel} and updated table props cleanly so the next clip continues seamlessly.`,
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
      voicesSummary: shortVoicesSummary,
      castNamesLabel,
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

  const baseTitle = (parsed.title || topicText || 'Triple Circuit Quick Short').trim().slice(0, 90);
  let seoTitle = (parsed.seoTitle || baseTitle).trim();
  if (!/#shorts\b/i.test(seoTitle)) {
    seoTitle = `${seoTitle.slice(0, 91).trim()} #Shorts`;
  }
  seoTitle = seoTitle.slice(0, 100);

  let description = (parsed.description || `${baseTitle}\n\nSubscribe to Triple Circuit (${channelHandle})! #Shorts`).trim();
  if (!/#shorts\b/i.test(description)) {
    description = `${description}\n\n#Shorts #TripleCircuit`;
  }

  const hashtags = Array.from(
    new Set(
      [
        ...(Array.isArray(parsed.hashtags) ? parsed.hashtags : []),
        '#Shorts',
        '#TripleCircuit',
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
        'Triple Circuit',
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
        const nextDialogue = (repaired.dialogue || clip.dialogue).trim();
        const nextAction = (repaired.visualAction || clip.visualAction).trim();
        const changed = nextDialogue !== clip.dialogue || nextAction !== clip.visualAction;
        if (!changed) return clip;
        const src = rawClips[i] || {};
        const rebuiltPrompt = buildLockedShortVideoPrompt({
          clipNumber: clip.clipNumber,
          totalClips: windows.length,
          durationSec: clip.durationSec,
          sceneLock,
          speaker: clip.speaker,
          voicePreset: clip.voicePreset,
          voiceJ: input.voiceJ,
          voiceJK: input.voiceJK,
          dialogue: nextDialogue,
          visualAction: nextAction,
          cameraFraming: clampText(src?.cameraFraming, 180, 'Medium 9:16 vertical shot.'),
          startFrameState: clampText(src?.startFrameState, 220, 'Continuing smoothly from the previous frame.'),
          endFrameState: clampText(src?.endFrameState, 220, 'Holding natural reaction pose.'),
          propChanges: clampText(src?.propChanges, 120, 'None.'),
          sfxAndAmbience: clampText(src?.sfxAndAmbience, 160, 'Clean dialogue audio and subtle ambience.'),
          prevClipEndState: i > 0 ? clampText(rawClips[i - 1]?.endFrameState, 220, '') || undefined : undefined,
          voicesSummary: shortVoicesSummary,
          castNamesLabel,
        });
        return {
          ...clip,
          dialogue: nextDialogue,
          visualAction: nextAction,
          videoPrompt: rebuiltPrompt,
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

/**
 * Enhances a vertical Short MP4 in storage/renders/<uid> to HD (1080x1920)
 * or 4K (2160x3840) using FFmpeg Lanczos upscaling, gentle denoising,
 * crisp edge sharpening, and subtle contrast/color tuning.
 */
export async function enhanceShortRender(
  uid: string,
  shortId: string,
  renderFilename: string,
  quality: 'hd' | '4k',
): Promise<{
  filename: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
  quality: 'hd' | '4k';
}> {
  if (!isSafeFilename(renderFilename)) {
    throw new Error('Invalid render video filename.');
  }
  const srcPath = safeResolve(RENDERS_DIR, uid, renderFilename);
  if (!fs.existsSync(srcPath)) {
    throw new Error('Rendered Short video was not found on the server. Please upload it again.');
  }

  const probed = await probeMediaFile(srcPath);
  if (probed.width <= 0 || probed.height <= 0) {
    throw new Error('Could not read video dimensions from the Short video.');
  }

  const isLandscape = probed.width > probed.height;
  const targetW = isLandscape
    ? (quality === '4k' ? 3840 : 1920)
    : (quality === '4k' ? 2160 : 1080);
  const targetH = isLandscape
    ? (quality === '4k' ? 2160 : 1080)
    : (quality === '4k' ? 3840 : 1920);
  const fps = Math.max(15, Math.min(60, Math.round(probed.fps || 30)));
  const gopSize = Math.max(12, Math.round(fps / 2));
  const preset = quality === '4k' ? 'veryfast' : 'fast';
  const crf = quality === '4k' ? '18' : '17';
  const level = quality === '4k' ? '5.1' : '4.2';
  const maxRate = quality === '4k' ? '45M' : '16M';
  const bufSize = quality === '4k' ? '90M' : '32M';

  // Avoid double-denoising / over-sharpening if the user clicks Enhance twice on the same file
  const alreadyEnhanced =
    probed.width === targetW &&
    probed.height === targetH &&
    new RegExp(`_${quality}_\\d+_`, 'i').test(renderFilename);
  if (alreadyEnhanced) {
    const stat = fs.statSync(srcPath);
    return {
      filename: renderFilename,
      url: createSignedMediaUrl(uid, 'renders', renderFilename),
      durationSec: probed.durationSec,
      width: probed.width,
      height: probed.height,
      fps: probed.fps || 30,
      sizeBytes: stat.size,
      quality,
    };
  }

  const userRendersDir = safeResolve(RENDERS_DIR, uid);
  fs.mkdirSync(userRendersDir, { recursive: true });
  const outFilename = `short_${shortId}_${quality}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
  const dstPath = safeResolve(userRendersDir, outFilename);

  const alreadyFiltered = /_(?:hd|4k)_\d+_/i.test(renderFilename);
  const vfParts = [
    `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=lanczos`,
    `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:black`,
    'setsar=1',
    ...(alreadyFiltered
      ? []
      : [
          'hqdn3d=1.2:1.2:3:3',
          'unsharp=5:5:0.75:3:3:0.35',
          'eq=contrast=1.04:saturation=1.06',
        ]),
    'format=yuv420p',
  ];
  const vf = vfParts.join(',');

  const args = [
    '-y',
    '-i',
    srcPath,
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-level:v',
    level,
    '-preset',
    preset,
    '-crf',
    crf,
    '-maxrate',
    maxRate,
    '-bufsize',
    bufSize,
    '-g',
    String(gopSize),
    '-bf',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    '-movflags',
    '+faststart',
    ...(probed.hasAudio
      ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2']
      : ['-an']),
    dstPath,
  ];

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 12000) stderr = stderr.slice(-12000);
    });
    proc.on('error', (err) => reject(new Error(`FFmpeg failed to start: ${err.message}`)));
    proc.on('close', (code) => {
      if (code !== 0) {
        const tail = stderr.trim().split(/\r?\n/).slice(-6).join('\n');
        reject(new Error(`FFmpeg enhancement failed (${code}): ${tail || 'Unknown error'}`));
        return;
      }
      resolve();
    });
  });

  const outProbed = await probeMediaFile(dstPath);
  const stat = fs.statSync(dstPath);
  return {
    filename: outFilename,
    url: createSignedMediaUrl(uid, 'renders', outFilename),
    durationSec: outProbed.durationSec || probed.durationSec,
    width: outProbed.width || targetW,
    height: outProbed.height || targetH,
    fps: outProbed.fps || probed.fps || 30,
    sizeBytes: stat.size,
    quality,
  };
}
