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

export interface ServerCharacterProfile {
  code: CharacterCode | string;
  name: string;
  category: CharacterCategory;
  role: string;
  relationship: string;
  personality: string;
  comedyStyle: string;
  catchphrase: string;
  visualTraits: string;
  englishVoice: string;
  tamilVoice: string;
  referenceImageUrl?: string;
  poseSheetUrl?: string;
  enabled?: boolean;
}

export const PERMANENT_CHARACTERS: ServerCharacterProfile[] = [
  {
    code: 'J',
    name: 'John (J)',
    category: 'Main',
    role: 'Main Protagonist · Engineer (Three Engineers Trio)',
    relationship: 'John (J) — one of the Three Engineers alongside Ram & Siva; close friend of Meera, Priyanka, Senior Friend & Aari.',
    personality: 'Intelligent, practical engineer who occasionally overthinks and gets unlucky in humorous situations; expressive and resourceful.',
    comedyStyle: 'Engineering & office life humour, overthinking everyday problems, unlucky domino effects, playful banter with Ram & Siva.',
    catchphrase: 'Wait—trust me, I got a plan!',
    visualTraits:
      'John / J (adult male cartoon character): Messy dark brown hair, light trimmed beard and stubble, expressive warm smile, wearing an orange long-sleeve crewneck sweatshirt with a small black palm tree emblem centered on the chest, blue knee-length shorts, and dark slide sandals with a subtle red stripe. Consistent 2D cartoon design and outfit colors.',
    englishVoice: 'Fenrir',
    tamilVoice: 'Fenrir (Tamil Conversational)',
    referenceImageUrl: '/assets/aistudio/J__2__1e188ffb.png',
    enabled: true,
  },
  {
    code: 'RAM',
    name: 'Ram',
    category: 'Supporting',
    role: 'Supporting · Overconfident Food-Loving Engineer',
    relationship: 'One of the Three Engineers with John (J) & Siva. Loyal friend, loves teasing John, and gets into funny debates with Siva.',
    personality: 'Overconfident, funny, food-loving engineer who frequently creates unnecessary problems in office and daily life.',
    comedyStyle: 'Food & snack obsession, overconfidence backfires, unnecessary trouble-making, funny arguments with Siva & John.',
    catchphrase: 'Machan, Naan Irukken!',
    visualTraits:
      'Ram (adult male cartoon character): Styled dark brown hair, full trimmed beard, dark rectangular glasses, wearing a dusty pink/mauve short-sleeve polo shirt, light-blue jeans, black wristwatch on left wrist, light-blue bracelet on right wrist, and taupe/grey sneakers with white soles. Consistent 2D cartoon design and accessories.',
    englishVoice: 'Puck',
    tamilVoice: 'Puck (Tamil Energetic)',
    referenceImageUrl: '/assets/aistudio/Ram_character_3c9fd0a3.png',
    enabled: true,
  },
  {
    code: 'SIVA',
    name: 'Siva',
    category: 'Supporting',
    role: 'Supporting · Stylish Sarcastic Engineer & Meera’s Boyfriend',
    relationship: 'One of the Three Engineers with John (J) & Ram, and Meera’s boyfriend. Balances Ram’s chaos with sharp engineering wit and warm couple banter with Meera.',
    personality: 'Stylish, analytical, sarcastic, witty engineer who delivers unexpected punchlines.',
    comedyStyle: 'Unexpected sarcastic punchlines, dry engineering wit, sweet & funny couple banter with Meera, friendly roasts with Ram & John.',
    catchphrase: 'Dei, konjam yosichu pannunga!',
    visualTraits:
      'Siva (adult male cartoon character): Curly messy dark brown-black hair, light trimmed beard and moustache, thin silver neck chain, white wired earphones, red-and-black plaid flannel button-down shirt with sleeves rolled to forearms, dark black cargo pants with side pockets, black crossbody messenger bag worn diagonally across chest, black wristwatch, and white sneakers. Consistent 2D cartoon design.',
    englishVoice: 'Orus',
    tamilVoice: 'Orus (Tamil Warm & Calm)',
    referenceImageUrl: '/assets/aistudio/Siva_Characters_8effd08a.png',
    enabled: true,
  },
  {
    code: 'MEERA',
    name: 'Meera',
    category: 'Supporting',
    role: 'Supporting · Confident & Witty (Siva’s Girlfriend)',
    relationship: 'Siva’s girlfriend; confident, intelligent, expressive, and witty friend in John & Ram’s group.',
    personality: 'Confident, intelligent, expressive, and witty; affectionate toward Siva and sharp in banter.',
    comedyStyle: 'Playful couple banter and teasing Siva, intelligent witty comebacks with John and Ram, expressive emotional reactions.',
    catchphrase: 'Siva, seriously?!',
    visualTraits:
      'Meera (adult female cartoon character): Long voluminous wavy dark brown hair, small dark bindi on forehead, dangling silver jhumka earrings, wearing a black traditional saree with small geometric white motifs and patterned silver-white border over a sleeveless white blouse, silver bangles on right wrist, and dark flat sandals. Consistent 2D cartoon design.',
    englishVoice: 'Aoede',
    tamilVoice: 'Aoede (Tamil Playful)',
    referenceImageUrl: '/assets/aistudio/Meera_Characters_8ab63776.png',
    enabled: true,
  },
  {
    code: 'PRIYANKA',
    name: 'Priyanka',
    category: 'Supporting',
    role: 'Supporting · Playful & Mischievous Friend (Distinct from Senior Friend)',
    relationship: 'John, Siva & Meera’s adult friend. STRICTLY SEPARATE character from Senior Crush.',
    personality: 'Playful, mischievous, intelligent, cheerful, and frequently exposes her friends’ secrets.',
    comedyStyle: 'Exposing friends’ hilarious secrets at the worst moment, mischievous teasing with John, playful roasting of Ram and Siva.',
    catchphrase: 'Oh really, J? Are you sure?',
    visualTraits:
      'Priyanka (adult female cartoon character): Long wavy dark brown hair partially tied back, wearing a pastel floral-print midi dress with puff sleeves and waist tie, white over-ear headphones resting around her neck, dark charcoal backpack, gold earrings/necklace/bangle, and white sneakers. Consistent 2D cartoon design.',
    englishVoice: 'Kore',
    tamilVoice: 'Kore (Tamil Cheerful)',
    referenceImageUrl: '/assets/aistudio/Priyanka_Character_8748583b.png',
    enabled: true,
  },
  {
    code: 'SENIOR_CRUSH',
    name: 'Senior Crush',
    category: 'Supporting',
    role: 'Supporting · Confident & Witty Senior Friend (Distinct from Priyanka)',
    relationship: 'John’s adult college senior and friend. Give her independent, smart story roles.',
    personality: 'Confident, intelligent, expressive, witty, graceful, and kind.',
    comedyStyle: 'John getting hilariously nervous around her, awkward attempts to impress her, Ram & Siva teasing John, graceful witty replies.',
    catchphrase: 'Why are you acting so nervous, J?',
    visualTraits:
      'Senior Friend (adult female cartoon character): Elegant young woman with long wavy black hair half-up, wearing a maroon/burgundy traditional long gown with gold embroidered cuffs and geometric gold border hem, gold necklace, gold jhumka earrings, and maroon flats with gold detail. Consistent 2D cartoon design.',
    englishVoice: 'Zephyr',
    tamilVoice: 'Zephyr (Tamil Elegant)',
    referenceImageUrl: '/assets/aistudio/Senior_Crush_Character_d42b7a5a.png',
    enabled: true,
  },
  {
    code: 'AARI',
    name: 'Aari',
    category: 'Supporting',
    role: 'Supporting · Cool & Sarcastic Close Friend',
    relationship: 'J’s adult close friend. Brings deadpan reality checks and loyal support to the gang.',
    personality: 'Cool, confident, bold, straightforward, stylish, loyal, serious-looking yet secretly funny and sarcastic.',
    comedyStyle: 'Deadpan sarcastic comments, honest reactions, funny contrast with Ram’s overconfidence.',
    catchphrase: 'Dei, Seriyaa Iruda!',
    visualTraits:
      'Aari (adult male cartoon character): Thick voluminous black hair with faded sides and full trimmed beard, wearing a color-block long-sleeve shirt (sky-blue upper chest, white horizontal stripe, black lower torso and sleeves), light-blue slim jeans, and white sneakers. Consistent 2D cartoon design.',
    englishVoice: 'Charon',
    tamilVoice: 'Charon (Tamil Deadpan)',
    referenceImageUrl: '/assets/aistudio/Aari_Character_ffbff61f.png',
    enabled: true,
  },
];

