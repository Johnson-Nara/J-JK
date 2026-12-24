export const DEFAULT_CHANNEL_NAME = 'Triple Circuit';
export const DEFAULT_TARGET_HANDLE = '@Triple_Circuit';
export const DEFAULT_TARGET_CHANNEL_URL = 'https://www.youtube.com/@Triple_Circuit';
export const DEFAULT_CHANNEL_TAGLINE = 'Three Engineers. Three Minds. Unlimited Fun!';
export const DEFAULT_CHANNEL_DESCRIPTION = `⚡ Welcome to Triple Circuit!

Three Engineers. Three Minds. Unlimited Fun!

Join John, Ram and Siva as they turn everyday situations into hilarious adventures filled with friendship, engineering humour and unexpected twists.

🎬 Funny animated stories
😂 Relatable Tamil comedy
⚙️ Engineering and office life
🤝 Friendship and everyday adventures
🔥 Entertainment and comedy Shorts

Life may have complicated circuits, but laughter is always the best connection!

Subscribe and become part of the Triple Circuit family! ❤️

Disclaimer: This channel features fictional animated characters and stories created for entertainment purposes.`;

export const ASSET_DUO_SHEET =
  '/assets/aistudio/Gemini_Generated_Image_bvsnbybvsnbybvsn_-_Copy_c441f9ce.png';
export const ASSET_J_SHEET = '/assets/aistudio/J__2__1e188ffb.png';
export const ASSET_JK_SHEET = '/assets/aistudio/JK__2__49b9e01b.png';
export const ASSET_RAM_SHEET = '/assets/aistudio/Ram_character_3c9fd0a3.png';
export const ASSET_SIVA_SHEET = '/assets/aistudio/Siva_Characters_8effd08a.png';
export const ASSET_MEERA_SHEET = '/assets/aistudio/Meera_Characters_8ab63776.png';
export const ASSET_PRIYANKA_SHEET = '/assets/aistudio/Priyanka_Character_8748583b.png';
export const ASSET_SENIOR_CRUSH_SHEET = '/assets/aistudio/Senior_Crush_Character_d42b7a5a.png';
export const ASSET_AARI_SHEET = '/assets/aistudio/Aari_Character_ffbff61f.png';
export const ASSET_MEME_REFERENCE = '/assets/aistudio/image_39d11d3b.png';

export const MAX_FLOW_CLIP_SECONDS = 10;
export const MAX_EPISODE_CLIPS = 60;

export const MANDATORY_PROMPT_HEADER =
  'Clean 2D cartoon comedy animation with adult characters matching the attached reference images, no watermark.';

export const CLIP_CONTINUITY_MASTER_PROMPT = `Continue seamlessly from the attached previous clip's last frame and character reference sheets.
Clean 2D cartoon comedy with adult characters, natural movement, and accurate lip-sync for the assigned speaker(s) only (route voice tracks in your editor).
Format: up to 10 seconds per clip (fill ~8.5–9.5s with natural dialogue so no clip seconds are wasted), clean 1080p HD, no unwanted overlays.`;

export type NavSection =
  | 'studio'
  | 'comedy-engine'
  | 'custom-story'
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

export type CharacterCode = 'J' | 'RAM' | 'SIVA' | 'MEERA' | 'PRIYANKA' | 'SENIOR_CRUSH' | 'AARI';
export type CharacterCategory = 'Main' | 'Supporting';
export type CharacterSelectionMode =
  | 'all'
  | 'main'
  | 'j_friends'
  | 'siva_meera'
  | 'jk_friends'
  | 'custom'
  | 'random';

