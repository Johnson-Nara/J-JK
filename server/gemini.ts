import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { AUDIO_DIR } from './config.ts';
import {
  callAnthropicJson,
  callOpenAIJson,
  callOpenAiTts,
  clearProviderCooldown,
  formatProviderFallbackNotice,
  getProviderCooldownReason,
  isProviderFallbackableError,
  markProviderCooldown,
  parseLooseJson,
  type AIProvider,
} from './providers.ts';
import {
  buildCharacterPromptBlock,
  buildVoicesSummary,
  getCanonicalCharacter,
  resolveCastProfiles,
  type ServerCharacterProfile,
} from './characters.ts';
import {
  checkAndRepairPlainScriptContinuity,
  loadSceneContinuitySkill,
} from './continuity.ts';

import { FLOW_SAFE_HEADER, sanitizeCompleteFlowPrompt } from './flowPolicy.ts';

export const MAX_FLOW_CLIP_SECONDS = 10;
export const MAX_EPISODE_CLIPS = 60;

const MANDATORY_PROMPT_HEADER = FLOW_SAFE_HEADER;

const LOCKED_CHARACTER_SPECS = {
  J: getCanonicalCharacter('J')?.visualTraits || 'John / J (adult male cartoon character) in orange palm-tree sweatshirt and blue shorts.',
  RAM: getCanonicalCharacter('RAM')?.visualTraits || 'Ram (adult male cartoon character) in dusty pink polo, glasses, and light-blue jeans.',
  SIVA: getCanonicalCharacter('SIVA')?.visualTraits || 'Siva (adult male cartoon character) in red-black plaid shirt, black cargo pants, and crossbody bag.',
  MEERA: getCanonicalCharacter('MEERA')?.visualTraits || 'Meera (adult female cartoon character) in black traditional saree over white blouse.',
};

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server. Please attach one in Settings > Secrets.');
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

// Dedicated v1beta client for Gemini 3.8 TTS (SDK 3.x defaults to v1)
let cachedTtsClient: GoogleGenAI | null = null;
let cachedTtsKey = '';
function getTtsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server. Please attach one in Settings > Secrets.');
  }
  if (!cachedTtsClient || cachedTtsKey !== apiKey) {
    cachedTtsKey = apiKey;
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

function parseJsonResponse<T>(rawText: string, label: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error(`Gemini returned an empty ${label} response.`);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error(`Unable to parse ${label} response from Gemini. Please try again.`);
  }
}

export function formatGeminiError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
    if (parsed?.error?.message) return parsed.error.message;
  } catch {
    const jsonIdx = raw.indexOf('{"error":');
    if (jsonIdx >= 0) {
      try {
        const parsed = JSON.parse(raw.slice(jsonIdx)) as { error?: { message?: string } };
        if (parsed?.error?.message) return parsed.error.message;
      } catch {
        // Use raw message
      }
    }
  }
  return raw;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isDailyQuota = /PerDay|requests per day|GenerateRequestsPerDay/i.test(msg);
      const isRetryable = !isDailyQuota && /429|500|502|503|504|UNAVAILABLE|DEADLINE/i.test(msg);
      if (!isRetryable || attempt === maxAttempts) break;
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  throw lastError;
}

export type StoryCategoryServer =
  | 'World Explorer Comedy'
  | 'General Comedy'
  | 'Bible Stories'
  | 'Educational'
  | 'Other';

export interface ScriptGenerationInput {
  title: string;
  idea: string;
  category: StoryCategoryServer;
  language: 'English' | 'Tamil';
  targetAudience: string;
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  voiceJ: string;
  voiceJK: string;
  provider?: AIProvider;
  episodeNumber?: number;
  location?: string;
  previousEpisodeEnding?: string;
  nextDestination?: string;
}

export interface GeneratedScriptResult {
  title: string;
  hookFormula: string;
  openingHook: string;
  introduction: string;
  fullScript: string;
  comedyBeats: string;
  visualActions: string;
  endingPunchline: string;
  callToAction: string;
  endingCliffhanger: string;
  nextDestination: string;
  realFacts: string;
  estimatedDurationSec: number;
  scriptModel: AIProvider;
  fallbackFrom?: AIProvider;
  fallbackNotice?: string;
}

function normalizeScriptNewlines(raw: string): string {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\s*\|\s*(?=\[\d{1,2}:\d{2}|SCENE\s+\d+)/gi, '\n\n')
    .trim();
}

const SCREENPLAY_FORMAT_RULE = `CRITICAL FORMATTING FOR "fullScript" (NO "|" PIPE DIVIDERS EVER — FULL ${MAX_FLOW_CLIP_SECONDS}s SCENES, NO WASTED SILENCE!):
Write FEWER, fuller self-contained scenes lasting 8 to ${MAX_FLOW_CLIP_SECONDS} seconds each (NEVER > ${MAX_FLOW_CLIP_SECONDS}s per scene). Pack 2–3 snappy back-and-forth lines (~8.5–9.5s of spoken dialogue) into every 10s scene so Google Flow clips have zero dead air! Separate EVERY scene with a blank line and put EVERY element on its OWN line using this exact readable screenplay template:

[00:00 - 00:10] SCENE 1 — Setting & Scene Title (Cold Open / Continuation)
ACTION: Single clear camera angle, landmark visuals, and matching character movement for this 10s clip.
FACT: One short verified fact when applicable (omit if no fact in this beat).
John (Smile): First punchy spoken line setting up the moment.
Ram (Laughing): Quick witty reply bouncing right off John.
Siva (Normal): Crisp third beat or reaction line filling ~8.5–9.5s total!
SFX: Ambient sound or cartoon reaction cue.

[00:10 - 00:20] SCENE 2 — Next Moment or Camera Beat (Exploration / Vlog Beat)
ACTION: ...
Siva (Normal): ...
John (Surprised): ...
SFX: ...

Do NOT mash multiple scenes onto one line. Do NOT use "|" pipe symbols between scenes. NEVER write a scene window longer than ${MAX_FLOW_CLIP_SECONDS} seconds (e.g., never [00:00 - 00:25]). Every speaker line MUST start on a fresh line using active Triple Circuit cast names (e.g. "John (Expression):", "Ram (Expression):", "Siva (Expression):", "Meera (Expression):", or "Narrator:").`;

export function calculateRecommendedSceneCount(targetDurationSec: number): number {
  const targetSec = Math.min(360, Math.max(10, Math.round(targetDurationSec)));
  const isLongForm = targetSec > 45;
  const avgSec = isLongForm ? 9.5 : 9;
  const minRequired = Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS);
  return Math.min(MAX_EPISODE_CLIPS - 5, Math.max(minRequired, Math.round(targetSec / avgSec)));
}

function buildJjkTamilComedyRule(comedyStyle: string, seedNum = 1): string {
  const roleRotation =
    seedNum % 2 === 0
      ? 'ROLE DYNAMIC THIS TIME: Let Ram jump confidently into an over-ambitious idea, Siva question the logic, and John (J) turn the chaos around with an unexpected punchline!'
      : 'ROLE DYNAMIC THIS TIME: Let John (J) kick off an impulsive engineering/everyday scheme, Ram escalate the trouble, and Siva or Meera deliver the sharp reality-check punchline!';
  return `TRIPLE CIRCUIT TAMIL COMEDY SCRIPTWRITING RULES (MUST FOLLOW):
- THREE ENGINEERS CORE FRIENDSHIP: John (J), Ram, and Siva are three close engineer friends full of engineering humour, office-life banter, teasing, teamwork, and unexpected twists. (Keep Siva & Meera as a sweet/funny couple if Meera is in the cast.)
- ALTERNATE TROUBLEMAKERS: ${roleRotation} Never make one character always foolish or always right.
- SPEAKABLE CONVERSATIONAL TAMIL (NO FORCED TANGLISH): Write natural, lively spoken Tamil dialogue that voice actors/TTS can deliver effortlessly—avoid stiff textbook Tamil. Default to Tamil words; use English words ONLY when naturally spoken in that setting or for familiar engineering/office/tech terms.
- MIX 2–3 COMEDY STYLES PURPOSEFULLY (for "${comedyStyle}"): Blend Chennai conversational rhythm, engineering/office life humour, cinema-style dramatic pauses/parody (no copying real movies/actors), situational escalation, teasing sarcasm, misunderstanding, visual slapstick, or clear Tamil wordplay—never cram everything at once.
- 100% ORIGINAL & BROAD YOUTUBE SAFE: Never copy dialogues, catchphrases, or routines from movies, comedians, or existing memes. Keep humour warm, clean, and universally understandable.
- ACTIVE CAST ONLY: Use ONLY the selected speaking characters in this story.`;
}

