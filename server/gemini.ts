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

export const MAX_FLOW_CLIP_SECONDS = 10;
export const MAX_EPISODE_CLIPS = 60;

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

const SCREENPLAY_FORMAT_RULE = `CRITICAL FORMATTING FOR "fullScript" (NO "|" PIPE DIVIDERS EVER — EVERY SCENE STRICTLY <= ${MAX_FLOW_CLIP_SECONDS} SECONDS!):
Write MORE individual, self-contained scenes so EVERY single scene lasts between 4 and ${MAX_FLOW_CLIP_SECONDS} seconds (NEVER > ${MAX_FLOW_CLIP_SECONDS}s per scene). Separate EVERY scene with a blank line and put EVERY element on its OWN line using this exact readable screenplay template:

[00:00 - 00:08] SCENE 1 — Setting & Scene Title (Cold Open / Continuation)
ACTION: Single clear camera angle, landmark visuals, and matching character movement for this 8s clip.
FACT: One short verified fact when applicable (omit if no fact in this beat).
J (Smile): One short, snappy spoken line that fits cleanly inside this scene.
JK (Laughing): Quick witty reply (keep total spoken words for the whole scene short enough for <= 10s!).
SFX: Ambient sound or cartoon reaction cue.

[00:08 - 00:17] SCENE 2 — Next Moment or Camera Beat (Exploration / Vlog Beat)
ACTION: ...
J (Talking): ...
JK (Normal): ...
SFX: ...

Do NOT mash multiple scenes onto one line. Do NOT use "|" pipe symbols between scenes. NEVER write a scene window longer than ${MAX_FLOW_CLIP_SECONDS} seconds (e.g., never [00:00 - 00:25]). Every speaker line MUST start on a fresh line as "J (Expression):", "JK (Expression):", or "Narrator:".`;

export function calculateRecommendedSceneCount(targetDurationSec: number): number {
  const targetSec = Math.min(360, Math.max(10, Math.round(targetDurationSec)));
  const isLongForm = targetSec > 45;
  const avgSec = isLongForm ? 8.5 : 7;
  const minRequired = Math.ceil(targetSec / MAX_FLOW_CLIP_SECONDS);
  return Math.min(MAX_EPISODE_CLIPS - 5, Math.max(minRequired, Math.round(targetSec / avgSec)));
}

