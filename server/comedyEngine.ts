import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  buildCharacterPromptBlock,
  buildVoicesSummary,
  formatVoiceForLanguage,
  resolveCastProfiles,
  type ServerCharacterProfile,
} from './characters.ts';
import { ROOT_DIR } from './config.ts';
import {
  callAnthropicJson,
  callOpenAIJson,
  clearProviderCooldown,
  getProviderCooldownReason,
  isProviderFallbackableError,
  markProviderCooldown,
  parseLooseJson,
  type AIProvider,
} from './providers.ts';
import {
  checkAndRepairStructuredContinuity,
  type ContinuityReport,
} from './continuity.ts';

export type { ContinuityReport };

export const MAX_FLOW_CLIP_SECONDS = 10;
export const AUTO_REWRITE_THRESHOLD = 85;

export const MANDATORY_PROMPT_HEADER = [
  "Refer the Uploaded image, don't change the character face  appearences",
  'No water mark',
  'Neet and clean animation video',
  'Script and character actions need to match perfectly',
].join('\n');

export type ComedyStoryFormat =
  | 'youtube_shorts'
  | 'short_episode'
  | 'long_episode'
  | 'travel_episode';

export type ComedyTransformAction =
  | 'improve_comedy'
  | 'rewrite_dialogue'
  | 'change_ending'
  | 'add_character'
  | 'remove_character';

export interface SkillMetadata {
  id: string;
  name: string;
  file: string;
  loaded: boolean;
  chars: number;
}

const SKILLS_ROOT = path.resolve(ROOT_DIR, 'skills', 'comedy_engine');

const SKILL_FILES = {
  ideaGenerator: path.join(SKILLS_ROOT, 'story-idea-generator', 'SKILL.md'),
  storyDevelopment: path.join(SKILLS_ROOT, 'story-development', 'SKILL.md'),
  comedyEngineering: path.join(SKILLS_ROOT, 'comedy-engineering', 'SKILL.md'),
  tamilDialogueWriter: path.join(SKILLS_ROOT, 'tamil-dialogue-writer', 'SKILL.md'),
  characterIntelligence: path.join(SKILLS_ROOT, 'character-intelligence', 'SKILL.md'),
  scriptQualityReviewer: path.join(SKILLS_ROOT, 'script-quality-reviewer', 'SKILL.md'),
  sceneContinuityChecker: path.join(SKILLS_ROOT, 'scene-continuity-checker', 'SKILL.md'),
  refComedyTechniques: path.join(SKILLS_ROOT, 'references', 'comedy-techniques.md'),
  refStoryExamples: path.join(SKILLS_ROOT, 'references', 'story-examples.md'),
} as const;

type SkillKey = keyof typeof SKILL_FILES;
const skillCache = new Map<SkillKey, string>();

function loadSkill(key: SkillKey): string {
  const cached = skillCache.get(key);
  if (cached !== undefined) return cached;
  const fullPath = SKILL_FILES[key];
  try {
    const content = fs.readFileSync(fullPath, 'utf8').trim();
    skillCache.set(key, content);
    return content;
  } catch {
    skillCache.set(key, '');
    return '';
  }
}

export function getLoadedSkillsMetadata(): SkillMetadata[] {
  const defs: Array<{ key: SkillKey; id: string; name: string; rel: string }> = [
    { key: 'ideaGenerator', id: 'story-idea-generator', name: 'Story Idea Generator', rel: 'skills/comedy_engine/story-idea-generator/SKILL.md' },
    { key: 'storyDevelopment', id: 'story-development', name: 'Story Development', rel: 'skills/comedy_engine/story-development/SKILL.md' },
    { key: 'comedyEngineering', id: 'comedy-engineering', name: 'Comedy Engineering', rel: 'skills/comedy_engine/comedy-engineering/SKILL.md' },
    { key: 'tamilDialogueWriter', id: 'tamil-dialogue-writer', name: 'Tamil Dialogue Writer', rel: 'skills/comedy_engine/tamil-dialogue-writer/SKILL.md' },
    { key: 'characterIntelligence', id: 'character-intelligence', name: 'Character Intelligence', rel: 'skills/comedy_engine/character-intelligence/SKILL.md' },
    { key: 'scriptQualityReviewer', id: 'script-quality-reviewer', name: 'Script Quality Reviewer (Story Doctor)', rel: 'skills/comedy_engine/script-quality-reviewer/SKILL.md' },
    { key: 'sceneContinuityChecker', id: 'scene-continuity-checker', name: 'Scene Continuity Checker', rel: 'skills/comedy_engine/scene-continuity-checker/SKILL.md' },
  ];
  return defs.map((d) => {
    const text = loadSkill(d.key);
    return {
      id: d.id,
      name: d.name,
      file: d.rel,
      loaded: text.length > 0,
      chars: text.length,
    };
  });
}

// ---------- Data Types ----------

export interface ComedyConcept {
  id: string;
  title: string;
  angle: string;
  storyIdea: string;
  mainConflict: string;
  characterMotivations: string;
  comedyApproach: string;
  unexpectedTwist: string;
  endingPunchline: string;
  suggestedCast: string[];
}

export interface ComedyStoryBeats {
  hook: string;
  setup: string;
  interaction: string;
  conflict: string;
  escalation: string;
  twist: string;
  punchline: string;
  ending: string;
}

export interface ComedyScene {
  sceneNumber: number;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  location: string;
  characters: string[];
  speaker: string;
  voicePreset: string;
  actions: string;
  expressions: string;
  cameraFraming: string;
  dialogue: string;
  soundEffects: string;
  transition: string;
  videoPrompt: string;
}

