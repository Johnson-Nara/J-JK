import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { STORAGE_DIR, safeResolve } from '../config.ts';
import type { AudioExtractionResult, MediaMetadata } from './types.ts';

const execFileAsync = promisify(execFile);

export const CUSTOM_REFS_DIR = path.resolve(STORAGE_DIR, 'custom-refs');

export const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv']);
export const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
export const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg']);

export const MAX_VIDEO_BYTES = 80 * 1024 * 1024; // 80 MB
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_VIDEO_DURATION_SEC = 10 * 60; // 10 minutes
export const MAX_AUDIO_INLINE_BYTES = 18 * 1024 * 1024; // Keep inlineData well under request caps
export const MAX_FRAMES_TO_SAMPLE = 6;

export function ensureCustomRefsDir(): void {
  if (!fs.existsSync(CUSTOM_REFS_DIR)) {
    fs.mkdirSync(CUSTOM_REFS_DIR, { recursive: true });
  }
}

export function createRefWorkDir(uid: string, refId: string): string {
  ensureCustomRefsDir();
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'user';
  const safeRef = refId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const dir = safeResolve(CUSTOM_REFS_DIR, safeUid, safeRef);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanupRefDir(workDir: string): void {
  try {
    const resolved = path.resolve(workDir);
    if (!resolved.startsWith(CUSTOM_REFS_DIR + path.sep)) return;
    fs.rmSync(resolved, { recursive: true, force: true });
  } catch {
    // Non-fatal cleanup error
  }
}

export function classifyUploadedFile(
  originalName: string,
  mimeType: string,
  sizeBytes: number,
): { mode: 'video' | 'image' | 'audio'; ext: string } {
  const ext = path.extname(originalName || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();

  if (ALLOWED_VIDEO_EXTS.has(ext) || mime.startsWith('video/')) {
    if (!ALLOWED_VIDEO_EXTS.has(ext)) {
      throw new Error(`Unsupported video format (${ext || mime}). Supported formats: MP4, MOV, WebM, MKV.`);
    }
    if (sizeBytes > MAX_VIDEO_BYTES) {
      throw new Error(`Video exceeds the ${Math.round(MAX_VIDEO_BYTES / (1024 * 1024))} MB limit.`);
    }
    return { mode: 'video', ext };
  }

  if (ALLOWED_IMAGE_EXTS.has(ext) || mime.startsWith('image/')) {
    if (!ALLOWED_IMAGE_EXTS.has(ext)) {
      throw new Error(`Unsupported image format (${ext || mime}). Supported formats: JPG, JPEG, PNG, WebP.`);
    }
    if (sizeBytes > MAX_IMAGE_BYTES) {
      throw new Error(`Image exceeds the ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))} MB limit.`);
    }
    return { mode: 'image', ext };
  }

  if (ALLOWED_AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) {
    if (!ALLOWED_AUDIO_EXTS.has(ext)) {
      throw new Error(`Unsupported audio format (${ext || mime}). Supported formats: MP3, WAV (also M4A/OGG).`);
    }
    if (sizeBytes > MAX_AUDIO_BYTES) {
      throw new Error(`Audio file exceeds the ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))} MB limit.`);
    }
    return { mode: 'audio', ext };
  }

  throw new Error(
    `Unsupported file format (${ext || mime || 'unknown'}). Upload MP4/MOV/WebM/MKV video, JPG/PNG/WebP image, or MP3/WAV audio.`,
  );
}

interface FFProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
}

interface FFProbeOutput {
  streams?: FFProbeStream[];
  format?: {
    duration?: string;
  };
}

export async function probeMediaFile(
  filePath: string,
  originalFilename: string,
  mimeType: string,
  sizeBytes: number,
  ext: string,
): Promise<MediaMetadata> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v', 'error',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout || '{}') as FFProbeOutput;
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const durationNum = parsed.format?.duration ? Number.parseFloat(parsed.format.duration) : undefined;

    return {
      originalFilename,
      mimeType,
      sizeBytes,
      ext,
      durationSec: durationNum && Number.isFinite(durationNum) ? Math.round(durationNum * 10) / 10 : undefined,
      width: videoStream?.width,
      height: videoStream?.height,
      hasVideo: Boolean(videoStream),
      hasAudio: Boolean(audioStream),
      videoCodec: videoStream?.codec_name,
      audioCodec: audioStream?.codec_name,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Could not read media file (file may be corrupt or unsupported): ${msg.slice(0, 180)}`);
  }
}

export async function extractAudioFromVideo(
  videoPath: string,
  workDir: string,
  hasAudioStream: boolean,
): Promise<AudioExtractionResult> {
  if (!hasAudioStream) {
    return {
      attempted: false,
      succeeded: false,
      hasAudioStream: false,
      message: 'No audio track detected in this video. Proceeding with visual frame analysis only.',
    };
  }

  const outputPath = safeResolve(workDir, 'extracted_audio.mp3');
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i', videoPath,
        '-vn',
        '-ac', '1',
        '-ar', '16000',
        '-b:a', '64k',
        '-t', String(MAX_VIDEO_DURATION_SEC),
        outputPath,
      ],
      { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
    );

    const stats = fs.statSync(outputPath);
    if (!stats.size || stats.size < 256) {
      return {
        attempted: true,
        succeeded: false,
        hasAudioStream: true,
        message: 'Audio track was extracted but appears completely empty. Proceeding with visual analysis.',
      };
    }

    return {
      attempted: true,
      succeeded: true,
      hasAudioStream: true,
      extractedPath: outputPath,
      mimeType: 'audio/mp3',
      sizeBytes: stats.size,
      message: `Audio track extracted cleanly (${Math.round(stats.size / 1024)} KB, 16 kHz mono MP3).`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      attempted: true,
      succeeded: false,
      hasAudioStream: true,
      message: `FFmpeg audio extraction failed: ${msg.slice(0, 180)}. Continuing with visual analysis.`,
    };
  }
}

export interface SampledFrame {
  timestampSec: number;
  filePath: string;
  mimeType: string;
  base64: string;
}

export async function sampleVideoFrames(
  videoPath: string,
  workDir: string,
  durationSec?: number,
): Promise<SampledFrame[]> {
  const effectiveDuration = Math.max(1, Math.min(durationSec || 10, MAX_VIDEO_DURATION_SEC));
  const targetCount = effectiveDuration <= 6 ? 3 : effectiveDuration <= 20 ? 4 : MAX_FRAMES_TO_SAMPLE;
  const timestamps: number[] = [];

  for (let i = 0; i < targetCount; i += 1) {
    const ratio = i / Math.max(1, targetCount - 1);
    const rawTs = Math.max(0.1, Math.min(effectiveDuration - 0.1, ratio * effectiveDuration));
    timestamps.push(Math.round(rawTs * 10) / 10);
  }

  const frames: SampledFrame[] = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const ts = timestamps[i];
    const framePath = safeResolve(workDir, `frame_${i + 1}.jpg`);
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss', String(ts),
          '-i', videoPath,
          '-frames:v', '1',
          '-vf', "scale='min(768,iw)':-2",
          '-q:v', '5',
          framePath,
        ],
        { timeout: 25_000, maxBuffer: 2 * 1024 * 1024 },
      );

      if (fs.existsSync(framePath)) {
        const buf = fs.readFileSync(framePath);
        if (buf.length > 512) {
          frames.push({
            timestampSec: ts,
            filePath: framePath,
            mimeType: 'image/jpeg',
            base64: buf.toString('base64'),
          });
        }
      }
    } catch {
      // Skip single failed frame timestamp and keep remaining frames
    }
  }

  return frames;
}

export function normalizeImageMime(ext: string, rawMime?: string): string {
  const lowerExt = ext.toLowerCase();
  if (lowerExt === '.png') return 'image/png';
  if (lowerExt === '.webp') return 'image/webp';
  if (lowerExt === '.jpg' || lowerExt === '.jpeg') return 'image/jpeg';
  if (rawMime && rawMime.startsWith('image/')) return rawMime;
  return 'image/jpeg';
}

export function normalizeAudioMime(ext: string, rawMime?: string): string {
  const lowerExt = ext.toLowerCase();
  if (lowerExt === '.wav') return 'audio/wav';
  if (lowerExt === '.mp3') return 'audio/mp3';
  if (lowerExt === '.m4a') return 'audio/mp4';
  if (lowerExt === '.ogg') return 'audio/ogg';
  if (rawMime && rawMime.startsWith('audio/')) return rawMime;
  return 'audio/mp3';
}
