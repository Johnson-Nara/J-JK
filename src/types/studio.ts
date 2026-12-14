export const DEFAULT_TARGET_HANDLE = '@J-and-JK';
export const DEFAULT_TARGET_CHANNEL_URL = 'https://www.youtube.com/@J-and-JK';

export const ASSET_DUO_SHEET =
  '/assets/aistudio/Gemini_Generated_Image_bvsnbybvsnbybvsn_-_Copy_c441f9ce.png';
export const ASSET_J_SHEET = '/assets/aistudio/J__2__1e188ffb.png';
export const ASSET_JK_SHEET = '/assets/aistudio/JK__2__49b9e01b.png';
export const ASSET_RAM_SHEET = '/assets/aistudio/Ram_character_3c9fd0a3.png';
export const ASSET_SIVA_SHEET = '/assets/aistudio/Siva_Character_aa956643.png';
export const ASSET_PRIYANKA_SHEET = '/assets/aistudio/Priyanka_Character_8748583b.png';
export const ASSET_SENIOR_CRUSH_SHEET = '/assets/aistudio/Senior_Crush_Character_d42b7a5a.png';
export const ASSET_AARI_SHEET = '/assets/aistudio/Aari_Character_ffbff61f.png';
export const ASSET_MEME_REFERENCE = '/assets/aistudio/image_39d11d3b.png';

export const MAX_FLOW_CLIP_SECONDS = 10;
export const MAX_EPISODE_CLIPS = 60;

export const MANDATORY_PROMPT_HEADER = [
  "Refer the Uploaded image, don't change the character face  appearences",
  'No water mark',
  'Neet and clean animation video',
  'Script and character actions need to match perfectly',
].join('\n');

export type NavSection =
  | 'studio'
  | 'comedy-engine'
  | 'characters'
  | 'shorts'
  | 'memes'
  | 'script-scenes'
  | 'video-editor'
  | 'metadata'
  | 'schedule'
  | 'history'
  | 'settings';

export type AIProvider = 'gemini' | 'openai' | 'anthropic';

export interface ProviderStatusMap {
  gemini: boolean;
  openai: boolean;
  anthropic: boolean;
}

export interface AIModelOption {
  id: AIProvider;
  label: string;
  modelName: string;
  envVar: string;
  note: string;
}

export const AI_MODEL_OPTIONS: AIModelOption[] = [
  {
    id: 'gemini',
    label: 'Gemini',
    modelName: 'Gemini (Default)',
    envVar: 'GEMINI_API_KEY',
    note: 'Fast structured scripting & real travel facts',
  },
  {
    id: 'openai',
    label: 'ChatGPT',
    modelName: 'GPT-4o mini',
    envVar: 'OPENAI_API_KEY',
    note: 'Punchy vlog pacing & snappy comedy setups',
  },
  {
    id: 'anthropic',
    label: 'Claude',
    modelName: 'Claude 3.5 Haiku',
    envVar: 'ANTHROPIC_API_KEY',
    note: 'Natural character banter & final dialogue polish',
  },
];

export type StoryCategory =
  | 'World Explorer Comedy'
  | 'General Comedy'
  | 'Bible Stories'
  | 'Educational'
  | 'Other';
export type StoryLanguage = 'English' | 'Tamil';
export type StoryStatus =
  | 'draft'
  | 'script_generated'
  | 'script_approved'
  | 'scenes_ready'
  | 'video_rendered'
  | 'video_approved'
  | 'scheduled'
  | 'published'
  | 'upload_failed';

export type CharacterCode = 'J' | 'JK' | 'RAM' | 'SIVA' | 'PRIYANKA' | 'SENIOR_CRUSH' | 'AARI';
export type CharacterCategory = 'Main' | 'Supporting';
export type CharacterSelectionMode =
  | 'all'
  | 'main'
  | 'j_friends'
  | 'jk_friends'
  | 'custom'
  | 'random';

