import { auth } from './firebase';
import type {
  AIProvider,
  ProviderStatusMap,
  StoryCategory,
  StoryLanguage,
  YouTubeStatusResponse,
} from '@/types/studio';

async function getAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first.');
  }
  const idToken = await user.getIdToken();
  return {
    Authorization: `Bearer ${idToken}`,
    ...extra,
  };
}

function describeNonJsonResponse(status: number, contentType: string, text: string): {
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
        message: 'Studio server was waking up during the upload. Please try again in a moment.',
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

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    const info = describeNonJsonResponse(res.status, contentType, text);
    throw new Error(info.message);
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `Request failed with HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export interface ServerHealth {
  ok: boolean;
  geminiConfigured: boolean;
  providers?: ProviderStatusMap;
  youtubeOAuthConfigured: boolean;
  targetHandle: string;
}

export async function fetchServerHealth(): Promise<ServerHealth> {
  const res = await fetch('/api/health');
  return parseJsonOrThrow<ServerHealth>(res);
}

export async function signMediaUrls(
  items: Array<{ folder: 'scenes' | 'audio' | 'thumbnails' | 'renders'; filename: string }>,
): Promise<Record<string, { url: string; exists: boolean }>> {
  if (items.length === 0) return {};
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/media/sign', {
    method: 'POST',
    headers,
    body: JSON.stringify({ items }),
  });
  const data = await parseJsonOrThrow<{ urls: Record<string, { url: string; exists: boolean }> }>(res);
  return data.urls;
}

export async function deleteMediaFile(
  folder: 'scenes' | 'audio' | 'thumbnails' | 'renders',
  filename: string,
): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/media/${encodeURIComponent(folder)}/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
    headers,
  });
  await parseJsonOrThrow<{ deleted: boolean }>(res);
}

// ---------- Gemini AI Calls ----------

export interface GenerateStoryIdeaPayload {
  category: StoryCategory;
  language: StoryLanguage;
  targetAudience: string;
  targetDurationSec: number;
  comedyStyle: string;
  characters: string[];
  previousTitles?: string[];
  topicHint?: string;
  provider?: AIProvider;
  episodeNumber?: number;
  location?: string;
  previousEpisodeEnding?: string;
}

export async function apiGenerateStoryIdea(
  payload: GenerateStoryIdeaPayload,
): Promise<{ title: string; idea: string; location?: string; nextDestination?: string }> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/idea', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{
    title: string;
    idea: string;
    location?: string;
    nextDestination?: string;
  }>(res);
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
}

export async function apiGenerateScript(payload: GenerateScriptPayload): Promise<GeneratedScriptDTO> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/script', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<GeneratedScriptDTO>(res);
}

export interface PolishScriptPayload {
  provider: AIProvider;
  language: StoryLanguage;
  targetDurationSec: number;
  location?: string;
  previousEpisodeEnding?: string;
  voiceJ: string;
  voiceJK: string;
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
}

export async function apiPolishScript(payload: PolishScriptPayload): Promise<PolishedScriptDTO> {
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/polish', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<PolishedScriptDTO>(res);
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
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/scenes', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ scenes: GeneratedSceneDTO[] }>(res);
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
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/metadata', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<GeneratedMetadataDTO>(res);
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
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/tts', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, format: 'base64' }),
  });
  const data = await parseJsonOrThrow<{
    audioBase64: string;
    mimeType?: string;
    provider?: 'gemini' | 'openai';
    model?: string;
    cached?: boolean;
    fallbackReason?: string;
  }>(res);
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
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/ai/tts', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, saveAsTrack: true }),
  });
  return parseJsonOrThrow(res);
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

const SCENE_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks stay safely below 32 MB proxy cap
const SCENE_UPLOAD_MAX_BYTES = 250 * 1024 * 1024; // 250 MB max

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServerWarm(): Promise<void> {
  try {
    const res = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('application/json')) return;
  } catch {
    // Ignore transient wakeup errors
  }
}

async function uploadFetchJsonWithRetry<T>(
  url: string,
  buildInit: (token: string) => RequestInit,
  maxAttempts = 3,
): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google first.');
  let token = await user.getIdToken();
  let refreshedToken = false;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...buildInit(token),
      });

      if (res.status === 401 && !refreshedToken) {
        refreshedToken = true;
        token = await user.getIdToken(true);
        continue;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const text = await res.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        const info = describeNonJsonResponse(res.status, contentType, text);
        lastError = new Error(info.message);
        if (info.retryable && attempt < maxAttempts) {
          await sleepMs(1200 * attempt);
          await waitForServerWarm();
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
          : `Upload failed (HTTP ${res.status})`;
      lastError = new Error(serverMsg);

      if (res.status >= 502 && res.status <= 504 && attempt < maxAttempts) {
        await sleepMs(1200 * attempt);
        await waitForServerWarm();
        continue;
      }
      throw lastError;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Network error while uploading video.');
      const isNetworkErr =
        err instanceof TypeError || /network|failed to fetch|load failed/i.test(lastError.message);
      if (isNetworkErr && attempt < maxAttempts) {
        await sleepMs(1200 * attempt);
        await waitForServerWarm();
        continue;
      }
      throw lastError;
    }
  }

  throw lastError || new Error('Scene video upload failed.');
}

async function uploadSceneVideoChunked(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<UploadedSceneVideoDTO> {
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
    throw err;
  }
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

  // Always use chunked uploads for clips above 4 MB so we stay safely under proxy 32 MB limits
  // and provide reliable per-chunk progress and automatic retry on server wake-up.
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
    if (/size limit|html instead of json|waking up/i.test(msg)) {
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
  const headers = await getAuthHeaders();
  const form = new FormData();
  form.append('audio', file);
  const res = await fetch('/api/uploads/audio', {
    method: 'POST',
    headers,
    body: form,
  });
  return parseJsonOrThrow(res);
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
  const headers = await getAuthHeaders();
  const form = new FormData();
  form.append('thumbnail', file);
  const res = await fetch('/api/uploads/thumbnail', {
    method: 'POST',
    headers,
    body: form,
  });
  return parseJsonOrThrow(res);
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
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/video/render', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<RenderJobDTO>(res);
}

export async function apiGetRenderJob(jobId: string): Promise<RenderJobDTO> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/video/render/${encodeURIComponent(jobId)}`, { headers });
  return parseJsonOrThrow<RenderJobDTO>(res);
}