export async function generateStoryScript(input: ScriptGenerationInput): Promise<GeneratedScriptResult> {
  const provider: AIProvider = input.provider || 'gemini';
  const targetSec = Math.min(360, Math.max(10, Math.round(input.targetDurationSec)));
  const isLongForm = targetSec >= 90;
  const targetMinsLabel =
    targetSec >= 60
      ? `${Math.floor(targetSec / 60)} min ${targetSec % 60 ? `${targetSec % 60} sec` : ''}`.trim()
      : `${targetSec} seconds`;

  // Spoken words target (excluding stage directions, timestamps, and SFX)
  const wps = input.language === 'Tamil' ? (isLongForm ? 1.75 : 1.85) : (isLongForm ? 2.2 : 2.4);
  const targetWords = Math.round(targetSec * wps);
  const maxWordsPerScene = input.language === 'Tamil' ? 20 : 26;
  const minSceneSec = isLongForm ? 8 : 7;
  const recommendedScenes = calculateRecommendedSceneCount(targetSec);

  const storySeed = input.episodeNumber && input.episodeNumber >= 1 ? Math.round(input.episodeNumber) : 1;
  const location = (input.location || '').trim();

  const isWorldTravel =
    input.category === 'World Explorer Comedy' ||
    input.comedyStyle.toLowerCase().includes('all-in-one') ||
    input.comedyStyle.toLowerCase().includes('travel');

  const resolvedCast = resolveCastProfiles({
    selectedCodes: input.characters,
    characterProfiles: input.characterProfiles,
    language: input.language,
    voiceJ: input.voiceJ,
    voiceJK: input.voiceJK,
  });
  const castNames = resolvedCast.map((c) => c.name);
  const castBlock = buildCharacterPromptBlock(resolvedCast, input.language, {
    includeVisuals: true,
    includeCatchphrases: true,
  });
  const voicesSummary = buildVoicesSummary(resolvedCast, input.language);

  const languageRule =
    input.language === 'Tamil'
      ? `Write all spoken dialogue, title, opening hook, punchline, and CTA in natural, speakable conversational Tamil script (speaker labels matching ONLY the active cast: ${castNames.map((n) => `"${n} (Expression):"`).join(', ')}). Avoid textbook Tamil and avoid forced Tanglish (use English terms only if natural in context). Keep ACTION/FACT/SFX cues clear and concise.\n${buildJjkTamilComedyRule(input.comedyStyle, storySeed)}`
      : `Write crisp, natural, lively spoken English crafted for animated voice acting (${voicesSummary}). Highlight the Three Engineers friendship & engineering humour between John (J), Ram, and Siva (plus any selected supporting cast) and alternate who drives the chaos vs lands the final punchline.`;

  const categoryRule = isWorldTravel
    ? `STANDALONE TRAVEL COMEDY FORMAT (complete self-contained story${location ? ` set in ${location}` : ''}):
1. Funny Travel Adventure: The Triple Circuit cast (${castNames.join(', ')}) explore a fun destination, food, transport, or tourist misunderstanding.
2. Real Verified Facts: Weave 3 to 5 accurate, fascinating, verifiable facts naturally using FACT: lines when relevant. Never invent fake statistics.
3. Comedy Banter & Payoff: Classic Three Engineers escalation (impulsive John, overconfident Ram, calm analytical Siva), unexpected twist, and a complete, satisfying big-laugh punchline ending.`
    : input.category === 'Bible Stories'
      ? `Keep the biblical context accurate, respectful, warm, and family-friendly, with an authentic encouraging takeaway and relevant scripture reference.`
      : input.category === 'General Comedy'
        ? `Follow a sharp comedy arc: establish the relatable everyday/engineering/office situation, escalate the joke, drop an unexpected twist, and land a complete, satisfying visual or dialogue punchline before the CTA.`
        : `Keep the story engaging, accurate, structured (beginning, development, twist/insight, satisfying standalone ending), and visually expressive.`;

  const continuityRule = `STANDALONE STORY OPENING:
Open Scene 1 immediately with an engaging, high-retention hook that establishes the setting and comedic situation clearly—no "previously on" or multi-episode continuity required.`;

  const endingRule = `COMPLETE STANDALONE ENDING:
End the story with (a) a big, satisfying comedy twist and punchline that resolves the situation cleanly, and (b) a natural Triple Circuit (@Triple_Circuit) CTA. Do NOT leave an unresolved multi-episode cliffhanger or tease a next episode.`;

  const systemInstruction = `You are the head cartoon comedy & animated story writer for "Triple Circuit" (YouTube channel @Triple_Circuit — "Three Engineers. Three Minds. Unlimited Fun!").
Apply high-retention YouTube storytelling discipline:
- Immediate visual + spoken hook in the first 3–5 seconds using a named hook formula (e.g., Instant Chaos, Bold Claim, Pattern Interrupt, Relatable Disaster).
- Structure into ~${recommendedScenes} separate, contiguous, self-contained timed scenes totaling ~${targetSec} seconds (${targetMinsLabel}).
- STRICT GOOGLE FLOW FULL-${MAX_FLOW_CLIP_SECONDS}s SCENE RULE (NO WASTED SILENCE!): Each individual SCENE in "fullScript" should target 9–${MAX_FLOW_CLIP_SECONDS} seconds (allowed ${minSceneSec}–${MAX_FLOW_CLIP_SECONDS}s; NEVER exceed ${MAX_FLOW_CLIP_SECONDS}s!). Use fewer, fuller scenes so every 10s Google Flow clip is packed with natural dialogue instead of wasted silence.
- Per-scene dialogue budget: write 2–3 snappy back-and-forth spoken lines (~${input.language === 'Tamil' ? '16–19' : '22–25'} words, max ~${maxWordsPerScene} spoken words per 10s scene) so voice audio fills ~8.5–9.5s of each ${MAX_FLOW_CLIP_SECONDS}s clip.
- Aim for approximately ${targetWords} TOTAL SPOKEN WORDS across the entire story so voice pacing lands right around ${targetMinsLabel}.
- Never redesign any character (${castNames.join(', ')}). Use their locked cartoon expressions (Smile, Laughing, Angry, Sad, Cry, Surprised/Shocked, Thinking, Normal, Walking, Talking, Working).
- Keep ACTION/SFX cues concise (1 crisp line per scene) so all ~${recommendedScenes} scenes are complete and lively.
${categoryRule}
${continuityRule}
${endingRule}
${languageRule}
${SCREENPLAY_FORMAT_RULE}`;

  const prompt = `Create a complete, standalone, approval-ready cartoon story script returning a JSON object with these exact keys:
{
  "title": string (catchy story title, max 140 chars),
  "hookFormula": string (short name of the opening hook technique),
  "openingHook": string (the opening 0-5s visual & spoken hook line),
  "introduction": string (2-3 sentence setup explaining where the Triple Circuit cast are and the comedic situation),
  "fullScript": string (complete newline-separated screenplay covering 00:00 to ${Math.floor(targetSec / 60)
    .toString()
    .padStart(2, '0')}:${(targetSec % 60).toString().padStart(2, '0')} across ~${recommendedScenes} standalone scenes of ${minSceneSec}-${MAX_FLOW_CLIP_SECONDS}s EACH — NEVER > ${MAX_FLOW_CLIP_SECONDS}s per scene, NO "|" separators!),
  "comedyBeats": string (numbered newline-separated list: "1. ...\\n2. ...\\n3. ..."),
  "visualActions": string (numbered newline-separated list of key facial reactions, props, and camera beats),
  "realFacts": string (numbered newline-separated list of real verified facts if educational/travel, otherwise ""),
  "endingPunchline": string (final funny twist/punchline dialogue and reaction resolving the story),
  "endingCliffhanger": "",
  "nextDestination": "",
  "callToAction": string (short natural CTA for Triple Circuit / @Triple_Circuit asking viewers to subscribe & join the Triple Circuit family),
  "estimatedDurationSec": number (realistic duration in seconds, close to ${targetSec})
}

Story Brief:
${location ? `- Setting / Location: ${location}` : ''}
- Working Title: ${input.title}
- Story Idea: ${input.idea}
- Category: ${input.category}
- Language: ${input.language}
- Target Audience: ${input.targetAudience}
- Target Duration: ${targetSec} seconds (${targetMinsLabel})
- Combined Tone / Style: ${input.comedyStyle}
- Characters Included (STRICTLY ONLY THESE): ${castNames.join(', ')}
- Locked Voices: ${voicesSummary}

Character Profiles, Relationships, Catchphrases & Locked Visual References (preserve strictly; NEVER introduce unselected characters):
${castBlock}`;

  let parsed: Partial<GeneratedScriptResult> | null = null;
  let actualProvider: AIProvider = provider;
  let fallbackFrom: AIProvider | undefined;
  let fallbackNotice: string | undefined;
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (provider === 'openai' || provider === 'anthropic') {
    const cooldownReason = getProviderCooldownReason(provider);
    if (cooldownReason && hasGemini) {
      actualProvider = 'gemini';
      fallbackFrom = provider;
      fallbackNotice = formatProviderFallbackNotice(provider, cooldownReason, 'generated script');
    } else {
      try {
        parsed =
          provider === 'openai'
            ? await callOpenAIJson<Partial<GeneratedScriptResult>>({
                systemInstruction,
                prompt,
                maxTokens: isLongForm ? 10000 : 3200,
                label: 'script',
              })
            : await callAnthropicJson<Partial<GeneratedScriptResult>>({
                systemInstruction,
                prompt,
                maxTokens: isLongForm ? 8192 : 3200,
                label: 'script',
              });
        clearProviderCooldown(provider);
      } catch (err) {
        markProviderCooldown(provider, err);
        if (hasGemini && isProviderFallbackableError(err)) {
          actualProvider = 'gemini';
          fallbackFrom = provider;
          fallbackNotice = formatProviderFallbackNotice(provider, err, 'generated script');
          console.warn(`[generateStoryScript] ${fallbackNotice}`);
        } else {
          throw err;
        }
      }
    }
  }

  if (!parsed) {
    const styleNote =
      fallbackFrom === 'anthropic'
        ? '\n\nStyle cue: Lean into natural, razor-sharp character banter and witty deadpan timing.'
        : fallbackFrom === 'openai'
          ? '\n\nStyle cue: Lean into tight, snappy beat structure and crisp comedic setups/payoffs.'
          : '';
    const ai = getAiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: `${systemInstruction}${styleNote}`,
          maxOutputTokens: isLongForm ? 32768 : 12288,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              hookFormula: { type: Type.STRING },
              openingHook: { type: Type.STRING },
              introduction: { type: Type.STRING },
              fullScript: { type: Type.STRING },
              comedyBeats: { type: Type.STRING },
              visualActions: { type: Type.STRING },
              realFacts: { type: Type.STRING },
              endingPunchline: { type: Type.STRING },
              endingCliffhanger: { type: Type.STRING },
              nextDestination: { type: Type.STRING },
              callToAction: { type: Type.STRING },
              estimatedDurationSec: { type: Type.NUMBER },
            },
            required: [
              'title',
              'hookFormula',
              'openingHook',
              'introduction',
              'fullScript',
              'comedyBeats',
              'visualActions',
              'realFacts',
              'endingPunchline',
              'endingCliffhanger',
              'nextDestination',
              'callToAction',
              'estimatedDurationSec',
            ],
          },
        },
      }),
    );
    const rawText = (response.text ?? '').trim();
    parsed = parseLooseJson<Partial<GeneratedScriptResult>>(rawText, 'Gemini', 'script');
  }

  const draftTitle = String(parsed.title || input.title).trim().slice(0, 160);
  const draftScript = normalizeScriptNewlines(String(parsed.fullScript || '')).slice(0, 45000);
  const draftEnding = String(parsed.endingPunchline || '').trim().slice(0, 1500);
  const draftVisuals = String(parsed.visualActions || '').trim().slice(0, 8000);

  // Mandatory Scene Continuity Engine validation & minimal repair
  const continuity = await checkAndRepairPlainScriptContinuity({
    title: draftTitle,
    language: input.language,
    fullScript: draftScript,
    endingPunchline: draftEnding,
    visualActions: draftVisuals,
    provider: actualProvider,
  }).catch(() => null);

  return {
    title: draftTitle,
    hookFormula: String(parsed.hookFormula || 'Travel Vlog Hook').trim().slice(0, 120),
    openingHook: String(parsed.openingHook || '').trim().slice(0, 1000),
    introduction: String(parsed.introduction || '').trim().slice(0, 2000),
    fullScript: normalizeScriptNewlines(continuity?.fullScript || draftScript).slice(0, 45000),
    comedyBeats: String(parsed.comedyBeats || '').trim().slice(0, 8000),
    visualActions: draftVisuals,
    realFacts: String(parsed.realFacts || '').trim().slice(0, 6000),
    endingPunchline: (continuity?.endingPunchline || draftEnding).slice(0, 1500),
    endingCliffhanger: '',
    nextDestination: '',
    callToAction: String(parsed.callToAction || '').trim().slice(0, 1000),
    estimatedDurationSec: Math.min(
      600,
      Math.max(8, Math.round(Number(parsed.estimatedDurationSec) || targetSec)),
    ),
    scriptModel: actualProvider,
    ...(fallbackFrom ? { fallbackFrom, fallbackNotice } : {}),
  };
}

