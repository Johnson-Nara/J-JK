import fs from 'node:fs';
import { GoogleGenAI, Type } from '@google/genai';
import { parseLooseJson } from '../providers.ts';
import { MAX_AUDIO_INLINE_BYTES, type SampledFrame } from './mediaProcessor.ts';
import type {
  ImageOCRResult,
  ReferenceSummary,
  TranscriptionResult,
  VisualAnalysisResult,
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

function getGeminiV1BetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isQuotaOrUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /429|RESOURCE_EXHAUSTED|quota|rate limit|503|overloaded|not found|404/i.test(msg);
}

async function generateWithModelFallback(
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
) {
  const ai = getGeminiClient();
  const betaAi = getGeminiV1BetaClient();
  const primary = params.model || 'gemini-3.5-flash-lite';
  const fallback = primary === 'gemini-3.5-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.5-flash-lite';
  const attempts: Array<{ client: GoogleGenAI; model: string; waitMs: number }> = [
    { client: betaAi, model: primary, waitMs: 0 },
    { client: ai, model: primary, waitMs: 1200 },
    { client: betaAi, model: fallback, waitMs: 0 },
  ];

  let lastErr: unknown;
  for (const attempt of attempts) {
    if (attempt.waitMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.waitMs));
    }
    try {
      return await attempt.client.models.generateContent({ ...params, model: attempt.model });
    } catch (err) {
      lastErr = err;
      if (!isQuotaOrUnavailableError(err)) throw err;
    }
  }
  throw lastErr;
}

