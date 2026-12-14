export type CharacterCode = 'J' | 'JK' | 'RAM' | 'SIVA' | 'PRIYANKA' | 'SENIOR_CRUSH' | 'AARI';
export type CharacterCategory = 'Main' | 'Supporting';
export type CharacterSelectionMode =
  | 'all'
  | 'main'
  | 'j_friends'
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
    name: 'J',
    category: 'Main',
    role: 'Main Protagonist · Expressive / Playful',
    relationship: 'Main male character; JK’s best friend; Ram, Siva, Priyanka & Aari’s friend; has a secret crush on Senior Crush.',
    personality: 'Funny, friendly, adventurous, expressive, energetic, sometimes overconfident or impulsive.',
    comedyStyle: 'Playful banter, impulsive plans, dramatic reactions, funny nervousness around Senior Crush.',
    catchphrase: 'Wait—trust me, I got a plan!',
    visualTraits:
      'J (Boy): Young man with messy dark brown hair, light trimmed beard and stubble, expressive warm smile, wearing an orange long-sleeve crewneck sweatshirt with a small black palm tree emblem centered on the chest, blue knee-length shorts, and dark slide sandals with a subtle red stripe. Preserve exact original face, hairstyle, clothing colors, and proportions from the uploaded J model sheet.',
    englishVoice: 'Fenrir',
    tamilVoice: 'Fenrir (Tamil Conversational)',
    referenceImageUrl: '/assets/aistudio/J__2__1e188ffb.png',
    enabled: true,
  },
  {
    code: 'JK',
    name: 'JK',
    category: 'Main',
    role: 'Main Protagonist · J’s Best Friend',
    relationship: 'Main female character and J’s lifelong best friend (NOT a romantic couple). Frequently teases J and knows his secret crush.',
    personality: 'Cute, energetic, sharp, witty, mischievous, loyal, frequently teases J.',
    comedyStyle: 'Quick-witted roasting, teasing J (especially exposing his secret crush), playful arguments with Ram, clever reality checks.',
    catchphrase: 'Seriously, J? Again?!',
    visualTraits:
      'JK (Girl): Young woman with long wavy dark brown hair, dark sunglasses resting on top of her head, expressive smile, wearing an open peach/coral zip-up hoodie over a black t-shirt, black biker shorts, and pastel mint-green Crocs clogs. Preserve exact original face, hairstyle, clothing colors, and proportions from the uploaded JK model sheet.',
    englishVoice: 'Aoede',
    tamilVoice: 'Aoede (Tamil Playful)',
    referenceImageUrl: '/assets/aistudio/JK__2__49b9e01b.png',
    enabled: true,
  },
  {
    code: 'RAM',
    name: 'Ram',
    category: 'Supporting',
    role: 'Supporting · Trouble-Maker Friend',
    relationship: 'J’s friend. Loyal to his friends, loves teasing J, and gets into funny arguments with JK.',
    personality: 'Funny, energetic, playful, mischievous, overconfident, creates unexpected problems, loyal.',
    comedyStyle: 'Trouble-maker energy, silly mistakes, overconfidence comedy, funny arguments with JK.',
    catchphrase: 'Machan, Naan Irukken!',
    visualTraits:
      'Ram (Boy): Young man with styled dark brown hair, full trimmed beard, dark rectangular glasses, wearing a dusty pink/mauve short-sleeve polo shirt, light-blue jeans, black wristwatch on left wrist, light-blue bracelet on right wrist, and taupe/grey sneakers with white soles. Preserve exact original face, glasses, hair, beard, pink polo shirt, jeans, and accessories from the uploaded Ram model sheet.',
    englishVoice: 'Puck',
    tamilVoice: 'Puck (Tamil Energetic)',
    referenceImageUrl: '/assets/aistudio/Ram_character_3c9fd0a3.png',
    enabled: true,
  },
  {
    code: 'SIVA',
    name: 'Siva',
    category: 'Supporting',
    role: 'Supporting · Calm & Sarcastic Friend',
    relationship: 'J’s friend. Balances Ram’s chaos with sensible advice and friendly arguments.',
    personality: 'Calm, friendly, smart, helpful, sensible (though occasionally makes silly decisions), enjoys sarcastic humour.',
    comedyStyle: 'Calm reactions to crazy situations, smart jokes, funny misunderstandings, friendly arguments with Ram.',
    catchphrase: 'Dei, konjam yosichu pannunga!',
    visualTraits:
      'Siva (Boy): Young man with wavy dark brown hair and light trimmed beard, wearing a grey pullover hoodie with white drawstrings and small white geometric chest logo, light-grey relaxed trousers, and grey-and-white sneakers. Preserve exact original face, wavy hair, beard, grey hoodie, light-grey trousers, and sneakers from the uploaded Siva model sheet.',
    englishVoice: 'Orus',
    tamilVoice: 'Orus (Tamil Warm & Calm)',
    referenceImageUrl: '/assets/aistudio/Siva_Character_aa956643.png',
    enabled: true,
  },
  {
    code: 'PRIYANKA',
    name: 'Priyanka',
    category: 'Supporting',
    role: 'Supporting · Clever Friend (Distinct from Senior Crush)',
    relationship: 'J & JK’s friend. STRICTLY SEPARATE character from Senior Crush — never confuse or merge them.',
    personality: 'Sweet, intelligent, confident, caring, elegant, friendly, slightly mischievous.',
    comedyStyle: 'Clever comebacks, friendly teasing with J, funny conversations with JK, playful reactions to Ram and Siva.',
    catchphrase: 'Oh really, J? Are you sure?',
    visualTraits:
      'Priyanka (Girl — separate character from Senior Crush): Young woman with long wavy dark brown hair partially tied back, wearing a pastel floral-print midi dress with puff sleeves and waist tie, white over-ear headphones resting around her neck, dark charcoal backpack, gold earrings/necklace/bangle, and white sneakers. Preserve exact original face, floral dress, headphones, backpack, jewellery, and white sneakers from the uploaded Priyanka model sheet.',
    englishVoice: 'Kore',
    tamilVoice: 'Kore (Tamil Cheerful)',
    referenceImageUrl: '/assets/aistudio/Priyanka_Character_8748583b.png',
    enabled: true,
  },
  {
    code: 'SENIOR_CRUSH',
    name: 'Senior Crush',
    category: 'Supporting',
    role: 'Supporting · J’s Senior & Secret Crush (Distinct from Priyanka)',
    relationship: 'J’s senior and secret crush. JK knows the secret; J tries to impress her. Do NOT force romance into every episode — give her independent, smart story roles.',
    personality: 'Elegant, mature, intelligent, confident, kind, friendly, slightly playful.',
    comedyStyle: 'J getting hilariously nervous around her, awkward attempts to impress her, JK exposing J’s secret crush, Ram & Siva teasing J, graceful playful reactions.',
    catchphrase: 'Why are you acting so nervous, J?',
    visualTraits:
      'Senior Crush (Girl — separate character from Priyanka): Elegant young woman with long wavy black hair half-up, wearing a maroon/burgundy traditional long gown with gold embroidered cuffs and geometric gold border hem, gold necklace, gold jhumka earrings, and maroon flats with gold detail. Preserve exact original face, hairstyle, maroon traditional gown, gold embroidery, and jewellery from the uploaded Senior Crush model sheet.',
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
    relationship: 'J’s close friend. Brings deadpan reality checks and loyal support to the gang.',
    personality: 'Cool, confident, bold, straightforward, stylish, loyal, serious-looking yet secretly funny and sarcastic.',
    comedyStyle: 'Deadpan sarcastic comments, honest savage reactions, funny contrast with Ram’s overconfidence, reacting to J’s nervousness around Senior Crush.',
    catchphrase: 'Dei, Seriyaa Iruda!',
    visualTraits:
      'Aari (Boy): Stylish young man with thick voluminous black hair with faded sides and full trimmed beard, wearing a color-block long-sleeve shirt (sky-blue upper chest, white horizontal stripe, black lower torso and sleeves), light-blue slim jeans, and white sneakers. Preserve exact original face, hairstyle, full beard, blue-white-black shirt, jeans, and white sneakers from the uploaded Aari model sheet.',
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
  if (cleaned === 'J_(BOY)') return 'J';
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
      ? params.selectedCodes
      : ['J', 'JK'];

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
    if (!code || seen.has(code)) continue;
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
          : code === 'JK' && params.voiceJK && params.language !== 'Tamil'
            ? params.voiceJK
            : (over?.englishVoice || base?.englishVoice || 'Fenrir').trim(),
      tamilVoice:
        code === 'J' && params.voiceJ && params.language === 'Tamil'
          ? params.voiceJ
          : code === 'JK' && params.voiceJK && params.language === 'Tamil'
            ? params.voiceJK
            : (over?.tamilVoice || base?.tamilVoice || 'Fenrir (Tamil Conversational)').trim(),
      referenceImageUrl: over?.referenceImageUrl || base?.referenceImageUrl,
      poseSheetUrl: over?.poseSheetUrl || base?.poseSheetUrl,
      enabled: over?.enabled ?? base?.enabled ?? true,
    };
    resolved.push(merged);
  }

  if (resolved.length === 0) {
    return PERMANENT_CHARACTERS.slice(0, 2);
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
  const notes: string[] = [];

  notes.push(
    `STRICT CAST LOCK: ONLY these ${cast.length} character(s) may appear or speak: ${cast.map((c) => c.name).join(', ')}. Do NOT introduce any unselected character.`,
  );
  if (hasPriyanka && hasSeniorCrush) {
    notes.push(
      'CRITICAL SEPARATION: Priyanka (floral dress + white headphones + backpack) and Senior Crush (maroon traditional gown + gold embroidery) are TWO completely separate characters. Never confuse, merge, or swap them.',
    );
  } else if (hasSeniorCrush) {
    notes.push(
      'SENIOR CRUSH RULE: J has a secret crush on her and JK knows. Keep her independent, smart, and playful — do NOT force awkward romance into every beat.',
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