export interface ComedyStory {
  title: string;
  format: ComedyStoryFormat;
  language: 'English' | 'Tamil';
  targetDurationSec: number;
  comedyStyle: string;
  cast: string[];
  beats: ComedyStoryBeats;
  fullScript: string;
  endingSummary: string;
  realFacts: string;
  nextDestination: string;
  callToAction: string;
  scenes: ComedyScene[];
  continuityReport?: ContinuityReport;
  usedProvider?: AIProvider;
  usedModel?: string;
  fallbackNotice?: string;
}

export interface StoryDoctorRubric {
  storyLogic: number; // /20
  comedyQuality: number; // /20
  characterConsistency: number; // /15
  dialogueQuality: number; // /15
  storyProgression: number; // /10
  twistAndPunchline: number; // /10
  animationSuitability: number; // /10
}

export interface StoryDoctorReview {
  rubric: StoryDoctorRubric;
  totalScore: number; // /100 (computed server-side)
  verdict: 'excellent' | 'solid' | 'needs_rewrite';
  summary: string;
  strengths: string[];
  weaknesses: string[];
  meaninglessScenes: number[];
  rewriteApplied: boolean;
  initialScore?: number;
  initialWeaknesses?: string[];
  improvedStory?: ComedyStory;
  usedProvider?: AIProvider;
  usedModel?: string;
  fallbackNotice?: string;
}

// ---------- Gemini / Provider Helpers ----------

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

function isGeminiRetryable(err: unknown): boolean {
  if (isProviderFallbackableError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /high demand|temporarily unavailable|spikes in demand|unavailable|resource_exhausted|quota|503|429|500|502|504|overloaded|try again later|model.*not found|not supported|deadline/i.test(
    msg,
  );
}

interface CallModelResult<T> {
  data: T;
  usedProvider: AIProvider;
  usedModel: string;
  fallbackNotice?: string;
}

async function callComedyJson<T>(params: {
  provider?: AIProvider;
  systemInstruction: string;
  prompt: string;
  label: string;
  maxTokens?: number;
  temperature?: number;
}): Promise<CallModelResult<T>> {
  const requested: AIProvider = params.provider || 'gemini';
  const maxTokens = params.maxTokens ?? 4096;
  let fallbackNotice: string | undefined;

  if (requested === 'openai' || requested === 'anthropic') {
    const cooldownReason = getProviderCooldownReason(requested);
    if (cooldownReason) {
      fallbackNotice = `${requested === 'openai' ? 'ChatGPT' : 'Claude'} skipped (${cooldownReason}) — used Gemini instead.`;
    } else {
      try {
        const data =
          requested === 'openai'
            ? await callOpenAIJson<T>({
                systemInstruction: params.systemInstruction,
                prompt: params.prompt,
                maxTokens,
                label: params.label,
              })
            : await callAnthropicJson<T>({
                systemInstruction: params.systemInstruction,
                prompt: params.prompt,
                maxTokens,
                label: params.label,
              });
        clearProviderCooldown(requested);
        return {
          data,
          usedProvider: requested,
          usedModel: requested === 'openai' ? 'gpt-4o-mini' : 'claude-3-5-haiku-latest',
        };
      } catch (err) {
        markProviderCooldown(requested, err);
        if (!isProviderFallbackableError(err)) throw err;
        fallbackNotice = `${requested === 'openai' ? 'ChatGPT' : 'Claude'} unavailable — used Gemini instead.`;
      }
    }
  }

  const ai = getAiClient();
  const attempts: Array<{ model: string; useThinking: boolean }> = [
    { model: 'gemini-4-hydrogen', useThinking: true },
    { model: 'gemini-3.5-flash-lite', useThinking: false },
  ];

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          temperature: params.temperature ?? 0.85,
          maxOutputTokens: maxTokens,
          ...(attempt.useThinking
            ? {
                thinkingConfig: {
                  thinkingLevel: ThinkingLevel.LOW,
                },
              }
            : {}),
        },
      });
      const text = response.text || '';
      const data = parseLooseJson<T>(text, `Gemini (${attempt.model})`, params.label);
      const modelFallback =
        i > 0
          ? `${fallbackNotice ? `${fallbackNotice} ` : ''}Primary Gemini model was busy — completed with ${attempt.model}.`
          : fallbackNotice;
      return {
        data,
        usedProvider: 'gemini',
        usedModel: attempt.model,
        fallbackNotice: modelFallback,
      };
    } catch (err) {
      lastErr = err;
      if (i < attempts.length - 1 && isGeminiRetryable(err)) {
        continue;
      }
      throw err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error(`Comedy Engine failed during ${params.label}.`);
}

// ---------- Normalization Helpers ----------

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : value != null ? String(value).trim() : '';
  return (s || fallback).slice(0, maxLen);
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function clampStrArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => clampStr(v, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function getFormatSpec(format: ComedyStoryFormat, requestedSec?: number): {
  label: string;
  targetSec: number;
  minClips: number;
  maxClips: number;
} {
  if (format === 'youtube_shorts') {
    const targetSec = clampNum(requestedSec, 20, 60, 45);
    const count = Math.max(3, Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS));
    return { label: 'YouTube Shorts (Vertical 9:16)', targetSec, minClips: Math.min(count, 6), maxClips: Math.max(count, 6) };
  }
  if (format === 'short_episode') {
    const targetSec = clampNum(requestedSec, 60, 120, 90);
    return { label: 'Short Episode (1–2 min, 16:9)', targetSec, minClips: 7, maxClips: 14 };
  }
  if (format === 'travel_episode') {
    const targetSec = clampNum(requestedSec, 180, 300, 240);
    return { label: 'Travel Episode (3–5 min, 16:9)', targetSec, minClips: 10, maxClips: 18 };
  }
  const targetSec = clampNum(requestedSec, 120, 240, 180);
  return { label: 'Long Episode (2–4 min, 16:9)', targetSec, minClips: 9, maxClips: 16 };
}

