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

import { FLOW_SAFE_HEADER, sanitizeCompleteFlowPrompt } from './flowPolicy.ts';

export type { ContinuityReport };

export const MAX_FLOW_CLIP_SECONDS = 10;
export const MIN_FLOW_CLIP_SECONDS = 2;
export const AUTO_REWRITE_THRESHOLD = 85;

export const MANDATORY_PROMPT_HEADER = FLOW_SAFE_HEADER;

export type ComedyStoryFormat =
  | 'youtube_shorts'
  | 'instagram_reels'
  | 'short_episode'
  | 'long_episode'
  | 'travel_episode'
  | 'custom_video';

export type VideoAspectRatio = '9:16' | '16:9';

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
  contentCategories?: string[];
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

export interface EnvironmentReference {
  locationId: string;
  name: string;
  roomTypeAndDimensions: string;
  wallFloorCeiling: string;
  furnitureAndLayout: string;
  doorsWindowsCurtains: string;
  decorAndProps: string;
  lightsAndAtmosphere: string;
  timeOfDayAndWeather: string;
  cameraOrientation: string;
  colorPalette: string;
  completeDescription: string;
  environmentImagePrompt: string;
}

export interface ComedyScene {
  sceneNumber: number;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  locationId: string;
  location: string;
  characters: string[];
  speaker: string;
  voicePreset: string;
  previousClipContinuity: string;
  startingFrameDescription: string;
  startingFrameImagePrompt: string;
  endingFrameDescription: string;
  characterPositions: string;
  actions: string;
  expressions: string;
  cameraFraming: string;
  dialogue: string;
  soundEffects: string;
  voiceAndAudio: string;
  transition: string;
  continuityRequirements: string;
  trimAndMergeNote: string;
  videoPrompt: string;
}

export interface YouTubeSeoPackage {
  seoTitle: string;
  description: string;
  keywords: string[];
  hashtags: string[];
  thumbnailImagePrompt: string;
}

export interface StoryValidationCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface StoryValidationReport {
  clipDurationOk: boolean;
  totalDurationOk: boolean;
  environmentConsistencyOk: boolean;
  startingFramePromptsOk: boolean;
  seventeenFieldPromptsOk: boolean;
  characterLockOk: boolean;
  continuityPassed: boolean;
  storyArcOk: boolean;
  passed: boolean;
  checks: StoryValidationCheck[];
}

export interface ComedyStory {
  title: string;
  format: ComedyStoryFormat;
  aspectRatio: VideoAspectRatio;
  language: 'English' | 'Tamil';
  targetDurationSec: number;
  comedyStyle: string;
  contentCategories: string[];
  conceptSummary: string;
  storyOutline: string;
  characterRoles: Array<{ code: string; name: string; roleInStory: string; voicePreset: string }>;
  cast: string[];
  beats: ComedyStoryBeats;
  fullScript: string;
  endingSummary: string;
  realFacts: string;
  nextDestination: string;
  callToAction: string;
  environmentReferences: EnvironmentReference[];
  scenes: ComedyScene[];
  clipMergingGuide: string;
  youtubeSeo: YouTubeSeoPackage;
  validationReport: StoryValidationReport;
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
    { model: 'gemini-3.5-flash-lite', useThinking: false },
    { model: 'gemini-4-hydrogen', useThinking: true },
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

export function resolveAspectRatioForFormat(
  format: ComedyStoryFormat,
  requestedAspect?: VideoAspectRatio,
): VideoAspectRatio {
  if (format === 'youtube_shorts' || format === 'instagram_reels') return '9:16';
  if (format === 'short_episode' || format === 'long_episode' || format === 'travel_episode') return '16:9';
  return requestedAspect || '9:16';
}

function getFormatSpec(
  format: ComedyStoryFormat,
  requestedSec?: number,
  requestedAspect?: VideoAspectRatio,
): {
  label: string;
  aspectRatio: VideoAspectRatio;
  targetSec: number;
  minClips: number;
  maxClips: number;
} {
  const aspectRatio = resolveAspectRatioForFormat(format, requestedAspect);
  if (format === 'youtube_shorts' || format === 'instagram_reels') {
    const targetSec = clampNum(requestedSec, 20, 60, 45);
    const minClips = Math.max(2, Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS));
    const maxClips = Math.max(minClips + 1, Math.ceil(targetSec / 8));
    const name = format === 'instagram_reels' ? 'Instagram Reels' : 'YouTube Shorts';
    return {
      label: `${name} (${aspectRatio} Vertical)`,
      aspectRatio,
      targetSec,
      minClips,
      maxClips,
    };
  }
  if (format === 'short_episode') {
    const targetSec = clampNum(requestedSec, 60, 120, 90);
    const minClips = Math.max(6, Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS));
    return {
      label: 'YouTube Short Video (1–2 min, 16:9)',
      aspectRatio: '16:9',
      targetSec,
      minClips,
      maxClips: Math.max(minClips + 2, Math.ceil(targetSec / 8) + 1),
    };
  }
  if (format === 'travel_episode') {
    const targetSec = clampNum(requestedSec, 150, 300, 200);
    const minClips = Math.max(12, Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS));
    return {
      label: 'Travel Comedy Episode (2.5–5 min, 16:9)',
      aspectRatio: '16:9',
      targetSec,
      minClips: Math.min(minClips, 24),
      maxClips: 30,
    };
  }
  if (format === 'custom_video') {
    const targetSec = clampNum(requestedSec, 15, 300, 60);
    const minClips = Math.max(2, Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS));
    return {
      label: `Custom Duration Video (${targetSec}s, ${aspectRatio})`,
      aspectRatio,
      targetSec,
      minClips: Math.min(minClips, 24),
      maxClips: Math.min(30, Math.max(minClips + 2, 6)),
    };
  }
  const targetSec = clampNum(requestedSec, 120, 240, 150);
  const minClips = Math.max(10, Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS));
  return {
    label: 'YouTube Long Video (2–4 min, 16:9)',
    aspectRatio: '16:9',
    targetSec,
    minClips: Math.min(minClips, 22),
    maxClips: 28,
  };
}

function resolveEffectiveCategories(input: {
  category?: string;
  contentCategories?: string[];
  autoSelectCategory?: boolean;
  format: ComedyStoryFormat;
}): string[] {
  const fromMulti = Array.isArray(input.contentCategories)
    ? input.contentCategories.map((c) => c.trim()).filter(Boolean)
    : [];
  if (!input.autoSelectCategory && fromMulti.length > 0) {
    return Array.from(new Set(fromMulti)).slice(0, 5);
  }
  if (input.format === 'travel_episode') {
    return ['Travel Comedy', 'Friendship Comedy'];
  }
  if (input.category && input.category !== 'General Comedy' && !input.autoSelectCategory) {
    return [input.category];
  }
  return ['Auto-Select Best Fit'];
}