export async function transcribeAudioFile(
  audioPath: string,
  mimeType: string,
): Promise<TranscriptionResult> {
  try {
    const stat = fs.statSync(audioPath);
    if (stat.size < 256) {
      return {
        attempted: true,
        succeeded: true,
        speechDetected: false,
        detectedLanguage: 'Unknown',
        fullText: '',
        segments: [],
        notes: 'Audio file is too short or silent to contain speech.',
      };
    }
    if (stat.size > MAX_AUDIO_INLINE_BYTES) {
      return {
        attempted: true,
        succeeded: false,
        speechDetected: false,
        detectedLanguage: 'Unknown',
        fullText: '',
        segments: [],
        notes: `Audio file is too large (${Math.round(stat.size / (1024 * 1024))} MB) for direct transcription. Trim to a shorter clip.`,
      };
    }

    const ai = getGeminiV1BetaClient();
    const audioBase64 = fs.readFileSync(audioPath).toString('base64');

    const promptText = [
      'Transcribe all spoken dialogue accurately.',
      'Preserve the exact original spoken language (Tamil script for Tamil, English for English, and mixed Tamil-English if code-switched).',
      'If multiple speakers are heard, label them Speaker 1, Speaker 2, etc. with approximate timestamps like [00:02].',
      'If there is ONLY background music/sound effects and NO spoken words, respond with exactly: [NO_SPEECH_DETECTED]',
    ].join(' ');

    const contents = {
      parts: [
        {
          inlineData: {
            mimeType,
            data: audioBase64,
          },
        },
        { text: promptText },
      ],
    };

    let response;
    let usedModel = 'gemini-3.5-transcribe';
    try {
      response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents,
      });
    } catch (transcribeErr) {
      if (!isQuotaOrUnavailableError(transcribeErr)) throw transcribeErr;
      usedModel = 'gemini-3.5-flash-lite';
      response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents,
      });
    }

    const rawText = (response.text || '').trim();
    if (!rawText || /\[NO_SPEECH_DETECTED\]/i.test(rawText)) {
      return {
        attempted: true,
        succeeded: true,
        speechDetected: false,
        detectedLanguage: 'No speech detected',
        fullText: '',
        segments: [],
        hasBackgroundMusic: /music|bgm|song|sound effect/i.test(rawText),
        notes: 'No spoken dialogue was detected in this audio track (may be silent or music-only).',
      };
    }

    // Parse simple speaker/timestamp lines and detect language script heuristically
    const hasTamil = /[\u0B80-\u0BFF]/.test(rawText);
    const hasLatin = /[a-zA-Z]{2,}/.test(rawText.replace(/Speaker\s*\d+|\[?\d{1,2}:\d{2}\]?/gi, ''));
    const detectedLanguage =
      hasTamil && hasLatin ? 'Tamil-English (Mixed)' : hasTamil ? 'Tamil' : 'English';

    const lines = rawText
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);

    const segments = lines.slice(0, 80).map((line) => {
      const tsMatch = line.match(/\[?(\d{1,2}:\d{2})\]?/);
      const spMatch = line.match(/^(Speaker\s*\d+|[A-Za-z][A-Za-z0-9 ]{0,18}):\s*/i);
      const timestamp = tsMatch ? tsMatch[1] : '';
      let text = line;
      if (tsMatch) text = text.replace(tsMatch[0], '').trim();
      const speaker = spMatch ? spMatch[1].trim() : 'Speaker';
      if (spMatch) text = text.slice(spMatch[0].length).trim();
      return { speaker, timestamp, text: text || line };
    });

    const uniqueSpeakers = new Set(segments.map((s) => s.speaker)).size;

    return {
      attempted: true,
      succeeded: true,
      speechDetected: true,
      detectedLanguage,
      fullText: rawText,
      segments,
      speakerCountEstimate: uniqueSpeakers || 1,
      notes: `Transcribed using ${usedModel} (${segments.length} line(s), ~${uniqueSpeakers || 1} speaker(s)).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      attempted: true,
      succeeded: false,
      speechDetected: false,
      detectedLanguage: 'Unknown',
      fullText: '',
      segments: [],
      notes: `Speech transcription error: ${msg.slice(0, 260)}`,
    };
  }
}

export async function analyzeMemeOrComicImage(
  imagePath: string,
  mimeType: string,
): Promise<{ ocr: ImageOCRResult; visual: VisualAnalysisResult }> {
  const base64 = fs.readFileSync(imagePath).toString('base64');

  const response = await generateWithModelFallback({
    model: 'gemini-3.5-flash-lite',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64,
          },
        },
        {
          text: [
            'Analyze this meme, comic panel, or screenshot carefully.',
            '1) Extract ALL visible text verbatim (Tamil, English, or mixed). Do NOT invent text if none is visible.',
            '2) Describe the visual context: characters, facial expressions, poses, actions, props, setting, and what makes the visual itself funny.',
            '3) Identify the detected language of visible text (or "None" if no readable text).',
          ].join('\n'),
        },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          textFound: { type: Type.BOOLEAN },
          detectedLanguage: { type: Type.STRING },
          extractedText: { type: Type.STRING },
          visualSummary: { type: Type.STRING },
          charactersVisible: { type: Type.ARRAY, items: { type: Type.STRING } },
          expressions: { type: Type.ARRAY, items: { type: Type.STRING } },
          actions: { type: Type.ARRAY, items: { type: Type.STRING } },
          visualComedy: { type: Type.STRING },
        },
        required: [
          'textFound',
          'detectedLanguage',
          'extractedText',
          'visualSummary',
          'charactersVisible',
          'expressions',
          'actions',
          'visualComedy',
        ],
      },
    },
  });

  const parsed = parseLooseJson<{
    textFound: boolean;
    detectedLanguage: string;
    extractedText: string;
    visualSummary: string;
    charactersVisible: string[];
    expressions: string[];
    actions: string[];
    visualComedy: string;
  }>(response.text || '{}', 'Gemini', 'image analysis');

  const cleanText = (parsed.extractedText || '').trim();
  const textFound = Boolean(parsed.textFound && cleanText.length > 0);

  return {
    ocr: {
      attempted: true,
      succeeded: true,
      textFound,
      detectedLanguage: textFound ? parsed.detectedLanguage || 'Unknown' : 'None',
      extractedText: cleanText,
      notes: textFound
        ? 'Visible text extracted with multimodal vision.'
        : 'No readable text was detected in this image. Story understanding will rely on visual context.',
    },
    visual: {
      attempted: true,
      succeeded: true,
      framesAnalyzed: 1,
      visualSummary: parsed.visualSummary || '',
      charactersVisible: parsed.charactersVisible || [],
      expressions: parsed.expressions || [],
      actions: parsed.actions || [],
      sceneChanges: [],
      visualComedy: parsed.visualComedy || '',
      notes: 'Analyzed full meme/comic image context.',
    },
  };
}

export async function analyzeVideoFrames(
  frames: SampledFrame[],
  transcriptText: string,
): Promise<VisualAnalysisResult> {
  if (frames.length === 0) {
    return {
      attempted: true,
      succeeded: false,
      framesAnalyzed: 0,
      visualSummary: '',
      charactersVisible: [],
      expressions: [],
      actions: [],
      sceneChanges: [],
      visualComedy: '',
      notes: 'Could not extract any video frames for visual analysis.',
    };
  }

  try {
    const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [];
    for (const f of frames) {
      parts.push({ text: `Frame at ~${f.timestampSec}s:` });
      parts.push({ inlineData: { mimeType: f.mimeType, data: f.base64 } });
    }

    parts.push({
      text: [
        'These are sequential frames sampled from a short comedy video.',
        transcriptText
          ? `Spoken transcript (for context):\n${transcriptText.slice(0, 2000)}`
          : 'No spoken dialogue was detected — rely closely on visual actions and expressions.',
        'Describe what physically happens across the frames, who is visible, their facial expressions, key actions, scene changes, and the visual comedy.',
      ].join('\n\n'),
    });

    const response = await generateWithModelFallback({
      model: 'gemini-3.5-flash-lite',
      contents: { parts },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            visualSummary: { type: Type.STRING },
            charactersVisible: { type: Type.ARRAY, items: { type: Type.STRING } },
            expressions: { type: Type.ARRAY, items: { type: Type.STRING } },
            actions: { type: Type.ARRAY, items: { type: Type.STRING } },
            sceneChanges: { type: Type.ARRAY, items: { type: Type.STRING } },
            visualComedy: { type: Type.STRING },
          },
          required: [
            'visualSummary',
            'charactersVisible',
            'expressions',
            'actions',
            'sceneChanges',
            'visualComedy',
          ],
        },
      },
    });

    const parsed = parseLooseJson<{
      visualSummary: string;
      charactersVisible: string[];
      expressions: string[];
      actions: string[];
      sceneChanges: string[];
      visualComedy: string;
    }>(response.text || '{}', 'Gemini', 'video frame analysis');

    return {
      attempted: true,
      succeeded: true,
      framesAnalyzed: frames.length,
      visualSummary: parsed.visualSummary || '',
      charactersVisible: parsed.charactersVisible || [],
      expressions: parsed.expressions || [],
      actions: parsed.actions || [],
      sceneChanges: parsed.sceneChanges || [],
      visualComedy: parsed.visualComedy || '',
      notes: `Analyzed ${frames.length} key video frame(s).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      attempted: true,
      succeeded: false,
      framesAnalyzed: 0,
      visualSummary: '',
      charactersVisible: [],
      expressions: [],
      actions: [],
      sceneChanges: [],
      visualComedy: '',
      notes: `Visual frame analysis failed: ${msg.slice(0, 200)}`,
    };
  }
}