export const CHARACTER_SELECTION_MODES: Array<{
  id: CharacterSelectionMode;
  label: string;
  description: string;
}> = [
  { id: 'main', label: 'Main Characters Only (J & JK)', description: 'Classic best-friend duo episode' },
  { id: 'all', label: 'All Characters', description: 'All enabled J & JK Universe characters' },
  { id: 'j_friends', label: 'J + Selected Friends', description: 'Lead with J plus chosen friends' },
  { id: 'jk_friends', label: 'JK + Selected Friends', description: 'Lead with JK plus chosen friends' },
  { id: 'custom', label: 'Custom Character Selection', description: 'Pick any exact cast combination' },
  { id: 'random', label: 'Random Character Combination', description: 'Fresh surprise cast with J & JK' },
];

export interface OriginalCharacterSpec {
  code: CharacterCode;
  name: string;
  category: CharacterCategory;
  role: string;
  relationship: string;
  personality: string;
  comedyStyle: string;
  catchphrase: string;
  sheetUrl: string;
  poseSheetUrl?: string;
  defaultEnglishVoice: string;
  defaultTamilVoice: string;
  visualTraits: string;
  swatches: Array<{ label: string; hex: string }>;
}

export const ORIGINAL_CHARACTERS: OriginalCharacterSpec[] = [
  {
    code: 'J',
    name: 'J',
    category: 'Main',
    role: 'Main Protagonist · Expressive / Playful',
    relationship: 'Main male character & JK’s lifelong best friend',
    personality: 'Funny, friendly, adventurous, teenager-style energy, sometimes overconfident.',
    comedyStyle: 'Playful banter, impulsive plans, dramatic reactions, nervous around Senior Crush.',
    catchphrase: 'Wait—trust me, I got a plan!',
    sheetUrl: ASSET_J_SHEET,
    poseSheetUrl: ASSET_J_SHEET,
    defaultEnglishVoice: 'Fenrir',
    defaultTamilVoice: 'Fenrir (Tamil Conversational)',
    visualTraits:
      'Messy dark brown hair, light trimmed beard and stubble, orange long-sleeve crewneck sweatshirt with small black palm tree emblem on chest, blue knee-length shorts, dark slide sandals with red stripe. Preserve original face, proportions, and colors.',
    swatches: [
      { label: 'Sweatshirt', hex: '#F37A3A' },
      { label: 'Shorts', hex: '#4B74A8' },
      { label: 'Hair', hex: '#382C26' },
      { label: 'Skin', hex: '#D8A47F' },
    ],
  },
  {
    code: 'JK',
    name: 'JK',
    category: 'Main',
    role: 'Main Protagonist · Sharp / Witty',
    relationship: 'Main female character & J’s best friend (not romantic)',
    personality: 'Cute, energetic, funny, sharp, loyal, frequently teases J.',
    comedyStyle: 'Quick-witted roasting, exposing J’s secret crush, playful arguments with Ram.',
    catchphrase: 'Seriously, J? Again?!',
    sheetUrl: ASSET_JK_SHEET,
    poseSheetUrl: ASSET_JK_SHEET,
    defaultEnglishVoice: 'Aoede',
    defaultTamilVoice: 'Aoede (Tamil Playful)',
    visualTraits:
      'Long wavy dark brown hair, dark sunglasses resting on top of head, open peach/coral zip-up hoodie over black t-shirt, black biker shorts, pastel mint-green Crocs clogs. Preserve original face, proportions, and colors.',
    swatches: [
      { label: 'Hoodie', hex: '#F2A28D' },
      { label: 'Top & Shorts', hex: '#2B2B2B' },
      { label: 'Crocs', hex: '#B9D5B3' },
      { label: 'Hair', hex: '#46382E' },
    ],
  },
  {
    code: 'RAM',
    name: 'Ram',
    category: 'Supporting',
    role: 'Trouble-Maker · Overconfident Friend',
    relationship: 'J’s friend (loyal, loves teasing J & arguing with JK)',
    personality: 'Funny, energetic, playful, mischievous, overconfident, creates unexpected problems.',
    comedyStyle: 'Trouble-maker energy, silly mistakes, overconfidence comedy, funny arguments with JK.',
    catchphrase: 'Machan, Naan Irukken!',
    sheetUrl: ASSET_RAM_SHEET,
    poseSheetUrl: ASSET_RAM_SHEET,
    defaultEnglishVoice: 'Puck',
    defaultTamilVoice: 'Puck (Tamil Energetic)',
    visualTraits:
      'Styled dark brown hair, full trimmed beard, dark rectangular glasses, dusty pink/mauve short-sleeve polo shirt, light-blue jeans, black wristwatch, light-blue bracelet, taupe sneakers with white soles. Preserve original face, glasses, clothing, and accessories.',
    swatches: [
      { label: 'Polo', hex: '#C98E99' },
      { label: 'Jeans', hex: '#94B2D1' },
      { label: 'Hair & Beard', hex: '#2F241F' },
      { label: 'Bracelet', hex: '#6BB8E8' },
    ],
  },
  {
    code: 'SIVA',
    name: 'Siva',
    category: 'Supporting',
    role: 'Calm Thinker · Sarcastic Friend',
    relationship: 'J’s friend (calm balance to Ram’s chaos)',
    personality: 'Calm, friendly, smart, helpful, sensible, enjoys sarcastic humour.',
    comedyStyle: 'Calm reactions to crazy situations, smart jokes, funny misunderstandings, friendly arguments with Ram.',
    catchphrase: 'Dei, konjam yosichu pannunga!',
    sheetUrl: ASSET_SIVA_SHEET,
    poseSheetUrl: ASSET_SIVA_SHEET,
    defaultEnglishVoice: 'Orus',
    defaultTamilVoice: 'Orus (Tamil Warm & Calm)',
    visualTraits:
      'Wavy dark brown hair, trimmed beard, grey pullover hoodie with white drawstrings and small white chest logo, light-grey relaxed trousers, grey-and-white sneakers. Preserve original face, wavy hairstyle, beard, grey hoodie, and sneakers.',
    swatches: [
      { label: 'Hoodie', hex: '#7B7572' },
      { label: 'Trousers', hex: '#DCDFE2' },
      { label: 'Hair', hex: '#2B2320' },
      { label: 'Sneakers', hex: '#8A8985' },
    ],
  },
  {
    code: 'PRIYANKA',
    name: 'Priyanka',
    category: 'Supporting',
    role: 'Sweet & Clever Friend (Not Senior Crush)',
    relationship: 'J & JK’s friend (strictly separate from Senior Crush)',
    personality: 'Sweet, intelligent, confident, caring, elegant, friendly, slightly mischievous.',
    comedyStyle: 'Clever comebacks, friendly teasing with J, funny chats with JK, playful reactions to Ram & Siva.',
    catchphrase: 'Oh really, J? Are you sure?',
    sheetUrl: ASSET_PRIYANKA_SHEET,
    poseSheetUrl: ASSET_PRIYANKA_SHEET,
    defaultEnglishVoice: 'Kore',
    defaultTamilVoice: 'Kore (Tamil Cheerful)',
    visualTraits:
      'Long wavy dark brown hair partially tied back, pastel floral-print midi dress with puff sleeves and waist tie, white over-ear headphones around neck, dark charcoal backpack, gold jewellery, white sneakers. Separate character from Senior Crush.',
    swatches: [
      { label: 'Floral Dress', hex: '#D3D9D6' },
      { label: 'Blush Accent', hex: '#DF9BB0' },
      { label: 'Backpack', hex: '#3D3E42' },
      { label: 'Headphones', hex: '#F3EFEA' },
    ],
  },
  {
    code: 'SENIOR_CRUSH',
    name: 'Senior Crush',
    category: 'Supporting',
    role: 'J’s Senior & Secret Crush (Not Priyanka)',
    relationship: 'J’s senior & secret crush (JK knows; independent story role)',
    personality: 'Elegant, mature, intelligent, confident, kind, friendly, slightly playful.',
    comedyStyle: 'J getting nervous around her, awkward impress attempts, JK exposing J’s secret crush, Ram & Siva teasing J.',
    catchphrase: 'Why are you acting so nervous, J?',
    sheetUrl: ASSET_SENIOR_CRUSH_SHEET,
    poseSheetUrl: ASSET_SENIOR_CRUSH_SHEET,
    defaultEnglishVoice: 'Zephyr',
    defaultTamilVoice: 'Zephyr (Tamil Elegant)',
    visualTraits:
      'Long wavy black hair half-up, maroon/burgundy traditional long gown with gold embroidered cuffs and geometric gold border hem, gold necklace, gold jhumka earrings, maroon flats. Separate character from Priyanka.',
    swatches: [
      { label: 'Gown', hex: '#7A1F2D' },
      { label: 'Gold Trim', hex: '#D8A24A' },
      { label: 'Hair', hex: '#231D1B' },
      { label: 'Flats', hex: '#631B26' },
    ],
  },
  {
    code: 'AARI',
    name: 'Aari',
    category: 'Supporting',
    role: 'Cool & Deadpan Close Friend',
    relationship: 'J’s close friend (straightforward, stylish, loyal)',
    personality: 'Cool, confident, bold, straightforward, stylish, loyal, serious-looking yet funny and sarcastic.',
    comedyStyle: 'Deadpan sarcastic comments, honest reactions, contrasting with Ram’s overconfidence, teasing J around Senior Crush.',
    catchphrase: 'Dei, Seriyaa Iruda!',
    sheetUrl: ASSET_AARI_SHEET,
    poseSheetUrl: ASSET_AARI_SHEET,
    defaultEnglishVoice: 'Charon',
    defaultTamilVoice: 'Charon (Tamil Deadpan)',
    visualTraits:
      'Thick voluminous black hair with faded sides, full trimmed beard, color-block long-sleeve shirt (sky-blue chest, white horizontal stripe, black lower torso and sleeves), light-blue slim jeans, white sneakers.',
    swatches: [
      { label: 'Sky Blue', hex: '#6CBCEB' },
      { label: 'Shirt Black', hex: '#23252A' },
      { label: 'Light Jeans', hex: '#C6DCF0' },
      { label: 'Sneakers', hex: '#F4F4F2' },
    ],
  },
];

