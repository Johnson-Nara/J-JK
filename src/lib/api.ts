import { auth } from './firebase';
import type {
  AIProvider,
  ProviderStatusMap,
  StoryCategory,
  StoryLanguage,
  YouTubeStatusResponse,
} from '@/types/studio';

// Auth headers are attached per attempt inside apiFetchJsonWithRetry (with automatic 401 refresh).

type RequestContext = 'request' | 'upload';

function describeNonJsonResponse(
  status: number,
  contentType: string,
  text: string,
  context: RequestContext = 'request',
): {
  retryable: boolean;
  message: string;
} {
  const lower = text.toLowerCase();
  const isHtml = contentType.includes('text/html') || lower.includes('<!doctype') || lower.includes('<html');
  if (status === 413 || lower.includes('entity too large') || lower.includes('payload too large')) {
    return { retryable: false, message: 'File exceeded server request size limit.' };
  }
  if (isHtml) {
    if (lower.includes('warm') || lower.includes('starting') || lower.includes('loading') || status >= 502) {
      return {
        retryable: true,
        message:
          context === 'upload'
            ? 'Studio server restarted briefly during the upload. Please try again in a moment.'
            : 'Studio server restarted briefly. Please wait a few seconds and try again.',
      };
    }
    if (lower.includes('forbidden') || lower.includes('access denied') || status === 403) {
      return {
        retryable: false,
        message: 'Preview session expired or forbidden. Please refresh the page and try again.',
      };
    }
    if (lower.includes('sign in') || lower.includes('accounts.google.com') || lower.includes('login')) {
      return {
        retryable: false,
        message: 'Preview session needs re-authentication. Please refresh the page and sign in again.',
      };
    }
    const titleMatch = text.match(/<title[^>]*>([^<]{1,100})<\/title>/i);
    const titleHint = titleMatch?.[1]?.trim();
    return {
      retryable: status === 200 || status >= 500,
      message: titleHint
        ? `Unexpected server response (${titleHint}). Please refresh the preview and retry.`
        : `Server returned HTML instead of JSON (HTTP ${status}). Please refresh the preview and retry.`,
    };
  }
  return {
    retryable: status >= 502 && status <= 504,
    message: text.slice(0, 180).trim() || `Request failed with HTTP ${status}`,
  };
}

class ApiHttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServerWarm(timeoutMs = 16_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (data?.ok) return true;
      }
    } catch {
      // Ignore transient wakeup/network errors while polling
    }
    await sleepMs(1100);
  }
  return false;
}

async function apiFetchJsonWithRetry<T>(
  url: string,
  buildInit: (token: string) => RequestInit,
  options?: {
    maxAttempts?: number;
    context?: RequestContext;
    warmTimeoutMs?: number;
    requireAuth?: boolean;
  },
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 4;
  const context = options?.context ?? 'request';
  const warmTimeoutMs = options?.warmTimeoutMs ?? 16_000;
  const needsAuth = options?.requireAuth !== false;

  let token = '';
  let refreshedToken = false;
  if (needsAuth) {
    const user = auth.currentUser;
    if (!user) throw new Error('Please sign in with Google first.');
    token = await user.getIdToken();
  }

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...buildInit(token),
      });

      if (needsAuth && res.status === 401 && !refreshedToken && auth.currentUser) {
        refreshedToken = true;
        token = await auth.currentUser.getIdToken(true);
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        const info = describeNonJsonResponse(res.status, contentType, text, context);
        lastError = new ApiHttpError(info.message, res.status);
        if (info.retryable && attempt < maxAttempts) {
          await sleepMs(600 * attempt);
          await waitForServerWarm(warmTimeoutMs);
          continue;
        }
        throw lastError;
      }

      if (res.ok) {
        return parsed as T;
      }

      const serverMsg =
        typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : context === 'upload'
            ? `Upload failed (HTTP ${res.status})`
            : `Request failed with HTTP ${res.status}`;
      lastError = new ApiHttpError(serverMsg, res.status);

      if (res.status >= 502 && res.status <= 504 && attempt < maxAttempts) {
        await sleepMs(600 * attempt);
        await waitForServerWarm(warmTimeoutMs);
        continue;
      }
      throw lastError;
    } catch (err) {
      if (err instanceof ApiHttpError) {
        throw err;
      }
      lastError =
        err instanceof Error
          ? err
          : new Error(
              context === 'upload'
                ? 'Network error while uploading file.'
                : 'Network error while contacting the server.',
            );
      const isNetworkErr =
        err instanceof TypeError || /network|failed to fetch|load failed/i.test(lastError.message);
      if (isNetworkErr && attempt < maxAttempts) {
        await sleepMs(600 * attempt);
        await waitForServerWarm(warmTimeoutMs);
        continue;
      }
      throw lastError;
    }
  }

  throw lastError || new Error(context === 'upload' ? 'Upload failed.' : 'Request failed.');
}

async function authedJsonPost<T>(url: string, body: unknown, maxAttempts = 3): Promise<T> {
  const serialized = JSON.stringify(body);
  return apiFetchJsonWithRetry<T>(
    url,
    (token) => ({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: serialized,
    }),
    { maxAttempts, context: 'request' },
  );
}

async function authedGet<T>(url: string, maxAttempts = 3): Promise<T> {
  return apiFetchJsonWithRetry<T>(
    url,
    (token) => ({
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    }),
    { maxAttempts, context: 'request' },
  );
}

