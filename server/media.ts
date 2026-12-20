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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RENDER_JOBS_DIR = path.join(RENDERS_DIR, '.jobs');
const RENDER_JOB_TTL_MS = 6 * 60 * 60 * 1000;
const XFADE_BATCH_SIZE = 8;
const NORMALIZE_CONCURRENCY = 2;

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

function persistRenderJob(job: RenderJobState): void {
  if (!UUID_REGEX.test(job.jobId)) return;
  try {
    fs.mkdirSync(RENDER_JOBS_DIR, { recursive: true });
    const target = safeResolve(RENDER_JOBS_DIR, `${job.jobId}.json`);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(job), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    // Non-fatal; in-memory state remains authoritative for active renders
  }
}

function pruneOldRenderJobs(): void {
  const cutoff = Date.now() - RENDER_JOB_TTL_MS;
  for (const [id, job] of renderJobs.entries()) {
    const ts = Date.parse(job.completedAt || job.startedAt);
    if (Number.isFinite(ts) && ts < cutoff && (job.status === 'ready' || job.status === 'failed')) {
      renderJobs.delete(id);
    }
  }
  try {
    if (!fs.existsSync(RENDER_JOBS_DIR)) return;
    for (const entry of fs.readdirSync(RENDER_JOBS_DIR)) {
      if (!entry.endsWith('.json')) continue;
      const fullPath = safeResolve(RENDER_JOBS_DIR, entry);
      const stat = fs.statSync(fullPath);
      if (stat.mtimeMs < cutoff) {
        fs.unlinkSync(fullPath);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function isValidRenderJobId(jobId: string): boolean {
  return UUID_REGEX.test(jobId);
}

export function getRenderJob(jobId: string, uid: string): RenderJobState | null {
  if (!UUID_REGEX.test(jobId)) return null;
  const mem = renderJobs.get(jobId);
  if (mem) {
    return mem.uid === uid ? mem : null;
  }
  // Recover completed/failed state from disk if the process reloaded
  try {
    const target = safeResolve(RENDER_JOBS_DIR, `${jobId}.json`);
    if (!fs.existsSync(target)) return null;
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as RenderJobState;
    if (!parsed || parsed.uid !== uid || parsed.jobId !== jobId) return null;
    if (parsed.status === 'queued' || parsed.status === 'rendering') {
      const stale: RenderJobState = {
        ...parsed,
        status: 'failed',
        stage: 'Render interrupted',
        completedAt: new Date().toISOString(),
        error: 'The studio server restarted while rendering. Please click render again to recreate your video.',
      };
      renderJobs.set(jobId, stale);
      persistRenderJob(stale);
      return stale;
    }
    renderJobs.set(jobId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

const RESOLUTION_MAP: Record<RenderRequest['resolutionPreset'], { width: number; height: number }> = {
  '1920x1080': { width: 1920, height: 1080 },
  '1280x720': { width: 1280, height: 720 },
  '1080x1920': { width: 1080, height: 1920 },
};

export function startRenderJob(req: RenderRequest): RenderJobState {
  pruneOldRenderJobs();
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
  persistRenderJob(job);

  void runFfmpegMerge(req, job);
  return job;
}

function updateJob(job: RenderJobState, patch: Partial<Pick<RenderJobState, 'status' | 'progress' | 'stage'>>, persist = false): void {
  if (patch.status !== undefined) job.status = patch.status;
  if (patch.progress !== undefined) job.progress = Math.max(0, Math.min(100, Math.round(patch.progress)));
  if (patch.stage !== undefined) job.stage = patch.stage;
  if (persist) persistRenderJob(job);
}

function runFfmpeg(args: string[], onOutTimeSec?: (sec: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    let stderr = '';
    let stdoutBuf = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      if (!onOutTimeSec) return;
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const val = Number(line.slice('out_time_us='.length));
          if (Number.isFinite(val) && val >= 0) {
            onOutTimeSec(val / 1_000_000);
          }
        }
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 16000) {
        stderr = stderr.slice(-16000);
      }
    });
    proc.on('error', (err) => reject(new Error(`FFmpeg failed to start: ${err.message}`)));
    proc.on('close', (code) => {
      if (code !== 0) {
        const tail = stderr.trim().split(/\r?\n/).slice(-8).join('\n');
        reject(new Error(`FFmpeg exited with code ${code}: ${tail || 'Unknown encoding error'}`));
        return;
      }
      resolve();
    });
  });
}

function escapeConcatPath(filePath: string): string {
  return filePath.replace(/'/g, "'\\''");
}

function snapDurationToFrames(rawDurSec: number, fps: number): number {
  const minFrames = Math.max(4, Math.ceil(0.25 * fps));
  const frames = Math.max(minFrames, Math.round(rawDurSec * fps));
  return frames / fps;
}

interface VerifiedClip {
  index: number;
  filePath: string;
  start: number;
  dur: number;
  volume: number;
  hasAudio: boolean;
}

interface NormalizedSegment {
  filePath: string;
  dur: number;
  hasActiveAudio: boolean;
}

async function normalizeSingleClip(
  clip: VerifiedClip,
  outFile: string,
  width: number,
  height: number,
  targetFps: number,
  forceSilent = false,
): Promise<NormalizedSegment> {
  const trimStart = clip.start.toFixed(6);
  const trimEnd = (clip.start + clip.dur).toFixed(6);
  const durStr = clip.dur.toFixed(6);
  const useClipAudio = clip.hasAudio && !forceSilent;

  // Use Matroska (.mkv) with fast libx264 + uncompressed PCM s16le stereo 48kHz
  // so intermediate clips have zero AAC priming delay drift across 30-60 scenes.
  const vFilter =
    `[0:v]trim=start=${trimStart}:end=${trimEnd},setpts=PTS-STARTPTS,` +
    `fps=${targetFps},` +
    `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=lanczos,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,` +
    `setsar=1,format=yuv420p,` +
    `tpad=stop_mode=clone:stop_duration=1.0,` +
    `trim=duration=${durStr},setpts=PTS-STARTPTS[vout]`;

  const aFilter = useClipAudio
    ? `[0:a]atrim=start=${trimStart}:end=${trimEnd},asetpts=PTS-STARTPTS,` +
      `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
      `volume=${clip.volume.toFixed(3)},` +
      `apad=whole_dur=${durStr},atrim=0:${durStr},asetpts=PTS-STARTPTS[aout]`
    : `anullsrc=r=48000:cl=stereo:d=${durStr}[aout]`;

  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    clip.filePath,
    '-filter_complex',
    `${vFilter};${aFilter}`,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-t',
    durStr,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(targetFps),
    '-c:a',
    'pcm_s16le',
    '-ar',
    '48000',
    '-ac',
    '2',
    outFile,
  ];

  try {
    await runFfmpeg(args);
    return {
      filePath: outFile,
      dur: clip.dur,
      hasActiveAudio: useClipAudio && clip.volume > 0,
    };
  } catch (err) {
    // If an input reports an audio stream that is empty or unreadable, retry with padded silence
    if (useClipAudio) {
      return normalizeSingleClip(clip, outFile, width, height, targetFps, true);
    }
    throw err;
  }
}

async function concatSegmentsDemuxer(
  segments: NormalizedSegment[],
  tempDir: string,
  outFile: string,
  listName: string,
): Promise<NormalizedSegment> {
  const listPath = path.join(tempDir, listName);
  const lines = segments.map((s) => `file '${escapeConcatPath(s.filePath)}'`).join('\n') + '\n';
  fs.writeFileSync(listPath, lines, 'utf8');

  await runFfmpeg([
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listPath,
    '-c:v',
    'copy',
    '-c:a',
    'copy',
    outFile,
  ]);

  return {
    filePath: outFile,
    dur: segments.reduce((sum, s) => sum + s.dur, 0),
    hasActiveAudio: segments.some((s) => s.hasActiveAudio),
  };
}

async function xfadeBatchSegments(
  segments: NormalizedSegment[],
  transition: 'fade' | 'dissolve' | 'wipeleft',
  tDur: number,
  targetFps: number,
  tempDir: string,
  outFile: string,
  batchTag: string,
): Promise<NormalizedSegment> {
  if (segments.length === 1) return segments[0];

  const minSegDur = Math.min(...segments.map((s) => s.dur));
  const safeTDur = Math.min(tDur, snapDurationToFrames(Math.max(0.1, minSegDur / 3), targetFps));
  if (safeTDur < 2 / targetFps || minSegDur < safeTDur * 2.2) {
    return concatSegmentsDemuxer(segments, tempDir, outFile, `concat_${batchTag}.txt`);
  }

  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
  const filters: string[] = [];

  segments.forEach((seg, i) => {
    args.push('-i', seg.filePath);
    const durStr = seg.dur.toFixed(6);
    filters.push(
      `[${i}:v]fps=${targetFps},settb=1/${targetFps},format=yuv420p,trim=0:${durStr},setpts=PTS-STARTPTS[v${i}]`,
    );
    filters.push(
      `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
        `apad=whole_dur=${durStr},atrim=0:${durStr},asetpts=PTS-STARTPTS[a${i}]`,
    );
  });

  let cumulative = segments[0].dur;
  let prevV = 'v0';
  let prevA = 'a0';
  const tDurStr = safeTDur.toFixed(6);

  for (let i = 1; i < segments.length; i++) {
    const offset = Math.max(1 / targetFps, cumulative - safeTDur);
    const nextV = i === segments.length - 1 ? 'vout' : `vx${i}`;
    const nextA = i === segments.length - 1 ? 'aout' : `ax${i}`;
    filters.push(
      `[${prevV}][v${i}]xfade=transition=${transition}:duration=${tDurStr}:offset=${offset.toFixed(6)}[${nextV}]`,
    );
    filters.push(
      `[${prevA}][a${i}]acrossfade=d=${tDurStr}:c1=tri:c2=tri[${nextA}]`,
    );
    prevV = nextV;
    prevA = nextA;
    cumulative = offset + segments[i].dur;
  }

  const totalDurStr = cumulative.toFixed(6);
  const scriptPath = path.join(tempDir, `filter_${batchTag}.txt`);
  fs.writeFileSync(scriptPath, filters.join(';\n'), 'utf8');

  args.push(
    '-filter_complex_script',
    scriptPath,
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-t',
    totalDurStr,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(targetFps),
    '-c:a',
    'pcm_s16le',
    '-ar',
    '48000',
    '-ac',
    '2',
    outFile,
  );

  try {
    await runFfmpeg(args);
    return {
      filePath: outFile,
      dur: cumulative,
      hasActiveAudio: segments.some((s) => s.hasActiveAudio),
    };
  } catch (err) {
    console.warn(`[render] xfade batch ${batchTag} fell back to hard-cut concat:`, err instanceof Error ? err.message : err);
    return concatSegmentsDemuxer(segments, tempDir, outFile, `concat_fb_${batchTag}.txt`);
  }
}

