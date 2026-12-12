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

export type MemePose = 'front' | 'left' | 'right' | 'walking' | 'talking' | 'running';
export type MemeExpression = 'normal' | 'smile' | 'laughing' | 'angry' | 'cry' | 'sad' | 'abnormal';
export type MemePastelBg = 'white';
export type MemeBubbleStyle = 'speech' | 'shout' | 'whisper';
export type MemeSpeaker = 'J' | 'JK' | 'BOTH' | 'NONE';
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

export interface MemePanelSpec {
  panelNumber: number;
  storyBeat: string;
  visualAction?: string;
  pastelBg: MemePastelBg;
  jPresent: boolean;
  jPose: MemePose;
  jExpression: MemeExpression;
  jkPresent: boolean;
  jkPose: MemePose;
  jkExpression: MemeExpression;
  speaker: MemeSpeaker;
  dialogue: string;
  bubbleStyle: MemeBubbleStyle;
  sfxMarks: string[];
  propType: MemePropType;
  actionCaption: string;
}

export interface GeneratedMemeComicResult {
  title: string;
  category: string;
  topic: string;
  punchlineSummary: string;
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
  leadCharacter?: 'J' | 'JK' | 'auto';
  storyLength?: MemeStoryLength;
  channelHandle?: string;
  provider?: MemeModelId;
  recentTitles?: string[];
}

const MEME_MODEL_LABELS: Record<MemeModelId, string> = {
  gemini: 'Gemini 4 Hydrogen (Free)',
  'gemini-lite': 'Gemini 3.5 Flash Lite (Free)',
  openai: 'ChatGPT (GPT-4o mini)',
  anthropic: 'Claude (3.5 Haiku)',
};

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
const VALID_SPEAKERS: MemeSpeaker[] = ['J', 'JK', 'BOTH', 'NONE'];

const RANDOM_CATEGORY_POOL = [
  'Everyday Relatable',
  'Cooking & Kitchen Disasters',
  'Food, Snacks & Delivery',
  'Fitness, Gym & Diet Logic',
  'Travel, Airport & Road Trips',
  'Shopping & Budget Logic',
  'Sleep & Morning Struggles',
  'Work, Study & Meetings',
  'Friend & Sibling Logic',
  'Expectation vs Reality',
  'Pets, Weather & Bad Luck',
] as const;