const BY_CODE = new Map<string, ServerCharacterProfile>(
  PERMANENT_CHARACTERS.map((c) => [c.code.toUpperCase(), c]),
);

export function normalizeCharCode(raw: string): string {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/\s+/g, '_');
  if (cleaned === 'J_(BOY)' || cleaned === 'JOHN' || cleaned === 'JOHN_(J)') return 'J';
  if (cleaned === 'JK_(GIRL)') return 'JK';
  if (cleaned === 'SENIOR' || cleaned === 'CRUSH' || cleaned === 'SENIORCRUSH') return 'SENIOR_CRUSH';
  return cleaned;
}

export function getCanonicalCharacter(codeOrName: string): ServerCharacterProfile | undefined {
  const norm = normalizeCharCode(codeOrName);
  return (
    BY_CODE.get(norm) ||
    PERMANENT_CHARACTERS.find((c) => c.name.toUpperCase() === norm.replace(/_/g, ' '))
  );
}

/**
 * Resolves the exact list of characters allowed in a story/Short/script/scene.
 * Enforces:
 * - J & JK remain main protagonists (never silently swapped out unless user explicitly picks custom without them).
 * - Never injects unselected characters into a prompt.
 * - Supports custom user overrides (edited traits, catchphrase, voices) passed from the client.
 */