function buildCollegeSafetyRule(categories: string[], topic: string): string {
  const combined = `${categories.join(' ')} ${topic}`.toLowerCase();
  if (/college|school|exam|attendance|placement|campus|hostel|classroom/.test(combined)) {
    return [
      'GOOGLE FLOW COLLEGE/CAMPUS SAFETY FRAMING (MANDATORY):',
      '- Even when depicting college or campus flashbacks, portray ALL characters strictly as ADULT engineering university students / alumni (early-to-mid 20s) on a bright university engineering campus or hostel.',
      '- NEVER depict minors, children, school uniforms, high school lockers, or schoolchild wording in any visual description or video prompt.',
    ].join('\n');
  }
  return '';
}

function formatCompleteEnvironmentDescription(env: EnvironmentReference): string {
  return [
    `Room & Size: ${env.roomTypeAndDimensions}`,
    `Walls/Floor/Ceiling: ${env.wallFloorCeiling}`,
    `Furniture & Layout: ${env.furnitureAndLayout}`,
    `Doors/Windows/Curtains: ${env.doorsWindowsCurtains}`,
    `Decor & Props: ${env.decorAndProps}`,
    `Lights & Atmosphere: ${env.lightsAndAtmosphere}`,
    `Time/Weather: ${env.timeOfDayAndWeather}`,
    `180-Deg Camera Axis: ${env.cameraOrientation}`,
    `Color Palette: ${env.colorPalette}`,
  ].join(' | ');
}

function normalizeEnvironments(
  rawEnvs: unknown,
  aspectRatio: VideoAspectRatio,
): EnvironmentReference[] {
  const arr = Array.isArray(rawEnvs) ? rawEnvs : [];
  const envs: EnvironmentReference[] = arr.slice(0, 6).map((item, idx) => {
    const e = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const locationId = clampStr(e.locationId, 24, `LOC_${idx + 1}`).toUpperCase().replace(/\s+/g, '_');
    const name = clampStr(e.name, 90, `Story Setting ${idx + 1}`);
    const base: EnvironmentReference = {
      locationId,
      name,
      roomTypeAndDimensions: clampStr(
        e.roomTypeAndDimensions,
        140,
        'Medium cozy everyday indoor room (approx 14x12 ft) with clean 2D animation depth.',
      ),
      wallFloorCeiling: clampStr(
        e.wallFloorCeiling,
        160,
        'Warm cream painted walls, clean pale beige tiled floor, matte off-white ceiling.',
      ),
      furnitureAndLayout: clampStr(
        e.furnitureAndLayout,
        180,
        'Teak table centered in midground, comfortable seating along back wall, tidy corner shelf on the right.',
      ),
      doorsWindowsCurtains: clampStr(
        e.doorsWindowsCurtains,
        140,
        'Wooden door on far left wall; glass window on upper-right wall with soft teal curtains.',
      ),
      decorAndProps: clampStr(
        e.decorAndProps,
        160,
        'One framed wall print centered above seating, potted indoor plant on right corner, everyday mugs/books on table.',
      ),
      lightsAndAtmosphere: clampStr(
        e.lightsAndAtmosphere,
        140,
        'Warm indoor ceiling light balanced with bright natural window daylight and soft shadows.',
      ),
      timeOfDayAndWeather: clampStr(
        e.timeOfDayAndWeather,
        100,
        'Late afternoon sunny clear day visible through window.',
      ),
      cameraOrientation: clampStr(
        e.cameraOrientation,
        140,
        'Front-facing 180-degree eye-level axis keeping door on left and window on right across all clips.',
      ),
      colorPalette: clampStr(
        e.colorPalette,
        120,
        'Warm cream, soft teal, teak brown, clean dark-brown cel-shaded 2D cartoon outlines.',
      ),
      completeDescription: '',
      environmentImagePrompt: '',
    };
    const completeDesc = formatCompleteEnvironmentDescription(base);
    const defaultImgPrompt = sanitizeCompleteFlowPrompt(
      `${aspectRatio === '9:16' ? '9:16 vertical' : '16:9 widescreen'} clean 2D animated cartoon sitcom background plate with NO characters present. ${locationId} (${name}): ${completeDesc}. Crisp vector outlines, flat cel-shading, 1080p HD, uncluttered clear floor space for characters, zero text or logos.`,
    );
    return {
      ...base,
      completeDescription: clampStr(e.completeDescription, 900, completeDesc),
      environmentImagePrompt: clampStr(e.environmentImagePrompt, 900, defaultImgPrompt),
    };
  });

  if (envs.length === 0) {
    const fallbackEnv: EnvironmentReference = {
      locationId: 'LOC_1',
      name: 'Friends Apartment Living Room',
      roomTypeAndDimensions: 'Medium cozy Chennai engineer bachelor apartment living room (14x12 ft).',
      wallFloorCeiling: 'Soft warm cream walls, pale beige floor tiles with a woven rug, clean matte ceiling.',
      furnitureAndLayout: 'Light-grey sofa along back wall, dark teak coffee table in center, desk with laptop on right.',
      doorsWindowsCurtains: 'Closed wooden main door on left wall, sliding glass window on right with light teal curtains.',
      decorAndProps: 'Framed geometric wall poster, small potted plant by sofa, two coffee mugs and smartphone on table.',
      lightsAndAtmosphere: 'Bright, warm indoor ceiling lamp plus soft golden daylight fill.',
      timeOfDayAndWeather: 'Bright late afternoon, clear sky.',
      cameraOrientation: 'Fixed front-facing 180-degree axis: main door stays left, window stays right.',
      colorPalette: 'Warm cream, muted slate grey, teak wood brown, teal accents, 2D cartoon cel-shading.',
      completeDescription: '',
      environmentImagePrompt: '',
    };
    fallbackEnv.completeDescription = formatCompleteEnvironmentDescription(fallbackEnv);
    fallbackEnv.environmentImagePrompt = sanitizeCompleteFlowPrompt(
      `${aspectRatio === '9:16' ? '9:16 vertical' : '16:9 widescreen'} clean 2D animated cartoon sitcom background plate with NO characters present. LOC_1 (${fallbackEnv.name}): ${fallbackEnv.completeDescription}. Crisp outlines, 1080p HD, no text.`,
    );
    envs.push(fallbackEnv);
  }

  return envs;
}