export interface PolishDialogueInput {
  provider: AIProvider;
  language: 'English' | 'Tamil';
  targetDurationSec: number;
  location?: string;
  previousEpisodeEnding?: string;
  voiceJ: string;
  voiceJK: string;
  characters?: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  polishNote?: string;
  draft: {
    title: string;
    openingHook: string;
    introduction: string;
    fullScript: string;
    comedyBeats: string;
    visualActions: string;
    endingPunchline: string;
    endingCliffhanger?: string;
    nextDestination?: string;
    realFacts?: string;
    callToAction: string;
  };
}

export interface PolishedDialogueResult {
  openingHook: string;
  fullScript: string;
  endingPunchline: string;
  endingCliffhanger: string;
  callToAction: string;
  polishedBy: AIProvider;
  polishSummary: string;
  fallbackFrom?: AIProvider;
  fallbackNotice?: string;
}

export async function polishScriptDialogue(
  input: PolishDialogueInput,
): Promise<PolishedDialogueResult> {
  const provider: AIProvider = input.provider || 'gemini';
  const targetSec = Math.min(360, Math.max(10, Math.round(input.targetDurationSec)));

  const polishCast = resolveCastProfiles({
    selectedCodes: input.characters,
    characterProfiles: input.characterProfiles,
    language: input.language,
    voiceJ: input.voiceJ,
    voiceJK: input.voiceJK,
  });
  const polishCastNames = polishCast.map((c) => c.name);
  const polishVoices = buildVoicesSummary(polishCast, input.language);

  const systemInstruction = `You are a master animation comedy dialogue doctor polishing a script for YouTube channel "Triple Circuit" (@Triple_Circuit).
Your job:
1. Sharpen dialogue for ONLY the active cast (${polishCastNames.join(', ')}) so every character sounds distinct, funny, witty, rhythmic, and alive for voice acting (${polishVoices}).
2. Preserve EVERY real educational/travel fact, every scene timestamp window, and the target runtime (~${targetSec}s). Keep EVERY single scene strictly <= ${MAX_FLOW_CLIP_SECONDS} seconds (never merge scenes into > ${MAX_FLOW_CLIP_SECONDS}s blocks). Keep each 10s scene packed with 2–3 natural spoken lines (~8.5–9.5s active speech) so there is zero wasted silence in Google Flow clips! If any draft scene is longer than ${MAX_FLOW_CLIP_SECONDS}s, rewrite it as consecutive standalone <= ${MAX_FLOW_CLIP_SECONDS}s scenes with matched action & dialogue.
3. Keep the standalone story arc tight, cohesive, and ending with a satisfying final punchline.
4. Keep the Three Engineers friendship & engineering humour between John (J), Ram, and Siva crisp (and Siva & Meera as a couple if Meera appears). Keep Priyanka and Senior Crush strictly separate if both appear. Do NOT add unselected characters.
5. ${
    input.language === 'Tamil'
      ? 'Keep spoken dialogue in natural, speakable conversational Tamil script (no stiff formal Tamil, no forced Tanglish—use English words only when natural in context) with snappy comedic rhythm.'
      : 'Keep spoken dialogue in natural, punchy conversational English.'
  }
${SCREENPLAY_FORMAT_RULE}`;

  const prompt = `Polish the dialogue and clean up the screenplay formatting of this story script. Return a single JSON object with keys:
{
  "openingHook": string,
  "fullScript": string (clean newline-separated screenplay — NEVER "|" pipe dividers),
  "endingPunchline": string,
  "endingCliffhanger": "",
  "callToAction": string,
  "polishSummary": string (1 short sentence summarizing what was improved)
}

Context:
- Title: ${input.draft.title}
- Target Duration: ${targetSec} seconds
${input.polishNote?.trim() ? `- Creator's Specific Polish Request: ${input.polishNote.trim()}` : '- Polish Goal: Punch up jokes, smooth conversational flow, balance banter across the Triple Circuit cast, and ensure readable screenplay line breaks.'}

Current Draft:
Opening Hook: ${input.draft.openingHook}
Introduction: ${input.draft.introduction}
Real Facts: ${input.draft.realFacts || ''}
Full Script:
${input.draft.fullScript}
Ending Punchline: ${input.draft.endingPunchline}
Call To Action: ${input.draft.callToAction}`;

  let parsed: Partial<PolishedDialogueResult> | null = null;
  let actualProvider: AIProvider = provider;
  let fallbackFrom: AIProvider | undefined;
  let fallbackNotice: string | undefined;
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (provider === 'anthropic' || provider === 'openai') {
    const cooldownReason = getProviderCooldownReason(provider);
    if (cooldownReason && hasGemini) {
      actualProvider = 'gemini';
      fallbackFrom = provider;
      fallbackNotice = formatProviderFallbackNotice(provider, cooldownReason, 'polished dialogue');
    } else {
      try {
        parsed =
          provider === 'anthropic'
            ? await callAnthropicJson<Partial<PolishedDialogueResult>>({
                systemInstruction,
                prompt,
                maxTokens: targetSec >= 90 ? 8192 : 3200,
                label: 'dialogue polish',
              })
            : await callOpenAIJson<Partial<PolishedDialogueResult>>({
                systemInstruction,
                prompt,
                maxTokens: targetSec >= 90 ? 10000 : 3200,
                label: 'dialogue polish',
              });
        clearProviderCooldown(provider);
      } catch (err) {
        markProviderCooldown(provider, err);
        if (hasGemini && isProviderFallbackableError(err)) {
          actualProvider = 'gemini';
          fallbackFrom = provider;
          fallbackNotice = formatProviderFallbackNotice(provider, err, 'polished dialogue');
          console.warn(`[polishScriptDialogue] ${fallbackNotice}`);
        } else {
          throw err;
        }
      }
    }
  }

  if (!parsed) {
    const styleNote =
      fallbackFrom === 'anthropic'
        ? '\n\nStyle cue: Prioritize natural conversational banter, playful character chemistry, and razor-sharp deadpan reactions.'
        : fallbackFrom === 'openai'
          ? '\n\nStyle cue: Prioritize brisk comedic pacing, punchy one-liners, and crisp setup-to-punchline delivery.'
          : '';
    const ai = getAiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction: `${systemInstruction}${styleNote}`,
          maxOutputTokens: targetSec >= 90 ? 32768 : 12288,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              openingHook: { type: Type.STRING },
              fullScript: { type: Type.STRING },
              endingPunchline: { type: Type.STRING },
              endingCliffhanger: { type: Type.STRING },
              callToAction: { type: Type.STRING },
              polishSummary: { type: Type.STRING },
            },
            required: [
              'openingHook',
              'fullScript',
              'endingPunchline',
              'endingCliffhanger',
              'callToAction',
              'polishSummary',
            ],
          },
        },
      }),
    );
    parsed = parseLooseJson<Partial<PolishedDialogueResult>>(
      (response.text ?? '').trim(),
      'Gemini',
      'dialogue polish',
    );
  }

  const polishedScript = normalizeScriptNewlines(String(parsed.fullScript || input.draft.fullScript)).slice(
    0,
    45000,
  );
  const polishedEnding = String(parsed.endingPunchline || input.draft.endingPunchline)
    .trim()
    .slice(0, 1500);

  // Mandatory continuity check after comedy/dialogue rewrite
  const continuity = await checkAndRepairPlainScriptContinuity({
    title: input.draft.title,
    language: input.language,
    fullScript: polishedScript,
    endingPunchline: polishedEnding,
    visualActions: input.draft.visualActions,
    provider: actualProvider,
  }).catch(() => null);

  return {
    openingHook: String(parsed.openingHook || input.draft.openingHook).trim().slice(0, 1000),
    fullScript: normalizeScriptNewlines(continuity?.fullScript || polishedScript).slice(0, 45000),
    endingPunchline: (continuity?.endingPunchline || polishedEnding).slice(0, 1500),
    endingCliffhanger: String(parsed.endingCliffhanger || input.draft.endingCliffhanger || '')
      .trim()
      .slice(0, 1500),
    callToAction: String(parsed.callToAction || input.draft.callToAction).trim().slice(0, 1000),
    polishedBy: actualProvider,
    polishSummary: String(parsed.polishSummary || 'Polished dialogue rhythm and comedic timing.')
      .trim()
      .slice(0, 240),
    ...(fallbackFrom ? { fallbackFrom, fallbackNotice } : {}),
  };
}

export interface ScenePromptInput {
  storyTitle: string;
  category: string;
  language: 'English' | 'Tamil';
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  voiceJ: string;
  voiceJK: string;
  approvedScript: {
    title: string;
    openingHook: string;
    introduction: string;
    fullScript: string;
    comedyBeats: string;
    visualActions: string;
    endingPunchline: string;
    callToAction: string;
  };
}

export interface GeneratedSceneItem {
  sceneNumber: number;
  title: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  characters: string[];
  speaker: string;
  voicePreset: string;
  dialogue: string;
  actions: string;
  cameraDirection: string;
  background: string;
  soundEffects: string;
  videoPrompt: string;
}

export function sanitizePromptClipDuration(rawPrompt: string, clipDurationSec: number): string {
  const safeSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(clipDurationSec || MAX_FLOW_CLIP_SECONDS)));
  let text = String(rawPrompt || '').trim();
  if (!text) return '';

  // Replace minute-based clip/video duration requests (e.g., "2-minute clip", "1.5 min video")
  text = text.replace(
    /\b\d+(?:\.\d+)?\s*(?:-|\s)?(?:minutes?|mins?)\s+(clip|video|shot|scene|generation|animation|take|segment)\b/gi,
    `${safeSec}-second $1`,
  );

  // Replace explicit labeled clip durations > 10s (e.g., "Clip duration: 20 seconds", "Duration: 18s")
  text = text.replace(
    /\b(clip\s+duration|video\s+duration|shot\s+duration|scene\s+duration|generation\s+duration|duration|length|runtime)(\s*(?::|=|of|is)?\s*)(\d+(?:\.\d+)?)(\s*(?:-|\s)?)(seconds?|secs?|s)\b/gi,
    (match, label: string, sep: string, numStr: string, gap: string, unit: string) => {
      if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
      const outUnit = /^s$/i.test(unit) ? 's' : safeSec === 1 ? 'second' : 'seconds';
      return `${label}${sep}${safeSec}${/^s$/i.test(unit) ? '' : gap || ' '}${outUnit}`;
    },
  );

  // Replace numeric durations > 10s directly attached to clip/video nouns (e.g., "15s clip", "20 seconds video")
  text = text.replace(
    /\b(\d+(?:\.\d+)?)\s*(?:-|\s)?(seconds?|secs?|s)\s+(clip|video|shot|scene|generation|animation|take|segment|loop|long|duration|runtime)\b/gi,
    (match, numStr: string, _unit: string, noun: string) => {
      if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
      return `${safeSec}-second ${noun}`;
    },
  );

  // Replace hyphenated compound durations > 10s (e.g., "15-second", "25-sec")
  text = text.replace(/\b(\d+(?:\.\d+)?)\s*-\s*(second|sec)\b/gi, (match, numStr: string, unit: string) => {
    if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
    return `${safeSec}-${unit.toLowerCase()}`;
  });

  // Replace explicit duration ranges like "12-18 seconds" or "10 to 20s"
  text = text.replace(
    /\b(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)\s*(seconds?|secs?|s)\b/gi,
    (match, startStr: string, endStr: string, unit: string) => {
      if (Number(startStr) <= MAX_FLOW_CLIP_SECONDS && Number(endStr) <= MAX_FLOW_CLIP_SECONDS) {
        return match;
      }
      const outUnit = /^s$/i.test(unit) ? 's' : 'seconds';
      return `${safeSec}${outUnit === 's' ? '' : ' '}${outUnit}`;
    },
  );

  // Replace duration directives > 10s (e.g., "generate for 18 seconds", "lasting 24 seconds", "up to 30 seconds", "max 40s")
  text = text.replace(
    /\b(max(?:imum)?|up to|approximately|approx\.?|generate(?:\s+for)?|lasting|lasts|runs?(?:\s+for)?|total(?:\s+of)?|span(?:ning)?|over)\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s)\b/gi,
    (match, prefix: string, numStr: string, unit: string) => {
      if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
      const outUnit = /^s$/i.test(unit) ? 's' : safeSec === 1 ? 'second' : 'seconds';
      return `${prefix} ${safeSec}${outUnit === 's' ? '' : ' '}${outUnit}`;
    },
  );

  return text;
}

export function enforceMandatoryPromptHeader(
  rawPrompt: string,
  _characters: string[],
  _language: 'English' | 'Tamil',
  _voiceJ: string,
  _voiceJK: string,
  durationSec?: number,
): string {
  const safeSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(durationSec || MAX_FLOW_CLIP_SECONDS)));
  const normalized = sanitizePromptClipDuration(rawPrompt, safeSec);
  const hasHeader = normalized.toLowerCase().includes('clean 2d cartoon comedy');
  const durationLine = `Clip duration: ${safeSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per clip).`;
  const hasDurationRuleLine = /google flow max \d+s per (?:generated )?clip/i.test(normalized);

  if (hasHeader) {
    if (hasDurationRuleLine || durationSec === undefined) {
      return sanitizeCompleteFlowPrompt(normalized);
    }
    const lines = normalized.split('\n');
    const insertIdx = Math.min(1, lines.length);
    lines.splice(insertIdx, 0, durationLine);
    return sanitizeCompleteFlowPrompt(lines.join('\n'));
  }

  return sanitizeCompleteFlowPrompt(
    [MANDATORY_PROMPT_HEADER, durationLine, '', normalized].filter((section) => section !== '').join('\n'),
  );
}

export async function generateScenePrompts(input: ScenePromptInput): Promise<GeneratedSceneItem[]> {
  const ai = getAiClient();
  const totalSec = Math.min(360, Math.max(10, Math.round(input.targetDurationSec)));
  const isLongForm = totalSec > 45;
  const minClipSec = isLongForm ? 8 : 7;
  const maxClipSec = MAX_FLOW_CLIP_SECONDS;
  const recommendedScenes = calculateRecommendedSceneCount(totalSec);

  const sceneCast = resolveCastProfiles({
    selectedCodes: input.characters,
    characterProfiles: input.characterProfiles,
    language: input.language,
    voiceJ: input.voiceJ,
    voiceJK: input.voiceJK,
  });
  const sceneCastNames = sceneCast.map((c) => c.name);
  const sceneCastBlock = buildCharacterPromptBlock(sceneCast, input.language, {
    includeVisuals: true,
    includeCatchphrases: false,
  });
  const sceneVoicesSummary = buildVoicesSummary(sceneCast, input.language);

  const systemInstruction = `You are a senior 2D cartoon animation director creating precise Google Flow video generation prompts for "Triple Circuit" (@Triple_Circuit).
CRITICAL GOOGLE FLOW PRODUCTION RULES:
1. HARD ${MAX_FLOW_CLIP_SECONDS}-SECOND FULL-CLIP LIMIT: Google Flow generates a MAXIMUM of ${MAX_FLOW_CLIP_SECONDS} seconds per clip. Every single item in your JSON array MUST be ONE complete, self-contained Google Flow scene with durationSec strictly between ${minClipSec} and ${maxClipSec} seconds (prefer full 9–${maxClipSec}s clips so fewer clips are needed; NEVER > ${MAX_FLOW_CLIP_SECONDS}).
2. NEVER write a single "videoPrompt" requesting more than ${MAX_FLOW_CLIP_SECONDS} seconds (no "12s", "15 seconds", "20-second clip", "30s scene", etc.).
3. 1-TO-1 MATCH WITH SCRIPT SCENES (AUDIO + CHARACTER SYNC): Convert each scene from the approved script into its own complete <=${MAX_FLOW_CLIP_SECONDS}s prompt where the character pose, expression, lip-sync, and 2–3 snappy spoken dialogue lines (~8.5–9.5s active speech) belong together naturally so there is zero wasted silence. If a legacy script happens to have a scene longer than ${MAX_FLOW_CLIP_SECONDS}s, author fresh, separate, standalone <=${MAX_FLOW_CLIP_SECONDS}s scenes (each with its own clear action and full matching dialogue — never mid-sentence cuts!) so you reach ~${recommendedScenes} total scenes covering ~${totalSec}s.
4. REFERENCE-IMAGE CHARACTER CONSISTENCY: Feature ONLY the selected cast (${sceneCastNames.join(', ')}). Rely on attached character reference sheets (and for Scene 2+, instruct attaching Scene N-1's last frame as a reference image) instead of repeating long outfit/prop descriptions in text.
5. Every scene's "videoPrompt" MUST begin with:
${MANDATORY_PROMPT_HEADER}
6. Immediately after that header line, write: "Clip duration: <durationSec> seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per clip)." followed by concise, production-ready details: 16:9 clean 2D animation, 1 short continuity line (for Scene 2+, reference attaching the previous clip's last frame), camera framing, action/expressions, speaker(s) + exact spoken dialogue (2–3 natural lines filling ~8.5–9.5s of this ${MAX_FLOW_CLIP_SECONDS}s scene with lip-sync only on the active speaker), and SFX. NEVER name TTS voice presets (e.g. Fenrir, Aoede, Orus) inside "videoPrompt" — keep voice preset names strictly in the "voicePreset" JSON metadata field for editor audio routing. Trim repeated constraints and keep each "videoPrompt" crisp (~380–700 chars).
7. Keep each scene's spoken dialogue paced cleanly to fill ~8.5–9.5s of its <=${MAX_FLOW_CLIP_SECONDS}s durationSec (${input.language === 'Tamil' ? '~16–19 natural Tamil words' : '~22–25 natural English words'} per 10s clip).
8. STRICT SCENE CONTINUITY: Track every character's indoor/outdoor position, held props, clothing condition (wet stays wet until changed), door/window status, and weather across clips. Never teleport characters or write indoor dialogue assuming they are outdoors.
${loadSceneContinuitySkill().slice(0, 1800)}`;

  const prompt = `Approved Script to convert into ~${recommendedScenes} standalone Google Flow scene prompts (total ~${totalSec}s; FULL ${MAX_FLOW_CLIP_SECONDS}s CLIPS with ~8.5–9.5s dialogue each, STRICT MAX ${MAX_FLOW_CLIP_SECONDS}s PER SCENE):
Title: ${input.approvedScript.title}
Category: ${input.category}
Language: ${input.language}
Comedy Style: ${input.comedyStyle}
Allowed Cast (EXPLICITLY list only appearing characters in each scene's "characters" array): ${sceneCastNames.join(', ')}
Voice Presets: ${sceneVoicesSummary}
Opening Hook: ${input.approvedScript.openingHook}
Introduction: ${input.approvedScript.introduction}
Full Script:
${input.approvedScript.fullScript.slice(0, 32000)}
Comedy Beats: ${input.approvedScript.comedyBeats}
Visual Actions: ${input.approvedScript.visualActions}
Ending Punchline: ${input.approvedScript.endingPunchline}
CTA: ${input.approvedScript.callToAction}

Locked Character Visual References (preserve strictly; keep Priyanka and Senior Crush separate if both are selected):
${sceneCastBlock}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        maxOutputTokens: isLongForm ? 32768 : 12288,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              sceneNumber: { type: Type.INTEGER },
              title: { type: Type.STRING },
              durationSec: { type: Type.INTEGER },
              characters: { type: Type.ARRAY, items: { type: Type.STRING } },
              speaker: { type: Type.STRING },
              voicePreset: { type: Type.STRING },
              dialogue: { type: Type.STRING },
              actions: { type: Type.STRING },
              cameraDirection: { type: Type.STRING },
              background: { type: Type.STRING },
              soundEffects: { type: Type.STRING },
              videoPrompt: { type: Type.STRING },
            },
            required: [
              'sceneNumber',
              'title',
              'durationSec',
              'characters',
              'speaker',
              'voicePreset',
              'dialogue',
              'actions',
              'cameraDirection',
              'background',
              'soundEffects',
              'videoPrompt',
            ],
          },
        },
      },
    }),
  );

  const rawText = (response.text ?? '[]').trim();
  const parsed = parseLooseJson<Array<Omit<GeneratedSceneItem, 'startSec' | 'endSec'>>>(
    rawText,
    'Gemini',
    'scenes',
  );
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Gemini did not return any scenes.');
  }

  const seenSceneKeys = new Set<string>();
  const uniqueParsed = parsed.filter((sc) => {
    const t = String(sc?.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const d = String(sc?.dialogue || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const a = String(sc?.actions || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const key = `${t}|${d || a}`;
    if (t && seenSceneKeys.has(key)) return false;
    if (t) seenSceneKeys.add(key);
    return true;
  });

  let cursor = 0;
  return uniqueParsed.slice(0, MAX_EPISODE_CLIPS).map((scene, idx) => {
    const durationSec = Math.min(
      MAX_FLOW_CLIP_SECONDS,
      Math.max(2, Math.round(Number(scene.durationSec) || (isLongForm ? 8 : 6))),
    );
    const startSec = cursor;
    const endSec = cursor + durationSec;
    cursor = endSec;
    const chars =
      Array.isArray(scene.characters) && scene.characters.length > 0
        ? scene.characters.slice(0, 8)
        : ['J', 'SIVA', 'MEERA'];
    const promptWithHeader = enforceMandatoryPromptHeader(
      scene.videoPrompt || '',
      chars,
      input.language,
      input.voiceJ,
      input.voiceJK,
      durationSec,
    );
    return {
      sceneNumber: idx + 1,
      title: String(scene.title || `Scene ${idx + 1}`).slice(0, 140),
      startSec,
      endSec,
      durationSec,
      characters: chars,
      speaker: String(scene.speaker || chars.join(' & ')).slice(0, 80),
      voicePreset: String(
        scene.voicePreset ||
          (scene.speaker === 'J'
            ? input.voiceJ
            : /meera|jk/i.test(String(scene.speaker || ''))
              ? input.voiceJK
              : `J: ${input.voiceJ}, Meera: ${input.voiceJK}`),
      ).slice(0, 80),
      dialogue: String(scene.dialogue || '').slice(0, 2500),
      actions: String(scene.actions || '').slice(0, 2500),
      cameraDirection: String(scene.cameraDirection || '').slice(0, 800),
      background: String(scene.background || '').slice(0, 1000),
      soundEffects: String(scene.soundEffects || '').slice(0, 800),
      videoPrompt: promptWithHeader.slice(0, 6000),
    };
  });
}

export interface MetadataGenerationInput {
  storyTitle: string;
  idea: string;
  category: StoryCategoryServer;
  language: 'English' | 'Tamil';
  targetAudience: string;
  targetDurationSec: number;
  scriptText: string;
  punchline: string;
  channelHandle: string;
  location?: string;
  episodeNumber?: number;
}

export interface GeneratedMetadataResult {
  seoTitle: string;
  description: string;
  storySummary: string;
  lessonOrTakeaway: string;
  scriptureReference: string;
  callToAction: string;
  tags: string[];
  keywords: string[];
  longTailKeywords: string[];
  hashtags: string[];
  thumbnailPrompt: string;
  thumbnailTextIdea: string;
  searchIntent: string;
  promiseAlignment: string;
}

export async function generateYouTubeMetadata(input: MetadataGenerationInput): Promise<GeneratedMetadataResult> {
  const ai = getAiClient();

  const categoryGuidance =
    input.category === 'World Explorer Comedy'
      ? `CATEGORY: Travel & Adventure Comedy (Animated Travel + Comedy + Real Facts).
- Write curiosity-driven travel comedy titles without spoiling the funniest twist!
- Strong opening 2 lines in description teasing the funny travel disaster + real facts viewers will discover.
- Include Triple Circuit branding for ${input.channelHandle}.`
      : input.category === 'Bible Stories'
        ? `CATEGORY: Bible Stories.
- Write respectful, warm, curiosity-friendly Bible-story titles (<= 65 chars ideally, strict max 100).
- Include accurate biblical context, kid-friendly explanation, clear Bible lesson, and appropriate scriptureReference (e.g. "1 Samuel 17:45-47").
- Focus on authentic Bible keywords and hashtags.`
        : input.category === 'General Comedy'
          ? `CATEGORY: General Comedy.
- Write funny, curiosity-driven titles that pair seamlessly with a visual thumbnail (no spoiling the punchline!).
- Strong opening 2 lines in description (shows above the "Show more" fold).
- Include Triple Circuit branding for ${input.channelHandle} plus relevant comedy keywords & hashtags.`
          : `CATEGORY: ${input.category}.
- Write clear, curiosity-driven, honest titles paired with the thumbnail concept.
- Deliver a concise takeaway in the description and natural topical keywords.`;

  const systemInstruction = `You are a YouTube packaging & SEO strategist for "${input.channelHandle}" ("Triple Circuit" — "Three Engineers. Three Minds. Unlimited Fun!").
Draw upon modern human-in-the-loop packaging discipline:
- Evaluate Title + Thumbnail as ONE unified promise (do not duplicate the exact same words in title and thumbnail text; make them amplify each other).
- Perform real search-intent analysis and group keywords naturally (primary keywords + long-tail phrases).
- STRICTLY avoid keyword stuffing, misleading clickbait, or unsupported claims.
- Keep seoTitle concise and punchy (40-68 characters ideal, NEVER exceed 95 characters).
- Include the mandatory character consistency instruction inside thumbnailPrompt so John (J), Ram, and Siva (and any supporting cast) preserve their exact original faces, hair, clothing, and proportions.
${input.language === 'Tamil' ? 'Write title, description, CTA, and hashtags tailored for Tamil YouTube viewers (natural Tamil + helpful English/Tanglish discoverability terms where viewers search).' : 'Write natural, engaging English metadata.'}
${categoryGuidance}`;

  const prompt = `Generate complete YouTube SEO & packaging metadata for:
- Channel: ${input.channelHandle}
- Story Title: ${input.storyTitle}
- Story Idea: ${input.idea}
- Category: ${input.category}
- Language: ${input.language}
- Target Audience: ${input.targetAudience}
- Video Duration: ~${input.targetDurationSec}s
- Script Summary / Full Text:
${input.scriptText.slice(0, 6000)}
- Ending Punchline: ${input.punchline}

Locked Character Visual Specs for Thumbnail Prompt:
${LOCKED_CHARACTER_SPECS.J}
${LOCKED_CHARACTER_SPECS.RAM}
${LOCKED_CHARACTER_SPECS.SIVA}`;

  const response = await withRetry(() =>
    ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            seoTitle: { type: Type.STRING, description: 'YouTube video title (max 95 characters).' },
            description: { type: Type.STRING, description: 'Full structured YouTube description with strong hook lines, summary, takeaway, CTA, and hashtags.' },
            storySummary: { type: Type.STRING, description: '2-3 sentence summary of the story without spoiling the twist.' },
            lessonOrTakeaway: { type: Type.STRING, description: 'Core comedic insight, educational takeaway, or Bible lesson.' },
            scriptureReference: { type: Type.STRING, description: 'Relevant scripture reference if Bible Stories, otherwise empty string.' },
            callToAction: { type: Type.STRING, description: 'Specific viewer engagement prompt (comment/like/subscribe).' },
            tags: { type: Type.ARRAY, items: { type: Type.STRING }, description: '12-18 clean YouTube tags (no # prefix).' },
            keywords: { type: Type.ARRAY, items: { type: Type.STRING }, description: '6-10 core clustered search keywords.' },
            longTailKeywords: { type: Type.ARRAY, items: { type: Type.STRING }, description: '5-8 high-intent long-tail search phrases.' },
            hashtags: { type: Type.ARRAY, items: { type: Type.STRING }, description: '4-6 hashtags prefixed with #.' },
            thumbnailPrompt: { type: Type.STRING, description: '16:9 thumbnail image generation prompt preserving original Triple Circuit character faces and outfits.' },
            thumbnailTextIdea: { type: Type.STRING, description: '2-4 punchy words max for the thumbnail overlay (complementary to title, not repeating it).' },
            searchIntent: { type: Type.STRING, description: 'Explanation of viewer search/browse intent and target cluster.' },
            promiseAlignment: { type: Type.STRING, description: 'How the title, thumbnail concept, and opening hook deliver one honest unified promise.' },
          },
          required: [
            'seoTitle',
            'description',
            'storySummary',
            'lessonOrTakeaway',
            'scriptureReference',
            'callToAction',
            'tags',
            'keywords',
            'longTailKeywords',
            'hashtags',
            'thumbnailPrompt',
            'thumbnailTextIdea',
            'searchIntent',
            'promiseAlignment',
          ],
        },
      },
    }),
  );

  const rawText = (response.text ?? '').trim();
  if (!rawText) throw new Error('Gemini returned an empty metadata response.');
  const parsed = JSON.parse(rawText) as GeneratedMetadataResult;

  const cleanList = (arr: unknown, max: number, maxLen: number): string[] =>
    Array.isArray(arr)
      ? arr
          .map((item) => String(item ?? '').trim().slice(0, maxLen))
          .filter(Boolean)
          .slice(0, max)
      : [];

  return {
    seoTitle: String(parsed.seoTitle || input.storyTitle).trim().slice(0, 100),
    description: String(parsed.description || '').trim().slice(0, 5000),
    storySummary: String(parsed.storySummary || '').trim().slice(0, 1500),
    lessonOrTakeaway: String(parsed.lessonOrTakeaway || '').trim().slice(0, 1000),
    scriptureReference: String(parsed.scriptureReference || '').trim().slice(0, 300),
    callToAction: String(parsed.callToAction || '').trim().slice(0, 600),
    tags: cleanList(parsed.tags, 30, 75),
    keywords: cleanList(parsed.keywords, 20, 75),
    longTailKeywords: cleanList(parsed.longTailKeywords, 15, 115),
    hashtags: cleanList(parsed.hashtags, 12, 55).map((h) => (h.startsWith('#') ? h : `#${h.replace(/\s+/g, '')}`)),
    thumbnailPrompt: String(parsed.thumbnailPrompt || '').trim().slice(0, 3000),
    thumbnailTextIdea: String(parsed.thumbnailTextIdea || '').trim().slice(0, 120),
    searchIntent: String(parsed.searchIntent || '').trim().slice(0, 800),
    promiseAlignment: String(parsed.promiseAlignment || '').trim().slice(0, 800),
  };
}

