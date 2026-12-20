import { GoogleGenAI, Type } from '@google/genai';
import {
  buildCharacterPromptBlock,
  resolveCastProfiles,
  type ServerCharacterProfile,
} from '../characters.ts';
import {
  MAX_FLOW_CLIP_SECONDS,
  developComedyStory,
  reviewAndImproveComedyStory,
  transformComedyScript,
  type ComedyStory,
  type ComedyTransformAction,
  type StoryDoctorReview,
} from '../comedyEngine.ts';
import { parseLooseJson } from '../providers.ts';
import type {
  CustomStoryConcept,
  DevelopCustomStoryInput,
  GenerateCustomIdeasInput,
} from './types.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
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

function normalizeLanguageForEngine(lang: GenerateCustomIdeasInput['language']): 'Tamil' | 'English' {
  return lang === 'English' ? 'English' : 'Tamil';
}

function buildLanguageInstruction(lang: GenerateCustomIdeasInput['language']): string {
  if (lang === 'Tamil-English') {
    return 'Language: Natural Tamil-English mixed (Tanglish) — spoken Chennai-style Tamil blended naturally with everyday English words where friends genuinely mix languages.';
  }
  if (lang === 'Tamil') {
    return 'Language: Natural spoken Chennai-style Tamil (Tamil script). Avoid textbook Tamil and robotic translations.';
  }
  return 'Language: Natural conversational English with authentic character personalities.';
}

export async function generateCustomStoryConcepts(
  input: GenerateCustomIdeasInput,
): Promise<{ concepts: CustomStoryConcept[]; skillsUsed: string[] }> {
  const ai = getGeminiClient();
  const engineLang = normalizeLanguageForEngine(input.language);
  const cast = resolveCastProfiles({
    characterProfiles: input.characterProfiles,
    selectedCodes: input.characterProfiles?.map((c) => c.code).filter((c): c is string => Boolean(c)),
    language: engineLang,
  });
  const castBlock = buildCharacterPromptBlock(cast, engineLang);
  const langInstruction = buildLanguageInstruction(input.language);

  const isExactDialogue =
    input.dialogueMode === 'exact_dialogue' && Boolean(input.referenceDialogue?.trim());
  const useReferenceDialogue =
    (input.dialogueMode === 'use_reference' || isExactDialogue) &&
    Boolean(input.referenceDialogue?.trim());

  const modeRules = isExactDialogue
    ? [
        'DIALOGUE MODE: EXACT VERBATIM DIALOGUE FROM REFERENCE.',
        'Do NOT rewrite, paraphrase, translate, censor, shorten, or replace ANY spoken line from the reference dialogue below.',
        'Keep EVERY spoken line word-for-word in the exact original language and order.',
        'Generate 5 distinct ways to PERFORM this exact dialogue using the selected Triple Circuit characters (mapping speakers cleanly, choosing different settings, expressions, camera angles, and visual gags).',
        '',
        'EXACT REFERENCE DIALOGUE:',
        (input.referenceDialogue || '').trim().slice(0, 4500),
      ].join('\n')
    : useReferenceDialogue
      ? [
          'DIALOGUE MODE: USE REFERENCE DIALOGUE (ADAPT FOR TRIPLE CIRCUIT).',
          'Preserve and adapt the user-provided reference dialogue, joke timing, and punchlines directly for the selected Triple Circuit characters.',
          'Generate 5 distinct ways to STAGE, CAST, and PERFORM that dialogue (different locations, reactions, escalations, or visual comedy gags) while keeping the core dialogue intact.',
          '',
          'REFERENCE DIALOGUE TO ADAPT:',
          (input.referenceDialogue || '').trim().slice(0, 4000),
        ].join('\n')
      : 'COPYRIGHT & ORIGINALITY RULE: NEVER copy original dialogue, exact jokes, or the original scene sequence. Reuse ONLY the underlying comedy mechanism/inspiration and invent fresh situations, conflicts, twists, and punchlines.';

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: [
      'You are the Comedy Transformation Engine for J & JK Studio.',
      useReferenceDialogue
        ? 'Your job: take the reference dialogue below and create 5 fun J & JK staging/adaptation concepts using that dialogue.'
        : 'Your job: take the analyzed comedy reference below and create 5 COMPLETELY ORIGINAL, meaningfully different J & JK comedy story concepts.',
      modeRules,
      '',
      langInstruction,
      `Format: ${input.format} (${input.durationSec}s target)`,
      `Preferred Comedy Style: ${input.comedyStyle}`,
      '',
      'AVAILABLE J & JK CHARACTERS (do not invent outside characters):',
      castBlock,
      '',
      'ANALYZED REFERENCE SUMMARY:',
      JSON.stringify(input.referenceSummary, null, 2),
      '',
      useReferenceDialogue
        ? 'Generate 5 DISTINCT staging/adaptation concepts for this dialogue.'
        : 'Generate 5 DISTINCT concepts using different angles, conflicts, and twists (not 5 variations of the same joke).',
    ].join('\n'),
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          concepts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                angle: { type: Type.STRING },
                storyIdea: { type: Type.STRING },
                description: { type: Type.STRING },
                mainConflict: { type: Type.STRING },
                characterMotivations: { type: Type.STRING },
                comedyApproach: { type: Type.STRING },
                unexpectedTwist: { type: Type.STRING },
                endingPunchline: { type: Type.STRING },
                endingIdea: { type: Type.STRING },
                suggestedCast: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'id',
                'title',
                'angle',
                'storyIdea',
                'description',
                'mainConflict',
                'characterMotivations',
                'comedyApproach',
                'unexpectedTwist',
                'endingPunchline',
                'endingIdea',
                'suggestedCast',
              ],
            },
          },
        },
        required: ['concepts'],
      },
    },
  });

  const parsed = parseLooseJson<{ concepts: CustomStoryConcept[] }>(
    response.text || '{}',
    'Gemini',
    'custom story concepts',
  );

  const concepts = (parsed.concepts || []).slice(0, 5).map((c, idx) => ({
    ...c,
    id: c.id || `custom_concept_${idx + 1}`,
    suggestedCast:
      Array.isArray(c.suggestedCast) && c.suggestedCast.length > 0
        ? c.suggestedCast
        : cast.map((p) => p.code),
  }));

  if (concepts.length === 0) {
    throw new Error('Could not generate story ideas from this reference. Please try again.');
  }

  return {
    concepts,
    skillsUsed: ['reference-understanding', 'comedy-transformation', 'character-intelligence'],
  };
}