export function resolveCharacterSelection(
  mode: CharacterSelectionMode,
  customCodes: string[],
  enabledCodes: string[] = ORIGINAL_CHARACTERS.map((c) => c.code),
): string[] {
  const pool = enabledCodes.length > 0 ? enabledCodes : ['J', 'JK'];
  const supportPool = pool.filter((c) => c !== 'J' && c !== 'JK');

  if (mode === 'main') return ['J', 'JK'];
  if (mode === 'all') return Array.from(new Set(['J', 'JK', ...supportPool]));
  if (mode === 'j_friends') {
    const friends = customCodes.filter((c) => c !== 'J' && c !== 'JK' && pool.includes(c));
    return ['J', ...(friends.length > 0 ? friends : supportPool.slice(0, 2))];
  }
  if (mode === 'jk_friends') {
    const friends = customCodes.filter((c) => c !== 'J' && c !== 'JK' && pool.includes(c));
    return ['JK', ...(friends.length > 0 ? friends : supportPool.slice(0, 2))];
  }
  if (mode === 'random') {
    const shuffled = [...supportPool].sort(() => Math.random() - 0.5);
    const pickCount = Math.min(shuffled.length, 1 + Math.floor(Math.random() * 3));
    return ['J', 'JK', ...shuffled.slice(0, pickCount)];
  }
  const picked = customCodes.filter((c) => pool.includes(c));
  return picked.length > 0 ? picked : ['J', 'JK'];
}