function buildJjkTamilComedyRule(comedyStyle: string, seedNum = 1): string {
  const roleRotation =
    seedNum % 2 === 0
      ? 'ROLE DYNAMIC THIS TIME: Let JK kick off the plan or get confidently mistaken, while J is unexpectedly clever or turns the tables with the final punchline!'
      : 'ROLE DYNAMIC THIS TIME: Let J jump into an impulsive/dramatic plan and JK escalate with quick-witted teasing—or let both best friends team up into shared chaos!';
  return `J & JK TAMIL COMEDY SCRIPTWRITING RULES (MUST FOLLOW):
- BEST-FRIEND RELATIONSHIP: J & JK are lifelong best friends (NOT a romantic couple). Humour comes from teasing, teamwork, playful arguments, misunderstandings, and mutual loyalty.
- ALTERNATE TROUBLEMAKERS: ${roleRotation} Never make J always foolish or JK always right.
- SPEAKABLE CONVERSATIONAL TAMIL (NO FORCED TANGLISH): Write natural, lively spoken Tamil dialogue that voice actors/TTS can deliver effortlessly—avoid stiff textbook Tamil. Default to Tamil words; use English words ONLY when naturally spoken in that setting or for familiar tech/product terms.
- MIX 2–3 COMEDY STYLES PURPOSEFULLY (for "${comedyStyle}"): Blend Chennai conversational rhythm, village-flavoured warmth (if setting suits, never caricature rural people), cinema-style dramatic pauses/parody (no copying real movies/actors), situational escalation, teasing sarcasm, misunderstanding, visual slapstick, or clear Tamil wordplay—never cram everything at once.
- 100% ORIGINAL & BROAD YOUTUBE SAFE: Never copy dialogues, catchphrases, or routines from movies, comedians, or existing memes. Keep humour warm, clean, and universally understandable.
- FOCUS ON J & JK ONLY: Do not add extra speaking characters unless the story premise explicitly calls for them.`;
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
  const wps = input.language === 'Tamil' ? (isLongForm ? 1.65 : 1.8) : (isLongForm ? 2.0 : 2.2);
  const targetWords = Math.round(targetSec * wps);
  const maxWordsPerScene = input.language === 'Tamil' ? 16 : 20;
  const minSceneSec = isLongForm ? 6 : 4;
  const recommendedScenes = calculateRecommendedSceneCount(targetSec);

  const epNum = input.episodeNumber && input.episodeNumber >= 1 ? Math.round(input.episodeNumber) : 1;
  const location = (input.location || '').trim() || 'India — Tamil Nadu (Chennai & Mahabalipuram)';
  const prevEnding = (input.previousEpisodeEnding || '').trim();
  const plannedNext = (input.nextDestination || '').trim();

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
      ? `Write all spoken dialogue, title, opening hook, punchline, cliffhanger, and CTA in natural, speakable conversational Tamil script (speaker labels matching ONLY the active cast: ${castNames.map((n) => `"${n} (Expression):"`).join(', ')}). Avoid textbook Tamil and avoid forced Tanglish (use English terms only if natural in context). Keep ACTION/FACT/SFX cues clear and concise.\n${buildJjkTamilComedyRule(input.comedyStyle, epNum)}`
      : `Write crisp, natural, lively spoken English crafted for animated voice acting (${voicesSummary}). Keep J & JK as playful best friends (not a romantic couple) and alternate who drives the comedy vs lands the final punchline.`;

  const categoryRule = isWorldTravel
    ? `ALL-IN-ONE WORLD EXPLORER FORMAT (combine ALL of these in ONE cohesive episode about ONE place — ${location}):
1. Funny Travel Adventure: J & JK actually explore the landmarks, local food, transport, and hidden quirks of ${location}.
2. Real Verified Facts: Weave 4 to 6 accurate, fascinating, verifiable facts (history, architecture, geography, food, records, culture) naturally into the adventure using FACT: lines and JK's clever explanations. Never invent fake statistics.
3. Comedy Vlog Energy: Moments where J talks directly to the handheld vlog camera, bragging confidently before hilariously getting proved wrong.
4. Educational Payoff: Viewers finish genuinely learning something cool about ${location}.
5. Animated Travel Documentary Feel: Vivid establishing shots, map transitions, and atmospheric SFX of ${location}.
6. Comedy Banter: Classic J (overconfident, enthusiastic) vs JK (sharp, witty, deadpan) escalation, mid-episode twist, and big laugh punchline.`
    : input.category === 'Bible Stories'
      ? `Keep the biblical context accurate, respectful, warm, and kid-friendly, with an authentic encouraging takeaway and relevant scripture reference.`
      : input.category === 'General Comedy'
        ? `Follow a sharp comedy arc: establish the relatable situation, escalate the joke, drop an unexpected twist, and land a clear visual or dialogue punchline before the CTA.`
        : `Keep the story engaging, accurate, structured (beginning, development, twist/insight, satisfying ending), and visually expressive.`;

  const continuityRule = prevEnding
    ? `STRICT EPISODE CONTINUITY (MANDATORY):
This is Episode ${epNum}. It MUST directly continue from the ending of the previous episode:
"${prevEnding}"
Open Scene 1 immediately picking up from that exact moment/gag/travel transition, then launch into exploring ${location}.`
    : isWorldTravel
      ? `SERIES LAUNCH (Episode ${epNum}):
J & JK kick off their around-the-world animated adventure right at their starting point: ${location}! Establish their goal of exploring the whole world one hilarious stop at a time.`
      : `Standalone Episode ${epNum} opening cleanly with a high-retention hook.`;

  const endingRule = isWorldTravel
    ? `ENDING BRIDGE & CONTINUITY HOOK:
End the episode with (a) a big comedy punchline about ${location}, (b) a natural J & JK (@J-and-JK) CTA, and (c) a concrete travel cliffhanger / transition where J & JK pack up, check a ticket/map/sign, or accidentally trigger their departure toward their NEXT world destination${plannedNext ? ` (${plannedNext})` : ' (suggest a logical nearby next stop on their world journey)'} so Episode ${epNum + 1} picks up right there!`
    : `Include a brief endingCliffhanger note and suggested nextDestination so the next episode can continue directly from where J & JK leave off.`;

  const systemInstruction = `You are the head cartoon comedy & animated travel documentary writer for "J & JK" (YouTube channel @J-and-JK).
Apply high-retention YouTube storytelling discipline:
- Immediate visual + spoken hook in the first 3–5 seconds using a named hook formula (e.g., Continuation Callback, Instant Chaos, Bold Claim, Pattern Interrupt, Mystery Landmark).
- Structure into ~${recommendedScenes} separate, contiguous, self-contained timed scenes totaling ~${targetSec} seconds (${targetMinsLabel}).
- STRICT GOOGLE FLOW 10-SECOND SCENE RULE: Each individual SCENE in "fullScript" MUST be ${minSceneSec} to ${MAX_FLOW_CLIP_SECONDS} seconds long (NEVER exceed ${MAX_FLOW_CLIP_SECONDS} seconds in a single scene timestamp window!). Add MORE numbered scenes instead of making any scene longer than ${MAX_FLOW_CLIP_SECONDS}s so every scene matches 1-to-1 with one Google Flow video clip (perfect audio/lip-sync & character continuity without post-splitting).
- Per-scene dialogue budget: keep each scene to 1–2 crisp spoken lines (max ~${maxWordsPerScene} spoken words per scene) so voice audio matches the exact character action in that <=${MAX_FLOW_CLIP_SECONDS}s clip.
- Aim for approximately ${targetWords} TOTAL SPOKEN WORDS across the entire episode so voice pacing lands right around ${targetMinsLabel}.
- Never redesign characters J or JK. Use their locked cartoon expressions (Smile, Laughing, Angry, Sad, Cry, Abnormal/Shocked, Normal, Walking, Talking, Running).
- Keep ACTION/SFX cues concise (1 crisp line per scene) so all ~${recommendedScenes} scenes are complete and lively.
${categoryRule}
${continuityRule}
${endingRule}
${languageRule}
${SCREENPLAY_FORMAT_RULE}`;

  const prompt = `Create a complete, approval-ready cartoon episode script returning a JSON object with these exact keys:
{
  "title": string (catchy episode title, max 140 chars),
  "hookFormula": string (short name of the opening hook technique),
  "openingHook": string (the opening 0-5s visual & spoken hook line),
  "introduction": string (2-3 sentence setup explaining where J & JK are and how it links to the prior episode),
  "fullScript": string (complete newline-separated screenplay covering 00:00 to ${Math.floor(targetSec / 60)
    .toString()
    .padStart(2, '0')}:${(targetSec % 60).toString().padStart(2, '0')} across ~${recommendedScenes} standalone scenes of ${minSceneSec}-${MAX_FLOW_CLIP_SECONDS}s EACH — NEVER > ${MAX_FLOW_CLIP_SECONDS}s per scene, NO "|" separators!),
  "comedyBeats": string (numbered newline-separated list: "1. ...\\n2. ...\\n3. ..."),
  "visualActions": string (numbered newline-separated list of key facial reactions, props, and camera beats),
  "realFacts": string (numbered newline-separated list of the real verified facts included in this episode),
  "endingPunchline": string (final funny twist/punchline dialogue and reaction),
  "endingCliffhanger": string (2-3 sentences describing the EXACT final scene/ending state so Episode ${epNum + 1} continues directly from here),
  "nextDestination": string (the single next place J & JK head toward in Episode ${epNum + 1}, e.g. "India — Kerala Backwaters"),
  "callToAction": string (short natural CTA for J & JK / @J-and-JK asking viewers to subscribe & vote/guess the next stop),
  "estimatedDurationSec": number (realistic duration in seconds, close to ${targetSec})
}

Episode Brief:
- Episode Number: Episode ${epNum}
- Featured Single Place / Location: ${location}
- Working Title: ${input.title}
- Story Idea: ${input.idea}
- Category: ${input.category}
- Language: ${input.language}
- Target Audience: ${input.targetAudience}
- Target Duration: ${targetSec} seconds (${targetMinsLabel})
- Combined Tone / Style: ${input.comedyStyle}
- Characters Included (STRICTLY ONLY THESE): ${castNames.join(', ')}
- Locked Voices: ${voicesSummary}
${prevEnding ? `- Previous Episode Ending (CONTINUE DIRECTLY FROM THIS): ${prevEnding}` : '- Previous Episode Ending: None (Series premiere starting in India — Tamil Nadu)'}
${plannedNext ? `- Planned Next Episode Destination: ${plannedNext}` : ''}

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
    endingCliffhanger: String(parsed.endingCliffhanger || continuity?.endingPunchline || draftEnding)
      .trim()
      .slice(0, 1500),
    nextDestination: String(parsed.nextDestination || plannedNext || '').trim().slice(0, 160),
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

  const systemInstruction = `You are a master animation comedy dialogue doctor polishing a script for YouTube channel "J & JK" (@J-and-JK).
Your job:
1. Sharpen dialogue for ONLY the active cast (${polishCastNames.join(', ')}) so every character sounds distinct, funny, witty, rhythmic, and alive for voice acting (${polishVoices}).
2. Preserve EVERY real educational/travel fact, every scene timestamp window, and the target runtime (~${targetSec}s). Keep EVERY single scene strictly <= ${MAX_FLOW_CLIP_SECONDS} seconds (never merge scenes into > ${MAX_FLOW_CLIP_SECONDS}s blocks, and keep each scene's dialogue concise enough to speak naturally inside its <= ${MAX_FLOW_CLIP_SECONDS}s clip!). If any draft scene is longer than ${MAX_FLOW_CLIP_SECONDS}s, rewrite it as consecutive standalone <= ${MAX_FLOW_CLIP_SECONDS}s scenes with matched action & dialogue.
3. Preserve strict continuity with the previous episode ending and keep the ending cliffhanger bridging cleanly to the next stop.
4. Keep J & JK as recurring best friends (not a romantic couple), alternating who initiates trouble vs who delivers the punchline. Keep Priyanka and Senior Crush strictly separate if both appear. Do NOT add unselected characters.
5. ${
    input.language === 'Tamil'
      ? 'Keep spoken dialogue in natural, speakable conversational Tamil script (no stiff formal Tamil, no forced Tanglish—use English words only when natural in context) with snappy comedic rhythm.'
      : 'Keep spoken dialogue in natural, punchy conversational English.'
  }
${SCREENPLAY_FORMAT_RULE}`;

  const prompt = `Polish the dialogue and clean up the screenplay formatting of this episode script. Return a single JSON object with keys:
{
  "openingHook": string,
  "fullScript": string (clean newline-separated screenplay — NEVER "|" pipe dividers),
  "endingPunchline": string,
  "endingCliffhanger": string,
  "callToAction": string,
  "polishSummary": string (1 short sentence summarizing what was improved)
}

Context:
- Title: ${input.draft.title}
- Location: ${input.location || 'General'}
- Target Duration: ${targetSec} seconds
${input.previousEpisodeEnding ? `- Prior Episode Ending (keep continuity intact): ${input.previousEpisodeEnding}` : ''}
${input.draft.nextDestination ? `- Next Episode Destination: ${input.draft.nextDestination}` : ''}
${input.polishNote?.trim() ? `- Creator's Specific Polish Request: ${input.polishNote.trim()}` : '- Polish Goal: Punch up jokes, smooth conversational flow, balance J & JK banter, and ensure readable screenplay line breaks.'}

Current Draft:
Opening Hook: ${input.draft.openingHook}
Introduction: ${input.draft.introduction}
Real Facts: ${input.draft.realFacts || ''}
Full Script:
${input.draft.fullScript}
Ending Punchline: ${input.draft.endingPunchline}
Ending Cliffhanger: ${input.draft.endingCliffhanger || ''}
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
  const safeSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(clipDurationSec || 8)));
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
  characters: string[],
  language: 'English' | 'Tamil',
  voiceJ: string,
  voiceJK: string,
  durationSec?: number,
): string {
  const safeSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(durationSec || 8)));
  const normalized = sanitizePromptClipDuration(rawPrompt, safeSec);
  const hasHeader = normalized.toLowerCase().includes('refer the uploaded image');
  const durationLine = `Clip duration: ${safeSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per generated clip).`;
  const hasDurationRuleLine = /google flow max 10s per generated clip/i.test(normalized);

  const voiceParts: string[] = [];
  const charBlock: string[] = [];
  for (const ch of characters) {
    const profile = getCanonicalCharacter(ch);
    if (profile) {
      charBlock.push(profile.visualTraits);
      const voice =
        profile.code === 'J'
          ? voiceJ
          : profile.code === 'JK'
            ? voiceJK
            : language === 'Tamil'
              ? profile.tamilVoice
              : profile.englishVoice;
      voiceParts.push(`${profile.name}: ${voice}`);
    }
  }
  const voiceLine =
    voiceParts.length > 0
      ? language === 'English'
        ? `Voice consistency: ${voiceParts.join('; ')}.`
        : `Voice consistency (Tamil): ${voiceParts.join('; ')}.`
      : language === 'English'
        ? `Voice consistency: J uses ${voiceJ} voice; JK uses ${voiceJK} voice.`
        : `Voice consistency (Tamil): J uses ${voiceJ} preset; JK uses ${voiceJK} preset.`;

  if (hasHeader) {
    if (hasDurationRuleLine || durationSec === undefined) {
      return normalized;
    }
    const lines = normalized.split('\n');
    const insertIdx = Math.min(4, lines.length);
    lines.splice(insertIdx, 0, durationLine);
    return lines.join('\n');
  }

  return [
    MANDATORY_PROMPT_HEADER,
    durationLine,
    '',
    charBlock.length > 0 ? `Character Lock:\n${charBlock.join('\n')}` : '',
    voiceLine,
    '',
    normalized,
  ]
    .filter((section) => section !== '')
    .join('\n');
}