export interface ServerHealth {
  ok: boolean;
  geminiConfigured: boolean;
  providers?: ProviderStatusMap;
  youtubeOAuthConfigured: boolean;
  targetHandle: string;
}

export async function fetchServerHealth(): Promise<ServerHealth> {
  return apiFetchJsonWithRetry<ServerHealth>(
    '/api/health',
    () => ({ method: 'GET' }),
    { maxAttempts: 4, requireAuth: false, warmTimeoutMs: 12_000 },
  );
}

export async function signMediaUrls(
  items: Array<{ folder: 'scenes' | 'audio' | 'thumbnails' | 'renders'; filename: string }>,
): Promise<Record<string, { url: string; exists: boolean }>> {
  if (items.length === 0) return {};
  const data = await authedJsonPost<{ urls: Record<string, { url: string; exists: boolean }> }>(
    '/api/media/sign',
    { items },
  );
  return data.urls;
}

export async function deleteMediaFile(
  folder: 'scenes' | 'audio' | 'thumbnails' | 'renders',
  filename: string,
): Promise<void> {
  await apiFetchJsonWithRetry<{ deleted: boolean }>(
    `/api/media/${encodeURIComponent(folder)}/${encodeURIComponent(filename)}`,
    (token) => ({
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    { maxAttempts: 3, context: 'request' },
  );
}

// ---------- Gemini AI Calls ----------

export interface CharacterProfilePayload {
  code: string;
  name?: string;
  category?: 'Main' | 'Supporting';
  role?: string;
  relationship?: string;
  personality?: string;
  comedyStyle?: string;
  catchphrase?: string;
  visualTraits?: string;
  englishVoice?: string;
  tamilVoice?: string;
  referenceImageUrl?: string;
  poseSheetUrl?: string;
  enabled?: boolean;
}

export interface GenerateStoryIdeaPayload {
  category: StoryCategory;
  language: StoryLanguage;
  targetAudience: string;
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  characterProfiles?: CharacterProfilePayload[];
  previousTitles?: string[];
  topicHint?: string;
  provider?: AIProvider;
  episodeNumber?: number;
  location?: string;
  previousEpisodeEnding?: string;
}

export interface GeneratedStoryIdeaDTO {
  title: string;
  idea: string;
  location?: string;
  nextDestination?: string;
  generatedBy?: AIProvider;
  fallbackFrom?: AIProvider;
  fallbackNotice?: string;
}

export async function apiGenerateStoryIdea(
  payload: GenerateStoryIdeaPayload,
): Promise<GeneratedStoryIdeaDTO> {
  return authedJsonPost<GeneratedStoryIdeaDTO>('/api/ai/idea', payload);
}

export interface GenerateScriptPayload {
  title: string;
  idea: string;
  category: StoryCategory;
  language: StoryLanguage;
  targetAudience: string;
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  characterProfiles?: CharacterProfilePayload[];
  voiceJ: string;
  voiceJK: string;
  provider?: AIProvider;
  episodeNumber?: number;
  location?: string;
  previousEpisodeEnding?: string;
  nextDestination?: string;
}

export interface GeneratedScriptDTO {
  title: string;
  hookFormula: string;
  openingHook: string;
  introduction: string;
  fullScript: string;
  comedyBeats: string;
  visualActions: string;
  realFacts?: string;
  endingPunchline: string;
  endingCliffhanger?: string;
  nextDestination?: string;
  callToAction: string;
  estimatedDurationSec: number;
  scriptModel?: AIProvider;
  fallbackFrom?: AIProvider;
  fallbackNotice?: string;
}

export async function apiGenerateScript(payload: GenerateScriptPayload): Promise<GeneratedScriptDTO> {
  return authedJsonPost<GeneratedScriptDTO>('/api/ai/script', payload);
}

export interface PolishScriptPayload {
  provider: AIProvider;
  language: StoryLanguage;
  targetDurationSec: number;
  location?: string;
  previousEpisodeEnding?: string;
  voiceJ: string;
  voiceJK: string;
  characters?: string[];
  characterProfiles?: CharacterProfilePayload[];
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

export interface PolishedScriptDTO {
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

export async function apiPolishScript(payload: PolishScriptPayload): Promise<PolishedScriptDTO> {
  return authedJsonPost<PolishedScriptDTO>('/api/ai/polish', payload);
}

export interface GeneratedSceneDTO {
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

export async function apiGenerateScenes(payload: {
  storyTitle: string;
  category: string;
  language: StoryLanguage;
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  characterProfiles?: CharacterProfilePayload[];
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
}): Promise<GeneratedSceneDTO[]> {
  const data = await authedJsonPost<{ scenes: GeneratedSceneDTO[] }>('/api/ai/scenes', payload);
  return data.scenes;
}

export interface GeneratedMetadataDTO {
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

export async function apiGenerateMetadata(payload: {
  storyTitle: string;
  idea: string;
  category: StoryCategory;
  language: StoryLanguage;
  targetAudience: string;
  targetDurationSec: number;
  scriptText: string;
  punchline: string;
  channelHandle: string;
  location?: string;
  episodeNumber?: number;
}): Promise<GeneratedMetadataDTO> {
  return authedJsonPost<GeneratedMetadataDTO>('/api/ai/metadata', payload);
}

let activeAudioElement: HTMLAudioElement | null = null;
let activeAudioCtx: AudioContext | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;

export function stopActiveAudioPreview(): void {
  if (activeAudioElement) {
    try {
      activeAudioElement.pause();
      activeAudioElement.src = '';
    } catch {
      // Ignore cleanup errors
    }
    activeAudioElement = null;
  }
  if (activeBufferSource) {
    try {
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // Ignore cleanup errors
    }
    activeBufferSource = null;
  }
}

export interface SynthesizedVoicePreviewResult {
  blob: Blob;
  dataUrl: string;
  mimeType: string;
  provider?: 'gemini' | 'openai';
  model?: string;
  cached?: boolean;
  fallbackReason?: string;
}

export async function apiSynthesizeVoicePreview(payload: {
  text: string;
  voiceName: string;
  style?: string;
}): Promise<SynthesizedVoicePreviewResult> {
  const data = await authedJsonPost<{
    audioBase64: string;
    mimeType?: string;
    provider?: 'gemini' | 'openai';
    model?: string;
    cached?: boolean;
    fallbackReason?: string;
  }>('/api/ai/tts', { ...payload, format: 'base64' });
  if (!data.audioBase64) {
    throw new Error('Server returned an empty audio preview.');
  }
  const binary = atob(data.audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const mimeType =
    data.mimeType && data.mimeType.startsWith('audio/') ? data.mimeType : 'audio/wav';
  const blob = new Blob([bytes], { type: mimeType });
  return {
    blob,
    dataUrl: `data:${mimeType};base64,${data.audioBase64}`,
    mimeType,
    provider: data.provider,
    model: data.model,
    cached: data.cached,
    fallbackReason: data.fallbackReason,
  };
}

export function unlockAudioContext(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
      activeAudioCtx = new AudioCtx();
    }
    if (activeAudioCtx.state === 'suspended') {
      void activeAudioCtx.resume().catch(() => {});
    }
  } catch {
    // Ignore unlock failures on restricted contexts
  }
}

function resumeWithTimeout(ctx: AudioContext, timeoutMs = 450): Promise<boolean> {
  if (ctx.state === 'running') return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(ctx.state === 'running');
      }
    }, timeoutMs);
    ctx
      .resume()
      .then(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(ctx.state === 'running');
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(false);
        }
      });
  });
}