export const STORY_CATEGORIES: StoryCategory[] = [
  'World Explorer Comedy',
  'General Comedy',
  'Bible Stories',
  'Educational',
  'Other',
];

export const ALL_IN_ONE_TRAVEL_STYLE =
  'All-in-One Travel Blend (Adventure + Vlog + Documentary + Real Facts + Comedy)';

export const COMEDY_STYLES = [
  ALL_IN_ONE_TRAVEL_STYLE,
  'Chennai Conversational Comedy',
  'Village-Flavoured Comedy',
  'Cinema-Style Parody & Exaggeration',
  'Situational Misunderstanding & Wordplay',
  'Relatable Everyday Banter',
  'Unexpected Twist Punchline',
  'Dry Wit & Deadpan',
  'Slapstick Cartoon Reactions',
  'Wholesome Family Humor',
  'Warm Story with Light Humor',
];

export const STARTING_LOCATION = 'India — Tamil Nadu (Chennai & Mahabalipuram)';

export const WORLD_JOURNEY_STOPS: string[] = [
  'India — Tamil Nadu (Chennai & Mahabalipuram)',
  'India — Tamil Nadu (Madurai & Thanjavur)',
  'India — Kerala Backwaters (Alleppey)',
  'Sri Lanka — Sigiriya & Kandy',
  'Singapore — Marina Bay & Gardens by the Bay',
  'Thailand — Bangkok & Floating Markets',
  'Japan — Tokyo & Kyoto',
  'South Korea — Seoul & Bukchon Hanok Village',
  'Australia — Sydney & Great Barrier Reef',
  'United Arab Emirates — Dubai & Desert Dunes',
  'Egypt — Cairo & Pyramids of Giza',
  'Turkey — Istanbul & Cappadocia',
  'Greece — Athens & Santorini',
  'Italy — Rome & Venice',
  'France — Paris & Eiffel Tower',
  'Switzerland — Interlaken & Swiss Alps',
  'United Kingdom — London',
  'Peru — Cusco & Machu Picchu',
  'Brazil — Rio de Janeiro & Amazon',
  'USA — New York City',
  'Iceland — Reykjavik & Northern Lights',
];