export async function understandReferenceContent(input: {
  inputMode: 'video' | 'image' | 'audio' | 'text';
  transcriptText: string;
  ocrText: string;
  visualSummary: string;
  visualComedy: string;
  visualActions: string[];
  pastedText?: string;
  errorHints?: string[];
}): Promise<ReferenceSummary> {
  const contextBlocks = [
    input.transcriptText ? `TRANSCRIPT:\n${input.transcriptText}` : '',
    input.ocrText ? `VISIBLE IMAGE TEXT (OCR):\n${input.ocrText}` : '',
    input.visualSummary ? `VISUAL CONTEXT:\n${input.visualSummary}` : '',
    input.visualComedy ? `VISUAL COMEDY:\n${input.visualComedy}` : '',
    input.visualActions.length > 0 ? `ACTIONS:\n- ${input.visualActions.join('\n- ')}` : '',
    input.pastedText ? `USER-PROVIDED TEXT / DIALOGUE / IDEA:\n${input.pastedText}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (!contextBlocks.trim()) {
    const hints = (input.errorHints || []).filter(Boolean).join(' | ');
    if (hints) {
      throw new Error(`Could not extract content from this reference. Details: ${hints.slice(0, 320)}`);
    }
    throw new Error(
      'No usable speech, text, or visual details could be extracted from this reference. Try a clearer clip, image, or paste a short idea.',
    );
  }

  const response = await generateWithModelFallback({
    model: 'gemini-3.5-flash-lite',
    contents: [
      'You are a professional comedy story analyst for J & JK Studio.',
      'Analyze the reference below and SEPARATE the core comedy mechanism from the original dialogue (copyright/originality rule: never copy exact lines or beat-for-beat dialogue).',
      'REFERENCE INPUT:',
      contextBlocks,
    ].join('\n\n'),
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          whatIsHappening: { type: Type.STRING },
          whoIsInvolved: { type: Type.ARRAY, items: { type: Type.STRING } },
          characterWants: { type: Type.ARRAY, items: { type: Type.STRING } },
          mainConflict: { type: Type.STRING },
          whyItIsFunny: { type: Type.STRING },
          comedyDevelopment: { type: Type.STRING },
          unexpectedElement: { type: Type.STRING },
          endingPunchline: { type: Type.STRING },
          coreComedyConcept: { type: Type.STRING },
          comedyTechnique: { type: Type.STRING },
          dialogueSummary: { type: Type.STRING },
          visualActions: { type: Type.ARRAY, items: { type: Type.STRING } },
          importantElements: { type: Type.ARRAY, items: { type: Type.STRING } },
          originalityNote: { type: Type.STRING },
        },
        required: [
          'whatIsHappening',
          'whoIsInvolved',
          'characterWants',
          'mainConflict',
          'whyItIsFunny',
          'comedyDevelopment',
          'unexpectedElement',
          'endingPunchline',
          'coreComedyConcept',
          'comedyTechnique',
          'dialogueSummary',
          'visualActions',
          'importantElements',
          'originalityNote',
        ],
      },
    },
  });

  return parseLooseJson<ReferenceSummary>(
    response.text || '{}',
    'Gemini',
    'reference understanding',
  );
}