export async function generateScenePrompts(input: ScenePromptInput): Promise<GeneratedSceneItem[]> {
  const ai = getAiClient();
  const totalSec = Math.min(360, Math.max(10, Math.round(input.targetDurationSec)));
  const isLongForm = totalSec > 45;
  const minClipSec = isLongForm ? 6 : 4;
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

  const systemInstruction = `You are a senior 2D cartoon animation director creating precise Google Flow video generation prompts for "J & JK Creators".
CRITICAL GOOGLE FLOW PRODUCTION RULES:
1. HARD 10-SECOND LIMIT PER SCENE CLIP: Google Flow generates a MAXIMUM of ${MAX_FLOW_CLIP_SECONDS} seconds per clip. Every single item in your JSON array MUST be ONE complete, self-contained Google Flow scene with durationSec strictly between ${minClipSec} and ${maxClipSec} seconds (NEVER > ${MAX_FLOW_CLIP_SECONDS}).
2. NEVER write a single "videoPrompt" requesting more than ${MAX_FLOW_CLIP_SECONDS} seconds (no "12s", "15 seconds", "20-second clip", "30s scene", etc.).
3. 1-TO-1 MATCH WITH SCRIPT SCENES (AUDIO + CHARACTER SYNC): Convert each scene from the approved script into its own complete <=${MAX_FLOW_CLIP_SECONDS}s prompt where the character pose, expression, lip-sync, and short spoken dialogue belong together naturally. If a legacy script happens to have a scene longer than ${MAX_FLOW_CLIP_SECONDS}s, author fresh, separate, standalone <=${MAX_FLOW_CLIP_SECONDS}s scenes (each with its own clear action and matching short dialogue — never mid-sentence cuts!) so you reach ~${recommendedScenes} total scenes covering ~${totalSec}s.
4. Preserve 100% character consistency for ONLY the selected cast (${sceneCastNames.join(', ')}). NEVER alter any character's face, hair, clothing, colors, accessories, or body proportions. NEVER include unselected characters.
5. Every scene's "videoPrompt" MUST begin with these EXACT 4 lines verbatim:
${MANDATORY_PROMPT_HEADER}
6. Immediately after those 4 lines, write: "Clip duration: <durationSec> seconds (Google Flow max 10s per generated clip)." followed by concise, production-ready details (16:9 clean 2D flat-shaded cartoon animation style, exact character lock for whichever selected cast members appear, setting/background, camera framing & movement, step-by-step character pose/expression matching the spoken dialogue, exact spoken dialogue for ONLY this <=10s scene with lip-sync & voice preset, and sound effects/lighting). Keep each "videoPrompt" crisp (~400–800 chars) so all scenes stay complete.
7. Keep each scene's spoken dialogue short enough to speak naturally inside its <=${MAX_FLOW_CLIP_SECONDS}s durationSec (${input.language === 'Tamil' ? 'natural Tamil script dialogue' : 'natural English dialogue'}).
8. STRICT SCENE CONTINUITY: Track every character's indoor/outdoor position, held props, clothing condition (wet stays wet until changed), door/window status, and weather across clips. Never teleport characters or write indoor dialogue assuming they are outdoors.
${loadSceneContinuitySkill().slice(0, 1800)}`;

  const prompt = `Approved Script to convert into ~${recommendedScenes} standalone Google Flow scene prompts (total ~${totalSec}s; STRICT MAXIMUM ${MAX_FLOW_CLIP_SECONDS} SECONDS PER SCENE — add more standalone scenes instead of any scene > ${MAX_FLOW_CLIP_SECONDS}s):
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
    const chars = Array.isArray(scene.characters) && scene.characters.length > 0 ? scene.characters.slice(0, 8) : ['J', 'JK'];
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
          (scene.speaker === 'J' ? input.voiceJ : scene.speaker === 'JK' ? input.voiceJK : `J: ${input.voiceJ}, JK: ${input.voiceJK}`),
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
      ? `CATEGORY: World Explorer Comedy (Animated Travel Documentary + Comedy Vlog + Real Facts).
- Write curiosity-driven travel comedy titles naming the destination clearly (${input.location || 'the featured place'}) without spoiling the funniest twist!
- Mention the episode number (Ep ${input.episodeNumber || 1}) naturally where helpful for binge-watching continuity.
- Strong opening 2 lines in description teasing the funny travel disaster + real facts viewers will discover.
- Include destination travel keywords, animated documentary keywords, comedy vlog keywords, and J & JK series branding for ${input.channelHandle}.`
      : input.category === 'Bible Stories'
        ? `CATEGORY: Bible Stories.
- Write respectful, warm, curiosity-friendly Bible-story titles (<= 65 chars ideally, strict max 100).
- Include accurate biblical context, kid-friendly explanation, clear Bible lesson, and appropriate scriptureReference (e.g. "1 Samuel 17:45-47").
- Focus on authentic Bible keywords and hashtags.`
        : input.category === 'General Comedy'
          ? `CATEGORY: General Comedy.
- Write funny, curiosity-driven titles that pair seamlessly with a visual thumbnail (no spoiling the punchline!).
- Strong opening 2 lines in description (shows above the "Show more" fold).
- Include J & JK series branding for ${input.channelHandle} plus relevant comedy keywords & hashtags.`
          : `CATEGORY: ${input.category}.
- Write clear, curiosity-driven, honest titles paired with the thumbnail concept.
- Deliver a concise takeaway in the description and natural topical keywords.`;

  const systemInstruction = `You are a YouTube packaging & SEO strategist for "${input.channelHandle}" ("J & JK Creators").
Draw upon modern human-in-the-loop packaging discipline:
- Evaluate Title + Thumbnail as ONE unified promise (do not duplicate the exact same words in title and thumbnail text; make them amplify each other).
- Perform real search-intent analysis and group keywords naturally (primary keywords + long-tail phrases).
- STRICTLY avoid keyword stuffing, misleading clickbait, or unsupported claims.
- Keep seoTitle concise and punchy (40-68 characters ideal, NEVER exceed 95 characters).
- Include the mandatory character consistency instruction inside thumbnailPrompt so J and JK preserve their exact original faces, hair, clothing, and proportions.
${input.language === 'Tamil' ? 'Write title, description, CTA, and hashtags tailored for Tamil YouTube viewers (natural Tamil + helpful English/Tanglish discoverability terms where viewers search).' : 'Write natural, engaging English metadata.'}
${categoryGuidance}`;

  const prompt = `Generate complete YouTube SEO & packaging metadata for:
- Channel: ${input.channelHandle}
${input.episodeNumber ? `- Episode Number: Episode ${input.episodeNumber}` : ''}
${input.location ? `- Featured Destination: ${input.location}` : ''}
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
${LOCKED_CHARACTER_SPECS.JK}`;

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
            storySummary: { type: Type.STRING, description: '2-3 sentence summary of the episode without spoiling the twist.' },
            lessonOrTakeaway: { type: Type.STRING, description: 'Core comedic insight, educational takeaway, or Bible lesson.' },
            scriptureReference: { type: Type.STRING, description: 'Relevant scripture reference if Bible Stories, otherwise empty string.' },
            callToAction: { type: Type.STRING, description: 'Specific viewer engagement prompt (comment/like/subscribe).' },
            tags: { type: Type.ARRAY, items: { type: Type.STRING }, description: '12-18 clean YouTube tags (no # prefix).' },
            keywords: { type: Type.ARRAY, items: { type: Type.STRING }, description: '6-10 core clustered search keywords.' },
            longTailKeywords: { type: Type.ARRAY, items: { type: Type.STRING }, description: '5-8 high-intent long-tail search phrases.' },
            hashtags: { type: Type.ARRAY, items: { type: Type.STRING }, description: '4-6 hashtags prefixed with #.' },
            thumbnailPrompt: { type: Type.STRING, description: '16:9 thumbnail image generation prompt preserving original J & JK faces and outfits.' },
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
  const epNum = input.episodeNumber && input.episodeNumber >= 1 ? Math.round(input.episodeNumber) : 1;
  const location = (input.location || '').trim() || 'India — Tamil Nadu (Chennai & Mahabalipuram)';
  const prevEnding = (input.previousEpisodeEnding || '').trim();
  const durationLabel =
    input.targetDurationSec >= 60
      ? `${Math.floor(input.targetDurationSec / 60)}m ${input.targetDurationSec % 60}s`
      : `${input.targetDurationSec}s`;

  const categoryGuidance =
    input.category === 'World Explorer Comedy'
      ? `Create a rich ${durationLabel} animated world-explorer episode focused strictly on ONE place: ${location}. Blend ALL of: funny travel adventure + real verified facts + comedy vlog energy + educational facts + animated travel documentary + comedy banter! Include 2–3 real landmark/cultural hooks and suggest a logical next world destination for Episode ${epNum + 1}.`
      : input.category === 'Bible Stories'
        ? 'Create a warm, faithful, kid- and family-friendly 2D cartoon story concept based on a real Bible story or scripture lesson, presented naturally through J and JK.'
        : input.category === 'Educational'
          ? 'Create a clever, surprising learning concept where J confidently gets something hilariously wrong and JK explains the true fact with a funny payoff.'
          : input.category === 'General Comedy'
            ? 'Create a super relatable, punchy comedy situation (setup -> escalation -> unexpected twist -> sharp visual/dialogue punchline) perfect for 2D cartoon animation.'
            : 'Create a creative, original 2D cartoon story concept with strong emotional or comedic payoff.';

  const languageGuidance =
    input.language === 'Tamil'
      ? `Write the title and story idea in natural, lively conversational Tamil script (avoid stiff textbook Tamil and avoid forced Tanglish—use English words only when natural in context).
${buildJjkTamilComedyRule(input.comedyStyle, Math.floor(Math.random() * 10) + epNum)}`
      : 'Write both title and story idea in crisp, natural, punchy English. Keep J & JK as best friends (never romantic) and vary who kicks off the comedic mess vs who lands the twist.';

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

  const systemInstruction = `You are the head story developer for the 2D cartoon YouTube channel "J & JK" (@J-and-JK).
Active Cast for this story (preserve locked personalities, relationships & best-friend dynamic; NEVER introduce unselected characters):
${ideaCastBlock}
${categoryGuidance}
${languageGuidance}
${
  prevEnding
    ? `CRITICAL CONTINUITY: This is Episode ${epNum}. The story MUST begin directly from where the previous episode ended: "${prevEnding}".`
    : input.category === 'World Explorer Comedy'
      ? `SERIES PREMIERE (Episode ${epNum}): Start J & JK's around-the-world journey right in ${location}!`
      : ''
}`;

  const isWorldTravelIdea =
    input.category === 'World Explorer Comedy' ||
    input.comedyStyle.toLowerCase().includes('all-in-one') ||
    input.comedyStyle.toLowerCase().includes('travel');

  const prompt = `Invent ONE completely fresh, original cartoon story concept and return JSON:
{
  "title": "Short catchy story title (max 110 chars)",
  "idea": "${
    isWorldTravelIdea
      ? '3-5 sentences covering how it picks up from the last episode (or launches the trip), the funny travel/comedy adventure, 2-3 real verified facts, the unexpected twist, punchline, and how they leave for the next destination.'
      : '3-5 sentences covering the clear setup in an everyday or village setting, funny escalation between best friends J and JK, an unexpected twist/reversal, and a strong satisfying final punchline.'
  }",
  "location": "${location}",
  "nextDestination": "${isWorldTravelIdea ? `Single logical next world travel destination for Episode ${epNum + 1}` : ''}"
}

Brief:
- Episode #: ${epNum}
- Setting / Place: ${location}
- Category: ${input.category}
- Language: ${input.language}
- Cast (STRICTLY ONLY THESE): ${ideaCastNames.join(', ')}
- Target Audience: ${input.targetAudience}
- Target Duration: ${input.targetDurationSec} seconds (${durationLabel})
- Combined Tone / Style: ${input.comedyStyle}
${prevEnding && isWorldTravelIdea ? `- Previous Episode Ending: ${prevEnding}` : ''}
${input.topicHint?.trim() ? `- Optional Topic Hint: ${input.topicHint.trim()}` : '- Topic: Surprise me with a fresh, memorable, hilarious premise.'}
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
    location: String(parsed.location || location).trim().slice(0, 160),
    nextDestination: String(parsed.nextDestination || '').trim().slice(0, 160),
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