export const TARGET_AUDIENCES = [
  'Family & All Ages',
  'Young Adults (18–34)',
  'Teens & Students',
  'Kids & Parents',
  'Tamil Diaspora & Families',
];

export const TAMIL_VOICE_PRESETS_J = [
  'Fenrir (Tamil Conversational)',
  'Puck (Tamil Energetic)',
  'Charon (Tamil Deadpan)',
  'Orus (Tamil Warm Narrator)',
];

export const TAMIL_VOICE_PRESETS_JK = [
  'Aoede (Tamil Playful)',
  'Autonoe (Tamil Expressive)',
  'Kore (Tamil Cheerful)',
  'Zephyr (Tamil Calm)',
];

export const ENGLISH_VOICE_PRESETS_J = ['Fenrir', 'Puck', 'Charon', 'Orus'];
export const ENGLISH_VOICE_PRESETS_JK = ['Aoede', 'Autonoe', 'Kore', 'Zephyr'];

export const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'America/Los_Angeles',
  'America/New_York',
  'America/Chicago',
  'Europe/London',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Asia/Dubai',
  'Australia/Sydney',
  'UTC',
];

export const DURATION_OPTIONS = [240, 180, 120, 270, 300, 40, 30];

export const STATUS_META: Record<
  StoryStatus,
  { label: string; tone: 'neutral' | 'violet' | 'amber' | 'green' | 'red' }
> = {
  draft: { label: 'Draft', tone: 'neutral' },
  script_generated: { label: 'Script Ready', tone: 'amber' },
  script_approved: { label: 'Script Approved', tone: 'violet' },
  scenes_ready: { label: 'Scenes Uploaded', tone: 'violet' },
  video_rendered: { label: 'Video Rendered', tone: 'amber' },
  video_approved: { label: 'Approved', tone: 'green' },
  scheduled: { label: 'Scheduled', tone: 'violet' },
  published: { label: 'Published', tone: 'green' },
  upload_failed: { label: 'Upload Failed', tone: 'red' },
};