export const CHARACTER_SELECTION_MODES: Array<{
  id: CharacterSelectionMode;
  label: string;
  description: string;
}> = [
  { id: 'main', label: 'Three Engineers (John/J, Ram & Siva)', description: 'John (J), Ram & Siva engineering trio' },
  { id: 'all', label: 'All Characters', description: 'All enabled Triple Circuit characters' },
  { id: 'j_friends', label: 'John (J) + Selected Friends', description: 'Lead with John (J) plus chosen friends' },
  { id: 'siva_meera', label: 'Siva & Meera + Friends', description: 'Lead with Siva & Meera plus friends' },
  { id: 'custom', label: 'Custom Character Selection', description: 'Pick any exact cast combination' },
  { id: 'random', label: 'Random Character Combination', description: 'Fresh surprise cast with John (J)' },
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
    name: 'John (J)',
    category: 'Main',
    role: 'Lead Engineer · Expressive / Playful',
    relationship: 'John (nicknamed J) — one of the Three Engineers alongside Ram & Siva; close friend of Meera, Priyanka, Senior Friend & Aari.',
    personality: 'Intelligent, practical engineer who occasionally overthinks and gets unlucky in humorous situations; expressive and resourceful.',
    comedyStyle: 'Engineering & office life humour, overthinking everyday problems, unlucky domino effects, playful banter with Ram & Siva.',
    catchphrase: 'Wait—trust me, I got a plan!',
    sheetUrl: ASSET_J_SHEET,
    poseSheetUrl: ASSET_J_SHEET,
    defaultEnglishVoice: 'Fenrir',
    defaultTamilVoice: 'Fenrir (Tamil Conversational)',
    visualTraits:
      'Adult 2D cartoon man with messy dark brown hair, light trimmed beard and stubble, orange long-sleeve crewneck sweatshirt with small black palm tree emblem on chest, blue knee-length shorts, dark slide sandals with red stripe. Consistent 2D cartoon design and colors.',
    swatches: [
      { label: 'Sweatshirt', hex: '#F37A3A' },
      { label: 'Shorts', hex: '#4B74A8' },
      { label: 'Hair', hex: '#382C26' },
      { label: 'Skin', hex: '#D8A47F' },
    ],
  },
  {
    code: 'RAM',
    name: 'Ram',
    category: 'Supporting',
    role: 'Overconfident Food-Loving Engineer',
    relationship: 'One of the Three Engineers with John (J) & Siva (loyal, loves teasing John and debating with Siva)',
    personality: 'Overconfident, funny, food-loving engineer who frequently creates unnecessary problems in office and daily life.',
    comedyStyle: 'Food & snack obsession, overconfident bad ideas that backfire, unnecessary chaos, funny arguments with Siva & John.',
    catchphrase: 'Machan, Naan Irukken!',
    sheetUrl: ASSET_RAM_SHEET,
    poseSheetUrl: ASSET_RAM_SHEET,
    defaultEnglishVoice: 'Puck',
    defaultTamilVoice: 'Puck (Tamil Energetic)',
    visualTraits:
      'Adult 2D cartoon man with styled dark brown hair, full trimmed beard, dark rectangular glasses, dusty pink/mauve short-sleeve polo shirt, light-blue jeans, black wristwatch, light-blue bracelet, taupe sneakers with white soles. Consistent 2D cartoon design and accessories.',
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
    role: 'Stylish & Sarcastic Engineer · Meera’s Boyfriend',
    relationship: 'One of the Three Engineers with John (J) & Ram, and Meera’s boyfriend (sharp foil to Ram’s chaos)',
    personality: 'Stylish, analytical, sarcastic, witty engineer who stays calm and delivers unexpected punchlines.',
    comedyStyle: 'Unexpected sarcastic punchlines, dry engineering wit, couple banter with Meera, roasting Ram’s overconfidence.',
    catchphrase: 'Dei, konjam yosichu pannunga!',
    sheetUrl: ASSET_SIVA_SHEET,
    poseSheetUrl: ASSET_SIVA_SHEET,
    defaultEnglishVoice: 'Orus',
    defaultTamilVoice: 'Orus (Tamil Warm & Calm)',
    visualTraits:
      'Adult 2D cartoon man with curly messy dark brown-black hair, light trimmed beard and moustache, thin silver neck chain, white wired earphones, red-and-black plaid flannel button-down shirt with rolled sleeves, dark black cargo pants with side pockets, black crossbody messenger bag worn across chest, black wristwatch, and white sneakers. Consistent 2D cartoon design.',
    swatches: [
      { label: 'Plaid Shirt', hex: '#B91C1C' },
      { label: 'Cargo Pants', hex: '#232326' },
      { label: 'Hair & Bag', hex: '#1F1B1A' },
      { label: 'Sneakers', hex: '#F3F2EE' },
    ],
  },
  {
    code: 'MEERA',
    name: 'Meera',
    category: 'Supporting',
    role: 'Siva’s Girlfriend · Confident & Witty',
    relationship: 'Siva’s girlfriend; confident, intelligent, expressive, and witty friend in John & Ram’s circle.',
    personality: 'Confident, intelligent, expressive, and witty; sharp observer who keeps Siva, John, and Ram in check.',
    comedyStyle: 'Playful couple banter and teasing Siva, intelligent witty comebacks with John and Ram, expressive reactions.',
    catchphrase: 'Siva, seriously?!',
    sheetUrl: ASSET_MEERA_SHEET,
    poseSheetUrl: ASSET_MEERA_SHEET,
    defaultEnglishVoice: 'Aoede',
    defaultTamilVoice: 'Aoede (Tamil Playful)',
    visualTraits:
      'Adult 2D cartoon woman with long voluminous wavy dark brown hair, small dark bindi on forehead, dangling silver jhumka earrings, wearing a black traditional saree with small geometric white motifs and patterned silver-white border over a sleeveless white blouse, silver bangles on right wrist, and dark flat sandals. Consistent 2D cartoon design.',
    swatches: [
      { label: 'Black Saree', hex: '#252328' },
      { label: 'White Blouse', hex: '#F4F4F4' },
      { label: 'Wavy Hair', hex: '#4B2F23' },
      { label: 'Silver Trim', hex: '#D0D2D6' },
    ],
  },
  {
    code: 'PRIYANKA',
    name: 'Priyanka',
    category: 'Supporting',
    role: 'Playful & Mischievous Friend (Not Senior Crush)',
    relationship: 'John, Siva & Meera’s adult friend (strictly separate from Senior Crush)',
    personality: 'Playful, mischievous, cheerful, clever, and frequently exposes her friends’ secrets.',
    comedyStyle: 'Exposing friends’ hilarious secrets at the worst moment, mischievous teasing with John, playful roasting of Ram & Siva.',
    catchphrase: 'Oh really, J? Are you sure?',
    sheetUrl: ASSET_PRIYANKA_SHEET,
    poseSheetUrl: ASSET_PRIYANKA_SHEET,
    defaultEnglishVoice: 'Kore',
    defaultTamilVoice: 'Kore (Tamil Cheerful)',
    visualTraits:
      'Adult 2D cartoon woman with long wavy dark brown hair partially tied back, pastel floral-print midi dress with puff sleeves and waist tie, white over-ear headphones around neck, dark charcoal backpack, gold jewellery, white sneakers. Separate character.',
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
    role: 'Confident & Intelligent Senior Friend (Not Priyanka)',
    relationship: 'John’s adult college senior & friend (independent story role)',
    personality: 'Confident, intelligent, expressive, and witty; graceful and sharp.',
    comedyStyle: 'John getting hilariously nervous around her, awkward impress attempts, Ram & Siva teasing John, effortless witty replies.',
    catchphrase: 'Why are you acting so nervous, J?',
    sheetUrl: ASSET_SENIOR_CRUSH_SHEET,
    poseSheetUrl: ASSET_SENIOR_CRUSH_SHEET,
    defaultEnglishVoice: 'Zephyr',
    defaultTamilVoice: 'Zephyr (Tamil Elegant)',
    visualTraits:
      'Adult 2D cartoon woman with long wavy black hair half-up, maroon/burgundy traditional long gown with gold embroidered cuffs and geometric gold border hem, gold necklace, gold jhumka earrings, maroon flats. Separate character.',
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
  const pool = enabledCodes.filter((c) => c !== 'JK');
  const activePool = pool.length > 0 ? pool : ['J', 'RAM', 'SIVA'];
  const supportPool = activePool.filter((c) => c !== 'J');
  const coreDefaults = ['J', 'RAM', 'SIVA'].filter((c) => activePool.includes(c));
  const fallbackCore = coreDefaults.length > 0 ? coreDefaults : activePool.slice(0, 3);

  if (mode === 'main') return fallbackCore;
  if (mode === 'all') return Array.from(new Set(['J', ...supportPool].filter((c) => activePool.includes(c))));
  if (mode === 'j_friends') {
    const friends = customCodes.filter((c) => c !== 'J' && c !== 'JK' && activePool.includes(c));
    return ['J', ...(friends.length > 0 ? friends : supportPool.slice(0, 2))];
  }
  if (mode === 'siva_meera' || mode === 'jk_friends') {
    const couple = ['SIVA', 'MEERA'].filter((c) => activePool.includes(c));
    const friends = customCodes.filter(
      (c) => c !== 'SIVA' && c !== 'MEERA' && c !== 'JK' && activePool.includes(c),
    );
    return Array.from(new Set([...couple, ...(friends.length > 0 ? friends : ['J'].filter((c) => activePool.includes(c)))]));
  }
  if (mode === 'random') {
    const shuffled = [...supportPool].sort(() => Math.random() - 0.5);
    const pickCount = Math.min(shuffled.length, 1 + Math.floor(Math.random() * 3));
    return ['J', ...shuffled.slice(0, pickCount)];
  }
  const picked = customCodes.filter((c) => c !== 'JK' && activePool.includes(c));
  return picked.length > 0 ? picked : fallbackCore;
}