export function resolveCastProfiles(params: {
  selectedCodes?: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  language?: 'English' | 'Tamil';
  voiceJ?: string;
  voiceJK?: string;
}): ServerCharacterProfile[] {
  const rawCodes =
    Array.isArray(params.selectedCodes) && params.selectedCodes.length > 0
      ? params.selectedCodes.filter((c) => normalizeCharCode(c) !== 'JK')
      : ['J', 'RAM', 'SIVA'];

  const overrideMap = new Map<string, Partial<ServerCharacterProfile>>();
  if (Array.isArray(params.characterProfiles)) {
    for (const p of params.characterProfiles) {
      if (p?.code) overrideMap.set(normalizeCharCode(p.code), p);
    }
  }

  const seen = new Set<string>();
  const resolved: ServerCharacterProfile[] = [];

  for (const raw of rawCodes) {
    const code = normalizeCharCode(raw);
    if (!code || code === 'JK' || seen.has(code)) continue;
    seen.add(code);

    const base = getCanonicalCharacter(code);
    const over = overrideMap.get(code);
    if (!base && !over) continue;

    const merged: ServerCharacterProfile = {
      code: base?.code || code,
      name: (over?.name || base?.name || code).trim(),
      category: base?.category || (over?.category === 'Main' ? 'Main' : 'Supporting'),
      role: (over?.role || base?.role || 'Supporting Character').trim(),
      relationship: (over?.relationship || base?.relationship || '').trim(),
      personality: (over?.personality || base?.personality || '').trim(),
      comedyStyle: (over?.comedyStyle || base?.comedyStyle || '').trim(),
      catchphrase: (over?.catchphrase || base?.catchphrase || '').trim(),
      visualTraits: (over?.visualTraits || base?.visualTraits || '').trim(),
      englishVoice:
        code === 'J' && params.voiceJ && params.language !== 'Tamil'
          ? params.voiceJ
          : code === 'MEERA' && params.voiceJK && params.language !== 'Tamil'
            ? params.voiceJK
            : (over?.englishVoice || base?.englishVoice || 'Fenrir').trim(),
      tamilVoice:
        code === 'J' && params.voiceJ && params.language === 'Tamil'
          ? params.voiceJ
          : code === 'MEERA' && params.voiceJK && params.language === 'Tamil'
            ? params.voiceJK
            : (over?.tamilVoice || base?.tamilVoice || 'Fenrir (Tamil Conversational)').trim(),
      referenceImageUrl: over?.referenceImageUrl || base?.referenceImageUrl,
      poseSheetUrl: over?.poseSheetUrl || base?.poseSheetUrl,
      enabled: over?.enabled ?? base?.enabled ?? true,
    };
    resolved.push(merged);
  }

  if (resolved.length === 0) {
    return PERMANENT_CHARACTERS.filter((c) => c.code === 'J' || c.code === 'RAM' || c.code === 'SIVA');
  }
  return resolved;
}