function build17FieldFlowPrompt(params: {
  clipNumber: number;
  totalClips: number;
  title: string;
  durationSec: number;
  aspectRatio: VideoAspectRatio;
  characters: string[];
  castProfiles: ServerCharacterProfile[];
  env: EnvironmentReference;
  previousClipContinuity: string;
  startingFrameDescription: string;
  cameraFraming: string;
  characterPositions: string;
  actions: string;
  expressions: string;
  speaker: string;
  dialogue: string;
  voiceAndAudio: string;
  endingFrameDescription: string;
  continuityRequirements: string;
}): string {
  const isContinuation = params.clipNumber > 1;
  const charRefLine = isContinuation
    ? `${params.characters.join(', ')} (attach Clip ${params.clipNumber - 1} last frame + character sheets)`
    : `${params.characters.join(', ')} (match attached character reference sheets)`;
  const lockLine = isContinuation
    ? `Use attached Clip ${params.clipNumber - 1} last frame and character sheets.`
    : `Match attached character reference sheets.`;
  const envLine = isContinuation
    ? `Same ${params.env.locationId} (${params.env.name}) from attached Clip ${params.clipNumber - 1} last frame; keep room layout and lighting.`
    : params.env.completeDescription;
  const cleanAudio = params.voiceAndAudio
    .replace(/\s*\(\s*(?:Fenrir|Puck|Orus|Aoede|Kore|Zephyr|Charon|Leda)(?:\s*\([^)]+\))?\s*\)/gi, '')
    .trim();

  const lines = [
    MANDATORY_PROMPT_HEADER,
    `CLIP NUMBER: Clip ${params.clipNumber} of ${params.totalClips}`,
    `CLIP TITLE: ${params.title}`,
    `DURATION: ${params.durationSec}s (max ${MAX_FLOW_CLIP_SECONDS}s)`,
    `ASPECT RATIO: ${params.aspectRatio} ${params.aspectRatio === '9:16' ? 'vertical' : 'widescreen'}, 1080p clean 2D animation`,
    `CHARACTERS: ${charRefLine}`,
    `CHARACTER REFERENCE LOCK: ${lockLine}`,
    `LOCATION ID: ${params.env.locationId} (${params.env.name})`,
    `COMPLETE ENVIRONMENT DESCRIPTION: ${envLine}`,
    `PREVIOUS CLIP CONTINUITY: ${params.previousClipContinuity}`,
    `STARTING FRAME: ${params.startingFrameDescription}`,
    `CAMERA: ${params.cameraFraming} (${params.env.cameraOrientation})`,
    `CHARACTER POSITIONS: ${params.characterPositions}`,
    `ACTION: ${params.actions}${params.expressions ? ` | Expressions: ${params.expressions}` : ''}`,
    `DIALOGUE: ${params.dialogue ? `${params.speaker} (lip-sync only): "${params.dialogue}"` : 'No spoken dialogue — visual reaction beat only.'}`,
    `VOICE AND AUDIO: ${cleanAudio || `${params.speaker} clean dialogue delivery (route voice track in editor).`}`,
    `ENDING FRAME: ${params.endingFrameDescription}`,
    `CONTINUITY REQUIREMENTS: ${params.continuityRequirements}`,
  ];

  // Keep under Firestore SceneDoc 6,000 char ceiling while preserving all 17 fields intact
  return sanitizeCompleteFlowPrompt(lines.join('\n')).slice(0, 5600);
}

function normalizeScenes(
  rawScenes: unknown,
  cast: ServerCharacterProfile[],
  language: 'English' | 'Tamil',
  targetDurationSec: number,
  format: ComedyStoryFormat,
  aspectRatio: VideoAspectRatio,
  environments: EnvironmentReference[],
): ComedyScene[] {
  const arr = Array.isArray(rawScenes) ? rawScenes : [];
  const defaultCastNames = cast.map((c) => c.name);
  const voiceByName = new Map<string, string>();
  for (const c of cast) {
    voiceByName.set(c.name.toLowerCase(), formatVoiceForLanguage(c, language));
    voiceByName.set(c.code.toLowerCase(), formatVoiceForLanguage(c, language));
  }
  const envById = new Map(environments.map((e) => [e.locationId.toUpperCase(), e]));

  let cursor = 0;
  const source = arr.length > 0 ? arr.slice(0, 30) : [];
  const totalClips = source.length > 0
    ? source.length
    : Math.min(8, Math.max(2, Math.ceil(targetDurationSec / MAX_FLOW_CLIP_SECONDS)));

  const scenes: ComedyScene[] = [];
  let prevEnvId = environments[0].locationId;
  let prevEnding = `Characters settled in place in ${environments[0].name}, ready for the opening comedy hook.`;

  const itemsToProcess = source.length > 0 ? source : Array.from({ length: totalClips }, () => ({}));

  for (let i = 0; i < itemsToProcess.length; i += 1) {
    const r = (itemsToProcess[i] && typeof itemsToProcess[i] === 'object' ? itemsToProcess[i] : {}) as Record<string, unknown>;
    const dur = clampNum(
      r.durationSec,
      MIN_FLOW_CLIP_SECONDS,
      MAX_FLOW_CLIP_SECONDS,
      MAX_FLOW_CLIP_SECONDS,
    );
    const startSec = cursor;
    const endSec = cursor + dur;
    cursor = endSec;

    const rawLocId = clampStr(r.locationId, 24, environments[0].locationId).toUpperCase().replace(/\s+/g, '_');
    const env = envById.get(rawLocId) || environments[0];
    const locationChanged = i > 0 && env.locationId !== prevEnvId;

    const rawChars = clampStrArray(r.characters, 8, 40);
    const sceneChars = rawChars.length > 0 ? rawChars : defaultCastNames.slice(0, 3);
    const speaker = clampStr(r.speaker, 40, sceneChars[0] || cast[0]?.name || 'John (J)');
    const resolvedVoice =
      voiceByName.get(speaker.toLowerCase()) ||
      formatVoiceForLanguage(
        cast[0] || ({ englishVoice: 'Fenrir', tamilVoice: 'Fenrir (Tamil Conversational)' } as ServerCharacterProfile),
        language,
      );
    const voicePreset = clampStr(r.voicePreset, 60, resolvedVoice);

    const title = clampStr(r.title, 90, `Scene ${i + 1}`);
    const location = clampStr(r.location, 180, env.name);
    const dialogue = clampStr(r.dialogue, 420);
    const actions = clampStr(r.actions, 360, 'Characters react expressively to the comedic beat.');
    const expressions = clampStr(r.expressions, 220, 'Lively, expressive 2D cartoon facial reactions.');
    const cameraFraming = clampStr(r.cameraFraming, 200, 'Medium eye-level shot, stable framing');
    const soundEffects = clampStr(r.soundEffects, 200, 'Clean ambient room tone and crisp comic SFX');
    const transition = clampStr(r.transition, 100, locationChanged ? `Cut to ${env.name}` : 'Seamless match cut');
    const characterPositions = clampStr(
      r.characterPositions,
      260,
      `${sceneChars.join(' and ')} standing/seated clearly facing each other along the 180-degree camera axis.`,
    );
    const previousClipContinuity = clampStr(
      r.previousClipContinuity,
      300,
      i === 0
        ? `Opening clip in ${env.locationId} (${env.name}).`
        : locationChanged
          ? `Transition from ${prevEnvId} to ${env.locationId} (${env.name}); attach Clip ${i} last frame + character sheets.`
          : `Attach Clip ${i} last frame and continue seamlessly in ${env.locationId} (${env.name}).`,
    );
    const startingFrameDescription = clampStr(
      r.startingFrameDescription,
      260,
      i === 0
        ? `Opening frame in ${env.name}: ${characterPositions}`
        : `Match attached Clip ${i} last frame: ${prevEnding}`,
    );
    const endingFrameDescription = clampStr(
      r.endingFrameDescription,
      260,
      i === totalClips - 1
        ? `Final comedic reaction hold in ${env.name}.`
        : `Hold beat at ${dur}s in ${env.name} for Clip ${i + 2}.`,
    );
    const voiceAndAudio = clampStr(
      r.voiceAndAudio,
      240,
      `${speaker} clear Tamil/English dialogue delivery (route voice track in editor); SFX: ${soundEffects}.`,
    );
    const continuityRequirements = clampStr(
      r.continuityRequirements,
      260,
      `Keep positions, eyelines, and lighting consistent; no text overlays.`,
    );
    const trimAndMergeNote = clampStr(
      r.trimAndMergeNote,
      200,
      dur < MAX_FLOW_CLIP_SECONDS
        ? `If Google Flow outputs a ${MAX_FLOW_CLIP_SECONDS}s clip, trim tail cleanly to ${dur}.0s before merging; keep dialogue audio synced.`
        : `Exported at full ${MAX_FLOW_CLIP_SECONDS}s; join directly with next clip via ${transition.toLowerCase()}.`,
    );

    const startingFrameImagePrompt = sanitizeCompleteFlowPrompt(
      clampStr(
        r.startingFrameImagePrompt,
        900,
        `${aspectRatio === '9:16' ? '9:16 vertical' : '16:9 widescreen'} 2D cartoon still frame (Clip ${i + 1} start) matching attached character reference sheets for ${sceneChars.join(', ')} in ${env.locationId} (${env.name}). Framing: ${cameraFraming}. Pose: ${startingFrameDescription}. Clean cel-shaded vector style, 1080p, no text.`,
      ),
    );

    const videoPrompt = build17FieldFlowPrompt({
      clipNumber: i + 1,
      totalClips,
      title,
      durationSec: dur,
      aspectRatio,
      characters: sceneChars,
      castProfiles: cast,
      env,
      previousClipContinuity,
      startingFrameDescription,
      cameraFraming,
      characterPositions,
      actions,
      expressions,
      speaker,
      dialogue,
      voiceAndAudio,
      endingFrameDescription,
      continuityRequirements,
    });

    scenes.push({
      sceneNumber: i + 1,
      title,
      startSec,
      endSec,
      durationSec: dur,
      locationId: env.locationId,
      location,
      characters: sceneChars,
      speaker,
      voicePreset,
      previousClipContinuity,
      startingFrameDescription,
      startingFrameImagePrompt,
      endingFrameDescription,
      characterPositions,
      actions,
      expressions,
      cameraFraming,
      dialogue,
      soundEffects,
      voiceAndAudio,
      transition,
      continuityRequirements,
      trimAndMergeNote,
      videoPrompt,
    });

    prevEnvId = env.locationId;
    prevEnding = endingFrameDescription;
  }

  return scenes;
}