export const STORY_CATEGORIES: StoryCategory[] = [
  'General Comedy',
  'Educational',
  'Bible Stories',
  'Other',
];

export interface TripleCircuitContentTypeOption {
  id: string;
  label: string;
  group: 'core' | 'additional';
  subtopics: string[];
}

export const TRIPLE_CIRCUIT_CONTENT_TYPES: TripleCircuitContentTypeOption[] = [
  {
    id: 'IT Employee Comedy',
    label: 'IT Employee Comedy',
    group: 'core',
    subtopics: [
      'Software development',
      'Developer vs tester',
      'Production bugs',
      'Office meetings',
      'Work from home',
      'Managers and deadlines',
      'Salary and promotions',
      'Artificial intelligence & tech',
    ],
  },
  {
    id: 'Friendship Comedy',
    label: 'Friendship Comedy',
    group: 'core',
    subtopics: [
      "Three friends' daily life",
      'Roommate problems',
      'Food and restaurant comedy',
      'Money and UPI payments',
      'Funny misunderstandings',
      'Shopping and entertainment',
    ],
  },
  {
    id: 'Love and Relationship Comedy',
    label: 'Love & Relationship Comedy',
    group: 'core',
    subtopics: [
      'Crush conversations',
      'First dates',
      'Friendship vs love',
      'Awkward situations',
      'Romantic misunderstandings',
      'Expectations vs reality',
    ],
  },
  {
    id: 'Job Hunting Comedy',
    label: 'Job Hunting Comedy',
    group: 'core',
    subtopics: [
      'HR calls',
      'Technical interviews',
      'Salary negotiations',
      'Notice periods',
      'Job applications',
      'Interview preparation',
    ],
  },
  {
    id: 'College and School Memories',
    label: 'College & Campus Memories',
    group: 'core',
    subtopics: [
      'Engineering college life',
      'Semester examinations',
      'Attendance problems',
      'Campus placements',
      'College friendships',
      'Senior crush stories',
    ],
  },
  {
    id: 'Travel Comedy',
    label: 'Travel Comedy',
    group: 'core',
    subtopics: [
      'Friends planning trips',
      'Budget travel',
      'Missed trains and buses',
      'Hotel experiences',
      'Tourist destinations',
      'Travel misunderstandings',
    ],
  },
  { id: 'Family Comedy', label: 'Family Comedy', group: 'additional', subtopics: ['Parents & relatives', 'Home expectations'] },
  { id: 'Technology Comedy', label: 'Technology Comedy', group: 'additional', subtopics: ['Gadgets & AI fails', 'Tech shortcuts'] },
  { id: 'Situational Comedy', label: 'Situational Comedy', group: 'additional', subtopics: ['Everyday chaos', 'Murphy’s law'] },
  { id: 'Festival Comedy', label: 'Festival Comedy', group: 'additional', subtopics: ['Pongal & Diwali chaos', 'Shopping rush'] },
  { id: 'Social Media Comedy', label: 'Social Media Comedy', group: 'additional', subtopics: ['Reels & trends', 'Status drama'] },
  { id: 'Trending Topic Parody', label: 'Trending Topic Parody', group: 'additional', subtopics: ['Viral parody', 'Clean satire'] },
  { id: 'Emotional Friendship Stories', label: 'Emotional Friendship', group: 'additional', subtopics: ['Loyal bros', 'Heartfelt comedy'] },
  { id: 'Educational Comedy', label: 'Educational Comedy', group: 'additional', subtopics: ['Fun facts', 'Myth-busting'] },
  { id: 'Motivational Stories', label: 'Motivational Stories', group: 'additional', subtopics: ['Comeback grit', 'Laugh & inspire'] },
  { id: 'Custom Story', label: 'Custom User Story', group: 'additional', subtopics: ['Your exact premise'] },
];