function ensurePromptHeader(prompt: string, durationSec: number): string {
  const cleaned = prompt.trim();
  const hasHeader = cleaned.toLowerCase().includes("don't change the character face");
  const clipLine = `Clip duration: ${durationSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per clip).`;
  if (hasHeader) {
    return cleaned.includes('Clip duration:') ? cleaned : `${cleaned}\n${clipLine}`;
  }
  return `${MANDATORY_PROMPT_HEADER}\n${clipLine}\n\n${cleaned}`;
}

function normalizeScenes(
  rawScenes: unknown,
  cast: ServerCharacterProfile[],
  language: 'English' | 'Tamil',
  targetDurationSec: number,
  format: ComedyStoryFormat,
): ComedyScene[] {
  const arr = Array.isArray(rawScenes) ? rawScenes : [];
  const defaultCastNames = cast.map((c) => c.name);
  const voiceByName = new Map<string, string>();
  for (const c of cast) {
    voiceByName.set(c.name.toLowerCase(), formatVoiceForLanguage(c, language));
    voiceByName.set(c.code.toLowerCase(), formatVoiceForLanguage(c, language));
  }

  let cursor = 0;
  const scenes: ComedyScene[] = [];
  const source = arr.length > 0 ? arr.slice(0, 24) : [];

  for (let i = 0; i < source.length; i += 1) {
    const r = (source[i] && typeof source[i] === 'object' ? source[i] : {}) as Record<string, unknown>;
    const dur = clampNum(r.durationSec, 3, MAX_FLOW_CLIP_SECONDS, format === 'youtube_shorts' ? 8 : 9);
    const startSec = cursor;
    const endSec = cursor + dur;
    cursor = endSec;

    const rawChars = clampStrArray(r.characters, 8, 40);
    const sceneChars = rawChars.length > 0 ? rawChars : defaultCastNames.slice(0, 3);
    const speaker = clampStr(r.speaker, 40, sceneChars[0] || cast[0]?.name || 'J');
    const resolvedVoice =
      voiceByName.get(speaker.toLowerCase()) ||
      formatVoiceForLanguage(cast[0] || ({ englishVoice: 'Fenrir', tamilVoice: 'Fenrir (Tamil Conversational)' } as ServerCharacterProfile), language);

    const dialogue = clampStr(r.dialogue, 600);
    const actions = clampStr(r.actions, 400);
    const expressions = clampStr(r.expressions, 240);
    const cameraFraming = clampStr(r.cameraFraming, 200, 'Medium shot, clean eye-level cartoon framing');
    const location = clampStr(r.location, 180, 'Bright everyday setting');
    const soundEffects = clampStr(r.soundEffects, 200, 'Light comedic ambient sound');
    const transition = clampStr(r.transition, 100, 'Clean cut');
    const aspectHint = format === 'youtube_shorts' ? 'Vertical 9:16 portrait composition.' : 'Widescreen 16:9 composition.';
    const rawPrompt = clampStr(
      r.videoPrompt,
      1800,
      `${aspectHint} Setting: ${location}. Characters: ${sceneChars.join(', ')}. Action: ${actions}. Expressions: ${expressions}. Framing: ${cameraFraming}. Dialogue (${speaker}, ${resolvedVoice}): ${dialogue}`,
    );

    scenes.push({
      sceneNumber: i + 1,
      title: clampStr(r.title, 90, `Scene ${i + 1}`),
      startSec,
      endSec,
      durationSec: dur,
      location,
      characters: sceneChars,
      speaker,
      voicePreset: clampStr(r.voicePreset, 60, resolvedVoice),
      actions,
      expressions,
      cameraFraming,
      dialogue,
      soundEffects,
      transition,
      videoPrompt: ensurePromptHeader(rawPrompt, dur),
    });
  }

  // If the model returned zero scenes, synthesize a minimal valid placeholder from targetDurationSec
  if (scenes.length === 0) {
    const count = Math.min(6, Math.max(3, Math.ceil(targetDurationSec / MAX_FLOW_CLIP_SECONDS)));
    for (let i = 0; i < count; i += 1) {
      const dur = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(5, Math.round(targetDurationSec / count)));
      const startSec = cursor;
      const endSec = cursor + dur;
      cursor = endSec;
      const speaker = cast[i % cast.length]?.name || 'J';
      const voicePreset = formatVoiceForLanguage(cast[i % cast.length] || cast[0], language);
      scenes.push({
        sceneNumber: i + 1,
        title: `Scene ${i + 1}`,
        startSec,
        endSec,
        durationSec: dur,
        location: 'Consistent story location',
        characters: defaultCastNames,
        speaker,
        voicePreset,
        actions: 'Characters react expressively to the story beat.',
        expressions: 'Animated, lively cartoon expressions.',
        cameraFraming: 'Medium shot, clean eye-level framing.',
        dialogue: '',
        soundEffects: 'Natural ambience',
        transition: 'Cut',
        videoPrompt: ensurePromptHeader(
          `Scene ${i + 1}: Keep ${defaultCastNames.join(', ')} identical to reference sheets.`,
          dur,
        ),
      });
    }
  }

  return scenes;
}

function normalizeBeats(raw: unknown): ComedyStoryBeats {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    hook: clampStr(b.hook, 500),
    setup: clampStr(b.setup, 700),
    interaction: clampStr(b.interaction, 700),
    conflict: clampStr(b.conflict, 700),
    escalation: clampStr(b.escalation, 900),
    twist: clampStr(b.twist, 700),
    punchline: clampStr(b.punchline, 600),
    ending: clampStr(b.ending, 600),
  };
}