const REQUIRED_17_LABELS = [
  'CLIP NUMBER:',
  'CLIP TITLE:',
  'DURATION:',
  'ASPECT RATIO:',
  'CHARACTERS:',
  'CHARACTER REFERENCE LOCK:',
  'LOCATION ID:',
  'COMPLETE ENVIRONMENT DESCRIPTION:',
  'PREVIOUS CLIP CONTINUITY:',
  'STARTING FRAME:',
  'CAMERA:',
  'CHARACTER POSITIONS:',
  'ACTION:',
  'DIALOGUE:',
  'VOICE AND AUDIO:',
  'ENDING FRAME:',
  'CONTINUITY REQUIREMENTS:',
] as const;

export function buildValidationReport(story: {
  targetDurationSec: number;
  cast: string[];
  beats: ComedyStoryBeats;
  environmentReferences: EnvironmentReference[];
  scenes: ComedyScene[];
  continuityReport?: ContinuityReport;
}): StoryValidationReport {
  const scenes = story.scenes || [];
  const envs = story.environmentReferences || [];
  const envIds = new Set(envs.map((e) => e.locationId.toUpperCase()));

  const clipDurationOk =
    scenes.length > 0 &&
    scenes.every((s) => s.durationSec >= MIN_FLOW_CLIP_SECONDS && s.durationSec <= MAX_FLOW_CLIP_SECONDS);

  const totalClipSec = scenes.reduce((acc, s) => acc + s.durationSec, 0);
  const totalDurationOk =
    scenes.length > 0 &&
    Math.abs(totalClipSec - story.targetDurationSec) <= Math.max(8, Math.round(story.targetDurationSec * 0.2));

  const environmentConsistencyOk =
    envs.length > 0 &&
    scenes.every(
      (s) =>
        Boolean(s.locationId) &&
        envIds.has(s.locationId.toUpperCase()) &&
        s.videoPrompt.includes('COMPLETE ENVIRONMENT DESCRIPTION:'),
    );

  const startingFramePromptsOk =
    scenes.length > 0 && scenes.every((s) => s.startingFrameImagePrompt.trim().length > 20);

  const seventeenFieldPromptsOk =
    scenes.length > 0 &&
    scenes.every((s) => REQUIRED_17_LABELS.every((lbl) => s.videoPrompt.includes(lbl)));

  const hasLegacyJk =
    story.cast.some((c) => c.toUpperCase() === 'JK') ||
    scenes.some((s) => /\bJK\b/.test(s.speaker) || /\bJK\b/.test(s.dialogue) || /\bJK\b/.test(s.videoPrompt));
  const characterLockOk = story.cast.length > 0 && !hasLegacyJk;

  const continuityPassed = story.continuityReport
    ? story.continuityReport.continuity_status === 'PASS'
    : true;

  const storyArcOk =
    Boolean(story.beats?.hook?.trim()) &&
    Boolean(story.beats?.twist?.trim()) &&
    Boolean(story.beats?.punchline?.trim()) &&
    Boolean(story.beats?.ending?.trim());

  const checks: StoryValidationCheck[] = [
    {
      id: 'clip_duration',
      label: `Every clip strictly 2–${MAX_FLOW_CLIP_SECONDS}s (never > ${MAX_FLOW_CLIP_SECONDS}s)`,
      passed: clipDurationOk,
      detail: clipDurationOk
        ? `All ${scenes.length} clips are ${Math.min(...scenes.map((s) => s.durationSec))}–${Math.max(...scenes.map((s) => s.durationSec))}s.`
        : `One or more clips exceed ${MAX_FLOW_CLIP_SECONDS}s.`,
    },
    {
      id: 'total_duration',
      label: 'Total duration matches format target',
      passed: totalDurationOk,
      detail: `${totalClipSec}s across ${scenes.length} clips (target ~${story.targetDurationSec}s).`,
    },
    {
      id: 'env_lock',
      label: 'Location ID & continuous environment lock across all clips',
      passed: environmentConsistencyOk,
      detail: environmentConsistencyOk
        ? `${envs.length} locked location(s) linked cleanly across all ${scenes.length} prompts.`
        : 'Missing LOCATION ID or environment block in a clip.',
    },
    {
      id: 'start_frame',
      label: 'Starting frame image prompt included per clip',
      passed: startingFramePromptsOk,
      detail: startingFramePromptsOk
        ? 'All clips include standalone 0s starting-frame prompts.'
        : 'Some clips lack starting frame image prompts.',
    },
    {
      id: 'fields_17',
      label: 'All 17 required Google Flow fields present',
      passed: seventeenFieldPromptsOk,
      detail: seventeenFieldPromptsOk
        ? 'All 17 production fields verified in every Flow prompt.'
        : 'Missing one or more of the 17 Flow prompt fields.',
    },
    {
      id: 'cast_lock',
      label: 'Triple Circuit cast lock (selected cast only, zero legacy JK)',
      passed: characterLockOk,
      detail: characterLockOk
        ? `Cast locked to: ${story.cast.join(', ')}.`
        : 'Detected invalid or legacy cast reference.',
    },
    {
      id: 'continuity',
      label: 'Scene Continuity Engine PASS',
      passed: continuityPassed,
      detail: story.continuityReport?.summary || 'Continuity verified.',
    },
    {
      id: 'story_arc',
      label: 'Strong hook, escalation, twist & satisfying ending',
      passed: storyArcOk,
      detail: storyArcOk ? '8-beat arc complete from hook to ending.' : 'Missing hook, twist, or ending.',
    },
  ];

  const passed = checks.every((c) => c.passed);
  return {
    clipDurationOk,
    totalDurationOk,
    environmentConsistencyOk,
    startingFramePromptsOk,
    seventeenFieldPromptsOk,
    characterLockOk,
    continuityPassed,
    storyArcOk,
    passed,
    checks,
  };
}