// ---------- Firestore Entities ----------

export interface UserProfileDoc {
  id: string;
  ownerId: string;
  displayName: string;
  email: string;
  photoURL?: string;
  defaultLanguage: StoryLanguage;
  defaultTimezone: string;
  targetChannelHandle: string;
  tamilVoiceJ?: string;
  tamilVoiceJK?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface YouTubeChannelDoc {
  id: string;
  ownerId: string;
  channelId: string;
  title: string;
  handle: string;
  thumbnailUrl?: string;
  expectedHandle: string;
  isTargetVerified: boolean;
  status: 'connected' | 'disconnected' | 'revoked';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CharacterDoc {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  category?: CharacterCategory;
  role: string;
  relationship?: string;
  personality?: string;
  comedyStyle?: string;
  catchphrase?: string;
  referenceImageUrl: string;
  poseSheetUrl?: string;
  visualTraits: string;
  englishVoice: string;
  tamilVoice: string;
  enabled?: boolean;
  isLockedOriginal: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StoryDoc {
  id: string;
  ownerId: string;
  title: string;
  idea: string;
  category: StoryCategory;
  language: StoryLanguage;
  targetAudience: string;
  targetDurationSec: number;
  comedyStyle: string;
  characterIds: string[];
  voiceJ: string;
  voiceJK: string;
  status: StoryStatus;
  sceneCount: number;
  uploadedSceneCount: number;
  latestYoutubeUrl?: string;
  scheduledAtUtc?: string;
  episodeNumber?: number;
  location?: string;
  previousStoryId?: string;
  previousEpisodeEnding?: string;
  nextDestination?: string;
  endingSummary?: string;
  scriptModel?: AIProvider;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ScriptDoc {
  id: string;
  ownerId: string;
  storyId: string;
  title: string;
  hookFormula?: string;
  openingHook: string;
  introduction: string;
  fullScript: string;
  comedyBeats: string;
  visualActions: string;
  endingPunchline: string;
  callToAction: string;
  endingCliffhanger?: string;
  nextDestination?: string;
  realFacts?: string;
  scriptModel?: AIProvider | '';
  polishedBy?: AIProvider | '';
  estimatedDurationSec: number;
  version: number;
  status: 'draft' | 'approved';
  approvedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SceneDoc {
  id: string;
  ownerId: string;
  storyId: string;
  orderIndex: number;
  sceneNumber: number;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  characters: string[];
  dialogue: string;
  speaker?: string;
  voicePreset?: string;
  actions: string;
  cameraDirection: string;
  background: string;
  soundEffects: string;
  videoPrompt: string;
  status: 'pending_upload' | 'uploaded' | 'approved';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SceneVideoDoc {
  id: string;
  ownerId: string;
  storyId: string;
  sceneId: string;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  trimStartSec: number;
  trimEndSec: number;
  volume: number;
  approved: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FinalVideoDoc {
  id: string;
  ownerId: string;
  storyId: string;
  filename: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
  resolutionPreset: '1920x1080' | '1280x720' | '1080x1920';
  transition: 'none' | 'fade' | 'dissolve' | 'wipeleft';
  bgmFilename?: string;
  bgmOriginalName?: string;
  bgmVolume: number;
  sfxFilename?: string;
  sfxOriginalName?: string;
  sfxVolume: number;
  normalizeAudio: boolean;
  status: 'rendering' | 'ready' | 'approved' | 'failed';
  approved: boolean;
  approvedAt?: string;
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MetadataDoc {
  id: string;
  ownerId: string;
  storyId: string;
  seoTitle: string;
  description: string;
  storySummary: string;
  lessonOrTakeaway: string;
  scriptureReference?: string;
  callToAction: string;
  tags: string[];
  keywords: string[];
  longTailKeywords: string[];
  hashtags: string[];
  thumbnailPrompt: string;
  thumbnailTextIdea?: string;
  searchIntent: string;
  promiseAlignment: string;
  approved: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ThumbnailDoc {
  id: string;
  ownerId: string;
  storyId: string;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  prompt?: string;
  source: 'upload' | 'ai';
  approved: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublishingScheduleDoc {
  id: string;
  ownerId: string;
  storyId: string;
  mode: 'now' | 'schedule';
  scheduledAtUtc?: string;
  timezone: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  confirmed: boolean;
  status: 'draft' | 'confirmed' | 'uploaded' | 'cancelled';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface YouTubeUploadDoc {
  id: string;
  ownerId: string;
  storyId: string;
  idempotencyKey: string;
  channelId: string;
  channelHandle: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  uploadStatus: 'uploading' | 'uploaded' | 'scheduled' | 'published' | 'failed';
  processingStatus: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  scheduledPublishAtUtc?: string;
  thumbnailUploaded: boolean;
  errorMessage?: string;
  retryCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface YouTubeStatusResponse {
  oauthConfigured: boolean;
  redirectUri: string;
  status: 'connected' | 'disconnected' | 'revoked';
  channel: {
    channelId: string;
    title: string;
    handle: string;
    thumbnailUrl: string;
    expectedHandle: string;
    isTargetVerified: boolean;
  } | null;
  error?: string;
}

export interface StoryWorkspaceBundle {
  story: StoryDoc;
  script: ScriptDoc | null;
  scenes: SceneDoc[];
  sceneVideos: Record<string, SceneVideoDoc>;
  finalVideo: FinalVideoDoc | null;
  metadata: MetadataDoc | null;
  thumbnail: ThumbnailDoc | null;
  schedule: PublishingScheduleDoc | null;
  uploads: YouTubeUploadDoc[];
}

export interface ShortClipPrompt {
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

export interface ShortSourceClip {
  slotIndex: number;
  filename: string;
  originalName: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
}

export type YouTubeShortStatus =
  | 'draft'
  | 'script_ready'
  | 'video_ready'
  | 'approved'
  | 'scheduled'
  | 'published'
  | 'upload_failed';

export interface YouTubeShortDoc {
  id: string;
  ownerId: string;
  title: string;
  topic?: string;
  vibe?: string;
  language: StoryLanguage;
  targetDurationSec: number;
  voiceJ: string;
  voiceJK: string;
  hook?: string;
  fullScript?: string;
  punchline?: string;
  clipsJson?: string;
  sourceClipsJson?: string;
  renderFilename?: string;
  renderDurationSec?: number;
  renderWidth?: number;
  renderHeight?: number;
  renderFps?: number;
  renderSizeBytes?: number;
  seoTitle?: string;
  description?: string;
  tags?: string[];
  hashtags?: string[];
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishMode: 'now' | 'schedule';
  scheduledAtUtc?: string;
  approved: boolean;
  approvedAt?: string;
  status: YouTubeShortStatus;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  errorMessage?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

// ---------- J & JK 6-Panel Funny Meme Generator ----------

export type MemePose = 'front' | 'left' | 'right' | 'walking' | 'talking' | 'running';
export type MemeExpression = 'normal' | 'smile' | 'laughing' | 'angry' | 'cry' | 'sad' | 'abnormal';
export type MemePastelBg = 'white' | 'mint' | 'cream' | 'sky' | 'blush' | 'lavender' | 'sunbeam';
export type MemeStoryLength = 'auto' | 'short' | 'medium' | 'long';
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

export type MemeComicStatus = 'draft' | 'ready' | 'posted';

export interface MemeComicDoc {
  id: string;
  ownerId: string;
  title: string;
  topic?: string;
  category: string;
  punchlineSummary?: string;
  panelsJson: string;
  communityCaption?: string;
  hashtags?: string[];
  masterImagePrompt?: string;
  status: MemeComicStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export const MEME_CATEGORIES = [
  'Random Comedy (Surprise Me)',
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
  'Tech & Wi-Fi Fails',
] as const;