function buildLanguageDirective(language: 'English' | 'Tamil'): string {
  if (language === 'Tamil') {
    return [
      'LANGUAGE RULE (STRICT TAMIL):',
      '- Write ALL dialogue, story titles, beat descriptions, punchlines, and spoken lines in natural, conversational Tamil script (தமிழ் எழுத்துக்கள்) — Chennai/everyday spoken style.',
      '- Do NOT write Romanized Tanglish for dialogue. Do NOT use stiff textbook Tamil.',
      '- Use natural contractions, playful spoken rhythm, and real Tamil comedic timing.',
      '- Technical camera directions, visual prompts, and JSON keys stay in English.',
    ].join('\n');
  }
  return [
    'LANGUAGE RULE (ENGLISH):',
    '- Write ALL dialogue in crisp, natural, speakable everyday English with playful Gen-Z/young-adult cartoon timing.',
    '- Keep lines short and performable aloud within the clip duration (≤ 10s).',
  ].join('\n');
}

// ---------- Stage 1: Generate 5 Story Concepts ----------

export interface GenerateComedyConceptsInput {
  simpleIdea: string;
  language: 'English' | 'Tamil';
  format: ComedyStoryFormat;
  targetDurationSec?: number;
  comedyStyle?: string;
  category?: string;
  selectedCharacters?: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: AIProvider;
}

export interface GenerateComedyConceptsResult {
  concepts: ComedyConcept[];
  skillsUsed: string[];
  usedProvider: AIProvider;
  usedModel: string;
  fallbackNotice?: string;
}

export async function generateComedyConcepts(
  input: GenerateComedyConceptsInput,
): Promise<GenerateComedyConceptsResult> {
  const cast = resolveCastProfiles({
    selectedCodes: input.selectedCharacters,
    characterProfiles: input.characterProfiles,
    language: input.language,
  });
  const formatSpec = getFormatSpec(input.format, input.targetDurationSec);

  const systemInstruction = [
    'You are the J & JK Comedy Story Engine — a professional comedy showrunner, story developer, and character intelligence architect.',
    loadSkill('ideaGenerator'),
    loadSkill('comedyEngineering'),
    loadSkill('characterIntelligence'),
    loadSkill('refComedyTechniques'),
    buildLanguageDirective(input.language),
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `SIMPLE EVERYDAY TOPIC: "${input.simpleIdea.trim()}"`,
    `TARGET FORMAT: ${formatSpec.label} (~${formatSpec.targetSec}s)`,
    `CATEGORY: ${input.category || 'General Comedy'}`,
    `PREFERRED COMEDY STYLE: ${input.comedyStyle || 'Varied — pick distinct comedy engines per concept'}`,
    '',
    'AVAILABLE CAST (strict lock — only use characters from this list, and give EVERY character used a clear motivation):',
    buildCharacterPromptBlock(cast, input.language, { includeVisuals: false, includeCatchphrases: true }),
    '',
    'TASK:',
    'Generate EXACTLY 5 genuinely DIFFERENT comedy story concepts derived from the simple topic above.',
    '- Every concept MUST use a different comedy approach (e.g., misunderstanding, overconfidence backfire, cinema parody, sarcasm/clever counter, dramatic exaggeration/reverse twist).',
    '- Every concept MUST have a real conflict, clear character motivations, a genuine twist, and a strong complete ending punchline (NO flat anti-jokes, NO "oh I forgot lol" endings).',
    '- If Senior Crush is used, give her an independent smart reason to be there — never drop her in randomly.',
    '- Keep Priyanka and Senior Crush strictly separate.',
    '',
    'Return JSON matching exactly this schema:',
    JSON.stringify({
      concepts: [
        {
          id: 'c1',
          title: 'Short catchy title',
          angle: '2-4 word comedy angle label',
          storyIdea: '2-3 sentence complete story premise from start to finish',
          mainConflict: 'What goes wrong and what is at stake',
          characterMotivations: 'Why each character in suggestedCast is in this scene and what they want',
          comedyApproach: 'Primary comedy technique used (e.g., Escalating Misunderstanding + Cinema Parody)',
          unexpectedTwist: 'The sharp turn in act 3 that reframes the problem',
          endingPunchline: 'The specific final laugh/button that completes the story',
          suggestedCast: ['J', 'JK'],
        },
      ],
    }),
  ].join('\n');

  const res = await callComedyJson<{ concepts?: unknown[] }>({
    provider: input.provider,
    systemInstruction,
    prompt,
    label: 'comedy story concepts',
    maxTokens: 3500,
    temperature: 0.9,
  });

  const rawConcepts = Array.isArray(res.data?.concepts) ? res.data.concepts : [];
  const validCodes = new Set(cast.map((c) => c.code.toUpperCase()));
  const concepts: ComedyConcept[] = rawConcepts.slice(0, 5).map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawSuggested = clampStrArray(obj.suggestedCast, 7, 30)
      .map((s) => s.toUpperCase().replace(/\s+/g, '_'))
      .filter((code) => validCodes.has(code));
    return {
      id: clampStr(obj.id, 16, `c${idx + 1}`),
      title: clampStr(obj.title, 120, `Comedy Concept ${idx + 1}`),
      angle: clampStr(obj.angle, 80, 'Situational Comedy'),
      storyIdea: clampStr(obj.storyIdea, 600),
      mainConflict: clampStr(obj.mainConflict, 400),
      characterMotivations: clampStr(obj.characterMotivations, 450),
      comedyApproach: clampStr(obj.comedyApproach, 200),
      unexpectedTwist: clampStr(obj.unexpectedTwist, 400),
      endingPunchline: clampStr(obj.endingPunchline, 400),
      suggestedCast: rawSuggested.length > 0 ? rawSuggested : cast.slice(0, 2).map((c) => c.code),
    };
  });

  if (concepts.length === 0) {
    throw new Error('The AI did not return any story concepts. Please try again.');
  }

  return {
    concepts,
    skillsUsed: ['story-idea-generator', 'comedy-engineering', 'character-intelligence'],
    usedProvider: res.usedProvider,
    usedModel: res.usedModel,
    fallbackNotice: res.fallbackNotice,
  };
}

// ---------- Stage 2: Develop Full 8-Beat Story + Scene Breakdown ----------