function decodeWavPcm16Fallback(ctx: AudioContext, arrayBuf: ArrayBuffer): AudioBuffer | null {
  if (arrayBuf.byteLength < 44) return null;
  const view = new DataView(arrayBuf);
  const tag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3),
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let audioFormat = 1;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= arrayBuf.byteLength) {
    const id = tag(offset);
    const sz = view.getUint32(offset + 4, true);
    if (id === 'fmt ' && offset + 24 <= arrayBuf.byteLength) {
      audioFormat = view.getUint16(offset + 8, true);
      channels = Math.max(1, Math.min(2, view.getUint16(offset + 10, true)));
      sampleRate = Math.max(8000, Math.min(96000, view.getUint32(offset + 12, true)));
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(sz || arrayBuf.byteLength - dataOffset, arrayBuf.byteLength - dataOffset);
      break;
    }
    if (sz === 0) break;
    offset += 8 + sz + (sz % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || dataOffset < 0 || dataSize < 2) return null;
  const frameCount = Math.floor(dataSize / (2 * channels));
  if (frameCount <= 0) return null;

  const audioBuffer = ctx.createBuffer(channels, frameCount, sampleRate);
  for (let ch = 0; ch < channels; ch++) {
    const out = audioBuffer.getChannelData(ch);
    for (let i = 0; i < frameCount; i++) {
      const bytePos = dataOffset + (i * channels + ch) * 2;
      out[i] = view.getInt16(bytePos, true) / 32768;
    }
  }
  return audioBuffer;
}

export async function playAudioBlob(blob: Blob, onEnded?: () => void): Promise<void> {
  stopActiveAudioPreview();

  const arrayBuf = await blob.arrayBuffer();
  if (arrayBuf.byteLength < 32) {
    throw new Error('Generated audio preview is empty.');
  }

  // Prefer Web Audio API decoding first when available (handles WAV reliably inside iframes),
  // with timeout-guarded resume so suspended contexts never hang, plus manual PCM16 WAV fallback.
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
        activeAudioCtx = new AudioCtx();
      }
      const running = await resumeWithTimeout(activeAudioCtx, 450);
      if (running) {
        let decoded: AudioBuffer | null = null;
        try {
          decoded = await activeAudioCtx.decodeAudioData(arrayBuf.slice(0));
        } catch {
          decoded = decodeWavPcm16Fallback(activeAudioCtx, arrayBuf);
        }
        if (decoded) {
          const source = activeAudioCtx.createBufferSource();
          source.buffer = decoded;
          source.connect(activeAudioCtx.destination);
          source.onended = () => {
            if (activeBufferSource === source) activeBufferSource = null;
            onEnded?.();
          };
          activeBufferSource = source;
          source.start(0);
          return;
        }
      }
    }
  } catch {
    // Fall through to HTMLAudioElement playback
  }

  const url = URL.createObjectURL(blob);
  const audio = new Audio();
  audio.preload = 'auto';
  audio.src = url;
  activeAudioElement = audio;
  audio.onended = () => {
    URL.revokeObjectURL(url);
    if (activeAudioElement === audio) activeAudioElement = null;
    onEnded?.();
  };
  audio.onerror = () => {
    URL.revokeObjectURL(url);
    if (activeAudioElement === audio) activeAudioElement = null;
    onEnded?.();
  };
  try {
    await audio.play();
  } catch (err) {
    URL.revokeObjectURL(url);
    if (activeAudioElement === audio) activeAudioElement = null;
    throw err instanceof Error
      ? err
      : new Error('Unable to play voice preview in this browser.');
  }
}