const RANDOM_COMEDY_SPARKS: Record<string, string[]> = {
  'Everyday Relatable': [
    'Walking into a room with total confidence and immediately forgetting why you walked in',
    'Trying to carry all grocery bags in one trip so you never have to walk back to the car',
    'Quickly shoving clutter into a closet 30 seconds before guests knock on the door',
    'Whispering in a quiet room only to accidentally knock over the loudest metal bottle on earth',
    'Saying "I will just rest my eyes for five minutes" and waking up wondering what century it is',
  ],
  'Cooking & Kitchen Disasters': [
    'J proudly claims he does not need a recipe to flip pancakes and ends up feeding the ceiling',
    'Following a "quick 15-minute easy dinner" video that uses 19 bowls and takes 2 hours',
    'Trying to open a stubborn pickle jar with heroic confidence until the other person opens it effortlessly',
    'Confusing salt with sugar while baking a surprise treat and watching the first bite reaction',
    'Ordering spicy noodles with "extra fire" to look brave and instantly regretting life choices',
  ],
  'Food, Snacks & Delivery': [
    'Hiding the last slice of cake behind healthy vegetables in the fridge — only to catch the culprit red-handed',
    'Saying "I am not hungry, do not order me fries" and then eating 80% of the other person’s fries',
    'Waiting eagerly by the door for food delivery and realizing you accidentally ordered to the wrong address',
    'Splitting a tiny dessert "fairly in half" with ruler-level math and sudden betrayal',
    'Buying fancy iced coffee with a weirdly long name and getting something hilariously wrong',
  ],
  'Fitness, Gym & Diet Logic': [
    'Starting a strict Monday diet at 9 AM and celebrating with a massive burger by 1 PM',
    'Buying expensive workout outfits and gym gear only to take mirror selfies and go straight home',
    'Trying an "easy beginner yoga pose" from a tutorial and getting stuck like a pretzel',
    'Bragging about walking 10,000 steps all day just to justify eating an entire pizza',
    'Confidently adding extra weights at the gym while JK watches with a timer',
  ],
  'Travel, Airport & Road Trips': [
    'Packing 6 suitcases for a 2-day weekend trip vs packing only snacks and sunglasses',
    'Insisting you know a "secret shortcut" without GPS and ending up in a muddy farm road',
    'Sitting in a tiny window seat next to someone who brought a giant smelly feast for a 4-hour trip',
    'Sprinting through an airport to catch a flight only to learn it is delayed by 3 hours',
    'Trying to fold a giant pop-up beach tent at the park while it attacks everyone nearby',
  ],
  'Shopping & Budget Logic': [
    'Walking into the supermarket for "just milk and bread" and leaving with a giant inflatable flamingo and zero milk',
    'Adding $50 worth of extra items to your cart just to unlock "$5 free shipping"',
    'Saying "I am saving money this month" five minutes before spotting a 50% off clearance sign',
    'Buying cheap DIY flat-pack furniture to save money and ending up with 14 mystery screws left over',
    'Comparing prices on two tiny snacks for ten minutes then casually buying an overpriced smoothie',
  ],
  'Sleep & Morning Struggles': [
    'Setting 12 alarms two minutes apart and sleeping peacefully through every single one',
    'Swearing you will go to bed early at 10 PM, then getting trapped watching bizarre videos until 3 AM',
    'Looking completely refreshed in the mirror — until you turn on the bright bathroom light',
    'Trying to leave the house silently without waking anyone, then stepping on the squeakiest shoe/toy ever',
    'Ordering hot coffee on a groggy morning and accidentally pouring orange juice into the mug',
  ],
  'Work, Study & Meetings': [
    'Cleaning your entire desk and reorganizing pens for two hours to avoid starting a 10-minute task',
    'Napping in a sunny chair with sunglasses on pretending to "deeply brainstorm"',
    'Writing a super confident motivational to-do list and getting exhausted just reading bullet #1',
    'Preparing a dramatic 20-slide presentation when the whole question only needed a yes or no',
    'Thinking you are muted on a group call while singing loudly with a hairbrush microphone',
  ],
  'Friend & Sibling Logic': [
    'Getting super competitive over a friendly casual board game until the board flips',
    'Asking "does my new haircut look okay?" while the friend tries way too hard to stay polite',
    'Giving overly dramatic fake directions while sitting in the passenger seat eating snacks',
    'Setting up a surprise prank that hilariously backfires onto the prankster',
    'Taking 47 photos to get "one candid natural shot" while the other person’s smile freezes',
  ],
  'Expectation vs Reality': [
    'Ordering a giant gourmet burger shown in the ad vs opening the box to find a sad squished pancake',
    'Following a "cute effortless DIY haircut" tutorial and ending up wearing a winter beanie indoors',
    'Planning an aesthetic sunset picnic only for a swarm of bold seagulls/pigeons to take over the blanket',
    'Buying a "one size fits all" cozy hoodie online that looks like a toddler shirt or a giant parachute',
    'Trying a trendy slow-motion water bottle flip trick that destroys the snack table instead',
  ],
  'Pets, Weather & Bad Luck': [
    'Checking the weather app ("0% chance of rain"), dressing super fancy, and getting hit by a sudden downpour',
    'Buying an expensive luxury bed for a tiny cat/dog who prefers sitting inside the empty cardboard box',
    'Washing a spotless outfit right before stepping into the only mud puddle on a sunny street',
    'Trying to use an umbrella in sudden wind until it turns inside out like a satellite dish',
    'Dropping buttered toast and watching it defy physics just to land butter-side down',
  ],
  'Tech & Wi-Fi Fails': [
    'Typing a legendary comeback message and accidentally sending a weird autocorrected typo instead',
    'Taking 1% battery panic across the house only to realize the charger wasn’t plugged into the wall',
    'Holding up your phone at weird yoga angles looking for signal while standing right next to a full-bar friend',
    'Accidentally hitting "Reply All" on an embarrassing voice note about someone in the chat',
  ],
};