async function runFfmpegMerge(req: RenderRequest, job: RenderJobState): Promise<void> {
  const userScenesDir = safeResolve(SCENES_DIR, req.uid);
  const userAudioDir = safeResolve(AUDIO_DIR, req.uid);
  const userRendersDir = safeResolve(RENDERS_DIR, req.uid);
  fs.mkdirSync(userRendersDir, { recursive: true });

  const outFilename = `render_${req.storyId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
  const outPath = safeResolve(userRendersDir, outFilename);
  const tempDir = safeResolve(RENDERS_DIR, `.tmp_${job.jobId}`);

  try {
    if (!req.clips.length) {
      throw new Error('At least one uploaded scene video is required to render.');
    }

    fs.mkdirSync(tempDir, { recursive: true });

    const { width, height } = RESOLUTION_MAP[req.resolutionPreset] || RESOLUTION_MAP['1920x1080'];
    const targetFps = Math.min(60, Math.max(15, Math.round(req.fps || 30)));

    // Step 0: Verify every scene clip exists on disk and probe exact duration/audio presence
    const verifiedClips: VerifiedClip[] = [];
    for (let i = 0; i < req.clips.length; i++) {
      const c = req.clips[i];
      if (!isSafeFilename(c.filename)) {
        throw new Error(`Invalid filename for clip ${i + 1}.`);
      }
      const filePath = safeResolve(userScenesDir, c.filename);
      if (!fs.existsSync(filePath)) {
        throw new Error(
          `Clip ${i + 1} (${c.filename}) is missing from server storage (files clear after a server restart). Please re-upload that scene video.`,
        );
      }
      updateJob(job, {
        progress: 2 + Math.round(((i + 1) / req.clips.length) * 8),
        stage: `Checking scene clip ${i + 1} of ${req.clips.length}...`,
      });
      const probed = await probeMediaFile(filePath);
      const rawDur = probed.durationSec > 0 ? probed.durationSec : Math.max(0.5, c.durationSec || 1);
      const start = Math.max(0, Math.min(Math.max(0, rawDur - 0.25), Number(c.trimStartSec) || 0));
      const requestedEnd = Number(c.trimEndSec) > start ? Number(c.trimEndSec) : rawDur;
      const end = Math.min(rawDur, Math.max(start + 0.25, requestedEnd));
      const dur = snapDurationToFrames(Math.max(0.25, end - start), targetFps);
      verifiedClips.push({
        index: i,
        filePath,
        start,
        dur,
        volume: Math.max(0, Math.min(2, Number.isFinite(c.volume) ? c.volume : 1)),
        hasAudio: probed.hasAudio,
      });
    }

    // Step 1: Normalize each clip independently (bounds RAM & guarantees exact A/V frame duration)
    updateJob(
      job,
      {
        status: 'rendering',
        progress: 10,
        stage: `Preparing scene 1 of ${verifiedClips.length}...`,
      },
      true,
    );

    const normalized: NormalizedSegment[] = new Array(verifiedClips.length);
    let completedCount = 0;
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        const idx = cursor++;
        if (idx >= verifiedClips.length) return;
        const clip = verifiedClips[idx];
        const normPath = path.join(tempDir, `norm_${String(idx).padStart(4, '0')}.mkv`);
        normalized[idx] = await normalizeSingleClip(clip, normPath, width, height, targetFps);
        completedCount++;
        const pct = 10 + (completedCount / verifiedClips.length) * 50;
        updateJob(job, {
          progress: pct,
          stage: `Normalized ${completedCount} of ${verifiedClips.length} scene clips`,
        });
      }
    };

    const workerCount = Math.min(NORMALIZE_CONCURRENCY, verifiedClips.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    // Step 2: Merge normalized segments (instant concat demuxer or hierarchical batched xfade)
    const minClipDur = Math.min(...normalized.map((s) => s.dur));
    const useTransition =
      req.transition !== 'none' && normalized.length > 1 && minClipDur >= 0.8;
    const rawTDur = useTransition
      ? Math.min(0.6, Math.max(0.2, Number(req.transitionDurationSec) || 0.35), minClipDur / 3)
      : 0;
    const tDur = useTransition ? snapDurationToFrames(rawTDur, targetFps) : 0;

    let merged: NormalizedSegment;
    if (normalized.length === 1) {
      merged = normalized[0];
      updateJob(job, { progress: 80, stage: 'Preparing final MP4 export' });
    } else if (!useTransition || req.transition === 'none') {
      updateJob(job, { progress: 64, stage: `Merging ${normalized.length} clips in scene order...` }, true);
      merged = await concatSegmentsDemuxer(
        normalized,
        tempDir,
        path.join(tempDir, 'merged.mkv'),
        'concat_all.txt',
      );
      updateJob(job, { progress: 80, stage: 'Clips merged — encoding final MP4' });
    } else {
      let currentLevel = normalized;
      let pass = 0;
      while (currentLevel.length > 1) {
        pass++;
        const nextLevel: NormalizedSegment[] = [];
        const totalBatches = Math.ceil(currentLevel.length / XFADE_BATCH_SIZE);
        for (let b = 0; b < totalBatches; b++) {
          const slice = currentLevel.slice(b * XFADE_BATCH_SIZE, (b + 1) * XFADE_BATCH_SIZE);
          const batchOut = path.join(tempDir, `xfade_p${pass}_b${b}.mkv`);
          updateJob(job, {
            progress: Math.min(80, 62 + Math.round(((b + 0.5) / totalBatches) * (pass === 1 ? 14 : 6))),
            stage:
              totalBatches === 1
                ? `Applying ${req.transition} transitions across ${slice.length} clips...`
                : `Applying ${req.transition} transitions (batch ${b + 1}/${totalBatches})...`,
          });
          const mergedBatch = await xfadeBatchSegments(
            slice,
            req.transition,
            tDur,
            targetFps,
            tempDir,
            batchOut,
            `p${pass}_b${b}`,
          );
          nextLevel.push(mergedBatch);
        }
        currentLevel = nextLevel;
      }
      merged = currentLevel[0];
      updateJob(job, { progress: 81, stage: 'Transitions applied — encoding final MP4' });
    }

    // Step 3: Final audio mixing (optional BGM/SFX/narration) + optional loudness normalization + H.264/AAC MP4
    const finalDur = merged.dur;
    const finalDurStr = finalDur.toFixed(6);

    const extraAudio: Array<{ path: string; volume: number; loop: boolean; label: string }> = [];
    if (req.bgmFilename && isSafeFilename(req.bgmFilename)) {
      const p = safeResolve(userAudioDir, req.bgmFilename);
      if (fs.existsSync(p)) {
        extraAudio.push({
          path: p,
          volume: Math.max(0, Math.min(2, Number.isFinite(req.bgmVolume) ? req.bgmVolume : 0.2)),
          loop: true,
          label: 'abgm',
        });
      }
    }
    if (req.sfxFilename && isSafeFilename(req.sfxFilename)) {
      const p = safeResolve(userAudioDir, req.sfxFilename);
      if (fs.existsSync(p)) {
        extraAudio.push({
          path: p,
          volume: Math.max(0, Math.min(2, Number.isFinite(req.sfxVolume) ? req.sfxVolume : 0.6)),
          loop: false,
          label: 'asfx',
        });
      }
    }
    if (req.narrationFilename && isSafeFilename(req.narrationFilename)) {
      const p = safeResolve(userAudioDir, req.narrationFilename);
      if (fs.existsSync(p)) {
        extraAudio.push({
          path: p,
          volume: Math.max(0, Math.min(2, Number.isFinite(req.narrationVolume) ? req.narrationVolume : 1)),
          loop: false,
          label: 'anar',
        });
      }
    }

    const hasAnyActiveAudio =
      merged.hasActiveAudio || extraAudio.some((track) => track.volume > 0);
    const shouldNormalizeAudio = Boolean(req.normalizeAudio && hasAnyActiveAudio);

    const encodeFinalMp4 = async (applyLoudnorm: boolean): Promise<void> => {
      const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-i', merged.filePath];
      const filters: string[] = [];

      filters.push(
        `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
          `apad=whole_dur=${finalDurStr},atrim=0:${finalDurStr},asetpts=PTS-STARTPTS[abase]`,
      );

      const mixLabels = ['[abase]'];
      extraAudio.forEach((track, idx) => {
        const inputIdx = idx + 1;
        if (track.loop) args.push('-stream_loop', '-1');
        args.push('-i', track.path);
        filters.push(
          `[${inputIdx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
            `atrim=0:${finalDurStr},asetpts=PTS-STARTPTS,volume=${track.volume.toFixed(3)}[${track.label}]`,
        );
        mixLabels.push(`[${track.label}]`);
      });

      let currentAudio = 'abase';
      if (mixLabels.length > 1) {
        filters.push(
          `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0.2:normalize=0[amixed]`,
        );
        currentAudio = 'amixed';
      }

      if (applyLoudnorm) {
        filters.push(`[${currentAudio}]loudnorm=I=-14:TP=-1.5:LRA=11[anorm]`);
        currentAudio = 'anorm';
      }

      filters.push(
        `[${currentAudio}]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,` +
          `atrim=0:${finalDurStr},asetpts=PTS-STARTPTS[afinal]`,
      );

      const finalScript = path.join(tempDir, applyLoudnorm ? 'final_norm.txt' : 'final_plain.txt');
      fs.writeFileSync(finalScript, filters.join(';\n'), 'utf8');

      args.push(
        '-filter_complex_script',
        finalScript,
        '-map',
        '0:v:0',
        '-map',
        '[afinal]',
        '-t',
        finalDurStr,
        '-c:v',
        'libx264',
        '-profile:v',
        'high',
        '-level:v',
        '4.2',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        '-g',
        String(Math.max(12, Math.round(targetFps / 2))),
        '-bf',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-colorspace',
        'bt709',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-color_range',
        'tv',
        '-r',
        String(targetFps),
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        outPath,
      );

      await runFfmpeg(args, (currentSec) => {
        if (finalDur > 0) {
          const pct = Math.min(95, Math.max(82, Math.round(82 + (currentSec / finalDur) * 13)));
          job.progress = pct;
        }
      });
    };

    updateJob(
      job,
      {
        progress: 82,
        stage: shouldNormalizeAudio
          ? 'Encoding final MP4 & normalizing audio (−14 LUFS)...'
          : 'Encoding final MP4 (H.264 + AAC)...',
      },
      true,
    );

    try {
      await encodeFinalMp4(shouldNormalizeAudio);
    } catch (err) {
      // Single-pass loudnorm in FFmpeg 4.4 can fail on pure digital silence; retry without loudnorm
      if (shouldNormalizeAudio) {
        console.warn('[render] loudnorm failed, retrying final encode without loudnorm:', err instanceof Error ? err.message : err);
        updateJob(job, { progress: 84, stage: 'Encoding final MP4 (H.264 + AAC)...' });
        await encodeFinalMp4(false);
      } else {
        throw err;
      }
    }

    updateJob(job, { progress: 96, stage: 'Verifying final MP4 with FFprobe...' });

    if (!fs.existsSync(outPath)) {
      throw new Error('FFmpeg completed without producing an output MP4 file.');
    }
    const stat = fs.statSync(outPath);
    if (stat.size <= 0) {
      throw new Error('Rendered MP4 file is empty.');
    }
    const probedFinal = await probeMediaFile(outPath);

    job.status = 'ready';
    job.progress = 100;
    job.stage = 'Render complete';
    job.completedAt = new Date().toISOString();
    job.output = {
      filename: outFilename,
      url: createSignedMediaUrl(req.uid, 'renders', outFilename),
      durationSec: probedFinal.durationSec || Math.round(finalDur * 100) / 100,
      width: probedFinal.width || width,
      height: probedFinal.height || height,
      fps: probedFinal.fps || targetFps,
      sizeBytes: stat.size,
    };
    persistRenderJob(job);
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
    persistRenderJob(job);
  } finally {
    if (fs.existsSync(tempDir)) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    }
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