export async function apiSynthesizeVoiceTrack(payload: {
  text: string;
  voiceName: string;
  style?: string;
}): Promise<{ filename: string; url: string; durationSec: number; sizeBytes: number }> {
  return authedJsonPost('/api/ai/tts', { ...payload, saveAsTrack: true });
}

// ---------- Media Uploads ----------

export interface UploadedSceneVideoDTO {
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  url: string;
}

const SCENE_UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB chunks upload reliably over proxy & mobile links
const SCENE_UPLOAD_MAX_BYTES = 250 * 1024 * 1024; // 250 MB max

async function uploadFetchJsonWithRetry<T>(
  url: string,
  buildInit: (token: string) => RequestInit,
  maxAttempts = 5,
): Promise<T> {
  return apiFetchJsonWithRetry<T>(url, buildInit, {
    maxAttempts,
    context: 'upload',
    warmTimeoutMs: 20_000,
  });
}

async function uploadSceneVideoChunked(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedSceneVideoDTO> {
  const maxSessionAttempts = 2;

  for (let sessionAttempt = 1; sessionAttempt <= maxSessionAttempts; sessionAttempt++) {
    onProgress?.(4);
    const initRes = await uploadFetchJsonWithRetry<{
      uploadId: string;
      chunkSize: number;
      totalChunks: number;
    }>('/api/uploads/scene/init', (token) => ({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        originalName: file.name || 'scene.mp4',
        mimeType: file.type || 'video/mp4',
        totalSize: file.size,
        chunkSize: SCENE_UPLOAD_CHUNK_BYTES,
      }),
    }));

    const { uploadId, chunkSize, totalChunks } = initRes;
    onProgress?.(8);

    try {
      for (let idx = 0; idx < totalChunks; idx++) {
        const start = idx * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        const slice = file.slice(start, end);
        const buf = await slice.arrayBuffer();

        const qs = new URLSearchParams({
          uploadId,
          chunkIndex: String(idx),
        }).toString();

        await uploadFetchJsonWithRetry<{ ok: boolean; receivedCount: number; totalChunks: number }>(
          `/api/uploads/scene/chunk?${qs}`,
          (token) => ({
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
            },
            body: buf,
          }),
        );

        const pct = Math.min(92, Math.round(8 + ((idx + 1) / totalChunks) * 84));
        onProgress?.(pct);
      }

      onProgress?.(95);
      const completed = await uploadFetchJsonWithRetry<UploadedSceneVideoDTO>(
        '/api/uploads/scene/complete',
        (token) => ({
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ uploadId }),
        }),
      );
      onProgress?.(100);
      return completed;
    } catch (err) {
      // Best-effort abort so abandoned partial chunks are cleaned up promptly
      const user = auth.currentUser;
      if (user) {
        user
          .getIdToken()
          .then((token) =>
            fetch(`/api/uploads/scene/${encodeURIComponent(uploadId)}`, {
              method: 'DELETE',
              credentials: 'same-origin',
              headers: { Authorization: `Bearer ${token}` },
            }),
          )
          .catch(() => {});
      }
      // If the ephemeral container recycled mid-upload (404 session expired), restart once cleanly
      const sessionExpired =
        (err instanceof ApiHttpError && err.status === 404) ||
        (err instanceof Error && /upload session expired/i.test(err.message));
      if (sessionExpired && sessionAttempt < maxSessionAttempts) {
        await waitForServerWarm(16_000);
        continue;
      }
      throw err;
    }
  }

  throw new Error('Scene video upload failed. Please try again.');
}