export function formatVoiceForLanguage(
  profile: ServerCharacterProfile,
  language: 'English' | 'Tamil',
): string {
  return language === 'Tamil' ? profile.tamilVoice : profile.englishVoice;
}

export function buildCharacterPromptBlock(
  cast: ServerCharacterProfile[],
  language: 'English' | 'Tamil',
  options?: { includeVisuals?: boolean; includeCatchphrases?: boolean },
): string {
  const includeVisuals = options?.includeVisuals ?? true;
  const includeCatchphrases = options?.includeCatchphrases ?? true;

  const lines = cast.map((c) => {
    const voice = formatVoiceForLanguage(c, language);
    const parts = [
      `${c.name} [${c.category} — ${c.role}]`,
      `Voice: ${voice}`,
      c.relationship ? `Relationship: ${c.relationship}` : '',
      c.personality ? `Personality: ${c.personality}` : '',
      c.comedyStyle ? `Comedy role: ${c.comedyStyle}` : '',
      includeCatchphrases && c.catchphrase ? `Catchphrase (use sparingly when natural): "${c.catchphrase}"` : '',
      includeVisuals && c.visualTraits ? `LOCKED LOOK: ${c.visualTraits}` : '',
    ].filter(Boolean);
    return `- ${parts.join(' | ')}`;
  });

  const hasPriyanka = cast.some((c) => normalizeCharCode(c.code) === 'PRIYANKA');
  const hasSeniorCrush = cast.some((c) => normalizeCharCode(c.code) === 'SENIOR_CRUSH');
  const hasSiva = cast.some((c) => normalizeCharCode(c.code) === 'SIVA');
  const hasMeera = cast.some((c) => normalizeCharCode(c.code) === 'MEERA');
  const notes: string[] = [];

  notes.push(
    `STRICT CAST LOCK: ONLY these ${cast.length} character(s) may appear or speak: ${cast.map((c) => c.name).join(', ')}. Do NOT introduce any unselected character.`,
  );
  if (hasSiva && hasMeera) {
    notes.push(
      'COUPLE RELATIONSHIP: Siva and Meera are boyfriend and girlfriend — keep their chemistry warm, witty, and playfully expressive.',
    );
  }
  if (hasPriyanka && hasSeniorCrush) {
    notes.push(
      'CRITICAL SEPARATION: Priyanka (floral dress + white headphones + backpack) and Senior Crush (maroon traditional gown + gold embroidery) are TWO completely separate characters. Never confuse, merge, or swap them.',
    );
  } else if (hasSeniorCrush) {
    notes.push(
      'SENIOR FRIEND RULE: Keep her independent, smart, and playful — do NOT force awkward romance into every beat.',
    );
  }

  return [...lines, ...notes.map((n) => `NOTE: ${n}`)].join('\n');
}

export function buildVoicesSummary(
  cast: ServerCharacterProfile[],
  language: 'English' | 'Tamil',
): string {
  return cast.map((c) => `${c.name}: ${formatVoiceForLanguage(c, language)}`).join(' | ');
}

export function getUnselectedNames(cast: ServerCharacterProfile[]): string[] {
  const selectedCodes = new Set(cast.map((c) => normalizeCharCode(c.code)));
  return PERMANENT_CHARACTERS.filter((c) => !selectedCodes.has(normalizeCharCode(c.code))).map(
    (c) => c.name,
  );
}