export interface GenerateStoryIdeaInput {
  category: StoryCategoryServer;
  language: 'English' | 'Tamil';
  targetAudience: string;
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  characterProfiles?: Partial<ServerCharacterProfile>[];
  previousTitles?: string[];
  topicHint?: string;
  provider?: AIProvider;
  episodeNumber?: number;
  location?: string;
  previousEpisodeEnding?: string;
}

export interface GeneratedStoryIdeaResult {
  title: string;
  idea: string;
  location?: string;
  nextDestination?: string;
  generatedBy?: AIProvider;
  fallbackFrom?: AIProvider;
  fallbackNotice?: string;
}

export async function generateStoryIdea(
  input: GenerateStoryIdeaInput,
): Promise<GeneratedStoryIdeaResult> {
  const provider: AIProvider = input.provider || 'gemini';
  const avoidList = (input.previousTitles || []).filter(Boolean).slice(0, 15);
  const location = (input.location || '').trim();
  const durationLabel =
    input.targetDurationSec >= 60
      ? `${Math.floor(input.targetDurationSec / 60)}m ${input.targetDurationSec % 60}s`
      : `${input.targetDurationSec}s`;

  const categoryGuidance =
    input.category === 'World Explorer Comedy'
      ? `Create a standalone ${durationLabel} animated travel comedy story featuring funny travel chaos, 2–3 real verified facts, an unexpected twist, and a complete satisfying punchline ending.`
      : input.category === 'Bible Stories'
        ? 'Create a warm, faithful, kid- and family-friendly 2D cartoon story concept based on a real Bible story or scripture lesson, presented naturally through the Triple Circuit cast.'
        : input.category === 'Educational'
          ? 'Create a clever, surprising learning concept where Ram or John confidently gets something hilariously wrong and Siva or Meera explains the true fact with a funny payoff.'
          : input.category === 'General Comedy'
            ? 'Create a super relatable, punchy standalone comedy situation (IT/engineering/office/friendship/everyday chaos: setup -> escalation -> unexpected twist -> sharp visual/dialogue punchline) perfect for 2D cartoon animation.'
            : 'Create a creative, original 2D cartoon story concept with strong emotional or comedic payoff.';

  const languageGuidance =
    input.language === 'Tamil'
      ? `Write the title and story idea in natural, lively conversational Tamil script (avoid stiff textbook Tamil and avoid forced Tanglish—use English words only when natural in context).
${buildJjkTamilComedyRule(input.comedyStyle, Math.floor(Math.random() * 10) + 1)}`
      : 'Write both title and story idea in crisp, natural, punchy English. Highlight the Three Engineers friendship & engineering humour between John (J), Ram, and Siva and vary who kicks off the comedic mess vs who lands the twist.';

  const ideaCast = resolveCastProfiles({
    selectedCodes: input.characters,
    characterProfiles: input.characterProfiles,
    language: input.language,
  });
  const ideaCastNames = ideaCast.map((c) => c.name);
  const ideaCastBlock = buildCharacterPromptBlock(ideaCast, input.language, {
    includeVisuals: false,
    includeCatchphrases: true,
  });

  const systemInstruction = `You are the head story developer for the 2D cartoon YouTube channel "Triple Circuit" (@Triple_Circuit) — "Three Engineers. Three Minds. Unlimited Fun!".
Active Cast for this story (preserve locked personalities, engineering/office humour, relationships & dynamics; NEVER introduce unselected characters):
${ideaCastBlock}
${categoryGuidance}
${languageGuidance}
Make this a completely standalone, self-contained story with a satisfying ending—never part of an episodic numbered series.`;

  const prompt = `Invent ONE completely fresh, original standalone cartoon story concept and return JSON:
{
  "title": "Short catchy story title (max 110 chars)",
  "idea": "3-5 sentences covering the clear setup in an everyday, office, engineering, or friend setting, funny escalation among the Triple Circuit cast, an unexpected twist/reversal, and a strong satisfying final punchline.",
  "location": "${location}",
  "nextDestination": ""
}

Brief:
- Category: ${input.category}
- Language: ${input.language}
- Cast (STRICTLY ONLY THESE): ${ideaCastNames.join(', ')}
- Target Audience: ${input.targetAudience}
- Target Duration: ${input.targetDurationSec} seconds (${durationLabel})
- Combined Tone / Style: ${input.comedyStyle}
${input.topicHint?.trim() ? `- Optional Topic Hint: ${input.topicHint.trim()}` : '- Topic: Surprise me with a fresh, memorable, hilarious standalone premise.'}
${avoidList.length > 0 ? `- Avoid repeating these existing titles: ${avoidList.join(' | ')}` : ''}
- Freshness seed: ${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  let parsed: Partial<GeneratedStoryIdeaResult> | null = null;
  let actualProvider: AIProvider = provider;
  let fallbackFrom: AIProvider | undefined;
  let fallbackNotice: string | undefined;
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (provider === 'openai' || provider === 'anthropic') {
    const cooldownReason = getProviderCooldownReason(provider);
    if (cooldownReason && hasGemini) {
      actualProvider = 'gemini';
      fallbackFrom = provider;
      fallbackNotice = formatProviderFallbackNotice(provider, cooldownReason, 'generated story idea');
    } else {
      try {
        parsed =
          provider === 'openai'
            ? await callOpenAIJson<Partial<GeneratedStoryIdeaResult>>({
                systemInstruction,
                prompt,
                maxTokens: 900,
                label: 'story idea',
              })
            : await callAnthropicJson<Partial<GeneratedStoryIdeaResult>>({
                systemInstruction,
                prompt,
                maxTokens: 900,
                label: 'story idea',
              });
        clearProviderCooldown(provider);
      } catch (err) {
        markProviderCooldown(provider, err);
        if (hasGemini && isProviderFallbackableError(err)) {
          actualProvider = 'gemini';
          fallbackFrom = provider;
          fallbackNotice = formatProviderFallbackNotice(provider, err, 'generated story idea');
          console.warn(`[generateStoryIdea] ${fallbackNotice}`);
        } else {
          throw err;
        }
      }
    }
  }

  if (!parsed) {
    const ai = getAiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              idea: { type: Type.STRING },
              location: { type: Type.STRING },
              nextDestination: { type: Type.STRING },
            },
            required: ['title', 'idea', 'location', 'nextDestination'],
          },
        },
      }),
    );
    const rawText = (response.text ?? '').trim();
    parsed = parseJsonResponse<Partial<GeneratedStoryIdeaResult>>(rawText, 'story idea');
  }

  const title = String(parsed.title || '').trim().slice(0, 140);
  const idea = String(parsed.idea || '').trim().slice(0, 3000);
  if (!title || !idea) {
    throw new Error('Could not generate a complete story title and idea. Please try again.');
  }
  return {
    title,
    idea,
    location: String(parsed.location || location || '').trim().slice(0, 160),
    nextDestination: '',
    generatedBy: actualProvider,
    ...(fallbackFrom ? { fallbackFrom, fallbackNotice } : {}),
  };
}

function buildWavFromPcm16(
  pcmData: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16,
): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // AudioFormat 1 = PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]);
}

function ensurePlayableWavOrAudio(
  raw: Buffer,
  reportedMime?: string,
): { buffer: Buffer; mimeType: string } {
  const mime = (reportedMime || '').toLowerCase();

  // Already a RIFF/WAVE container? Validate/repair streaming chunk sizes (0 or 0xFFFFFFFF).
  if (
    raw.length >= 44 &&
    raw.subarray(0, 4).toString('ascii') === 'RIFF' &&
    raw.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    const fixed = Buffer.from(raw);
    const riffSize = fixed.readUInt32LE(4);
    if (riffSize === 0 || riffSize === 0xffffffff || riffSize > fixed.length - 8) {
      fixed.writeUInt32LE(Math.max(0, fixed.length - 8), 4);
    }
    // Locate the 'data' subchunk to patch streaming unknown length if present
    let offset = 12;
    while (offset + 8 <= fixed.length) {
      const id = fixed.subarray(offset, offset + 4).toString('ascii');
      const sz = fixed.readUInt32LE(offset + 4);
      if (id === 'data') {
        const remaining = fixed.length - (offset + 8);
        if (sz === 0 || sz === 0xffffffff || sz > remaining) {
          fixed.writeUInt32LE(Math.max(0, remaining), offset + 4);
        }
        break;
      }
      if (sz === 0 && id !== 'data') break;
      offset += 8 + sz + (sz % 2);
    }
    return { buffer: fixed, mimeType: 'audio/wav' };
  }

  // Known compressed container formats (MP3, OGG, WebM, MP4/M4A, FLAC)
  const isMp3 =
    mime.includes('mpeg') ||
    mime.includes('mp3') ||
    (raw.length >= 3 && raw.subarray(0, 3).toString('ascii') === 'ID3') ||
    (raw.length >= 2 && raw[0] === 0xff && (raw[1] & 0xe0) === 0xe0);
  if (isMp3) return { buffer: raw, mimeType: 'audio/mpeg' };

  if (mime.includes('ogg') || (raw.length >= 4 && raw.subarray(0, 4).toString('ascii') === 'OggS')) {
    return { buffer: raw, mimeType: 'audio/ogg' };
  }
  if (mime.includes('webm')) return { buffer: raw, mimeType: 'audio/webm' };
  if (mime.includes('mp4') || mime.includes('aac')) return { buffer: raw, mimeType: 'audio/mp4' };

  // Otherwise headerless raw 16-bit PCM (e.g., audio/L16;codec=pcm;rate=24000) — wrap in valid 44-byte WAV header
  const rateMatch = mime.match(/rate=(\d+)/);
  const sampleRate = rateMatch ? Math.min(96000, Math.max(8000, Number(rateMatch[1]))) : 24000;
  const chanMatch = mime.match(/channels=(\d+)/);
  const channels = chanMatch ? Math.min(2, Math.max(1, Number(chanMatch[1]))) : 1;

  // Ensure even byte count for 16-bit samples
  let pcm = raw.length % 2 === 1 ? raw.subarray(0, raw.length - 1) : raw;
  if (mime.includes('endianness=big')) {
    const swapped = Buffer.from(pcm);
    swapped.swap16();
    pcm = swapped;
  }

  return {
    buffer: buildWavFromPcm16(pcm, sampleRate, channels, 16),
    mimeType: 'audio/wav',
  };
}

export interface TtsSynthesisResult {
  buffer: Buffer;
  mimeType: string;
  provider: 'gemini' | 'openai';
  model: string;
  cached: boolean;
  fallbackReason?: string;
}

interface CachedTtsEntry {
  buffer: Buffer;
  mimeType: string;
  provider: 'gemini' | 'openai';
  model: string;
  fallbackReason?: string;
  expiresAt: number;
}

const TTS_CACHE_DIR = path.resolve(AUDIO_DIR, 'tts_cache');
const TTS_CACHE_MAX = 32;
const TTS_DISK_CACHE_MAX = 60;
const TTS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ttsPreviewCache = new Map<string, CachedTtsEntry>();
const ttsModelCooldownUntil = new Map<string, number>();

function hashTtsKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
}

function getCachedTts(key: string): TtsSynthesisResult | null {
  const entry = ttsPreviewCache.get(key);
  if (entry) {
    if (Date.now() <= entry.expiresAt) {
      ttsPreviewCache.delete(key);
      ttsPreviewCache.set(key, entry);
      return {
        buffer: entry.buffer,
        mimeType: entry.mimeType,
        provider: entry.provider,
        model: entry.model,
        cached: true,
        fallbackReason: entry.fallbackReason,
      };
    }
    ttsPreviewCache.delete(key);
  }

  // Check persistent disk cache so samples survive server restarts and never waste TTS quota
  try {
    const hash = hashTtsKey(key);
    const metaPath = path.join(TTS_CACHE_DIR, `${hash}.json`);
    if (fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
        ext: string;
        mimeType: string;
        provider: 'gemini' | 'openai';
        model: string;
        fallbackReason?: string;
      };
      const audioPath = path.join(TTS_CACHE_DIR, `${hash}${meta.ext}`);
      if (fs.existsSync(audioPath)) {
        const buffer = fs.readFileSync(audioPath);
        if (buffer.length >= 32) {
          ttsPreviewCache.set(key, {
            buffer,
            mimeType: meta.mimeType,
            provider: meta.provider,
            model: meta.model,
            fallbackReason: meta.fallbackReason,
            expiresAt: Date.now() + TTS_CACHE_TTL_MS,
          });
          return {
            buffer,
            mimeType: meta.mimeType,
            provider: meta.provider,
            model: meta.model,
            cached: true,
            fallbackReason: meta.fallbackReason,
          };
        }
      }
    }
  } catch {
    // Ignore corrupt cache entries and regenerate cleanly
  }
  return null;
}

function setCachedTts(key: string, value: Omit<TtsSynthesisResult, 'cached'>): void {
  if (ttsPreviewCache.size >= TTS_CACHE_MAX) {
    const oldest = ttsPreviewCache.keys().next().value;
    if (oldest) ttsPreviewCache.delete(oldest);
  }
  ttsPreviewCache.set(key, {
    ...value,
    expiresAt: Date.now() + TTS_CACHE_TTL_MS,
  });

  try {
    fs.mkdirSync(TTS_CACHE_DIR, { recursive: true });
    const hash = hashTtsKey(key);
    const ext = value.mimeType === 'audio/mpeg' ? '.mp3' : value.mimeType === 'audio/ogg' ? '.ogg' : '.wav';
    fs.writeFileSync(path.join(TTS_CACHE_DIR, `${hash}${ext}`), value.buffer);
    fs.writeFileSync(
      path.join(TTS_CACHE_DIR, `${hash}.json`),
      JSON.stringify({
        ext,
        mimeType: value.mimeType,
        provider: value.provider,
        model: value.model,
        fallbackReason: value.fallbackReason,
        savedAt: Date.now(),
      }),
    );

    // Lightweight pruning if cache grows beyond limit
    const metaFiles = fs.readdirSync(TTS_CACHE_DIR).filter((f) => f.endsWith('.json'));
    if (metaFiles.length > TTS_DISK_CACHE_MAX) {
      const sorted = metaFiles
        .map((f) => ({ f, mtime: fs.statSync(path.join(TTS_CACHE_DIR, f)).mtimeMs }))
        .sort((a, b) => a.mtime - b.mtime);
      const toRemove = sorted.slice(0, metaFiles.length - TTS_DISK_CACHE_MAX);
      for (const item of toRemove) {
        const stem = item.f.replace(/\.json$/, '');
        for (const suffix of ['.json', '.wav', '.mp3', '.ogg']) {
          const target = path.join(TTS_CACHE_DIR, `${stem}${suffix}`);
          if (fs.existsSync(target)) fs.unlinkSync(target);
        }
      }
    }
  } catch {
    // Disk cache is best-effort
  }
}

function parseQuotaCooldownMs(rawErrorMsg: string): { isQuota: boolean; isDaily: boolean; waitMs: number; humanRetry: string } {
  const isQuota = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(rawErrorMsg);
  const isDaily = /PerDay|requests per day|GenerateRequestsPerDay/i.test(rawErrorMsg);
  const retryTextMatch = rawErrorMsg.match(/Please retry in ([0-9]+h[0-9]+m|[0-9]+m[0-9]+s|[0-9]+(?:\.[0-9]+)?s)/i);
  const retrySecMatch = rawErrorMsg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  const delaySec = retrySecMatch ? Number(retrySecMatch[1]) : isDaily ? 3600 : 45;
  const waitMs = Math.min(Math.max(delaySec * 1000, 15_000), 2 * 60 * 60 * 1000);
  const humanRetry = retryTextMatch
    ? retryTextMatch[1].replace(/\.[0-9]+s$/, 's')
    : isDaily
      ? 'later today'
      : 'about a minute';
  return { isQuota, isDaily, waitMs, humanRetry };
}

async function callGeminiTtsModel(params: {
  model: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  text: string;
  voiceName: string;
  style: string;
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const ttsAi = getTtsClient();
  const response = await withRetry(() =>
    ttsAi.models.generateContent({
      model: params.model,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: params.text,
              speechMetadata: {
                style: params.style,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: params.voiceName },
          },
        },
      },
    }),
  );

  const parts = response.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p) => Boolean(p.inlineData?.data));
  const base64Audio = audioPart?.inlineData?.data;
  const reportedMime = audioPart?.inlineData?.mimeType;

  if (!base64Audio) {
    throw new Error('TTS model did not return audio data.');
  }
  const rawBuffer = Buffer.from(base64Audio, 'base64');
  if (rawBuffer.length < 32) {
    throw new Error('TTS model returned an empty audio clip.');
  }
  return ensurePlayableWavOrAudio(rawBuffer, reportedMime);
}

export async function synthesizeVoicePreview(params: {
  text: string;
  voiceName: string;
  style?: string;
}): Promise<TtsSynthesisResult> {
  const cleanText = params.text.trim().slice(0, 1200);
  if (!cleanText) throw new Error('Dialogue text is required for voice synthesis.');

  const cleanVoice = params.voiceName.trim();
  const cleanStyle =
    (params.style || '').trim() ||
    'Expressive, clear 2D cartoon animation voice with natural comedic timing';
  const cacheKey = `${cleanVoice}|${cleanStyle}|${cleanText}`;

  const cached = getCachedTts(cacheKey);
  if (cached) return cached;

  const geminiModels: Array<'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts'> = [
    'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-tts',
  ];

  let quotaHitMessage = '';
  let lastError: unknown = null;
  let usedFallback = false;

  if (process.env.GEMINI_API_KEY?.trim()) {
    for (const model of geminiModels) {
      const coolUntil = ttsModelCooldownUntil.get(model) || 0;
      if (Date.now() < coolUntil) {
        usedFallback = true;
        continue;
      }
      try {
        const audio = await callGeminiTtsModel({
          model,
          text: cleanText,
          voiceName: cleanVoice,
          style: cleanStyle,
        });
        const entry: Omit<TtsSynthesisResult, 'cached'> = {
          buffer: audio.buffer,
          mimeType: audio.mimeType,
          provider: 'gemini',
          model,
          fallbackReason: usedFallback ? 'Gemini Flash TTS (Lite daily quota reached)' : undefined,
        };
        setCachedTts(cacheKey, entry);
        return { ...entry, cached: false };
      } catch (err) {
        lastError = err;
        const raw = err instanceof Error ? err.message : String(err);
        const q = parseQuotaCooldownMs(raw);
        if (q.isQuota) {
          ttsModelCooldownUntil.set(model, Date.now() + q.waitMs);
          usedFallback = true;
          quotaHitMessage = q.isDaily
            ? `Gemini TTS free-tier daily limit reached (resets in ${q.humanRetry}).`
            : `Gemini TTS rate limit reached (retry in ${q.humanRetry}).`;
          continue;
        }
        // Try next Gemini TTS model on transient errors before giving up
        usedFallback = true;
      }
    }
  }

  // Fallback to OpenAI TTS if configured on server and not in billing cooldown
  if (process.env.OPENAI_API_KEY?.trim() && !getProviderCooldownReason('openai')) {
    try {
      const openaiAudio = await callOpenAiTts({
        text: cleanText,
        voiceName: cleanVoice,
        style: cleanStyle,
      });
      clearProviderCooldown('openai');
      const entry: Omit<TtsSynthesisResult, 'cached'> = {
        buffer: openaiAudio.buffer,
        mimeType: openaiAudio.mimeType,
        provider: 'openai',
        model: openaiAudio.model,
        fallbackReason: quotaHitMessage
          ? 'OpenAI TTS preview (Gemini daily limit reached)'
          : 'OpenAI TTS preview',
      };
      setCachedTts(cacheKey, entry);
      return { ...entry, cached: false };
    } catch (openaiErr) {
      markProviderCooldown('openai', openaiErr);
      if (!quotaHitMessage) lastError = openaiErr;
      else {
        const oMsg = openaiErr instanceof Error ? openaiErr.message : String(openaiErr);
        throw new Error(
          `${quotaHitMessage} OpenAI fallback also unavailable (${oMsg}). Use Browser Voice below to audition timing immediately.`,
        );
      }
    }
  }

  if (quotaHitMessage) {
    throw new Error(
      `${quotaHitMessage} Add billing or wait for reset, or use Browser Voice below to audition timing.`,
    );
  }
  if (lastError instanceof Error) throw lastError;
  throw new Error('Gemini API key is not configured on the server. Please attach one in Settings > Secrets.');
}

export { MANDATORY_PROMPT_HEADER, LOCKED_CHARACTER_SPECS };