export async function apiUploadSceneVideo(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedSceneVideoDTO> {
  if (!file || file.size <= 0) {
    throw new Error('Selected video file is empty.');
  }
  if (file.size > SCENE_UPLOAD_MAX_BYTES) {
    throw new Error('Video file exceeds the 250 MB per-scene limit.');
  }

  // Use chunked uploads for clips above 2 MB for reliable proxy/mobile transfer,
  // per-chunk progress updates, and automatic retry on server wake-up.
  if (file.size > SCENE_UPLOAD_CHUNK_BYTES) {
    return uploadSceneVideoChunked(file, onProgress);
  }

  onProgress?.(18);
  try {
    const result = await uploadFetchJsonWithRetry<UploadedSceneVideoDTO>(
      '/api/uploads/scene',
      (token) => {
        const form = new FormData();
        form.append('video', file);
        return {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        };
      },
    );
    onProgress?.(100);
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    // If multipart form upload was blocked by a proxy size/content-type quirk, retry via raw chunked upload
    if (/size limit|html instead of json|waking up|restarted briefly/i.test(msg)) {
      return uploadSceneVideoChunked(file, onProgress);
    }
    throw err;
  }
}

export async function apiUploadAudio(file: File): Promise<{
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  url: string;
}> {
  return uploadFetchJsonWithRetry('/api/uploads/audio', (token) => {
    const form = new FormData();
    form.append('audio', file);
    return {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    };
  });
}

export async function apiUploadThumbnail(file: File): Promise<{
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  exceedsYouTube2Mb: boolean;
  url: string;
}> {
  return uploadFetchJsonWithRetry('/api/uploads/thumbnail', (token) => {
    const form = new FormData();
    form.append('thumbnail', file);
    return {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    };
  });
}

export async function apiUploadCharacterRef(
  file: File,
  characterCode: string,
  kind: 'reference' | 'pose',
): Promise<{
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}> {
  return uploadFetchJsonWithRetry('/api/uploads/character-ref', (token) => {
    const form = new FormData();
    form.append('thumbnail', file);
    form.append('characterCode', characterCode);
    form.append('kind', kind);
    return {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    };
  });
}

// ---------- FFmpeg Rendering ----------

export interface RenderJobDTO {
  jobId: string;
  storyId: string;
  status: 'queued' | 'rendering' | 'ready' | 'failed';
  progress: number;
  stage: string;
  error?: string;
  output?: {
    filename: string;
    url: string;
    durationSec: number;
    width: number;
    height: number;
    fps: number;
    sizeBytes: number;
  };
}

export async function apiStartRender(payload: {
  storyId: string;
  clips: Array<{
    filename: string;
    trimStartSec: number;
    trimEndSec: number;
    volume: number;
    durationSec: number;
    hasAudio: boolean;
  }>;
  resolutionPreset: '1920x1080' | '1280x720' | '1080x1920';
  fps: number;
  transition: 'none' | 'fade' | 'dissolve' | 'wipeleft';
  transitionDurationSec: number;
  bgmFilename?: string;
  bgmVolume: number;
  sfxFilename?: string;
  sfxVolume: number;
  narrationFilename?: string;
  narrationVolume: number;
  normalizeAudio: boolean;
}): Promise<RenderJobDTO> {
  return authedJsonPost<RenderJobDTO>('/api/video/render', payload);
}

export async function apiGetRenderJob(jobId: string): Promise<RenderJobDTO> {
  return authedGet<RenderJobDTO>(`/api/video/render/${encodeURIComponent(jobId)}`);
}

// ---------- YouTube OAuth & Data API v3 ----------

export async function apiGetYouTubeStatus(expectedHandle: string): Promise<YouTubeStatusResponse> {
  return authedGet<YouTubeStatusResponse>(
    `/api/youtube/status?expectedHandle=${encodeURIComponent(expectedHandle)}`,
  );
}

export async function apiGetYouTubeAuthUrl(expectedHandle: string): Promise<string> {
  const data = await authedGet<{ url: string }>(
    `/api/youtube/auth-url?expectedHandle=${encodeURIComponent(expectedHandle)}`,
  );
  return data.url;
}

export async function apiDisconnectYouTube(): Promise<void> {
  await apiFetchJsonWithRetry(
    '/api/youtube/disconnect',
    (token) => ({
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),
    { maxAttempts: 3, context: 'request' },
  );
}

export interface YouTubeUploadJobDTO {
  jobId: string;
  storyId: string;
  idempotencyKey: string;
  status: 'uploading' | 'uploaded' | 'scheduled' | 'published' | 'failed';
  progress: number;
  stage: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  processingStatus: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  scheduledPublishAtUtc?: string;
  thumbnailUploaded: boolean;
  thumbnailWarning?: string;
  channelId: string;
  channelHandle: string;
  error?: string;
}

export async function apiStartYouTubeUpload(payload: {
  storyId: string;
  idempotencyKey: string;
  videoFilename: string;
  thumbnailFilename?: string;
  title: string;
  description: string;
  tags: string[];
  categoryId?: string;
  language: StoryLanguage;
  mode: 'now' | 'schedule';
  privacyStatus: 'private' | 'unlisted' | 'public';
  scheduledAtUtc?: string;
}): Promise<YouTubeUploadJobDTO> {
  return apiFetchJsonWithRetry<YouTubeUploadJobDTO>(
    '/api/youtube/upload',
    (token) => ({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }),
    { maxAttempts: 4, context: 'upload', warmTimeoutMs: 20_000 },
  );
}

export async function apiGetYouTubeUploadJob(jobId: string): Promise<YouTubeUploadJobDTO> {
  return authedGet<YouTubeUploadJobDTO>(`/api/youtube/upload/${encodeURIComponent(jobId)}`);
}

export async function apiCheckYouTubeVideoStatus(videoId: string): Promise<{
  videoId: string;
  uploadStatus: string;
  privacyStatus: string;
  publishAt?: string;
  processingStatus: string;
  definition?: string;
  failureReason?: string;
}> {
  return authedGet(`/api/youtube/video-status/${encodeURIComponent(videoId)}`);
}

// ---------- Standalone YouTube Shorts (<=20s, isolated from episode continuity) ----------

export interface GeneratedShortScriptDTO {
  title: string;
  hook: string;
  fullScript: string;
  punchline: string;
  estimatedDurationSec: number;
  seoTitle: string;
  description: string;
  tags: string[];
  hashtags: string[];
  clips: Array<{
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
  }>;
  generatedBy?: ShortAIModel;
  generatedByLabel?: string;
  fallbackNotice?: string;
}

export type ShortAIModel = 'gemini' | 'gemini-lite' | 'openai' | 'anthropic';

export async function apiGenerateShortScript(payload: {
  topic?: string;
  vibe?: string;
  language: StoryLanguage;
  targetDurationSec: number;
  voiceJ: string;
  voiceJK: string;
  characters?: string[];
  characterProfiles?: CharacterProfilePayload[];
  channelHandle?: string;
  provider?: ShortAIModel;
  recentTitles?: string[];
}): Promise<GeneratedShortScriptDTO> {
  return authedJsonPost<GeneratedShortScriptDTO>('/api/ai/short-script', payload);
}

export async function apiPromoteShortRender(payload: {
  shortId: string;
  sceneFilename: string;
}): Promise<{
  filename: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
}> {
  return authedJsonPost('/api/shorts/promote-render', payload);
}

export async function apiEnhanceShortRender(payload: {
  shortId: string;
  renderFilename: string;
  quality: 'hd' | '4k';
}): Promise<{
  filename: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
  quality: 'hd' | '4k';
}> {
  return authedJsonPost('/api/shorts/enhance-render', payload);
}

// ---------- Triple Circuit Dynamic 2–8 Panel Funny Meme Comic (Free Gemini Resources) ----------

export interface GeneratedMemeComicDTO {
  title: string;
  category: string;
  topic: string;
  punchlineSummary: string;
  layout?: Exclude<import('@/types/studio').MemeLayoutType, 'auto'>;
  aspectRatio?: '1:1' | '4:5';
  resolution?: string;
  language?: import('@/types/studio').MemeDialogueLanguage;
  totalWordCount?: number;
  dialogueOptimized?: boolean;
  panels: import('@/types/studio').MemePanelSpec[];
  communityCaption: string;
  hashtags: string[];
  masterImagePrompt: string;
  generatedBy: ShortAIModel;
  generatedByLabel: string;
  fallbackNotice?: string;
}

export async function apiGenerateMemeComic(payload: {
  category: string;
  topic?: string;
  leadCharacter?: import('@/types/studio').MemeCharacterCode | 'auto';
  characters?: import('@/types/studio').MemeCharacterCode[];
  storyLength?: import('@/types/studio').MemeStoryLength;
  layout?: import('@/types/studio').MemeLayoutType;
  language?: import('@/types/studio').MemeDialogueLanguage;
  channelHandle?: string;
  provider?: ShortAIModel;
  recentTitles?: string[];
}): Promise<GeneratedMemeComicDTO> {
  return authedJsonPost<GeneratedMemeComicDTO>('/api/ai/meme-comic', payload);
}

export interface PublishCommunityPostResult {
  published: boolean;
  postId?: string;
  postUrl?: string;
  channelUrl: string;
  channelHandle: string;
  requiresReconnect?: boolean;
  pilotRestricted?: boolean;
  fallbackReason?: string;
}

export async function apiPublishYouTubeCommunityPost(
  imageBlob: Blob,
  filename: string,
  text: string,
): Promise<PublishCommunityPostResult> {
  return uploadFetchJsonWithRetry<PublishCommunityPostResult>(
    '/api/youtube/community-post',
    (token) => {
      const form = new FormData();
      form.append('image', imageBlob, filename);
      form.append('text', text);
      return {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      };
    },
    3,
  );
}

// ---------- Triple Circuit Comedy Story Engine (Master Prompt + Modular Agent Skills) ----------

export type ComedyStoryFormatDTO =
  | 'youtube_shorts'
  | 'instagram_reels'
  | 'short_episode'
  | 'long_episode'
  | 'travel_episode'
  | 'custom_video';

export type VideoAspectRatioDTO = '9:16' | '16:9';

export type ComedyTransformActionDTO =
  | 'improve_comedy'
  | 'rewrite_dialogue'
  | 'change_ending'
  | 'add_character'
  | 'remove_character';

export interface ComedySkillMetadataDTO {
  id: string;
  name: string;
  file: string;
  loaded: boolean;
  chars: number;
}

export interface ComedyConceptDTO {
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

export interface ComedyStoryBeatsDTO {
  hook: string;
  setup: string;
  interaction: string;
  conflict: string;
  escalation: string;
  twist: string;
  punchline: string;
  ending: string;
}

export interface EnvironmentReferenceDTO {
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

export interface ComedySceneDTO {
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

export interface YouTubeSeoPackageDTO {
  seoTitle: string;
  description: string;
  keywords: string[];
  hashtags: string[];
  thumbnailImagePrompt: string;
}

export interface StoryValidationCheckDTO {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface StoryValidationReportDTO {
  clipDurationOk: boolean;
  totalDurationOk: boolean;
  environmentConsistencyOk: boolean;
  startingFramePromptsOk: boolean;
  seventeenFieldPromptsOk: boolean;
  characterLockOk: boolean;
  continuityPassed: boolean;
  storyArcOk: boolean;
  passed: boolean;
  checks: StoryValidationCheckDTO[];
}

export interface ContinuityCharacterStateDTO {
  name: string;
  position: string;
  action: string;
  held_objects: string[];
  clothing_condition?: string;
}

export interface ContinuityEnvironmentStateDTO {
  weather: string;
  time_of_day?: string;
  door_status: string;
  balcony_status: string;
}

export interface ContinuitySceneStateDTO {
  scene_id: number;
  location: string;
  characters: ContinuityCharacterStateDTO[];
  environment: ContinuityEnvironmentStateDTO;
}

export interface ContinuityIssueDTO {
  scene_id: number;
  category: 'location' | 'dialogue' | 'action' | 'object' | 'weather';
  severity: 'critical' | 'warning';
  problem: string;
  fix_applied?: string;
}

export interface ContinuityReportDTO {
  continuity_status: 'PASS' | 'FAIL';
  location_errors: number;
  dialogue_errors: number;
  action_errors: number;
  object_errors: number;
  weather_errors: number;
  repaired_scenes: number[];
  issues: ContinuityIssueDTO[];
  states: ContinuitySceneStateDTO[];
  production_ready: boolean;
  summary: string;
  checked_at: string;
}

export interface ComedyStoryDTO {
  title: string;
  format: ComedyStoryFormatDTO;
  aspectRatio: VideoAspectRatioDTO;
  language: StoryLanguage;
  targetDurationSec: number;
  comedyStyle: string;
  contentCategories: string[];
  conceptSummary: string;
  storyOutline: string;
  characterRoles: Array<{ code: string; name: string; roleInStory: string; voicePreset: string }>;
  cast: string[];
  beats: ComedyStoryBeatsDTO;
  fullScript: string;
  endingSummary: string;
  realFacts: string;
  nextDestination: string;
  callToAction: string;
  environmentReferences: EnvironmentReferenceDTO[];
  scenes: ComedySceneDTO[];
  clipMergingGuide: string;
  youtubeSeo: YouTubeSeoPackageDTO;
  validationReport: StoryValidationReportDTO;
  continuityReport?: ContinuityReportDTO;
  usedProvider?: AIProvider;
  usedModel?: string;
  fallbackNotice?: string;
}

export interface StoryDoctorRubricDTO {
  storyLogic: number;
  comedyQuality: number;
  characterConsistency: number;
  dialogueQuality: number;
  storyProgression: number;
  twistAndPunchline: number;
  animationSuitability: number;
}

export interface StoryDoctorReviewDTO {
  rubric: StoryDoctorRubricDTO;
  totalScore: number;
  verdict: 'excellent' | 'solid' | 'needs_rewrite';
  summary: string;
  strengths: string[];
  weaknesses: string[];
  meaninglessScenes: number[];
  rewriteApplied: boolean;
  initialScore?: number;
  initialWeaknesses?: string[];
  improvedStory?: ComedyStoryDTO;
  usedProvider?: AIProvider;
  usedModel?: string;
  fallbackNotice?: string;
}

export async function apiComedyGetSkills(): Promise<ComedySkillMetadataDTO[]> {
  const data = await authedGet<{ skills: ComedySkillMetadataDTO[] }>('/api/comedy-engine/skills');
  return data.skills;
}

export async function apiComedyGenerateIdeas(payload: {
  simpleIdea: string;
  language: StoryLanguage;
  format: ComedyStoryFormatDTO;
  aspectRatio?: VideoAspectRatioDTO;
  targetDurationSec?: number;
  comedyStyle?: string;
  category?: string;
  contentCategories?: string[];
  autoSelectCategory?: boolean;
  selectedCharacters?: string[];
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<{
  concepts: ComedyConceptDTO[];
  skillsUsed: string[];
  usedProvider: AIProvider;
  usedModel: string;
  fallbackNotice?: string;
}> {
  return authedJsonPost('/api/comedy-engine/ideas', payload);
}

export async function apiComedyDevelopStory(payload: {
  simpleIdea: string;
  concept: ComedyConceptDTO;
  language: StoryLanguage;
  format: ComedyStoryFormatDTO;
  aspectRatio?: VideoAspectRatioDTO;
  targetDurationSec?: number;
  comedyStyle?: string;
  category?: string;
  contentCategories?: string[];
  autoSelectCategory?: boolean;
  selectedCharacters?: string[];
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<ComedyStoryDTO> {
  const data = await authedJsonPost<{ story: ComedyStoryDTO }>('/api/comedy-engine/develop', payload);
  return data.story;
}

export async function apiComedyReviewStory(payload: {
  story: ComedyStoryDTO;
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
  skipRewrite?: boolean;
}): Promise<StoryDoctorReviewDTO> {
  const data = await authedJsonPost<{ review: StoryDoctorReviewDTO }>('/api/comedy-engine/review', payload);
  return data.review;
}

export async function apiComedyTransformStory(payload: {
  story: ComedyStoryDTO;
  action: ComedyTransformActionDTO;
  targetCharacterCode?: string;
  note?: string;
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<ComedyStoryDTO> {
  const data = await authedJsonPost<{ story: ComedyStoryDTO }>('/api/comedy-engine/transform', payload);
  return data.story;
}

export async function apiComedyCheckContinuity(payload: {
  story: ComedyStoryDTO;
  provider?: AIProvider;
}): Promise<{ story: ComedyStoryDTO; report: ContinuityReportDTO }> {
  return authedJsonPost('/api/comedy-engine/continuity', payload);
}

// ---------- Custom Story Generator Client API ----------
export type CustomInputModeDTO = 'video' | 'image' | 'audio' | 'text';
export type CustomStoryLanguageDTO = 'Tamil' | 'English' | 'Tamil-English';

export interface CustomMediaMetadataDTO {
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  ext: string;
  durationSec?: number;
  width?: number;
  height?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
}

export interface CustomAudioExtractionDTO {
  attempted: boolean;
  succeeded: boolean;
  hasAudioStream: boolean;
  mimeType?: string;
  sizeBytes?: number;
  message: string;
}

export interface CustomTranscriptionDTO {
  attempted: boolean;
  succeeded: boolean;
  speechDetected: boolean;
  detectedLanguage: string;
  fullText: string;
  segments: Array<{ speaker: string; timestamp: string; text: string }>;
  hasBackgroundMusic?: boolean;
  speakerCountEstimate?: number;
  notes: string;
}

export interface CustomOCRDTO {
  attempted: boolean;
  succeeded: boolean;
  textFound: boolean;
  detectedLanguage: string;
  extractedText: string;
  notes: string;
}

export interface CustomVisualAnalysisDTO {
  attempted: boolean;
  succeeded: boolean;
  framesAnalyzed: number;
  visualSummary: string;
  charactersVisible: string[];
  expressions: string[];
  actions: string[];
  sceneChanges: string[];
  visualComedy: string;
  notes: string;
}

export interface CustomReferenceSummaryDTO {
  whatIsHappening: string;
  whoIsInvolved: string[];
  characterWants: string[];
  mainConflict: string;
  whyItIsFunny: string;
  comedyDevelopment: string;
  unexpectedElement: string;
  endingPunchline: string;
  coreComedyConcept: string;
  comedyTechnique: string;
  dialogueSummary: string;
  visualActions: string[];
  importantElements: string[];
  originalityNote: string;
}

export interface CustomReferenceAnalysisDTO {
  refId: string;
  inputMode: CustomInputModeDTO;
  createdAt: string;
  media: CustomMediaMetadataDTO | null;
  audioExtraction: CustomAudioExtractionDTO;
  transcription: CustomTranscriptionDTO;
  ocr: CustomOCRDTO;
  visualAnalysis: CustomVisualAnalysisDTO;
  summary: CustomReferenceSummaryDTO;
  warnings: string[];
}

export interface CustomStoryConceptDTO extends ComedyConceptDTO {
  description: string;
  characterMotivations: string;
  endingIdea: string;
}

export type CustomTransformActionDTO = ComedyTransformActionDTO | 'improve_twist';

const CUSTOM_UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;

export async function apiCustomAnalyzeFile(
  file: File,
  pastedText?: string,
  onProgress?: (percent: number) => void,
): Promise<CustomReferenceAnalysisDTO> {
  if (!file || file.size <= 0) {
    throw new Error('Selected file is empty.');
  }

  onProgress?.(5);
  const initRes = await apiFetchJsonWithRetry<{
    refId: string;
    chunkSize: number;
    totalChunks: number;
  }>(
    '/api/custom-story/upload/init',
    (token) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        originalName: file.name,
        mimeType: file.type || '',
        totalSize: file.size,
        chunkSize: CUSTOM_UPLOAD_CHUNK_BYTES,
      }),
    }),
    { context: 'upload', maxAttempts: 4 },
  );

  const { refId, chunkSize, totalChunks } = initRes;

  for (let idx = 0; idx < totalChunks; idx += 1) {
    const start = idx * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);
    const qs = new URLSearchParams({
      refId,
      chunkIndex: String(idx),
    }).toString();

    await apiFetchJsonWithRetry<{ ok: boolean; received: number; totalChunks: number }>(
      `/api/custom-story/upload/chunk?${qs}`,
      (token) => ({
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          Authorization: `Bearer ${token}`,
        },
        body: slice,
      }),
      { context: 'upload', maxAttempts: 5 },
    );

    const uploadPct = Math.round(((idx + 1) / totalChunks) * 65) + 5; // 5% -> 70%
    onProgress?.(Math.min(70, uploadPct));
  }

  onProgress?.(78);
  const completeRes = await apiFetchJsonWithRetry<{ analysis: CustomReferenceAnalysisDTO }>(
    '/api/custom-story/upload/complete',
    (token) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        refId,
        pastedText: pastedText?.trim() || undefined,
      }),
    }),
    { context: 'request', maxAttempts: 3 },
  );

  onProgress?.(100);
  return completeRes.analysis;
}

export async function apiCustomAnalyzeText(pastedText: string): Promise<CustomReferenceAnalysisDTO> {
  const data = await authedJsonPost<{ analysis: CustomReferenceAnalysisDTO }>(
    '/api/custom-story/analyze',
    { pastedText },
  );
  return data.analysis;
}

export type CustomDialogueModeDTO = 'inspired' | 'use_reference' | 'exact_dialogue';

export async function apiCustomGenerateIdeas(payload: {
  referenceSummary: CustomReferenceSummaryDTO;
  language: CustomStoryLanguageDTO;
  format: ComedyStoryFormatDTO;
  durationSec: number;
  comedyStyle: string;
  dialogueMode?: CustomDialogueModeDTO;
  referenceDialogue?: string;
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<{ concepts: CustomStoryConceptDTO[]; skillsUsed: string[] }> {
  return authedJsonPost('/api/custom-story/ideas', payload);
}

export async function apiCustomDevelopStory(payload: {
  concept: CustomStoryConceptDTO;
  referenceSummary: CustomReferenceSummaryDTO;
  language: CustomStoryLanguageDTO;
  format: ComedyStoryFormatDTO;
  durationSec: number;
  comedyStyle: string;
  dialogueMode?: CustomDialogueModeDTO;
  referenceDialogue?: string;
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<ComedyStoryDTO> {
  const data = await authedJsonPost<{ story: ComedyStoryDTO }>('/api/custom-story/develop', payload);
  return data.story;
}

export async function apiCustomReviewStory(payload: {
  story: ComedyStoryDTO;
  autoImprove?: boolean;
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<{ story: ComedyStoryDTO; review: StoryDoctorReviewDTO }> {
  return authedJsonPost('/api/custom-story/review', payload);
}

export async function apiCustomTransformStory(payload: {
  story: ComedyStoryDTO;
  action: CustomTransformActionDTO;
  targetCharacterCode?: string;
  note?: string;
  characterProfiles?: CharacterProfilePayload[];
  provider?: AIProvider;
}): Promise<ComedyStoryDTO> {
  const data = await authedJsonPost<{ story: ComedyStoryDTO }>('/api/custom-story/transform', payload);
  return data.story;
}