function rebuildPromptsForStory(
  story: ComedyStory,
  cast: ServerCharacterProfile[],
): ComedyStory {
  const rebuiltScenes = story.scenes.map((sc, idx) => {
    const dur = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(MIN_FLOW_CLIP_SECONDS, Math.round(sc.durationSec || MAX_FLOW_CLIP_SECONDS)));
    const env =
      story.environmentReferences.find((e) => e.locationId.toUpperCase() === (sc.locationId || '').toUpperCase()) ||
      story.environmentReferences[0];
    const videoPrompt = build17FieldFlowPrompt({
      clipNumber: idx + 1,
      totalClips: story.scenes.length,
      title: sc.title,
      durationSec: dur,
      aspectRatio: story.aspectRatio,
      characters: sc.characters,
      castProfiles: cast,
      env,
      previousClipContinuity: sc.previousClipContinuity,
      startingFrameDescription: sc.startingFrameDescription,
      cameraFraming: sc.cameraFraming,
      characterPositions: sc.characterPositions,
      actions: sc.actions,
      expressions: sc.expressions,
      speaker: sc.speaker,
      dialogue: sc.dialogue,
      voiceAndAudio: sc.voiceAndAudio,
      endingFrameDescription: sc.endingFrameDescription,
      continuityRequirements: sc.continuityRequirements,
    });
    return {
      ...sc,
      durationSec: dur,
      videoPrompt,
    };
  });

  const nextStory: ComedyStory = {
    ...story,
    scenes: rebuiltScenes,
  };
  nextStory.validationReport = buildValidationReport(nextStory);
  return nextStory;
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
      '- Technical camera directions, visual prompts, environment specs, and JSON keys stay in English.',
    ].join('\n');
  }
  return [
    'LANGUAGE RULE (ENGLISH):',
    '- Write ALL dialogue in crisp, natural, speakable everyday English with playful young-adult cartoon timing.',
    `- Fill each clip's spoken duration naturally (~8.5–9.5s of snappy 2–3 line dialogue for a ${MAX_FLOW_CLIP_SECONDS}s clip; max ${MAX_FLOW_CLIP_SECONDS}s).`,
  ].join('\n');
}

// ---------- Stage 1: Generate 5 Story Concepts ----------

export interface GenerateComedyConceptsInput {
  simpleIdea: string;
  language: 'English' | 'Tamil';
  format: ComedyStoryFormat;
  aspectRatio?: VideoAspectRatio;
  targetDurationSec?: number;
  comedyStyle?: string;
  category?: string;
  contentCategories?: string[];
  autoSelectCategory?: boolean;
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
  const formatSpec = getFormatSpec(input.format, input.targetDurationSec, input.aspectRatio);
  const effectiveCategories = resolveEffectiveCategories({
    category: input.category,
    contentCategories: input.contentCategories,
    autoSelectCategory: input.autoSelectCategory,
    format: input.format,
  });
  const collegeSafetyRule = buildCollegeSafetyRule(effectiveCategories, input.simpleIdea);

  const systemInstruction = [
    'You are the Triple Circuit (@Triple_Circuit) Comedy Story Engine — a professional Tamil comedy scriptwriter, 2D animation director, storyboard artist, and Google Flow video prompt engineer.',
    loadSkill('ideaGenerator'),
    loadSkill('comedyEngineering'),
    loadSkill('characterIntelligence'),
    loadSkill('refComedyTechniques'),
    buildLanguageDirective(input.language),
    collegeSafetyRule,
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `SIMPLE EVERYDAY TOPIC / IDEA: "${input.simpleIdea.trim()}"`,
    `TARGET FORMAT: ${formatSpec.label} (~${formatSpec.targetSec}s, ${formatSpec.aspectRatio})`,
    `CONTENT CATEGORIES: ${effectiveCategories.join(', ')}${effectiveCategories[0] === 'Auto-Select Best Fit' ? ' (Pick the strongest matching Triple Circuit categories from IT Employee Comedy, Friendship Comedy, Love and Relationship Comedy, Job Hunting Comedy, College and School Memories, Travel Comedy, Family Comedy, Technology Comedy, Situational Comedy, Social Media Comedy, etc.)' : ''}`,
    `PREFERRED COMEDY STYLE: ${input.comedyStyle || 'Varied — pick distinct comedy engines per concept'}`,
    '',
    'AVAILABLE CAST (strict lock — use ONLY characters needed from this list, do NOT force all characters into every story):',
    buildCharacterPromptBlock(cast, input.language, { includeVisuals: false, includeCatchphrases: true }),
    '',
    'TASK:',
    'Generate EXACTLY 5 genuinely DIFFERENT comedy story concepts derived from the topic above.',
    '- Every concept MUST use a different comedy approach (e.g., IT bug/overconfidence backfire, friendship UPI/food misunderstanding, cinema parody, witty sarcasm/savage comeback, reverse twist).',
    '- Every concept MUST have a real conflict, clear character motivations, a genuine twist, and a strong satisfying ending punchline.',
    '- Never drop Senior Crush or Priyanka in randomly — give every selected character a purposeful comedic role.',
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
          comedyApproach: 'Primary comedy technique used',
          unexpectedTwist: 'The sharp turn in act 3 that reframes the problem',
          endingPunchline: 'The specific final laugh/button that completes the story',
          suggestedCast: ['J', 'RAM', 'SIVA'],
          contentCategories: ['IT Employee Comedy', 'Friendship Comedy'],
        },
      ],
    }),
  ].join('\n');

  const res = await callComedyJson<{ concepts?: unknown[] }>({
    provider: input.provider,
    systemInstruction,
    prompt,
    label: 'comedy story concepts',
    maxTokens: 3800,
    temperature: 0.9,
  });

  const rawConcepts = Array.isArray(res.data?.concepts) ? res.data.concepts : [];
  const validCodes = new Set(cast.map((c) => c.code.toUpperCase()));
  const concepts: ComedyConcept[] = rawConcepts.slice(0, 5).map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawSuggested = clampStrArray(obj.suggestedCast, 7, 30)
      .map((s) => s.toUpperCase().replace(/\s+/g, '_'))
      .filter((code) => validCodes.has(code));
    const cats = clampStrArray(obj.contentCategories, 4, 60);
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
      contentCategories:
        cats.length > 0
          ? cats
          : effectiveCategories[0] === 'Auto-Select Best Fit'
            ? ['Friendship Comedy']
            : effectiveCategories,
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