export interface DevelopComedyStoryInput {
  simpleIdea: string;
  concept: ComedyConcept;
  language: 'English' | 'Tamil';
  format: ComedyStoryFormat;
  targetDurationSec?: number;
  comedyStyle?: string;
  category?: string;
  selectedCharacters?: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: AIProvider;
}

export async function developComedyStory(input: DevelopComedyStoryInput): Promise<ComedyStory> {
  const effectiveCodes =
    input.selectedCharacters && input.selectedCharacters.length > 0
      ? input.selectedCharacters
      : input.concept.suggestedCast;
  const cast = resolveCastProfiles({
    selectedCodes: effectiveCodes,
    characterProfiles: input.characterProfiles,
    language: input.language,
  });
  const formatSpec = getFormatSpec(input.format, input.targetDurationSec);
  const isTravel = input.format === 'travel_episode' || input.category === 'World Explorer Comedy';

  const systemInstruction = [
    'You are the J & JK Comedy Screenwriter & Animation Script Architect.',
    loadSkill('storyDevelopment'),
    loadSkill('comedyEngineering'),
    input.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    loadSkill('characterIntelligence'),
    loadSkill('sceneContinuityChecker'),
    loadSkill('refStoryExamples'),
    buildLanguageDirective(input.language),
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `ORIGINAL SIMPLE TOPIC: "${input.simpleIdea.trim()}"`,
    `SELECTED CONCEPT TITLE: "${input.concept.title}"`,
    `CONCEPT PREMISE: ${input.concept.storyIdea}`,
    `MAIN CONFLICT: ${input.concept.mainConflict}`,
    `CHARACTER MOTIVATIONS: ${input.concept.characterMotivations}`,
    `COMEDY APPROACH: ${input.concept.comedyApproach}`,
    `PLANNED TWIST: ${input.concept.unexpectedTwist}`,
    `PLANNED PUNCHLINE: ${input.concept.endingPunchline}`,
    '',
    `FORMAT: ${formatSpec.label}`,
    `TARGET TOTAL DURATION: ~${formatSpec.targetSec} seconds`,
    `SCENE COUNT: Between ${formatSpec.minClips} and ${formatSpec.maxClips} animation clips`,
    `STRICT GOOGLE FLOW CLIP RULE: EVERY SINGLE scene MUST have durationSec <= ${MAX_FLOW_CLIP_SECONDS} seconds (between 4 and 10 seconds).`,
    `VOICE CAST SUMMARY: ${buildVoicesSummary(cast, input.language)}`,
    isTravel
      ? 'TRAVEL MODE: Include 2–3 accurate real-world facts woven naturally into jokes and set up a fun nextDestination.'
      : '',
    '',
    'LOCKED CHARACTER PROFILES (use ONLY these characters; obey every rule):',
    buildCharacterPromptBlock(cast, input.language, { includeVisuals: true, includeCatchphrases: true }),
    '',
    'REQUIRED 8-BEAT STORY STRUCTURE:',
    '1. hook — Immediate funny/curious opening (no boring greetings).',
    '2. setup — Goal & everyday stakes established clearly.',
    '3. interaction — Natural banter showcasing character personalities & motivations.',
    '4. conflict — The real obstacle/mistake lands.',
    '5. escalation — Things get hilariously worse across logical cause-and-effect steps ("but/therefore", never "and then").',
    '6. twist — Unexpected reveal that flips the situation.',
    '7. punchline — Sharp callback/comedic payoff that beats the twist.',
    '8. ending — Complete, satisfying closing beat (never abrupt or meaningless).',
    '',
    'Return JSON matching exactly this schema:',
    JSON.stringify({
      title: input.concept.title,
      beats: {
        hook: '...',
        setup: '...',
        interaction: '...',
        conflict: '...',
        escalation: '...',
        twist: '...',
        punchline: '...',
        ending: '...',
      },
      fullScript: 'Complete formatted screenplay with Character Name: dialogue lines and brief [action] cues.',
      endingSummary: '1-2 sentence summary of the ending.',
      realFacts: isTravel ? '2-3 verified real facts used in the episode' : '',
      nextDestination: isTravel ? 'Next city/country teaser' : '',
      callToAction: 'Short fun channel outro line for J & JK (@J-and-JK).',
      scenes: [
        {
          sceneNumber: 1,
          title: 'Short beat title',
          durationSec: 8,
          location: 'Consistent specific location',
          characters: cast.slice(0, 2).map((c) => c.name),
          speaker: cast[0]?.name || 'J',
          actions: 'Clear physical cartoon action matching dialogue',
          expressions: 'Exact facial expression changes',
          cameraFraming: 'Medium shot / Close-up / Wide establishing',
          dialogue: 'Exact spoken line for this <=10s clip',
          soundEffects: 'Specific SFX cue',
          transition: 'Clean cut / whip pan / match cut',
          videoPrompt:
            'Detailed Google Flow video prompt preserving exact character appearance, outfits, lighting, action, expressions, and dialogue lip-sync.',
        },
      ],
    }),
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider: input.provider,
    systemInstruction,
    prompt,
    label: 'full comedy story development',
    maxTokens: 6000,
    temperature: 0.78,
  });

  const raw = res.data || {};
  const scenes = normalizeScenes(raw.scenes, cast, input.language, formatSpec.targetSec, input.format);
  const actualDuration = scenes.reduce((sum, sc) => sum + sc.durationSec, 0);

  const draftStory: ComedyStory = {
    title: clampStr(raw.title, 140, input.concept.title),
    format: input.format,
    language: input.language,
    targetDurationSec: actualDuration || formatSpec.targetSec,
    comedyStyle: input.comedyStyle || input.concept.comedyApproach || 'Situational Comedy',
    cast: cast.map((c) => c.code),
    beats: normalizeBeats(raw.beats),
    fullScript: clampStr(raw.fullScript, 25000),
    endingSummary: clampStr(raw.endingSummary, 1000),
    realFacts: clampStr(raw.realFacts, 3000),
    nextDestination: clampStr(raw.nextDestination, 160),
    callToAction: clampStr(raw.callToAction, 500, 'Subscribe to J & JK for more comedy!'),
    scenes,
    usedProvider: res.usedProvider,
    usedModel: res.usedModel,
    fallbackNotice: res.fallbackNotice,
  };

  // Mandatory Scene Continuity Engine validation + minimal auto-repair
  const checked = await checkAndRepairStructuredContinuity({
    title: draftStory.title,
    language: draftStory.language,
    fullScript: draftStory.fullScript,
    scenes: draftStory.scenes,
    provider: input.provider,
  });

  return {
    ...draftStory,
    fullScript: checked.fullScript,
    scenes: checked.scenes,
    continuityReport: checked.report,
  };
}