const COMEDY_TWIST_STYLES = [
  'Karma / Overconfidence Backfire (the bragging character suffers the exact mishap they mocked)',
  'Role Reversal (the stressed character stays calm while the confident helper causes pure chaos)',
  'Absurd Escalation + Unexpected Compromise (small mistake snowballs, ending in a ridiculous truce)',
  'Deadpan Irony (a massive dramatic buildup results in a hilariously tiny, anticlimactic truth)',
];

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function getDefaultPanelBeat(idx: number, total: number): string {
  if (idx === 0) return 'Panel 1 – Opening Setup';
  if (idx === total - 1) return `Panel ${idx + 1} – Complete Ending & Punchline`;
  if (total <= 3) return `Panel ${idx + 1} – Comedic Twist`;
  if (idx === 1) return 'Panel 2 – Escalation';
  if (idx === total - 2) return `Panel ${idx + 1} – Climax & Reveal`;
  return `Panel ${idx + 1} – Story Twist`;
}

function describeAdaptiveLayout(panelCount: number): string {
  switch (panelCount) {
    case 2:
      return '2 balanced panels inside a 1:1 SQUARE frame (1080x1080) — 1 column x 2 stacked horizontal rows';
    case 3:
      return '3 balanced panels inside a 1:1 SQUARE frame (1080x1080) — 2 side-by-side top panels + 1 wide bottom punchline panel';
    case 4:
      return '4 equal panels inside a 1:1 SQUARE frame (1080x1080) — 2 columns x 2 rows';
    case 5:
      return '5 balanced panels inside a 1:1 SQUARE frame (1080x1080) — 2x2 upper panels + 1 wide bottom punchline panel';
    case 7:
      return '7 balanced panels inside a 1:1 SQUARE frame (1080x1080) — cleanly arranged inside the square safe margin (e.g. 2 + 2 + 3 or 3 rows) with zero cropped edges';
    case 8:
      return '8 balanced panels inside a 1:1 SQUARE frame (1080x1080) — 2 columns x 4 compact rows or balanced 4x2 grid inside the square safe margin';
    case 6:
    default:
      return '6 balanced panels inside a 1:1 SQUARE frame (1080x1080) — 2 columns x 3 compact rows (or 3x2), keeping all panels cleanly inside the square outer margin';
  }
}

const LOCKED_CHARACTER_SPECS = {
  J: 'J (Original Male Character): Messy dark brown hair, light trimmed beard/stubble, orange long-sleeve crewneck sweatshirt with a small black palm tree emblem on chest, blue knee-length shorts, and dark slide sandals with a red stripe.',
  JK: 'JK (Original Female Character): Long wavy dark brown hair, dark sunglasses resting on top of her head, open peach/coral zip-up hoodie over a black t-shirt, black biker shorts, and pastel mint-green Crocs clogs.',
};

// Strictly attach ONLY J and JK character model sheets (never the Wi-Fi sample comic)
// so random comedy stories are never biased toward Wi-Fi/router jokes.
const REF_IMAGE_FILES = {
  sheetJ: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'J__2__1e188ffb.png'),
  sheetJK: path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'JK__2__49b9e01b.png'),
};

let cachedRefParts: Part[] | null = null;
function getReferenceImageParts(): Part[] {
  if (cachedRefParts) return cachedRefParts;
  const parts: Part[] = [];
  for (const filePath of [REF_IMAGE_FILES.sheetJ, REF_IMAGE_FILES.sheetJK]) {
    try {
      if (fs.existsSync(filePath)) {
        const b64 = fs.readFileSync(filePath).toString('base64');
        parts.push({
          inlineData: {
            mimeType: 'image/png',
            data: b64,
          },
        });
      }
    } catch {
      // Skip unreadable file without crashing
    }
  }
  cachedRefParts = parts;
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

function isWeakEndingLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length < 6) return true;
  return /^(what\??!?|huh\??!?|wait\??!?|oh no\.{0,3}!?|to be continued\.{0,3}|\.{2,}|wait what\??!?)$/i.test(
    trimmed,
  );
}

