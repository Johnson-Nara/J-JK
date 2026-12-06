import crypto from 'node:crypto';
import fs from 'node:fs';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { DEFAULT_TARGET_HANDLE, RENDERS_DIR, SCENES_DIR, createSignedMediaUrl, isSafeFilename, safeResolve } from './config.ts';
import { probeMediaFile } from './media.ts';

export const MAX_SHORT_SECONDS = 20;
export const MIN_SHORT_SECONDS = 8;
export const MAX_SHORT_CLIP_SECONDS = 10;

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

export interface ShortClipPromptResult {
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

export interface GeneratedShortScriptResult {
  title: string;
  hook: string;
  fullScript: string;
  punchline: string;
  estimatedDurationSec: number;
  seoTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  clips: ShortClipPromptResult[];
}

export interface GenerateShortScriptInput {
  topic?: string;
  vibe?: string;
  language: 'English' | 'Tamil';
  targetDurationSec: number;
  voiceJ: string;
  voiceJK: string;
  channelHandle?: string;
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

function planShortClipWindows(targetSec: number): Array<{ startSec: number; endSec: number; durationSec: number }> {
  const clamped = Math.min(MAX_SHORT_SECONDS, Math.max(MIN_SHORT_SECONDS, Math.round(targetSec)));
  if (clamped <= MAX_SHORT_CLIP_SECONDS) {
    return [{ startSec: 0, endSec: clamped, durationSec: clamped }];
  }
  const first = Math.min(MAX_SHORT_CLIP_SECONDS, Math.ceil(clamped / 2));
  const second = Math.min(MAX_SHORT_CLIP_SECONDS, clamped - first);
  return [
    { startSec: 0, endSec: first, durationSec: first },
    { startSec: first, endSec: first + second, durationSec: second },
  ];
}

function ensureShortPromptCompliance(rawPrompt: string, durationSec: number, voiceLine: string): string {
  const safeDur = Math.min(MAX_SHORT_CLIP_SECONDS, Math.max(3, Math.round(durationSec)));
  let body = (rawPrompt || '').trim();
  if (!body.toLowerCase().includes("don't change the character face")) {
    body = `${MANDATORY_PROMPT_HEADER}\n\n${body}`;
  }
  if (!/9:16|vertical|portrait/i.test(body)) {
    body += `\nAspect ratio: 9:16 vertical portrait YouTube Shorts (1080x1920), centered framing for J & JK.`;
  }
  if (!/clip duration/i.test(body)) {
    body += `\nClip duration: exactly ${safeDur} seconds (single Google Flow generation, max 10s).`;
  }
  if (voiceLine && !body.toLowerCase().includes(voiceLine.toLowerCase().slice(0, 18))) {
    body += `\nSpoken dialogue / lip-sync: ${voiceLine}`;
  }
  return body.trim().slice(0, 2800);
}

export async function generateShortScript(
  input: GenerateShortScriptInput,
): Promise<GeneratedShortScriptResult> {
  const targetSec = Math.min(MAX_SHORT_SECONDS, Math.max(MIN_SHORT_SECONDS, Math.round(input.targetDurationSec || 18)));
  const windows = planShortClipWindows(targetSec);
  const clipCount = windows.length;
  const maxWords = Math.max(14, Math.round(targetSec * (input.language === 'Tamil' ? 1.85 : 2.3)));
  const channelHandle = (input.channelHandle || DEFAULT_TARGET_HANDLE).trim() || DEFAULT_TARGET_HANDLE;
  const topicText = (input.topic || '').trim();
  const vibeText = (input.vibe || 'Quick Standalone Comedy').trim();

  const windowDesc = windows
    .map((w, i) => `Clip ${i + 1}: 00:${String(w.startSec).padStart(2, '0')}–00:${String(w.endSec).padStart(2, '0')} (${w.durationSec}s, max 10s)`)
    .join('; ');

  const languageRule =
    input.language === 'Tamil'
      ? 'Write spoken dialogue, title, hook, and punchline in crisp, snappy, natural conversational Tamil script (everyday spoken Tamil, easy to laugh at in 15–20 seconds). Write technical Google Flow visual/camera directions in clear English with the exact Tamil spoken dialogue quoted.'
      : 'Write spoken dialogue, title, hook, punchline, and directions in crisp, punchy conversational English.';

  const systemInstruction = `You are the YouTube Shorts comedy writer for the 2D cartoon channel "J & JK" (${channelHandle}).
Create a COMPLETELY STANDALONE, self-contained vertical YouTube Short (9:16 portrait, 1080x1920) that is strictly ${targetSec} seconds maximum (NEVER over 20 seconds!).

CRITICAL RULES:
1. DO NOT affect, continue, spoil, or reference the main World Explorer episode plot/continuity/cliffhangers. This is a bonus standalone mini-gag/short featuring J & JK in an everyday funny situation or standalone joke.
2. STRICT DURATION LIMIT: Total runtime MUST be <= ${targetSec} seconds (hard ceiling 20 seconds). Keep total spoken words around ${maxWords} words or fewer so voice acting finishes comfortably inside ${targetSec}s!
3. EXACT GOOGLE FLOW CLIP SPLIT (<= 10s per clip): Produce EXACTLY ${clipCount} clip(s): ${windowDesc}. No single clip may request more than 10 seconds.
4. USE THE EXACT SAME LOCKED CHARACTERS & VOICES:
   - ${LOCKED_CHARACTER_SPECS.J}
     Locked Voice for J: ${input.voiceJ}
   - ${LOCKED_CHARACTER_SPECS.JK}
     Locked Voice for JK: ${input.voiceJK}
5. VERTICAL 9:16 FRAMING: Every clip's "videoPrompt" MUST begin with the exact mandatory header lines:
${MANDATORY_PROMPT_HEADER}
   and explicitly request clean 2D cartoon animation in 9:16 vertical portrait framing (1080x1920), close/medium shots keeping both J & JK inside the vertical frame, matched lip-sync, and exact voice preset names (${input.voiceJ} for J, ${input.voiceJK} for JK).
6. ${languageRule}
7. Make the opening 2 seconds an instant visual + verbal scroll-stopper, and end on a snappy punchline/twist with a natural loop feel.`;

  const prompt = `Generate a standalone ${targetSec}-second YouTube Short (9:16 vertical) for J & JK (${channelHandle}).
- Style / Vibe: ${vibeText}
- Optional Topic: ${topicText || 'Surprise me with a fresh, relatable, super-funny standalone J & JK mini-gag (do NOT tie into any travel episode continuity).'}
- Language: ${input.language}
- Target total duration: ${targetSec} seconds (MAX 20s)
- Clip structure: EXACTLY ${clipCount} clip(s) -> ${windowDesc}
- Character Voices: J = ${input.voiceJ} | JK = ${input.voiceJK}

Return JSON with keys: title, hook, fullScript, punchline, estimatedDurationSec, seoTitle (include #Shorts, <= 95 chars), description (include #Shorts and credit ${channelHandle}), tags (8-12 concise keywords), hashtags (5-7 tags starting with # including #Shorts and #JandJK), and clips (array of ${clipCount} objects with clipNumber, title, durationSec, speaker, voicePreset, dialogue, visualAction, videoPrompt).`;

  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      maxOutputTokens: 6144,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          hook: { type: Type.STRING },
          fullScript: { type: Type.STRING },
          punchline: { type: Type.STRING },
          estimatedDurationSec: { type: Type.NUMBER },
          seoTitle: { type: Type.STRING },
          description: { type: Type.STRING },
          tags: { type: Type.ARRAY, items: { type: Type.STRING } },
          hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
          clips: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                clipNumber: { type: Type.NUMBER },
                title: { type: Type.STRING },
                durationSec: { type: Type.NUMBER },
                speaker: { type: Type.STRING },
                voicePreset: { type: Type.STRING },
                dialogue: { type: Type.STRING },
                visualAction: { type: Type.STRING },
                videoPrompt: { type: Type.STRING },
              },
              required: ['clipNumber', 'title', 'durationSec', 'speaker', 'voicePreset', 'dialogue', 'visualAction', 'videoPrompt'],
            },
          },
        },
        required: [
          'title',
          'hook',
          'fullScript',
          'punchline',
          'estimatedDurationSec',
          'seoTitle',
          'description',
          'tags',
          'hashtags',
          'clips',
        ],
      },
    },
  });

  const rawText = (response.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty Shorts script response. Please try again.');
  }

  const parsed = JSON.parse(rawText) as Partial<GeneratedShortScriptResult>;
  const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];

  const normalizedClips: ShortClipPromptResult[] = windows.map((w, idx) => {
    const src = rawClips[idx];
    const speaker = (src?.speaker || (idx % 2 === 0 ? 'J' : 'JK')).trim().slice(0, 60);
    const defaultVoice = speaker.toUpperCase().includes('JK')
      ? input.voiceJK
      : speaker.toUpperCase().includes('BOTH')
        ? `J: ${input.voiceJ} | JK: ${input.voiceJK}`
        : input.voiceJ;
    const voicePreset = (src?.voicePreset || defaultVoice).trim().slice(0, 120);
    const dialogue = (src?.dialogue || '').trim().slice(0, 500);
    const visualAction = (src?.visualAction || '').trim().slice(0, 600);
    const basePrompt =
      src?.videoPrompt ||
      `${MANDATORY_PROMPT_HEADER}\n\n2D cartoon vertical YouTube Short (9:16, 1080x1920), ${w.durationSec} seconds. ${LOCKED_CHARACTER_SPECS.J} ${LOCKED_CHARACTER_SPECS.JK}\nAction: ${visualAction}\nVoice: ${voicePreset}\nDialogue: ${dialogue}`;
    return {
      clipNumber: idx + 1,
      title: (src?.title || `Clip ${idx + 1}`).trim().slice(0, 100),
      startSec: w.startSec,
      endSec: w.endSec,
      durationSec: w.durationSec,
      speaker,
      voicePreset,
      dialogue,
      visualAction,
      videoPrompt: ensureShortPromptCompliance(basePrompt, w.durationSec, dialogue),
    };
  });

  const baseTitle = (parsed.title || topicText || 'J & JK Quick Short').trim().slice(0, 90);
  let seoTitle = (parsed.seoTitle || baseTitle).trim();
  if (!/#shorts\b/i.test(seoTitle)) {
    seoTitle = `${seoTitle.slice(0, 91).trim()} #Shorts`;
  }
  seoTitle = seoTitle.slice(0, 100);

  let description = (parsed.description || `${baseTitle}\n\nSubscribe to J & JK (${channelHandle})! #Shorts`).trim();
  if (!/#shorts\b/i.test(description)) {
    description = `${description}\n\n#Shorts #JandJK`;
  }

  const hashtags = Array.from(
    new Set(
      [
        ...(Array.isArray(parsed.hashtags) ? parsed.hashtags : []),
        '#Shorts',
        '#JandJK',
        input.language === 'Tamil' ? '#TamilShorts' : '#ComedyShorts',
      ]
        .map((h) => {
          const clean = String(h || '').trim().replace(/\s+/g, '');
          if (!clean) return '';
          return clean.startsWith('#') ? clean : `#${clean}`;
        })
        .filter((h) => h.length > 1),
    ),
  ).slice(0, 10);

  const tags = Array.from(
    new Set(
      [
        ...(Array.isArray(parsed.tags) ? parsed.tags : []),
        'shorts',
        'youtube shorts',
        'J and JK',
        '2d cartoon comedy',
        input.language === 'Tamil' ? 'tamil comedy shorts' : 'funny cartoon shorts',
      ]
        .map((t) => String(t || '').replace(/^#+/, '').replace(/[<>,]/g, '').trim().slice(0, 45))
        .filter((t) => t.length >= 2),
    ),
  ).slice(0, 18);

  return {
    title: baseTitle,
    hook: (parsed.hook || '').trim().slice(0, 400),
    fullScript: (parsed.fullScript || '').trim().slice(0, 4000),
    punchline: (parsed.punchline || '').trim().slice(0, 400),
    estimatedDurationSec: Math.min(MAX_SHORT_SECONDS, Math.max(MIN_SHORT_SECONDS, targetSec)),
    seoTitle,
    description: description.slice(0, 3000),
    tags,
    hashtags,
    clips: normalizedClips,
  };
}

/**
 * Copies a single already-vertical (9:16 / portrait) uploaded MP4 from storage/scenes/<uid>
 * into storage/renders/<uid> so it can be previewed and uploaded via the existing
 * YouTube resumable upload pipeline with zero quality loss or re-encoding wait.
 */
export async function promoteShortClipToRender(
  uid: string,
  shortId: string,
  sceneFilename: string,
): Promise<{
  filename: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
}> {
  if (!isSafeFilename(sceneFilename)) {
    throw new Error('Invalid uploaded video filename.');
  }
  const srcPath = safeResolve(SCENES_DIR, uid, sceneFilename);
  if (!fs.existsSync(srcPath)) {
    throw new Error('Uploaded Short video file was not found on the server. Please upload it again.');
  }

  const probed = await probeMediaFile(srcPath);
  if (probed.width <= 0 || probed.height <= 0) {
    throw new Error('Could not read video dimensions from the uploaded file.');
  }
  if (probed.width >= probed.height) {
    throw new Error('This video is not vertical (9:16). Use "Convert to 9:16 Vertical" to format it for YouTube Shorts.');
  }
  if (!sceneFilename.toLowerCase().endsWith('.mp4')) {
    throw new Error('Use "Prepare 9:16 MP4" to convert non-MP4 files cleanly before uploading.');
  }

  const userRendersDir = safeResolve(RENDERS_DIR, uid);
  fs.mkdirSync(userRendersDir, { recursive: true });
  const outFilename = `short_${shortId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
  const dstPath = safeResolve(userRendersDir, outFilename);
  fs.copyFileSync(srcPath, dstPath);

  const stat = fs.statSync(dstPath);
  return {
    filename: outFilename,
    url: createSignedMediaUrl(uid, 'renders', outFilename),
    durationSec: probed.durationSec,
    width: probed.width,
    height: probed.height,
    fps: probed.fps || 30,
    sizeBytes: stat.size,
  };
}