// ---------- Stage 3: AI Story Doctor (Score + Auto-Rewrite < 85) ----------

function normalizeRubric(raw: unknown): { rubric: StoryDoctorRubric; totalScore: number } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rubric: StoryDoctorRubric = {
    storyLogic: clampNum(r.storyLogic, 0, 20, 12),
    comedyQuality: clampNum(r.comedyQuality, 0, 20, 12),
    characterConsistency: clampNum(r.characterConsistency, 0, 15, 10),
    dialogueQuality: clampNum(r.dialogueQuality, 0, 15, 10),
    storyProgression: clampNum(r.storyProgression, 0, 10, 6),
    twistAndPunchline: clampNum(r.twistAndPunchline, 0, 10, 6),
    animationSuitability: clampNum(r.animationSuitability, 0, 10, 7),
  };
  const totalScore =
    rubric.storyLogic +
    rubric.comedyQuality +
    rubric.characterConsistency +
    rubric.dialogueQuality +
    rubric.storyProgression +
    rubric.twistAndPunchline +
    rubric.animationSuitability;
  return { rubric, totalScore };
}

export interface ReviewComedyStoryInput {
  story: ComedyStory;
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: AIProvider;
  skipRewrite?: boolean;
}

async function scoreStoryOnce(
  story: ComedyStory,
  cast: ServerCharacterProfile[],
  provider?: AIProvider,
): Promise<{
  rubric: StoryDoctorRubric;
  totalScore: number;
  summary: string;
  strengths: string[];
  weaknesses: string[];
  meaninglessScenes: number[];
  usedProvider: AIProvider;
  usedModel: string;
  fallbackNotice?: string;
}> {
  const systemInstruction = [
    'You are the J & JK AI Story Doctor — a brutally honest senior comedy script editor.',
    loadSkill('scriptQualityReviewer'),
    loadSkill('characterIntelligence'),
    story.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    'NEVER inflate scores out of politeness. Score strictly and honestly.',
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `REVIEW THIS ${story.language.toUpperCase()} COMEDY SCRIPT (${story.format}, ${story.scenes.length} scenes):`,
    `TITLE: ${story.title}`,
    '',
    'ALLOWED CAST & RULES:',
    buildCharacterPromptBlock(cast, story.language, { includeVisuals: false, includeCatchphrases: true }),
    '',
    '8-BEAT STRUCTURE:',
    JSON.stringify(story.beats, null, 2),
    '',
    'FULL SCRIPT:',
    story.fullScript,
    '',
    'SCENE LIST:',
    JSON.stringify(
      story.scenes.map((s) => ({
        sceneNumber: s.sceneNumber,
        durationSec: s.durationSec,
        characters: s.characters,
        speaker: s.speaker,
        actions: s.actions,
        dialogue: s.dialogue,
      })),
    ),
    '',
    'Score every category honestly using the exact maximums below:',
    '- storyLogic: 0..20 (cause & effect, no random jumps)',
    '- comedyQuality: 0..20 (genuine laughs, escalation, zero filler jokes)',
    '- characterConsistency: 0..15 (motivations & personalities match profiles)',
    '- dialogueQuality: 0..15 (natural spoken rhythm; no textbook Tamil or Tanglish)',
    '- storyProgression: 0..10 (clear beginning -> middle -> end momentum)',
    '- twistAndPunchline: 0..10 (earned surprising twist + strong closing button)',
    '- animationSuitability: 0..10 (visual clarity, every clip <= 10s, playable actions)',
    '',
    'Return JSON matching exactly this schema:',
    JSON.stringify({
      rubric: {
        storyLogic: 16,
        comedyQuality: 15,
        characterConsistency: 13,
        dialogueQuality: 12,
        storyProgression: 8,
        twistAndPunchline: 7,
        animationSuitability: 8,
      },
      summary: '1-2 sentence honest verdict',
      strengths: ['Specific strength 1', 'Specific strength 2'],
      weaknesses: ['Specific weakness to fix 1', 'Specific weakness to fix 2'],
      meaninglessScenes: [],
    }),
  ].join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider,
    systemInstruction,
    prompt,
    label: 'story quality review',
    maxTokens: 2000,
    temperature: 0.25,
  });

  const { rubric, totalScore } = normalizeRubric(res.data?.rubric);
  const rawMeaningless = Array.isArray(res.data?.meaninglessScenes)
    ? res.data.meaninglessScenes
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= story.scenes.length)
    : [];

  return {
    rubric,
    totalScore,
    summary: clampStr(res.data?.summary, 500, 'Reviewed for comedy logic, dialogue, and ending strength.'),
    strengths: clampStrArray(res.data?.strengths, 5, 220),
    weaknesses: clampStrArray(res.data?.weaknesses, 6, 260),
    meaninglessScenes: rawMeaningless,
    usedProvider: res.usedProvider,
    usedModel: res.usedModel,
    fallbackNotice: res.fallbackNotice,
  };
}