function buildMasterComicPrompt(params: {
  panels: MemePanelSpec[];
}): string {
  const count = params.panels.length;
  const panelLines = params.panels
    .map((p) => {
      const chars = [
        p.jPresent ? `J (${p.jPose} pose, ${p.jExpression} expression)` : null,
        p.jkPresent ? `JK (${p.jkPose} pose, ${p.jkExpression} expression)` : null,
      ]
        .filter(Boolean)
        .join(' & ');
      const sceneAction = p.visualAction?.trim()
        ? ` | Visual scene to draw (do NOT write as caption): ${p.visualAction.trim()}`
        : '';
      const line =
        p.speaker === 'NONE' || !p.dialogue
          ? 'No speech bubble (pure visual reaction)'
          : `${p.speaker} speech bubble (${p.bubbleStyle}): "${p.dialogue}"`;
      const sfx = p.sfxMarks.length > 0 ? ` | Black SFX marks: ${p.sfxMarks.join(', ')}` : '';
      const prop = p.propType && p.propType !== 'none' ? ` | Prop: ${p.propType.replace(/_/g, ' ')}` : '';
      return `Panel ${p.panelNumber} [PURE WHITE #FFFFFF, MEDIUM SHOT, GENEROUS WHITE SPACE]: ${chars}${sceneAction}. ${line}${prop}${sfx}`;
    })
    .join('\n');

  return [
    'IMAGE TYPE: Multi-panel 2D cartoon comic strip for YouTube Community Posts.',
    `ASPECT RATIO & COMPOSITION (STRICT): 1:1 SQUARE (1080x1080) — ${describeAdaptiveLayout(count)} with clean bold black panel borders and outer white safe padding so zero panels get cropped on YouTube Community Posts.`,
    'WHITE SPACE & FRAMING (STRICT):',
    '- PURE WHITE BACKGROUND (#FFFFFF) in ALL panels. No pastel colors, gradients, textures, patterns, or scene backgrounds.',
    '- Prefer medium shots and keep characters sized cleanly at 35–70% of each panel depending on the scene.',
    '- Maintain generous empty white space above, below, and around characters, with clear visual separation between characters, props, and speech bubbles.',
    'CHARACTER REFERENCES (STRICTLY LOCKED — NEVER REDESIGN):',
    `- ${LOCKED_CHARACTER_SPECS.J}`,
    `- ${LOCKED_CHARACTER_SPECS.JK}`,
    'Maintain identical faces, hairstyles, skin tones, proportions, clothing, and colors from the uploaded J and JK character reference sheets. No extra characters.',
    '',
    'TYPOGRAPHY & NO-CAPTION RULES:',
    `- Rounded plum (#6D2C6E) and navy (#1E3A5F) speech bubbles with bold rounded white English comic lettering; final Panel ${count} uses a large jagged comic explosion speech bubble.`,
    '- Standalone black comic SFX lettering/marks only (?, ??, ?!, WHAT?!, HOW?!, scribble, anger, sweat, sparkles, motion dust). Speech bubbles must NEVER cover character faces.',
    '- STRICTLY NO comic title, NO subtitle, NO panel titles, NO scene-description captions, NO green micro-captions, NO explanatory text above/below panels, NO watermarks, NO logos.',
    '',
    panelLines,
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

interface RawMemePanel {
  panelNumber?: number;
  storyBeat?: string;
  visualAction?: string;
  jPresent?: boolean;
  jPose?: string;
  jExpression?: string;
  jkPresent?: boolean;
  jkPose?: string;
  jkExpression?: string;
  speaker?: string;
  dialogue?: string;
  bubbleStyle?: string;
  sfxMarks?: string[];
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

  // Roll a fresh random comedy premise and twist archetype whenever the user doesn't specify an exact topic
  const categorySparks =
    RANDOM_COMEDY_SPARKS[effectiveCategory] || RANDOM_COMEDY_SPARKS['Everyday Relatable'];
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
  const leadPref = input.leadCharacter === 'J' || input.leadCharacter === 'JK' ? input.leadCharacter : 'auto';

  const storyLength: MemeStoryLength =
    input.storyLength && ['auto', 'short', 'medium', 'long'].includes(input.storyLength)
      ? input.storyLength
      : 'auto';

  const autoTargetCount = pickRandom([3, 4, 4, 5, 6, 6, 7] as const);
  const lengthGuidance =
    storyLength === 'short'
      ? 'Use 2 to 3 panels (snappy quick gag with complete ending).'
      : storyLength === 'medium'
        ? 'Use 4 to 6 panels (classic comedy story arc with twist and complete ending).'
        : storyLength === 'long'
          ? 'Use 7 to 8 panels (escalating comedy with multiple twists and complete payoff ending).'
          : `Use ${autoTargetCount} panels (or pick between 3 and 8 panels) — choose the exact count that gives this specific joke the sharpest setup, escalation, and complete payoff ending.`;

  const systemInstruction = `You are the lead 2D cartoon comic writer & visual director for the YouTube channel "${channelHandle}" (characters: J and JK).
Create a brand-new, hilarious, globally relatable MULTI-PANEL CARTOON COMIC STRIP designed for YouTube Community Posts.

ATTACHED REFERENCE IMAGES (CHARACTER DESIGN ONLY):
1. Image 1 (J character sheet): Male J has messy dark brown hair, light trimmed beard/stubble, orange long-sleeve crewneck sweatshirt with a small black palm tree emblem, blue knee-length shorts, and dark slide sandals with a red stripe.
2. Image 2 (JK character sheet): Female JK has long wavy dark brown hair, dark sunglasses on top of her head, open peach/coral zip hoodie over a black t-shirt, black biker shorts, and pastel mint-green Crocs clogs.
Never redesign J or JK. Never add extra human characters.

ANTI-REPETITION & TOPIC DIVERSITY RULE (CRITICAL):
- Do NOT write a Wi-Fi, router, or 99% download joke unless the user explicitly requested "Tech & Wi-Fi Fails" or wrote a Wi-Fi topic.
- Explore fresh everyday comedy: cooking, snacks, grocery budgets, gym/diet excuses, sleepy mornings, travel/road trips, pets, weather bad luck, expectation vs reality, stubborn DIY, friendly rivalry, etc.

COMPLETE STORY ARC & PROPER ENDING REQUIREMENTS (CRITICAL):
Every single comic MUST be a self-contained, complete short story with a clear beginning, middle, and satisfying, definitive ending:
- Panel 1 (Setup): Establish the clear goal, confident boast, or relatable everyday situation.
- Middle Panel(s) (Escalation & Twist): Show the plan going sideways or escalating hilariously through action.
- Penultimate Panel (Climax / Reveal): The funny truth or consequence hits.
- FINAL PANEL (Proper & Complete Ending): MUST deliver full comedic closure! Show the final aftermath, karma, role reversal, or decisive punchline payoff so the story feels 100% finished.
- NEVER end on a cliffhanger, "To be continued", an incomplete action, or a generic reaction like "What?!" / "Oh no!" without resolving the joke!
- Every panel MUST include a clear, drawable "visualAction" (what J and/or JK are physically doing and what visual gag appears — strictly for drawing, NOT printed as text on the comic).

DYNAMIC PANEL COUNT RULES (MIN 2, MAX 8):
- ${lengthGuidance}
- Every single panel MUST advance the story toward the ending. Put bubbleStyle: "shout" on the FINAL panel for an explosive comedy punchline!

STRICT VISUAL & NO-CAPTION RULES:
- PURE WHITE BACKGROUND (#FFFFFF) in every panel — NO colored/pastel backgrounds, NO scene captions, NO panel titles, NO green micro-captions.
- Only character dialogue in rounded plum/navy speech bubbles, essential visual props, and black comic SFX marks are allowed.
- Keep dialogue SHORT, crisp, properly spelled English (4–12 words max per bubble) so speech bubbles never cover faces or crowd the white space.

EXACT ENUM VALUES:
- jPose / jkPose: "front" | "left" | "right" | "walking" | "talking" | "running"
- jExpression / jkExpression: "normal" | "smile" | "laughing" | "angry" | "cry" | "sad" | "abnormal"
- speaker: "J" | "JK" | "BOTH" | "NONE"
- bubbleStyle: "speech" (setup & development panels) | "shout" (FINAL punchline panel explosion bubble!) | "whisper"
- propType: Short specific visual prop description matching THIS story (e.g. "smoking frying pan", "overflowing shopping cart & huge receipt", "squished burger", "inside-out umbrella", "empty fridge with one pickle", "barbell", or "none"). Do NOT force laptops or routers unless the story is actually about tech.
- sfxMarks: Pick 1–3 marks from ["?", "??", "?!", "WHAT?!", "HOW?!", "scribble", "anger", "sweat", "sparkles", "shock", "motion_dust"]`;

  const avoidLine =
    recentTitles.length > 0
      ? `\n- Avoid repeating or sounding similar to these recent comics: ${recentTitles.join(' | ')}`
      : '';

  const prompt = `Create an original, randomized J & JK comedy comic strip (Seed #${entropyNonce}) with a proper, complete ending.
- Comedy Category: ${effectiveCategory}
- Story Premise / Inspiration: ${
    userTopic
      ? userTopic
      : `Create a fresh comic inspired by (or playfully riffing on) this scenario: "${pickedSpark}" — or invent an even funnier original scenario in "${effectiveCategory}"!`
  }
- Preferred Comedy Twist Structure: ${pickedTwistStyle}
- Story Pacing: ${lengthGuidance}
- Starting Lead Character Preference: ${
    leadPref === 'auto'
      ? 'Randomly pick either J or JK (or both) to kick off Panel 1'
      : `Start Panel 1 with ${leadPref}`
  }${avoidLine}

Return ONLY valid JSON with:
- title (catchy internal library title, <= 65 chars — NOT drawn on comic image)
- endingPayoff (1 clear sentence describing how the story completely resolves in the final panel — karma, reveal, or comedic aftermath)
- punchlineSummary (1-line summary of the full joke + ending for UI preview)
- communityCaption (engaging YouTube Community Post caption asking viewers to comment, <= 240 chars)
- hashtags (4–6 hashtags starting with #, including #JandJK and #Comics)
- panels (array of between 2 and 8 panels, panelNumber 1 to N, each with panelNumber, storyBeat, visualAction, jPresent, jPose, jExpression, jkPresent, jkPose, jkExpression, speaker, dialogue, bubbleStyle, sfxMarks, propType).`;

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
            visualAction: { type: Type.STRING },
            jPresent: { type: Type.BOOLEAN },
            jPose: { type: Type.STRING },
            jExpression: { type: Type.STRING },
            jkPresent: { type: Type.BOOLEAN },
            jkPose: { type: Type.STRING },
            jkExpression: { type: Type.STRING },
            speaker: { type: Type.STRING },
            dialogue: { type: Type.STRING },
            bubbleStyle: { type: Type.STRING },
            sfxMarks: { type: Type.ARRAY, items: { type: Type.STRING } },
            propType: { type: Type.STRING },
          },
          required: [
            'panelNumber',
            'storyBeat',
            'visualAction',
            'jPresent',
            'jPose',
            'jExpression',
            'jkPresent',
            'jkPose',
            'jkExpression',
            'speaker',
            'dialogue',
            'bubbleStyle',
            'sfxMarks',
            'propType',
          ],
        },
      },
    },
    required: ['title', 'endingPayoff', 'punchlineSummary', 'communityCaption', 'hashtags', 'panels'],
  };

  const jsonPromptFallback = `${prompt}

Output a single valid JSON object (no markdown fences) with keys: title, endingPayoff, punchlineSummary, communityCaption, hashtags, panels (2 to 8 items; each item has panelNumber, storyBeat, visualAction, jPresent, jPose, jExpression, jkPresent, jkPose, jkExpression, speaker, dialogue, bubbleStyle, sfxMarks, propType).`;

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

  const refParts = getReferenceImageParts();

  const runModel = async (modelId: MemeModelId): Promise<RawMemeComic> => {
    if (modelId === 'openai') {
      const res = await callOpenAIJson<RawMemeComic>({
        systemInstruction,
        prompt: jsonPromptFallback,
        maxTokens: 3200,
        label: 'J & JK comedy meme comic',
      });
      clearProviderCooldown('openai');
      return res;
    }
    if (modelId === 'anthropic') {
      const res = await callAnthropicJson<RawMemeComic>({
        systemInstruction,
        prompt: jsonPromptFallback,
        maxTokens: 3200,
        label: 'J & JK comedy meme comic',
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
        maxOutputTokens: 4096,
        ...(modelId === 'gemini' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        responseMimeType: 'application/json',
        responseSchema,
      },
    });
    return parseLooseJson<RawMemeComic>(
      response.text || '',
      MEME_MODEL_LABELS[modelId],
      'J & JK comedy meme comic',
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
  const clampedCount = Math.max(2, Math.min(8, sortedRaw.length || 4));
  const endingPayoffText = clampText(parsed.endingPayoff, 160, '');

  const panels: MemePanelSpec[] = Array.from({ length: clampedCount }, (_, idx) => {
    const src = sortedRaw[idx] ?? {};
    const isLast = idx === clampedCount - 1;
    const jPresent = typeof src.jPresent === 'boolean' ? src.jPresent : idx >= Math.floor(clampedCount / 3);
    const jkPresent = typeof src.jkPresent === 'boolean' ? src.jkPresent : true;
    const safeJPresent = !jPresent && !jkPresent ? true : jPresent;

    const rawSpeaker = pickEnum(
      src.speaker,
      VALID_SPEAKERS,
      safeJPresent && jkPresent ? (isLast ? 'JK' : 'BOTH') : safeJPresent ? 'J' : 'JK',
    );
    const speaker: MemeSpeaker =
      isLast && rawSpeaker === 'NONE'
        ? jkPresent
          ? 'JK'
          : 'J'
        : rawSpeaker === 'J' && !safeJPresent
          ? 'JK'
          : rawSpeaker === 'JK' && !jkPresent
            ? 'J'
            : rawSpeaker;

    const rawDialogue = clampText(src.dialogue, 110, '');
    const dialogue =
      isLast && isWeakEndingLine(rawDialogue)
        ? endingPayoffText
          ? clampText(endingPayoffText.toUpperCase(), 95, 'WELL... THAT BACKFIRED COMPLETELY!!')
          : 'WELL... NEXT TIME WE DO IT MY WAY!!'
        : rawDialogue || (idx === 0 ? 'Trust me, this will be super easy!' : '');

    const sfxMarks = Array.isArray(src.sfxMarks)
      ? src.sfxMarks
          .map((s) => clampText(s, 14, ''))
          .filter(Boolean)
          .slice(0, 4)
      : [];

    const visualAction = clampText(
      src.visualAction,
      150,
      isLast
        ? endingPayoffText || 'Comedic aftermath with exaggerated shocked expressions.'
        : 'Characters react expressively to the moment.',
    );

    return {
      panelNumber: idx + 1,
      storyBeat: clampText(src.storyBeat, 64, getDefaultPanelBeat(idx, clampedCount)),
      visualAction,
      pastelBg: 'white',
      jPresent: safeJPresent,
      jPose: pickEnum(src.jPose, VALID_POSES, isLast ? 'running' : 'front'),
      jExpression: pickEnum(
        src.jExpression,
        VALID_EXPRESSIONS,
        isLast ? 'abnormal' : 'normal',
      ),
      jkPresent,
      jkPose: pickEnum(src.jkPose, VALID_POSES, 'front'),
      jkExpression: pickEnum(
        src.jkExpression,
        VALID_EXPRESSIONS,
        isLast ? 'angry' : 'smile',
      ),
      speaker,
      dialogue,
      bubbleStyle: isLast ? 'shout' : pickEnum(src.bubbleStyle, VALID_BUBBLE_STYLES, 'speech'),
      sfxMarks,
      propType: sanitizePropText(src.propType),
      actionCaption: '',
    };
  });

  const title = clampText(parsed.title, 75, `${effectiveCategory} Comic`);
  const punchlineSummary = clampText(
    parsed.punchlineSummary || endingPayoffText,
    180,
    panels[panels.length - 1]?.dialogue || 'Classic J & JK complete comedy ending!',
  );
  const communityCaption = clampText(
    parsed.communityCaption,
    280,
    `${title} — Drop a comment if this has ever happened to you!`,
  );
  const hashtagsRaw = Array.isArray(parsed.hashtags)
    ? parsed.hashtags
        .map((h) => {
          const clean = String(h || '').trim().replace(/\s+/g, '');
          if (!clean) return '';
          return clean.startsWith('#') ? clean.slice(0, 40) : `#${clean.slice(0, 39)}`;
        })
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const hashtags =
    hashtagsRaw.length > 0 ? hashtagsRaw : ['#JandJK', '#Comics', '#RelatableMeme', '#FunnyComic'];

  const masterImagePrompt = buildMasterComicPrompt({ panels });
  const fallbackNotice =
    usedModel !== requestedModel
      ? buildFallbackReason(requestedModel, primaryError || lastError, usedModel)
      : undefined;

  return {
    title,
    category: effectiveCategory,
    topic: userTopic || pickedSpark,
    punchlineSummary,
    panels,
    communityCaption,
    hashtags,
    masterImagePrompt,
    generatedBy: usedModel,
    generatedByLabel: MEME_MODEL_LABELS[usedModel],
    fallbackNotice,
  };
}