// ---------- Stage 2: Develop Full A–Q Story + Environments + 17-Field Clips ----------

export interface DevelopComedyStoryInput {
  simpleIdea: string;
  concept: ComedyConcept;
  language: 'English' | 'Tamil';
  format: ComedyStoryFormat;
  aspectRatio?: VideoAspectRatio;
  targetDurationSec?: number;
  comedyStyle?: string;
  category?: string;
  contentCategories?: string[];
  autoSelectCategory?: boolean;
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
  const formatSpec = getFormatSpec(input.format, input.targetDurationSec, input.aspectRatio);
  const effectiveCategories = resolveEffectiveCategories({
    category: input.category,
    contentCategories:
      input.contentCategories && input.contentCategories.length > 0
        ? input.contentCategories
        : input.concept.contentCategories,
    autoSelectCategory: input.autoSelectCategory,
    format: input.format,
  });
  const isTravel =
    input.format === 'travel_episode' ||
    effectiveCategories.some((c) => /travel|world explorer/i.test(c));
  const collegeSafetyRule = buildCollegeSafetyRule(effectiveCategories, `${input.simpleIdea} ${input.concept.storyIdea}`);

  const systemInstruction = [
    'You are the Triple Circuit (@Triple_Circuit) Comedy Screenwriter, 2D Animation Director, Continuity Supervisor & Google Flow Prompt Engineer.',
    loadSkill('storyDevelopment'),
    loadSkill('comedyEngineering'),
    input.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    loadSkill('characterIntelligence'),
    loadSkill('sceneContinuityChecker'),
    loadSkill('refStoryExamples'),
    buildLanguageDirective(input.language),
    collegeSafetyRule,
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
    `ASPECT RATIO: ${formatSpec.aspectRatio}`,
    `CONTENT CATEGORIES: ${effectiveCategories.join(', ')}`,
    `TARGET TOTAL DURATION: ~${formatSpec.targetSec} seconds`,
    `SCENE COUNT: Between ${formatSpec.minClips} and ${formatSpec.maxClips} animation clips`,
    `STRICT GOOGLE FLOW FULL-${MAX_FLOW_CLIP_SECONDS}s CLIP RULE (NO WASTED SILENCE!):`,
    `- Google Flow generates ${MAX_FLOW_CLIP_SECONDS}-second clips! Pack dialogue naturally into fewer, FULL ${MAX_FLOW_CLIP_SECONDS}s clips instead of many sparse 3–5s clips.`,
    `- EVERY clip should target 9–${MAX_FLOW_CLIP_SECONDS}s (never > ${MAX_FLOW_CLIP_SECONDS}s; use shorter clips only if the final punchline beat needs it).`,
    `- Dialogue density per 10s clip: write 2–3 snappy back-and-forth conversational lines (${input.language === 'Tamil' ? '~16–19 Tamil words' : '~22–25 English words'} per 10s clip) filling ~8.5–9.5s of active speech so no clip seconds are wasted.`,
    `- Label each speaking line clearly with the speaker name (1–2 active characters trading crisp lines is ideal; only the speaking character moves lips on each line).`,
    `VOICE CAST SUMMARY: ${buildVoicesSummary(cast, input.language)}`,
    isTravel
      ? 'TRAVEL MODE: Include 2–3 accurate real-world facts woven naturally into jokes and set up a fun nextDestination.'
      : '',
    '',
    'LOCKED CHARACTER PROFILES (use ONLY characters needed from this list; preserve adult identity and outfits strictly):',
    buildCharacterPromptBlock(cast, input.language, { includeVisuals: true, includeCatchphrases: true }),
    '',
    'ENVIRONMENT REFERENCE LOCK SYSTEM:',
    '- Define 1 primary environment (or up to 2–3 distinct LOCATION IDs like LOC_1, LOC_2 if the story truly changes locations) inside environmentReferences[].',
    '- Fill ALL detailed fields (roomTypeAndDimensions, wallFloorCeiling, furnitureAndLayout, doorsWindowsCurtains, decorAndProps, lightsAndAtmosphere, timeOfDayAndWeather, cameraOrientation, colorPalette).',
    '- Maintain consistent 180-degree camera axis within each LOCATION ID and explain visual transitions clearly if a clip changes LOCATION ID.',
    '',
    'REQUIRED 8-BEAT STORY STRUCTURE:',
    '1. hook | 2. setup | 3. interaction | 4. conflict | 5. escalation | 6. twist | 7. punchline | 8. ending',
    '',
    'Return JSON matching exactly this schema:',
    JSON.stringify({
      title: input.concept.title,
      contentCategories: effectiveCategories,
      conceptSummary: '1-2 sentence sharp logline/concept summary (Section C)',
      storyOutline: 'Concise 4-6 line beginning -> escalation -> twist -> ending outline (Section D)',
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
      fullScript: 'Complete formatted screenplay with Character Name: dialogue lines and brief [action] cues (Section F).',
      endingSummary: '1-2 sentence summary of the ending.',
      realFacts: isTravel ? '2-3 verified real facts used in the story' : '',
      nextDestination: '',
      callToAction: 'Short fun channel outro line for Triple Circuit (@Triple_Circuit).',
      environmentReferences: [
        {
          locationId: 'LOC_1',
          name: 'Specific room/setting name',
          roomTypeAndDimensions: 'Room type & dimensions',
          wallFloorCeiling: 'Wall color, textures, floor material, ceiling',
          furnitureAndLayout: 'Exact left-to-right furniture positions',
          doorsWindowsCurtains: 'Doors, windows, curtains positions & open/closed state',
          decorAndProps: 'Posters, shelves, plants, mugs, laptops, table props',
          lightsAndAtmosphere: 'Ceiling lights, window rays, atmosphere',
          timeOfDayAndWeather: 'Time of day & outdoor sky/weather',
          cameraOrientation: '180-degree camera axis orientation',
          colorPalette: 'Consistent 2D animation color palette',
        },
      ],
      scenes: [
        {
          sceneNumber: 1,
          title: 'Short beat title',
          durationSec: MAX_FLOW_CLIP_SECONDS,
          locationId: 'LOC_1',
          location: 'Matching LOCATION ID name',
          characters: cast.slice(0, 2).map((c) => c.name),
          speaker: cast[0]?.name || 'John (J)',
          previousClipContinuity: 'Opening clip or continuation state from previous clip',
          startingFrameDescription: 'Exact 0s visual frame matching previous clip ending frame',
          endingFrameDescription: 'Exact final pose/expression/prop state at end of this clip',
          characterPositions: 'Left/right screen positions, eyelines, held props',
          actions: 'Clear physical cartoon action matching dialogue',
          expressions: 'Exact facial expression changes',
          cameraFraming: 'Medium shot / Close-up / Wide establishing',
          dialogue: `2–3 crisp back-and-forth spoken lines filling ~8.5–9.5s inside this ${MAX_FLOW_CLIP_SECONDS}s clip`,
          soundEffects: 'Specific SFX cue',
          transition: 'Clean match cut / whip pan',
        },
      ],
      youtubeSeo: {
        seoTitle: 'Catchy SEO YouTube title (<= 90 chars)',
        description: 'Engaging YouTube description with hook, summary, and @Triple_Circuit CTA',
        keywords: ['triple circuit', 'tamil comedy animation', 'engineering comedy'],
        hashtags: ['#TripleCircuit', '#TamilComedy', formatSpec.aspectRatio === '9:16' ? '#Shorts' : '#AnimatedComedy'],
        thumbnailImagePrompt: `16:9 / 9:16 high-CTR 2D cartoon thumbnail featuring active adult Triple Circuit characters (${cast.slice(0, 3).map((c) => c.name).join(', ')}) preserving exact model sheet appearance, bold shocked/laughing comedic expressions, bright studio lighting, uncluttered focal action, zero distorted faces.`,
      },
    }),
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider: input.provider,
    systemInstruction,
    prompt,
    label: 'full comedy story development',
    maxTokens: 7800,
    temperature: 0.76,
  });

  const raw = res.data || {};
  const environmentReferences = normalizeEnvironments(raw.environmentReferences, formatSpec.aspectRatio);
  const scenes = normalizeScenes(
    raw.scenes,
    cast,
    input.language,
    formatSpec.targetSec,
    input.format,
    formatSpec.aspectRatio,
    environmentReferences,
  );
  const actualDuration = scenes.reduce((sum, sc) => sum + sc.durationSec, 0);

  const rawCats = clampStrArray(raw.contentCategories, 5, 60);
  const finalCategories =
    rawCats.length > 0
      ? rawCats
      : effectiveCategories[0] === 'Auto-Select Best Fit'
        ? ['Friendship Comedy']
        : effectiveCategories;

  const rawSeo = (raw.youtubeSeo && typeof raw.youtubeSeo === 'object' ? raw.youtubeSeo : {}) as Record<string, unknown>;
  const storyTitle = clampStr(raw.title, 140, input.concept.title);

  const characterRoles = cast.map((c) => ({
    code: c.code,
    name: c.name,
    roleInStory: c.role,
    voicePreset: formatVoiceForLanguage(c, input.language),
  }));

  const defaultThumbnailPrompt = sanitizeCompleteFlowPrompt(
    `${formatSpec.aspectRatio === '9:16' ? '9:16' : '16:9'} vibrant 2D cartoon comedy YouTube thumbnail for "${storyTitle}" featuring ${cast.slice(0, 3).map((c) => `${c.name} (${c.visualTraits})`).join('; ')}. Preserve exact original character model-sheet appearances, expressive shocked and laughing reactions, high-contrast colorful background matching ${environmentReferences[0]?.name || 'the story room'}, bold clean cel-shading, 1080p HD.`,
  );

  const youtubeSeo: YouTubeSeoPackage = {
    seoTitle: clampStr(rawSeo.seoTitle, 100, storyTitle),
    description: clampStr(
      rawSeo.description,
      4000,
      `${input.concept.storyIdea}\n\nWatch John (J), Ram & Siva on Triple Circuit (@Triple_Circuit)!`,
    ),
    keywords: clampStrArray(rawSeo.keywords, 18, 60).length > 0
      ? clampStrArray(rawSeo.keywords, 18, 60)
      : ['triple circuit', 'tamil comedy', '2d cartoon animation', 'engineering friends comedy'],
    hashtags: clampStrArray(rawSeo.hashtags, 10, 50).length > 0
      ? clampStrArray(rawSeo.hashtags, 10, 50)
      : ['#TripleCircuit', '#TamilComedy', formatSpec.aspectRatio === '9:16' ? '#Shorts' : '#Animation'],
    thumbnailImagePrompt: sanitizeCompleteFlowPrompt(
      clampStr(rawSeo.thumbnailImagePrompt, 1200, defaultThumbnailPrompt),
    ),
  };

  const clipMergingGuide = [
    `1. Clip Export & Trimming: Generate Clips 1–${scenes.length} individually in Google Flow (${formatSpec.aspectRatio}, 1080p HD). If Flow exports a fixed 8.0s clip for a beat targeting shorter timing (${scenes.filter((s) => s.durationSec < 8).map((s) => `Clip ${s.sceneNumber} -> ${s.durationSec}s`).join(', ') || 'all clips match target duration'}), trim dead tail air cleanly to each clip's target durationSec.`,
    `2. Timeline Assembly & Transitions: Order Clips 1–${scenes.length} sequentially with zero gap frames. Use match cuts inside the same LOCATION ID and subtle 0.15s–0.25s audio crossfades so spoken lines never clip.`,
    `3. Audio Balancing & ElevenLabs Fallback: Keep consistent subtle ambient room bed across cuts (-22 dB) and normalize dialogue (-14 LUFS). If any Flow Tamil dialogue or voice timbre drifts, mute the clip dialogue track and drop in clean ElevenLabs / studio TTS audio synced to lip motion.`,
  ].join('\n');

  const draftStory: ComedyStory = {
    title: storyTitle,
    format: input.format,
    aspectRatio: formatSpec.aspectRatio,
    language: input.language,
    targetDurationSec: actualDuration || formatSpec.targetSec,
    comedyStyle: input.comedyStyle || input.concept.comedyApproach || 'Situational Comedy',
    contentCategories: finalCategories,
    conceptSummary: clampStr(raw.conceptSummary, 500, input.concept.storyIdea),
    storyOutline: clampStr(
      raw.storyOutline,
      1200,
      `${input.concept.mainConflict} -> ${input.concept.unexpectedTwist} -> ${input.concept.endingPunchline}`,
    ),
    characterRoles,
    cast: cast.map((c) => c.code),
    beats: normalizeBeats(raw.beats),
    fullScript: clampStr(raw.fullScript, 25000),
    endingSummary: clampStr(raw.endingSummary, 1000),
    realFacts: clampStr(raw.realFacts, 3000),
    nextDestination: '',
    callToAction: clampStr(raw.callToAction, 500, 'Subscribe to Triple Circuit (@Triple_Circuit) for more comedy!'),
    environmentReferences,
    scenes,
    clipMergingGuide,
    youtubeSeo,
    validationReport: {} as StoryValidationReport,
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

  const mergedStory: ComedyStory = {
    ...draftStory,
    fullScript: checked.fullScript,
    scenes: checked.scenes,
    continuityReport: checked.report,
  };

  return rebuildPromptsForStory(mergedStory, cast);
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
    'You are the Triple Circuit AI Story Doctor — a brutally honest senior comedy script editor.',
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
        locationId: s.locationId,
        characters: s.characters,
        speaker: s.speaker,
        actions: s.actions,
        dialogue: s.dialogue,
      })),
    ),
    '',
    `Score every category honestly using the exact maximums below:`,
    '- storyLogic: 0..20 (cause & effect, no random jumps)',
    '- comedyQuality: 0..20 (genuine laughs, escalation, zero filler jokes)',
    '- characterConsistency: 0..15 (motivations & personalities match profiles)',
    '- dialogueQuality: 0..15 (natural spoken rhythm; no textbook Tamil or Tanglish)',
    '- storyProgression: 0..10 (clear beginning -> middle -> end momentum)',
    '- twistAndPunchline: 0..10 (earned surprising twist + strong closing button)',
    `- animationSuitability: 0..10 (visual clarity, every clip <= ${MAX_FLOW_CLIP_SECONDS}s, playable actions)`,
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
  const formatSpec = getFormatSpec(story.format, story.targetDurationSec, story.aspectRatio);
  const collegeSafetyRule = buildCollegeSafetyRule(story.contentCategories || [], story.title);
  const systemInstruction = [
    'You are the Triple Circuit AI Story Doctor performing a precision script rewrite to push this script above 88/100.',
    loadSkill('scriptQualityReviewer'),
    loadSkill('storyDevelopment'),
    loadSkill('comedyEngineering'),
    story.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    loadSkill('characterIntelligence'),
    loadSkill('sceneContinuityChecker'),
    buildLanguageDirective(story.language),
    collegeSafetyRule,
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
    'LOCKED ENVIRONMENT REFERENCES (preserve locationIds):',
    JSON.stringify(story.environmentReferences, null, 2),
    '',
    'CURRENT STORY BEATS:',
    JSON.stringify(story.beats, null, 2),
    '',
    'CURRENT SCRIPT:',
    story.fullScript,
    '',
    `KEEP EVERY SCENE BETWEEN ${MIN_FLOW_CLIP_SECONDS} AND ${MAX_FLOW_CLIP_SECONDS} SECONDS. Return JSON with: title, beats (all 8), fullScript, endingSummary, realFacts, nextDestination, callToAction, environmentReferences, scenes[] (including locationId, startingFrameDescription, endingFrameDescription, characterPositions).`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider,
    systemInstruction,
    prompt,
    label: 'story doctor auto-rewrite',
    maxTokens: 7000,
    temperature: 0.72,
  });

  const raw = res.data || {};
  const envs =
    Array.isArray(raw.environmentReferences) && raw.environmentReferences.length > 0
      ? normalizeEnvironments(raw.environmentReferences, story.aspectRatio)
      : story.environmentReferences;
  const scenes = normalizeScenes(
    raw.scenes,
    cast,
    story.language,
    story.targetDurationSec,
    story.format,
    story.aspectRatio,
    envs,
  );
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
    environmentReferences: envs,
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
  const finalRewritten = rebuildPromptsForStory(
    {
      ...rewritten,
      fullScript: continuityChecked.fullScript,
      scenes: continuityChecked.scenes,
      continuityReport: continuityChecked.report,
    },
    cast,
  );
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

  const collegeSafetyRule = buildCollegeSafetyRule(input.story.contentCategories || [], input.story.title);
  const systemInstruction = [
    'You are the Triple Circuit Comedy Story Engine performing a surgical script revision.',
    loadSkill('comedyEngineering'),
    input.story.language === 'Tamil' ? loadSkill('tamilDialogueWriter') : '',
    loadSkill('characterIntelligence'),
    loadSkill('sceneContinuityChecker'),
    buildLanguageDirective(input.story.language),
    collegeSafetyRule,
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
    'LOCKED ENVIRONMENT REFERENCES:',
    JSON.stringify(input.story.environmentReferences, null, 2),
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
          locationId: s.locationId,
          location: s.location,
          characters: s.characters,
          speaker: s.speaker,
          characterPositions: s.characterPositions,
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
    `Keep EVERY scene durationSec between ${MIN_FLOW_CLIP_SECONDS} and ${MAX_FLOW_CLIP_SECONDS} seconds. Return JSON with: title, beats, fullScript, endingSummary, realFacts, nextDestination, callToAction, environmentReferences, scenes[].`,
  ]
    .filter(Boolean)
    .join('\n');

  const res = await callComedyJson<Record<string, unknown>>({
    provider: input.provider,
    systemInstruction,
    prompt,
    label: `script transform (${input.action})`,
    maxTokens: 7000,
    temperature: 0.78,
  });

  const raw = res.data || {};
  const envs =
    Array.isArray(raw.environmentReferences) && raw.environmentReferences.length > 0
      ? normalizeEnvironments(raw.environmentReferences, input.story.aspectRatio)
      : input.story.environmentReferences;
  const scenes = normalizeScenes(
    raw.scenes,
    cast,
    input.story.language,
    input.story.targetDurationSec,
    input.story.format,
    input.story.aspectRatio,
    envs,
  );
  const actualDuration = scenes.reduce((sum, sc) => sum + sc.durationSec, 0);

  const transformed: ComedyStory = {
    ...input.story,
    title: clampStr(raw.title, 140, input.story.title),
    cast: cast.map((c) => c.code),
    characterRoles: cast.map((c) => ({
      code: c.code,
      name: c.name,
      roleInStory: c.role,
      voicePreset: formatVoiceForLanguage(c, input.story.language),
    })),
    targetDurationSec: actualDuration || input.story.targetDurationSec,
    beats: normalizeBeats(raw.beats),
    fullScript: clampStr(raw.fullScript, 25000, input.story.fullScript),
    endingSummary: clampStr(raw.endingSummary, 1000, input.story.endingSummary),
    realFacts: clampStr(raw.realFacts, 3000, input.story.realFacts),
    nextDestination: clampStr(raw.nextDestination, 160, input.story.nextDestination),
    callToAction: clampStr(raw.callToAction, 500, input.story.callToAction),
    environmentReferences: envs,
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

  return rebuildPromptsForStory(
    {
      ...transformed,
      fullScript: checked.fullScript,
      scenes: checked.scenes,
      continuityReport: checked.report,
    },
    cast,
  );
}

export async function runContinuityCheckForStory(params: {
  story: ComedyStory;
  provider?: AIProvider;
}): Promise<ComedyStory> {
  const cast = resolveCastProfiles({
    selectedCodes: params.story.cast,
    language: params.story.language,
  });
  const checked = await checkAndRepairStructuredContinuity({
    title: params.story.title,
    language: params.story.language,
    fullScript: params.story.fullScript,
    scenes: params.story.scenes,
    provider: params.provider,
  });
  return rebuildPromptsForStory(
    {
      ...params.story,
      fullScript: checked.fullScript,
      scenes: checked.scenes,
      continuityReport: checked.report,
    },
    cast,
  );
}