async function rewriteWeakStory(
  story: ComedyStory,
  cast: ServerCharacterProfile[],
  weaknesses: string[],
  meaninglessScenes: number[],
  provider?: AIProvider,
): Promise<ComedyStory> {
  const formatSpec = getFormatSpec(story.format, story.targetDurationSec);
  const systemInstruction = [
    'You are the J & JK AI Story Doctor performing a precision script rewrite to push this script above 88/100.',
    loadSkill('scriptQualityReviewer'),
    loadSkill('storyDevelopment'),
    loadSkill('comedyEngineering'),
    story.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    loadSkill('characterIntelligence'),
    loadSkill('sceneContinuityChecker'),
    buildLanguageDirective(story.language),
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `FIX EVERY WEAKNESS BELOW AND RETURN THE COMPLETE UPGRADED SCRIPT (${formatSpec.label}):`,
    `TITLE: ${story.title}`,
    `DIAGNOSED WEAKNESSES:\n${weaknesses.map((w, i) => `${i + 1}. ${w}`).join('\n') || '- Sharpen escalation, dialogue, and ending punchline.'}`,
    meaninglessScenes.length > 0
      ? `MEANINGLESS/WEAK SCENES TO REPLACE: Scene(s) ${meaninglessScenes.join(', ')}`
      : '',
    '',
    'LOCKED CHARACTERS:',
    buildCharacterPromptBlock(cast, story.language, { includeVisuals: true, includeCatchphrases: true }),
    '',
    'CURRENT STORY BEATS:',
    JSON.stringify(story.beats, null, 2),
    '',
    'CURRENT SCRIPT:',
    story.fullScript,
    '',
    `KEEP EVERY SCENE <= ${MAX_FLOW_CLIP_SECONDS} SECONDS. Return the same JSON structure: title, beats (all 8), fullScript, endingSummary, realFacts, nextDestination, callToAction, scenes[].`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider,
    systemInstruction,
    prompt,
    label: 'story doctor auto-rewrite',
    maxTokens: 6000,
    temperature: 0.72,
  });

  const raw = res.data || {};
  const scenes = normalizeScenes(raw.scenes, cast, story.language, story.targetDurationSec, story.format);
  const actualDuration = scenes.reduce((sum, sc) => sum + sc.durationSec, 0);

  return {
    ...story,
    title: clampStr(raw.title, 140, story.title),
    targetDurationSec: actualDuration || story.targetDurationSec,
    beats: normalizeBeats(raw.beats),
    fullScript: clampStr(raw.fullScript, 25000, story.fullScript),
    endingSummary: clampStr(raw.endingSummary, 1000, story.endingSummary),
    realFacts: clampStr(raw.realFacts, 3000, story.realFacts),
    nextDestination: clampStr(raw.nextDestination, 160, story.nextDestination),
    callToAction: clampStr(raw.callToAction, 500, story.callToAction),
    scenes,
    usedProvider: res.usedProvider,
    usedModel: res.usedModel,
    fallbackNotice: res.fallbackNotice,
  };
}

export async function reviewAndImproveComedyStory(
  input: ReviewComedyStoryInput,
): Promise<StoryDoctorReview> {
  const cast = resolveCastProfiles({
    selectedCodes: input.story.cast,
    characterProfiles: input.characterProfiles,
    language: input.story.language,
  });

  const initial = await scoreStoryOnce(input.story, cast, input.provider);
  const shouldRewrite = !input.skipRewrite && initial.totalScore < AUTO_REWRITE_THRESHOLD;

  if (!shouldRewrite) {
    return {
      rubric: initial.rubric,
      totalScore: initial.totalScore,
      verdict: initial.totalScore >= 85 ? 'excellent' : initial.totalScore >= 70 ? 'solid' : 'needs_rewrite',
      summary: initial.summary,
      strengths: initial.strengths,
      weaknesses: initial.weaknesses,
      meaninglessScenes: initial.meaninglessScenes,
      rewriteApplied: false,
      usedProvider: initial.usedProvider,
      usedModel: initial.usedModel,
      fallbackNotice: initial.fallbackNotice,
    };
  }

  const rewritten = await rewriteWeakStory(
    input.story,
    cast,
    initial.weaknesses,
    initial.meaninglessScenes,
    input.provider,
  );
  // Mandatory continuity check after Story Doctor auto-rewrite
  const continuityChecked = await checkAndRepairStructuredContinuity({
    title: rewritten.title,
    language: rewritten.language,
    fullScript: rewritten.fullScript,
    scenes: rewritten.scenes,
    provider: input.provider,
  });
  const finalRewritten: ComedyStory = {
    ...rewritten,
    fullScript: continuityChecked.fullScript,
    scenes: continuityChecked.scenes,
    continuityReport: continuityChecked.report,
  };
  const rescore = await scoreStoryOnce(finalRewritten, cast, input.provider);

  const bestStory = rescore.totalScore >= initial.totalScore ? finalRewritten : input.story;
  const bestReview = rescore.totalScore >= initial.totalScore ? rescore : initial;

  return {
    rubric: bestReview.rubric,
    totalScore: bestReview.totalScore,
    verdict: bestReview.totalScore >= 85 ? 'excellent' : bestReview.totalScore >= 70 ? 'solid' : 'needs_rewrite',
    summary: bestReview.summary,
    strengths: bestReview.strengths,
    weaknesses: bestReview.weaknesses,
    meaninglessScenes: bestReview.meaninglessScenes,
    rewriteApplied: bestStory === finalRewritten,
    initialScore: initial.totalScore,
    initialWeaknesses: initial.weaknesses,
    improvedStory: bestStory === finalRewritten ? finalRewritten : undefined,
    usedProvider: bestReview.usedProvider,
    usedModel: bestReview.usedModel,
    fallbackNotice: finalRewritten.fallbackNotice || bestReview.fallbackNotice || initial.fallbackNotice,
  };
}

// ---------- Stage 4: Targeted Script Transformations ----------