export async function developCustomStory(input: DevelopCustomStoryInput): Promise<ComedyStory> {
  const engineLang = normalizeLanguageForEngine(input.language);
  const mixedNote =
    input.language === 'Tamil-English'
      ? 'Write natural Tamil-English mixed (Tanglish) dialogue — spoken Chennai Tamil blended with everyday English phrases.'
      : '';

  const isExactDialogue =
    input.dialogueMode === 'exact_dialogue' && Boolean(input.referenceDialogue?.trim());
  const useReferenceDialogue =
    (input.dialogueMode === 'use_reference' || isExactDialogue) &&
    Boolean(input.referenceDialogue?.trim());

  const simpleIdea = isExactDialogue
    ? [
        input.concept.title,
        `(MANDATORY EXACT DIALOGUE RULE: Use the EXACT spoken dialogue below WORD-FOR-WORD, keeping the exact language, wording, and order. ONLY replace speaker labels with the selected Triple Circuit character names. Do NOT paraphrase, add extra dialogue, rewrite punchlines, or omit lines. Build matching visual actions, expressions, camera framing, SFX, and full <=${MAX_FLOW_CLIP_SECONDS}s animation scenes around these exact lines.`,
        `EXACT REFERENCE DIALOGUE:\n${(input.referenceDialogue || '').trim().slice(0, 4500)}`,
        ')',
      ].join(' ')
    : useReferenceDialogue
      ? [
          input.concept.title,
          `(DIALOGUE MODE: ADAPT & USE THE REFERENCE DIALOGUE BELOW directly in the Triple Circuit characters’ voices while keeping scene continuity and full <=${MAX_FLOW_CLIP_SECONDS}s clip pacing (~8.5–9.5s active speech per 10s clip).`,
          mixedNote,
          `REFERENCE DIALOGUE:\n${(input.referenceDialogue || '').trim().slice(0, 3500)}`,
          ')',
        ]
          .filter(Boolean)
          .join(' ')
      : [
          input.concept.title,
          `(Inspired by comedy concept: ${input.referenceSummary.coreComedyConcept}. Originality rule: fresh dialogue and scenes only.`,
          mixedNote,
          ')',
        ]
          .filter(Boolean)
          .join(' ');

  const story = await developComedyStory({
    simpleIdea,
    concept: input.concept,
    language: engineLang,
    format: input.format,
    targetDurationSec: input.durationSec,
    comedyStyle: input.comedyStyle,
    category: 'General Comedy',
    selectedCharacters: input.concept.suggestedCast,
    characterProfiles: input.characterProfiles,
    provider: input.provider || 'gemini',
  });

  // Ensure every clip duration respects the strict <= MAX_FLOW_CLIP_SECONDS rule
  story.scenes = story.scenes.map((scene) => ({
    ...scene,
    durationSec: Math.max(2, Math.min(MAX_FLOW_CLIP_SECONDS, Number(scene.durationSec) || MAX_FLOW_CLIP_SECONDS)),
  }));

  return story;
}

export async function transformCustomStory(params: {
  story: ComedyStory;
  action: ComedyTransformAction | 'improve_twist';
  targetCharacterCode?: string;
  note?: string;
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: 'gemini' | 'openai' | 'anthropic';
}): Promise<ComedyStory> {
  if (params.action === 'improve_twist') {
    return transformComedyScript({
      story: params.story,
      action: 'improve_comedy',
      note:
        (params.note ? `${params.note}. ` : '') +
        'Focus specifically on making the unexpected twist MUCH sharper, funnier, and logically foreshadowed, while preserving scene continuity and all <=10s clip durations.',
      characterProfiles: params.characterProfiles,
      provider: params.provider || 'gemini',
    });
  }

  return transformComedyScript({
    story: params.story,
    action: params.action,
    targetCharacterCode: params.targetCharacterCode,
    note: params.note,
    characterProfiles: params.characterProfiles,
    provider: params.provider || 'gemini',
  });
}

export async function reviewCustomStory(params: {
  story: ComedyStory;
  autoImprove?: boolean;
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: 'gemini' | 'openai' | 'anthropic';
}): Promise<{ story: ComedyStory; review: StoryDoctorReview }> {
  const review = await reviewAndImproveComedyStory({
    story: params.story,
    skipRewrite: params.autoImprove === false,
    characterProfiles: params.characterProfiles,
    provider: params.provider || 'gemini',
  });
  return {
    story: review.improvedStory || params.story,
    review,
  };
}