// ---------- YouTube OAuth & Data API v3 ----------

export async function apiGetYouTubeStatus(expectedHandle: string): Promise<YouTubeStatusResponse> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/youtube/status?expectedHandle=${encodeURIComponent(expectedHandle)}`,
    { headers, credentials: 'same-origin', cache: 'no-store' },
  );
  return parseJsonOrThrow<YouTubeStatusResponse>(res);
}

export async function apiGetYouTubeAuthUrl(expectedHandle: string): Promise<string> {
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/youtube/auth-url?expectedHandle=${encodeURIComponent(expectedHandle)}`,
    { headers },
  );
  const data = await parseJsonOrThrow<{ url: string }>(res);
  return data.url;
}

export async function apiDisconnectYouTube(): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/youtube/disconnect', { method: 'POST', headers });
  await parseJsonOrThrow(res);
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
  const headers = await getAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/youtube/upload', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<YouTubeUploadJobDTO>(res);
}

export async function apiGetYouTubeUploadJob(jobId: string): Promise<YouTubeUploadJobDTO> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/youtube/upload/${encodeURIComponent(jobId)}`, {
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  return parseJsonOrThrow<YouTubeUploadJobDTO>(res);
}

export async function apiCheckYouTubeVideoStatus(videoId: string): Promise<{
  videoId: string;
  uploadStatus: string;
  privacyStatus: string;
  publishAt?: string;
  processingStatus: string;
  failureReason?: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/youtube/video-status/${encodeURIComponent(videoId)}`, { headers });
  return parseJsonOrThrow(res);
}
