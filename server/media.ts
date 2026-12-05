import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_DIR, RENDERS_DIR, SCENES_DIR, createSignedMediaUrl, isSafeFilename, safeResolve } from './config.ts';

export interface MediaProbeResult {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  videoCodec: string;
  sizeBytes: number;
}

function parseFrameRate(raw?: string): number {
  if (!raw) return 30;
  if (raw.includes('/')) {
    const [numStr, denStr] = raw.split('/');
    const num = Number(numStr);
    const den = Number(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 30;
}

export function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffprobe',
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { shell: false },
    );

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => {
      reject(new Error(`FFprobe execution failed: ${err.message}`));
    });
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Unable to inspect media file with FFprobe: ${stderr.trim() || `exit code ${code}`}`));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string; size?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            width?: number;
            height?: number;
            avg_frame_rate?: string;
            r_frame_rate?: string;
            duration?: string;
          }>;
        };
        const streams = parsed.streams || [];
        const videoStream = streams.find((s) => s.codec_type === 'video');
        const audioStream = streams.find((s) => s.codec_type === 'audio');
        const durationRaw = parsed.format?.duration ?? videoStream?.duration ?? audioStream?.duration ?? '0';
        const durationSec = Math.max(0, Math.round(Number(durationRaw) * 100) / 100);
        const statSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
        resolve({
          durationSec: Number.isFinite(durationSec) ? durationSec : 0,
          width: Number(videoStream?.width || 0),
          height: Number(videoStream?.height || 0),
          fps: parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
          hasAudio: Boolean(audioStream),
          videoCodec: videoStream?.codec_name || '',
          sizeBytes: Number(parsed.format?.size || statSize),
        });
      } catch (err) {
        reject(new Error(`Failed to parse FFprobe output: ${err instanceof Error ? err.message : String(err)}`));
      }
    });
  });
}

export interface RenderSceneClip {
  filename: string;
  trimStartSec: number;
  trimEndSec: number;
  volume: number;
  durationSec: number;
  hasAudio: boolean;
}

export interface RenderRequest {
  uid: string;
  storyId: string;
  clips: RenderSceneClip[];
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
}

export interface RenderJobState {
  jobId: string;
  uid: string;
  storyId: string;
  status: 'queued' | 'rendering' | 'ready' | 'failed';
  progress: number;
  stage: string;
  startedAt: string;
  completedAt?: string;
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

const renderJobs = new Map<string, RenderJobState>();

export function getRenderJob(jobId: string, uid: string): RenderJobState | null {
  const job = renderJobs.get(jobId);
  if (!job || job.uid !== uid) return null;
  return job;
}

const RESOLUTION_MAP: Record<RenderRequest['resolutionPreset'], { width: number; height: number }> = {
  '1920x1080': { width: 1920, height: 1080 },
  '1280x720': { width: 1280, height: 720 },
  '1080x1920': { width: 1080, height: 1920 },
};

export function startRenderJob(req: RenderRequest): RenderJobState {
  const jobId = crypto.randomUUID();
  const job: RenderJobState = {
    jobId,
    uid: req.uid,
    storyId: req.storyId,
    status: 'queued',
    progress: 2,
    stage: 'Validating scene videos and audio tracks',
    startedAt: new Date().toISOString(),
  };
  renderJobs.set(jobId, job);

  void runFfmpegMerge(req, job);
  return job;
}

async function runFfmpegMerge(req: RenderRequest, job: RenderJobState): Promise<void> {
  const userScenesDir = safeResolve(SCENES_DIR, req.uid);
  const userAudioDir = safeResolve(AUDIO_DIR, req.uid);
  const userRendersDir = safeResolve(RENDERS_DIR, req.uid);
  fs.mkdirSync(userRendersDir, { recursive: true });

  const outFilename = `render_${req.storyId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
  const outPath = safeResolve(userRendersDir, outFilename);

  try {
    if (!req.clips.length) {
      throw new Error('At least one uploaded scene video is required to render.');
    }

    const { width, height } = RESOLUTION_MAP[req.resolutionPreset] || RESOLUTION_MAP['1920x1080'];
    const targetFps = Math.min(60, Math.max(24, Math.round(req.fps || 30)));

    // Verify every scene clip exists on disk and probe exact duration/audio presence
    const verifiedClips: Array<{
      filePath: string;
      start: number;
      dur: number;
      volume: number;
      hasAudio: boolean;
    }> = [];

    for (let i = 0; i < req.clips.length; i++) {
      const c = req.clips[i];
      if (!isSafeFilename(c.filename)) {
        throw new Error(`Invalid filename for scene ${i + 1}.`);
      }
      const filePath = safeResolve(userScenesDir, c.filename);
      if (!fs.existsSync(filePath)) {
        throw new Error(`Scene ${i + 1} video file is missing from local storage. Please re-upload that clip.`);
      }
      const probed = await probeMediaFile(filePath);
      const rawDur = probed.durationSec > 0 ? probed.durationSec : Math.max(1, c.durationSec);
      const start = Math.max(0, Math.min(rawDur - 0.25, Number(c.trimStartSec) || 0));
      const requestedEnd = Number(c.trimEndSec) > start ? Number(c.trimEndSec) : rawDur;
      const end = Math.min(rawDur, Math.max(start + 0.25, requestedEnd));
      const dur = Math.max(0.25, Math.round((end - start) * 1000) / 1000);
      verifiedClips.push({
        filePath,
        start,
        dur,
        volume: Math.max(0, Math.min(2, Number.isFinite(c.volume) ? c.volume : 1)),
        hasAudio: probed.hasAudio,
      });
    }

    job.status = 'rendering';
    job.progress = 10;
    job.stage = 'Building FFmpeg filter graph';

    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1'];
    const filters: string[] = [];

    // Add video clip inputs
    verifiedClips.forEach((c) => {
      args.push('-i', c.filePath);
    });

    // Optional extra audio inputs
    let nextInputIndex = verifiedClips.length;
    let bgmIndex = -1;
    let sfxIndex = -1;
    let narrationIndex = -1;

    if (req.bgmFilename && isSafeFilename(req.bgmFilename)) {
      const bgmPath = safeResolve(userAudioDir, req.bgmFilename);
      if (fs.existsSync(bgmPath)) {
        bgmIndex = nextInputIndex++;
        args.push('-stream_loop', '-1', '-i', bgmPath);
      }
    }
    if (req.sfxFilename && isSafeFilename(req.sfxFilename)) {
      const sfxPath = safeResolve(userAudioDir, req.sfxFilename);
      if (fs.existsSync(sfxPath)) {
        sfxIndex = nextInputIndex++;
        args.push('-i', sfxPath);
      }
    }
    if (req.narrationFilename && isSafeFilename(req.narrationFilename)) {
      const narPath = safeResolve(userAudioDir, req.narrationFilename);
      if (fs.existsSync(narPath)) {
        narrationIndex = nextInputIndex++;
        args.push('-i', narPath);
      }
    }

    // Normalize each scene clip to uniform resolution, FPS, SAR, pixel format, stereo 48kHz audio
    verifiedClips.forEach((c, idx) => {
      const trimEnd = (c.start + c.dur).toFixed(3);
      const trimStart = c.start.toFixed(3);
      filters.push(
        `[${idx}:v]trim=start=${trimStart}:end=${trimEnd},setpts=PTS-STARTPTS,` +
          `fps=${targetFps},` +
          `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
          `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,` +
          `setsar=1,format=yuv420p[v${idx}]`,
      );
      if (c.hasAudio) {
        filters.push(
          `[${idx}:a]atrim=start=${trimStart}:end=${trimEnd},asetpts=PTS-STARTPTS,` +
            `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
            `volume=${c.volume.toFixed(2)}[a${idx}]`,
        );
      } else {
        filters.push(
          `anullsrc=r=48000:cl=stereo:d=${c.dur.toFixed(3)}[a${idx}]`,
        );
      }
    });

    const minClipDur = Math.min(...verifiedClips.map((c) => c.dur));
    const useTransition =
      req.transition !== 'none' && verifiedClips.length > 1 && minClipDur >= 1.2;
    const tDur = useTransition ? Math.min(0.6, Math.max(0.2, req.transitionDurationSec || 0.35), minClipDur / 3) : 0;

    let videoOutLabel = 'v0';
    let audioOutLabel = 'a0';
    let estimatedTotalDuration = verifiedClips.reduce((acc, c) => acc + c.dur, 0);

    if (verifiedClips.length > 1) {
      if (useTransition) {
        let cumulative = verifiedClips[0].dur;
        let prevV = 'v0';
        let prevA = 'a0';
        for (let i = 1; i < verifiedClips.length; i++) {
          const offset = Math.max(0.1, cumulative - tDur);
          const nextV = i === verifiedClips.length - 1 ? 'vmerged' : `vx${i}`;
          const nextA = i === verifiedClips.length - 1 ? 'amerged' : `ax${i}`;
          filters.push(
            `[${prevV}][v${i}]xfade=transition=${req.transition}:duration=${tDur.toFixed(3)}:offset=${offset.toFixed(3)}[${nextV}]`,
          );
          filters.push(
            `[${prevA}][a${i}]acrossfade=d=${tDur.toFixed(3)}:c1=tri:c2=tri[${nextA}]`,
          );
          prevV = nextV;
          prevA = nextA;
          cumulative = offset + verifiedClips[i].dur;
        }
        videoOutLabel = 'vmerged';
        audioOutLabel = 'amerged';
        estimatedTotalDuration = cumulative;
      } else {
        const concatInputs = verifiedClips.map((_, i) => `[v${i}][a${i}]`).join('');
        filters.push(`${concatInputs}concat=n=${verifiedClips.length}:v=1:a=1[vmerged][amerged]`);
        videoOutLabel = 'vmerged';
        audioOutLabel = 'amerged';
      }
    }

    // Mix optional BGM, SFX, narration
    const mixInputs: string[] = [`[${audioOutLabel}]`];
    if (bgmIndex >= 0) {
      const vol = Math.max(0, Math.min(2, req.bgmVolume));
      filters.push(
        `[${bgmIndex}:a]atrim=0:${estimatedTotalDuration.toFixed(3)},asetpts=PTS-STARTPTS,` +
          `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
          `volume=${vol.toFixed(2)}[abgm]`,
      );
      mixInputs.push('[abgm]');
    }
    if (sfxIndex >= 0) {
      const vol = Math.max(0, Math.min(2, req.sfxVolume));
      filters.push(
        `[${sfxIndex}:a]atrim=0:${estimatedTotalDuration.toFixed(3)},asetpts=PTS-STARTPTS,` +
          `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
          `volume=${vol.toFixed(2)}[asfx]`,
      );
      mixInputs.push('[asfx]');
    }
    if (narrationIndex >= 0) {
      const vol = Math.max(0, Math.min(2, req.narrationVolume));
      filters.push(
        `[${narrationIndex}:a]atrim=0:${estimatedTotalDuration.toFixed(3)},asetpts=PTS-STARTPTS,` +
          `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
          `volume=${vol.toFixed(2)}[anar]`,
      );
      mixInputs.push('[anar]');
    }

    let finalAudio = audioOutLabel;
    if (mixInputs.length > 1) {
      filters.push(
        `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0.2:normalize=0[amixed]`,
      );
      finalAudio = 'amixed';
    }

    if (req.normalizeAudio) {
      filters.push(`[${finalAudio}]loudnorm=I=-14:TP=-1.5:LRA=11[anorm]`);
      finalAudio = 'anorm';
    }

    args.push(
      '-filter_complex',
      filters.join(';'),
      '-map',
      `[${videoOutLabel}]`,
      '-map',
      `[${finalAudio}]`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(targetFps),
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      outPath,
    );

    job.stage = 'Encoding MP4 (H.264 + AAC)';
    job.progress = 15;

    await new Promise<void>((resolve, reject) => {
      const proc = spawn('ffmpeg', args, { shell: false });
      let stderr = '';
      proc.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        const match = text.match(/out_time_us=(\d+)/);
        if (match && estimatedTotalDuration > 0) {
          const currentSec = Number(match[1]) / 1_000_000;
          const pct = Math.min(94, Math.max(16, Math.round(15 + (currentSec / estimatedTotalDuration) * 79)));
          job.progress = pct;
        }
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      proc.on('error', (err) => reject(new Error(`FFmpeg failed to start: ${err.message}`)));
      proc.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`FFmpeg exited with code ${code}: ${stderr.trim() || 'Unknown encoding error'}`));
          return;
        }
        resolve();
      });
    });

    job.stage = 'Verifying final MP4 with FFprobe';
    job.progress = 96;

    const probedFinal = await probeMediaFile(outPath);
    const stat = fs.statSync(outPath);

    job.status = 'ready';
    job.progress = 100;
    job.stage = 'Render complete';
    job.completedAt = new Date().toISOString();
    job.output = {
      filename: outFilename,
      url: createSignedMediaUrl(req.uid, 'renders', outFilename),
      durationSec: probedFinal.durationSec,
      width: probedFinal.width || width,
      height: probedFinal.height || height,
      fps: probedFinal.fps || targetFps,
      sizeBytes: stat.size,
    };
  } catch (err) {
    if (fs.existsSync(outPath)) {
      try {
        fs.unlinkSync(outPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    job.status = 'failed';
    job.stage = 'Render failed';
    job.completedAt = new Date().toISOString();
    job.error = err instanceof Error ? err.message : String(err);
  }
}

export function deleteStoredFile(
  folder: 'scenes' | 'audio' | 'thumbnails' | 'renders',
  uid: string,
  filename: string,
): boolean {
  if (!isSafeFilename(filename)) return false;
  const baseMap = {
    scenes: SCENES_DIR,
    audio: AUDIO_DIR,
    thumbnails: THUMBNAILS_DIR_REF(),
    renders: RENDERS_DIR,
  };
  const target = safeResolve(baseMap[folder], uid, filename);
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
    return true;
  }
  return false;
}

function THUMBNAILS_DIR_REF(): string {
  return path.resolve(process.cwd(), 'storage', 'thumbnails');
}