export interface TransformComedyScriptInput {
  story: ComedyStory;
  action: ComedyTransformAction;
  targetCharacterCode?: string;
  note?: string;
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: AIProvider;
}

export async function transformComedyScript(
  input: TransformComedyScriptInput,
): Promise<ComedyStory> {
  let nextCodes = [...input.story.cast];
  if (input.action === 'add_character' && input.targetCharacterCode) {
    const upper = input.targetCharacterCode.trim().toUpperCase().replace(/\s+/g, '_');
    if (!nextCodes.includes(upper)) nextCodes.push(upper);
  } else if (input.action === 'remove_character' && input.targetCharacterCode) {
    const upper = input.targetCharacterCode.trim().toUpperCase().replace(/\s+/g, '_');
    const filtered = nextCodes.filter((c) => c.toUpperCase() !== upper);
    if (filtered.length >= 1) nextCodes = filtered;
  }

  const cast = resolveCastProfiles({
    selectedCodes: nextCodes,
    characterProfiles: input.characterProfiles,
    language: input.story.language,
  });

  const actionInstruction: Record<ComedyTransformAction, string> = {
    improve_comedy:
      'Punch up the comedy escalation, timing, and visual gags across all beats while keeping the story logic tight and logical.',
    rewrite_dialogue:
      input.story.language === 'Tamil'
        ? 'Rewrite ALL dialogue into sharper, funnier, 100% natural spoken Chennai-style Tamil script (zero textbook Tamil, zero Romanized Tanglish).'
        : 'Rewrite ALL dialogue so every line sounds snappier, more natural, and distinctly matched to each character voice.',
    change_ending:
      'Invent a completely fresh, funnier unexpected twist and stronger closing punchline ending that still pays off the setup.',
    add_character: `Integrate ${input.targetCharacterCode || 'the new character'} meaningfully with a real motivation, funny interaction, and clear role across the story and scenes.`,
    remove_character: `Remove ${input.targetCharacterCode || 'the selected character'} cleanly and redistribute any necessary story actions to the remaining cast so nothing feels broken.`,
  };

  const systemInstruction = [
    'You are the J & JK Comedy Story Engine performing a surgical script revision.',
    loadSkill('comedyEngineering'),
    input.story.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    loadSkill('characterIntelligence'),
    loadSkill('sceneContinuityChecker'),
    buildLanguageDirective(input.story.language),
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `ACTION: ${input.action}`,
    `INSTRUCTION: ${actionInstruction[input.action]}`,
    input.note ? `USER NOTE: ${input.note.trim()}` : '',
    '',
    'LOCKED CAST FOR UPDATED SCRIPT:',
    buildCharacterPromptBlock(cast, input.story.language, { includeVisuals: true, includeCatchphrases: true }),
    '',
    'CURRENT STORY:',
    JSON.stringify(
      {
        title: input.story.title,
        beats: input.story.beats,
        fullScript: input.story.fullScript,
        endingSummary: input.story.endingSummary,
        scenes: input.story.scenes.map((s) => ({
          sceneNumber: s.sceneNumber,
          title: s.title,
          durationSec: s.durationSec,
          location: s.location,
          characters: s.characters,
          speaker: s.speaker,
          actions: s.actions,
          expressions: s.expressions,
          cameraFraming: s.cameraFraming,
          dialogue: s.dialogue,
          soundEffects: s.soundEffects,
          transition: s.transition,
        })),
      },
      null,
      2,
    ),
    '',
    `Keep EVERY scene durationSec <= ${MAX_FLOW_CLIP_SECONDS}. Return JSON with: title, beats, fullScript, endingSummary, realFacts, nextDestination, callToAction, scenes[].`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider: input.provider,
    systemInstruction,
    prompt,
    label: `script transform (${input.action})`,
    maxTokens: 6000,
    temperature: 0.78,
  });

  const raw = res.data || {};
  const scenes = normalizeScenes(raw.scenes, cast, input.story.language, input.story.targetDurationSec, input.story.format);
  const actualDuration = scenes.reduce((sum, sc) => sum + sc.durationSec, 0);

  const transformed: ComedyStory = {
    ...input.story,
    title: clampStr(raw.title, 140, input.story.title),
    cast: cast.map((c) => c.code),
    targetDurationSec: actualDuration || input.story.targetDurationSec,
    beats: normalizeBeats(raw.beats),
    fullScript: clampStr(raw.fullScript, 25000, input.story.fullScript),
    endingSummary: clampStr(raw.endingSummary, 1000, input.story.endingSummary),
    realFacts: clampStr(raw.realFacts, 3000, input.story.realFacts),
    nextDestination: clampStr(raw.nextDestination, 160, input.story.nextDestination),
    callToAction: clampStr(raw.callToAction, 500, input.story.callToAction),
    scenes,
    usedProvider: res.usedProvider,
    usedModel: res.usedModel,
    fallbackNotice: res.fallbackNotice,
  };

  // Mandatory continuity check after every comedy/dialogue/ending/cast rewrite
  const checked = await checkAndRepairStructuredContinuity({
    title: transformed.title,
    language: transformed.language,
    fullScript: transformed.fullScript,
    scenes: transformed.scenes,
    provider: input.provider,
  });

  return {
    ...transformed,
    fullScript: checked.fullScript,
    scenes: checked.scenes,
    continuityReport: checked.report,
  };
}

export async function runContinuityCheckForStory(params: {
  story: ComedyStory;
  provider?: AIProvider;
}): Promise<ComedyStory> {
  const checked = await checkAndRepairStructuredContinuity({
    title: params.story.title,
    language: params.story.language,
    fullScript: params.story.fullScript,
    scenes: params.story.scenes,
    provider: params.provider,
  });
  return {
    ...params.story,
    fullScript: checked.fullScript,
    scenes: checked.scenes,
    continuityReport: checked.report,
  };
}