export const ALL_IN_ONE_TRAVEL_STYLE =
  'All-in-One Travel Blend (Adventure + Vlog + Documentary + Real Facts + Comedy)';

export const COMEDY_STYLES = [
  'Chennai Conversational Comedy',
  'Situational Misunderstanding & Wordplay',
  'Relatable Everyday Banter',
  'Unexpected Twist Punchline',
  'Cinema-Style Parody & Exaggeration',
  'Dry Wit & Deadpan',
  'Slapstick Cartoon Reactions',
  'Village-Flavoured Comedy',
  'Wholesome Family Humor',
  'Warm Story with Light Humor',
  ALL_IN_ONE_TRAVEL_STYLE,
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

export const DURATION_OPTIONS = [120, 180, 240, 270, 300, 60, 40, 30];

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

// ---------- Triple Circuit Multi-Panel Funny Meme Generator ----------

export type MemeCharacterCode =
  | 'J'
  | 'RAM'
  | 'SIVA'
  | 'PRIYANKA'
  | 'SENIOR_CRUSH'
  | 'AARI';

export interface MemeCastOption {
  code: MemeCharacterCode;
  name: string;
  shortName: string;
  bubbleColorName: string;
  bubbleHex: string;
  sheetUrl: string;
  visualSpec: string;
}

export const MEME_CAST_OPTIONS: MemeCastOption[] = [
  {
    code: 'J',
    name: 'John (J)',
    shortName: 'John',
    bubbleColorName: 'navy',
    bubbleHex: '#1E3A5F',
    sheetUrl: ASSET_J_SHEET,
    visualSpec:
      'John / J (adult male cartoon engineer): Messy dark brown hair, light trimmed beard/stubble, orange long-sleeve crewneck sweatshirt with a small black palm tree emblem on chest, blue knee-length shorts, and dark slide sandals with a red stripe.',
  },
  {
    code: 'RAM',
    name: 'Ram',
    shortName: 'Ram',
    bubbleColorName: 'plum',
    bubbleHex: '#6D2C6E',
    sheetUrl: ASSET_RAM_SHEET,
    visualSpec:
      'Ram (adult male cartoon engineer): Styled dark brown hair, full trimmed beard, dark rectangular glasses, dusty pink/mauve short-sleeve polo shirt, light-blue jeans, black wristwatch, light-blue bracelet, and taupe sneakers with white soles.',
  },
  {
    code: 'SIVA',
    name: 'Siva',
    shortName: 'Siva',
    bubbleColorName: 'crimson',
    bubbleHex: '#8B1E24',
    sheetUrl: ASSET_SIVA_SHEET,
    visualSpec:
      'Siva (adult male cartoon engineer): Curly messy dark brown-black hair, light trimmed beard and moustache, thin silver chain, white wired earphones, red-and-black plaid flannel shirt with rolled sleeves, black cargo pants, black crossbody messenger bag, black wristwatch, and white sneakers.',
  },
  {
    code: 'PRIYANKA',
    name: 'Priyanka',
    shortName: 'Priyanka',
    bubbleColorName: 'rose',
    bubbleHex: '#9B2C68',
    sheetUrl: ASSET_PRIYANKA_SHEET,
    visualSpec:
      'Priyanka (adult female cartoon character): Long wavy dark brown hair partially tied back, pastel floral-print midi dress with puff sleeves and waist tie, white over-ear headphones around her neck, dark charcoal backpack, gold jewellery, and white sneakers.',
  },
  {
    code: 'SENIOR_CRUSH',
    name: 'Senior Crush (Akka)',
    shortName: 'Senior Crush (Akka)',
    bubbleColorName: 'burgundy',
    bubbleHex: '#6B1D2C',
    sheetUrl: ASSET_SENIOR_CRUSH_SHEET,
    visualSpec:
      'Senior Crush / Akka (adult female cartoon senior): Long wavy black hair half-up, maroon/burgundy traditional long gown with gold embroidered cuffs and geometric gold border hem, gold necklace, gold jhumka earrings, and maroon flats with gold detail.',
  },
  {
    code: 'AARI',
    name: 'Aari',
    shortName: 'Aari',
    bubbleColorName: 'teal',
    bubbleHex: '#1E4E5F',
    sheetUrl: ASSET_AARI_SHEET,
    visualSpec:
      'Aari (adult male cartoon character): Thick voluminous black hair with faded sides and full trimmed beard, color-block long-sleeve shirt (sky-blue upper chest, white horizontal stripe, black lower torso and sleeves), light-blue slim jeans, and white sneakers.',
  },
];

export type MemePose = 'front' | 'left' | 'right' | 'walking' | 'talking' | 'running';
export type MemeExpression = 'normal' | 'smile' | 'laughing' | 'angry' | 'cry' | 'sad' | 'abnormal';
export type MemePastelBg = 'white' | 'mint' | 'cream' | 'sky' | 'blush' | 'lavender' | 'sunbeam';
export type MemeStoryLength = 'auto' | 'short' | 'medium' | 'long';
export type MemeDialogueLanguage = 'English' | 'Tamil';
export type MemeLayoutType =
  | 'auto'
  | 'grid_2x2_square'
  | 'vertical_3_4x5'
  | 'vertical_4_4x5'
  | 'grid_6_square';
export type MemeBubbleStyle = 'speech' | 'shout' | 'whisper';
export type MemeSpeaker = MemeCharacterCode | 'GROUP' | 'BOTH' | 'NONE';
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
  characters?: MemeCharacterSlot[];
  // Legacy fields retained as optional so older saved comics still deserialize gracefully (JK stripped on load)
  jPresent?: boolean;
  jPose?: MemePose;
  jExpression?: MemeExpression;
  jkPresent?: boolean;
  jkPose?: MemePose;
  jkExpression?: MemeExpression;
  speaker: MemeSpeaker;
  dialogue: string;
  bubbleStyle: MemeBubbleStyle;
  bubblePosition?: string;
  bubbles?: MemeBubble[];
  sfxMarks: string[];
  comicEffects?: string[];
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

export const MEME_LAYOUT_OPTIONS: Array<{
  id: MemeLayoutType;
  label: string;
  shortLabel: string;
  aspectRatio: '1:1' | '4:5';
  resolution: string;
  panelCount: number;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Auto (Default 4-Panel 2×2)',
    shortLabel: 'Auto',
    aspectRatio: '1:1',
    resolution: '1080×1080',
    panelCount: 4,
    description: 'Picks 4-panel 2×2 grid by default; uses 3-panel 4:5 or 6-panel 1:1 only when the story needs it.',
  },
  {
    id: 'grid_2x2_square',
    label: '4-Panel Grid (1:1 · 1080×1080)',
    shortLabel: '4-Panel 1:1',
    aspectRatio: '1:1',
    resolution: '1080×1080',
    panelCount: 4,
    description: 'Four equal panels in a clean 2×2 grid on pure white.',
  },
  {
    id: 'vertical_3_4x5',
    label: '3-Panel Vertical (4:5 · 1080×1350)',
    shortLabel: '3-Panel 4:5',
    aspectRatio: '4:5',
    resolution: '1080×1350',
    panelCount: 3,
    description: 'Three stacked panels ideal for quick visual gags.',
  },
  {
    id: 'vertical_4_4x5',
    label: '4-Panel Vertical (4:5 · 1080×1350)',
    shortLabel: '4-Panel 4:5',
    aspectRatio: '4:5',
    resolution: '1080×1350',
    panelCount: 4,
    description: 'Four tall vertical panels for mobile feed clarity.',
  },
  {
    id: 'grid_6_square',
    label: '6-Panel Grid (1:1 · 1080×1080)',
    shortLabel: '6-Panel 1:1',
    aspectRatio: '1:1',
    resolution: '1080×1080',
    panelCount: 6,
    description: 'Six equal panels (2×3) only for multi-beat stories.',
  },
];

export const MEME_CATEGORIES = [
  'Random Comedy (Surprise Me)',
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

