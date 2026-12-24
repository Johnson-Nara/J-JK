import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type multer from 'multer';
import { z } from 'zod';
import type { AuthenticatedRequest } from './server/auth.ts';
import {
  AUDIO_DIR,
  DEFAULT_TARGET_HANDLE,
  RENDERS_DIR,
  ROOT_DIR,
  SCENES_DIR,
  THUMBNAILS_DIR,
  createSignedMediaUrl,
  ensureStorageDirs,
  isSafeFilename,
  isSafeId,
  safeResolve,
  verifySignedPayload,
} from './server/config.ts';

let authModulePromise: Promise<typeof import('./server/auth.ts')> | null = null;
function getAuthModule() {
  return (authModulePromise ??= import('./server/auth.ts'));
}

let geminiModulePromise: Promise<typeof import('./server/gemini.ts')> | null = null;
function getGeminiModule() {
  return (geminiModulePromise ??= import('./server/gemini.ts'));
}

let mediaModulePromise: Promise<typeof import('./server/media.ts')> | null = null;
function getMediaModule() {
  return (mediaModulePromise ??= import('./server/media.ts'));
}

let youtubeModulePromise: Promise<typeof import('./server/youtube.ts')> | null = null;
function getYouTubeModule() {
  return (youtubeModulePromise ??= import('./server/youtube.ts'));
}

let shortsModulePromise: Promise<typeof import('./server/shorts.ts')> | null = null;
function getShortsModule() {
  return (shortsModulePromise ??= import('./server/shorts.ts'));
}

let memesModulePromise: Promise<typeof import('./server/memes.ts')> | null = null;
function getMemesModule() {
  return (memesModulePromise ??= import('./server/memes.ts'));
}

let comedyEngineModulePromise: Promise<typeof import('./server/comedyEngine.ts')> | null = null;
function getComedyEngineModule() {
  return (comedyEngineModulePromise ??= import('./server/comedyEngine.ts'));
}

let customMediaModulePromise: Promise<typeof import('./server/customStory/mediaProcessor.ts')> | null = null;
function getCustomMediaModule() {
  return (customMediaModulePromise ??= import('./server/customStory/mediaProcessor.ts'));
}

let customAnalysisModulePromise: Promise<typeof import('./server/customStory/analysisEngine.ts')> | null = null;
function getCustomAnalysisModule() {
  return (customAnalysisModulePromise ??= import('./server/customStory/analysisEngine.ts'));
}

let customStoryEngineModulePromise: Promise<typeof import('./server/customStory/storyEngine.ts')> | null = null;
function getCustomStoryEngineModule() {
  return (customStoryEngineModulePromise ??= import('./server/customStory/storyEngine.ts'));
}

let customPipelineModulePromise: Promise<typeof import('./server/customStory/pipeline.ts')> | null = null;
function getCustomPipelineModule() {
  return (customPipelineModulePromise ??= import('./server/customStory/pipeline.ts'));
}

let multerLibPromise: Promise<typeof multer> | null = null;
function getMulterLib(): Promise<typeof multer> {
  if (!multerLibPromise) {
    multerLibPromise = import('multer').then(
      (mod) => ((mod as unknown as { default?: typeof multer }).default ?? (mod as unknown as typeof multer)),
    );
  }
  return multerLibPromise;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  getAuthModule()
    .then((mod) => mod.requireAuth(req, res, next))
    .catch(next);
}

ensureStorageDirs();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// ---------- Multer Upload Storage Configurations ----------

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/x-m4v',
  'video/3gpp',
]);
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.3gp']);
const MAX_SCENE_VIDEO_BYTES = 250 * 1024 * 1024; // 250 MB per scene clip
const MAX_CHUNK_BYTES = 8 * 1024 * 1024; // 8 MB safety ceiling per chunk (client sends 2 MB)
const DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_CHUNKS = 500;
const CHUNK_SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
const CHUNKS_ROOT_DIR = path.join(SCENES_DIR, '.chunks');

const ALLOWED_AUDIO_MIMES = new Set(['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/m4a', 'audio/ogg', 'audio/webm']);
const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.aac']);

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

function createScopedDiskStorage(
  multerLib: typeof multer,
  baseDir: string,
  allowedExts: Set<string>,
  fallbackExt: string,
) {
  return multerLib.diskStorage({
    destination(req, _file, cb) {
      const uid = (req as AuthenticatedRequest).authUser?.uid;
      if (!uid || !isSafeId(uid)) {
        cb(new Error('Unauthorized upload'), '');
        return;
      }
      const userDir = safeResolve(baseDir, uid);
      fs.mkdirSync(userDir, { recursive: true });
      cb(null, userDir);
    },
    filename(_req, file, cb) {
      const rawExt = path.extname(file.originalname || '').toLowerCase();
      const safeExt = allowedExts.has(rawExt) ? rawExt : fallbackExt;
      cb(null, `${Date.now()}_${crypto.randomUUID()}${safeExt}`);
    },
  });
}

type UploadKind = 'scene' | 'audio' | 'thumbnail';
const uploaderCache = new Map<UploadKind, express.RequestHandler>();

async function getSingleUploadMiddleware(kind: UploadKind, fieldName: string): Promise<express.RequestHandler> {
  const cached = uploaderCache.get(kind);
  if (cached) return cached;

  const multerLib = await getMulterLib();
  let instance: multer.Multer;
  if (kind === 'scene') {
    instance = multerLib({
      storage: createScopedDiskStorage(multerLib, SCENES_DIR, ALLOWED_VIDEO_EXTS, '.mp4'),
      limits: { fileSize: MAX_SCENE_VIDEO_BYTES },
      fileFilter(_req, file, cb) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (ALLOWED_VIDEO_MIMES.has(file.mimetype) || ALLOWED_VIDEO_EXTS.has(ext)) {
          cb(null, true);
        } else {
          cb(new Error('Unsupported video format. Upload MP4, MOV, WebM, MKV, or M4V.'));
        }
      },
    });
  } else if (kind === 'audio') {
    instance = multerLib({
      storage: createScopedDiskStorage(multerLib, AUDIO_DIR, ALLOWED_AUDIO_EXTS, '.mp3'),
      limits: { fileSize: 50 * 1024 * 1024 },
      fileFilter(_req, file, cb) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (ALLOWED_AUDIO_MIMES.has(file.mimetype) || ALLOWED_AUDIO_EXTS.has(ext)) {
          cb(null, true);
        } else {
          cb(new Error('Unsupported audio format. Upload MP3, WAV, M4A, or OGG.'));
        }
      },
    });
  } else {
    instance = multerLib({
      storage: createScopedDiskStorage(multerLib, THUMBNAILS_DIR, ALLOWED_IMAGE_EXTS, '.png'),
      limits: { fileSize: 15 * 1024 * 1024 },
      fileFilter(_req, file, cb) {
        const ext = path.extname(file.originalname || '').toLowerCase();
        if (ALLOWED_IMAGE_MIMES.has(file.mimetype) || ALLOWED_IMAGE_EXTS.has(ext)) {
          cb(null, true);
        } else {
          cb(new Error('Unsupported image format. Upload PNG, JPG, or WebP.'));
        }
      },
    });
  }

  const handler = instance.single(fieldName);
  uploaderCache.set(kind, handler);
  return handler;
}

let memoryImageUploader: express.RequestHandler | null = null;
async function getMemoryImageUploadMiddleware(fieldName: string): Promise<express.RequestHandler> {
  if (memoryImageUploader) return memoryImageUploader;
  const multerLib = await getMulterLib();
  const instance = multerLib({
    storage: multerLib.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024 },
    fileFilter(_req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (ALLOWED_IMAGE_MIMES.has(file.mimetype) || ALLOWED_IMAGE_EXTS.has(ext)) {
        cb(null, true);
      } else {
        cb(new Error('Unsupported image format. Upload PNG, JPG, or WebP.'));
      }
    },
  });
  memoryImageUploader = instance.single(fieldName);
  return memoryImageUploader;
}

function lazyMulterSingle(kind: UploadKind, fieldName: string): express.RequestHandler {
  return (req, res, next) => {
    getSingleUploadMiddleware(kind, fieldName)
      .then((mw) => mw(req, res, next))
      .catch(next);
  };
}

const uploadSceneVideoSingle = lazyMulterSingle('scene', 'video');
const uploadAudioTrackSingle = lazyMulterSingle('audio', 'audio');
const uploadThumbnailSingle = lazyMulterSingle('thumbnail', 'thumbnail');

interface ChunkUploadSession {
  uploadId: string;
  uid: string;
  originalName: string;
  mimeType: string;
  safeExt: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  tempDir: string;
  partPath: string;
  receivedChunks: Set<number>;
  createdAt: number;
}

interface PersistedChunkMeta {
  uploadId: string;
  uid: string;
  originalName: string;
  mimeType: string;
  safeExt: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  createdAt: number;
}

const chunkUploadSessions = new Map<string, ChunkUploadSession>();

function isValidUploadUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

async function persistChunkSessionMeta(session: ChunkUploadSession): Promise<void> {
  const metaPath = safeResolve(session.tempDir, 'meta.json');
  const tmpPath = safeResolve(session.tempDir, 'meta.json.tmp');
  const payload: PersistedChunkMeta = {
    uploadId: session.uploadId,
    uid: session.uid,
    originalName: session.originalName,
    mimeType: session.mimeType,
    safeExt: session.safeExt,
    totalSize: session.totalSize,
    chunkSize: session.chunkSize,
    totalChunks: session.totalChunks,
    receivedChunks: Array.from(session.receivedChunks).sort((a, b) => a - b),
    createdAt: session.createdAt,
  };
  await fs.promises.writeFile(tmpPath, JSON.stringify(payload), 'utf8');
  await fs.promises.rename(tmpPath, metaPath);
}

async function getOrRecoverChunkSession(uploadId: string): Promise<ChunkUploadSession | null> {
  if (!isValidUploadUuid(uploadId)) return null;
  const cached = chunkUploadSessions.get(uploadId);
  if (cached) {
    if (Date.now() - cached.createdAt > CHUNK_SESSION_TTL_MS) {
      cleanupChunkSession(uploadId);
      return null;
    }
    return cached;
  }
  const tempDir = safeResolve(CHUNKS_ROOT_DIR, uploadId);
  const metaPath = safeResolve(tempDir, 'meta.json');
  const partPath = safeResolve(tempDir, 'part.bin');
  try {
    if (!fs.existsSync(metaPath) || !fs.existsSync(partPath)) return null;
    const raw = await fs.promises.readFile(metaPath, 'utf8');
    const data = JSON.parse(raw) as Partial<PersistedChunkMeta>;
    if (
      data.uploadId !== uploadId ||
      typeof data.uid !== 'string' ||
      !isSafeId(data.uid) ||
      typeof data.safeExt !== 'string' ||
      !ALLOWED_VIDEO_EXTS.has(data.safeExt) ||
      typeof data.totalSize !== 'number' ||
      data.totalSize < 1 ||
      data.totalSize > MAX_SCENE_VIDEO_BYTES ||
      typeof data.chunkSize !== 'number' ||
      data.chunkSize < 256 * 1024 ||
      data.chunkSize > MAX_CHUNK_BYTES ||
      typeof data.totalChunks !== 'number' ||
      data.totalChunks < 1 ||
      data.totalChunks > MAX_TOTAL_CHUNKS ||
      typeof data.createdAt !== 'number'
    ) {
      return null;
    }
    if (Date.now() - data.createdAt > CHUNK_SESSION_TTL_MS) {
      fs.rm(tempDir, { recursive: true, force: true }, () => {});
      return null;
    }
    const received = new Set<number>(
      Array.isArray(data.receivedChunks)
        ? data.receivedChunks.filter(
            (n): n is number => Number.isInteger(n) && n >= 0 && n < data.totalChunks!,
          )
        : [],
    );
    const recovered: ChunkUploadSession = {
      uploadId,
      uid: data.uid,
      originalName: String(data.originalName || 'scene.mp4').slice(0, 260),
      mimeType: String(data.mimeType || 'video/mp4').slice(0, 120),
      safeExt: data.safeExt,
      totalSize: data.totalSize,
      chunkSize: data.chunkSize,
      totalChunks: data.totalChunks,
      tempDir,
      partPath,
      receivedChunks: received,
      createdAt: data.createdAt,
    };
    chunkUploadSessions.set(uploadId, recovered);
    return recovered;
  } catch {
    return null;
  }
}

function cleanupChunkSession(uploadId: string): void {
  const session = chunkUploadSessions.get(uploadId);
  if (session) {
    chunkUploadSessions.delete(uploadId);
    fs.rm(session.tempDir, { recursive: true, force: true }, () => {});
    return;
  }
  if (isValidUploadUuid(uploadId)) {
    const tempDir = safeResolve(CHUNKS_ROOT_DIR, uploadId);
    fs.rm(tempDir, { recursive: true, force: true }, () => {});
  }
}

function pruneExpiredChunkSessions(): void {
  const now = Date.now();
  for (const [id, session] of chunkUploadSessions.entries()) {
    if (now - session.createdAt > CHUNK_SESSION_TTL_MS) {
      cleanupChunkSession(id);
    }
  }
  if (fs.existsSync(CHUNKS_ROOT_DIR)) {
    try {
      for (const entry of fs.readdirSync(CHUNKS_ROOT_DIR)) {
        if (chunkUploadSessions.has(entry)) continue;
        const entryPath = safeResolve(CHUNKS_ROOT_DIR, entry);
        const st = fs.statSync(entryPath);
        if (now - st.mtimeMs > CHUNK_SESSION_TTL_MS) {
          fs.rmSync(entryPath, { recursive: true, force: true });
        }
      }
    } catch {
      // Best-effort temp cleanup
    }
  }
}

// Audio & thumbnail Multer middlewares are initialized lazily via lazyMulterSingle above.

// ---------- Health & Signed Media Delivery ----------

app.get('/api/health', (_req: Request, res: Response) => {
  const providers = {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  };
  res.json({
    ok: true,
    geminiConfigured: providers.gemini,
    providers,
    youtubeOAuthConfigured: Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim(),
    ),
    targetHandle: DEFAULT_TARGET_HANDLE,
  });
});

app.post('/api/media/sign', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    items: z
      .array(
        z.object({
          folder: z.enum(['scenes', 'audio', 'thumbnails', 'renders']),
          filename: z.string().min(1).max(200),
        }),
      )
      .max(100),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid media sign request.' });
    return;
  }
  const uid = req.authUser!.uid;
  const baseMap = {
    scenes: SCENES_DIR,
    audio: AUDIO_DIR,
    thumbnails: THUMBNAILS_DIR,
    renders: RENDERS_DIR,
  };
  const urls: Record<string, { url: string; exists: boolean }> = {};
  for (const item of parsed.data.items) {
    if (!isSafeFilename(item.filename)) continue;
    const full = safeResolve(baseMap[item.folder], uid, item.filename);
    const exists = fs.existsSync(full);
    urls[`${item.folder}/${item.filename}`] = {
      url: createSignedMediaUrl(uid, item.folder, item.filename),
      exists,
    };
  }
  res.json({ urls });
});

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.3gp': 'video/3gpp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

// Cap each 206 Partial Content response well below Cloud Run's 32 MiB buffered HTTP/1.1 limit
// so large merged MP4s (50-500+ MB) play and seek smoothly in <video> elements.
const MAX_MEDIA_RANGE_BYTES = 4 * 1024 * 1024; // 4 MiB (~6-7s of 1080p30 video per chunk)
const MAX_BUFFERED_RESPONSE_BYTES = 16 * 1024 * 1024; // Stream larger non-Range responses chunked

function parseSingleByteRange(
  rangeHeader: string,
  fileSize: number,
  maxChunkBytes: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return null;
  // Take the first range specifier if multiple are listed
  const firstSpec = trimmed.slice(6).split(',')[0]?.trim() ?? '';
  const match = /^(\d*)-(\d*)$/.exec(firstSpec);
  if (!match) return 'unsatisfiable';
  const [, startStr, endStr] = match;
  if (startStr === '' && endStr === '') return 'unsatisfiable';

  let start: number;
  let requestedEnd: number;

  if (startStr === '') {
    const suffixLen = Number(endStr);
    if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) return 'unsatisfiable';
    start = Math.max(0, fileSize - suffixLen);
    requestedEnd = fileSize - 1;
  } else {
    start = Number(startStr);
    if (!Number.isSafeInteger(start) || start < 0 || start >= fileSize) return 'unsatisfiable';
    if (endStr === '') {
      requestedEnd = fileSize - 1;
    } else {
      requestedEnd = Number(endStr);
      if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) return 'unsatisfiable';
    }
  }

  const end = Math.min(requestedEnd, fileSize - 1, start + maxChunkBytes - 1);
  return { start, end };
}

function pipeFileStream(filePath: string, res: Response, range?: { start: number; end: number }): void {
  const stream = range
    ? fs.createReadStream(filePath, { start: range.start, end: range.end })
    : fs.createReadStream(filePath);

  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };

  res.once('close', cleanup);
  res.once('finish', cleanup);

  stream.on('error', () => {
    cleanup();
    if (!res.headersSent) {
      res.status(500).json({ error: 'Unable to stream media file.' });
    } else if (!res.writableEnded) {
      res.end();
    }
  });

  stream.pipe(res);
}

app.get('/api/media/:folder/:filename', (req: Request, res: Response) => {
  const folder = String(req.params.folder || '');
  const filename = String(req.params.filename || '');
  const token = String(req.query.token || '');

  if (!['scenes', 'audio', 'thumbnails', 'renders'].includes(folder) || !isSafeFilename(filename)) {
    res.status(400).json({ error: 'Invalid media parameters.' });
    return;
  }

  const verified = verifySignedPayload<{ uid: string; folder: string; filename: string }>(token);
  if (!verified || verified.folder !== folder || verified.filename !== filename || !isSafeId(verified.uid)) {
    // Use 401 instead of 403 so reverse-proxy error_page 403 interception preserves the JSON body
    res.status(401).json({ error: 'Media link expired or unauthorized.' });
    return;
  }

  const baseMap: Record<string, string> = {
    scenes: SCENES_DIR,
    audio: AUDIO_DIR,
    thumbnails: THUMBNAILS_DIR,
    renders: RENDERS_DIR,
  };
  const filePath = safeResolve(baseMap[folder], verified.uid, filename);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      res.status(404).json({ error: 'Media file not found on local disk.' });
      return;
    }
  } catch {
    res.status(404).json({ error: 'Media file not found on local disk.' });
    return;
  }

  const fileSize = stat.size;
  const ext = path.extname(filename).toLowerCase();
  const contentType = MEDIA_MIME_BY_EXT[ext] || 'application/octet-stream';
  const etag = `W/"${fileSize.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;

  res.setHeader('Content-Type', contentType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());

  const isDownload = req.query.download === '1';
  if (isDownload) {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  }

  if (req.method === 'HEAD') {
    res.setHeader('Content-Length', String(fileSize));
    res.status(200).end();
    return;
  }

  if (fileSize === 0) {
    res.setHeader('Content-Length', '0');
    res.status(200).end();
    return;
  }

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
  if (!isDownload && rangeHeader) {
    const parsedRange = parseSingleByteRange(rangeHeader, fileSize, MAX_MEDIA_RANGE_BYTES);
    if (parsedRange === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      res.status(416).end();
      return;
    }
    if (parsedRange) {
      const chunkLength = parsedRange.end - parsedRange.start + 1;
      res.setHeader('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${fileSize}`);
      res.setHeader('Content-Length', String(chunkLength));
      res.status(206);
      pipeFileStream(filePath, res, parsedRange);
      return;
    }
  }

  // For full responses larger than 16 MiB (e.g., Download MP4 or Range-less player request),
  // omit Content-Length so Node streams via HTTP/1.1 Transfer-Encoding: chunked without
  // tripping Cloud Run's 32 MiB buffered response limit.
  if (fileSize <= MAX_BUFFERED_RESPONSE_BYTES) {
    res.setHeader('Content-Length', String(fileSize));
  }
  res.status(200);
  pipeFileStream(filePath, res);
});

app.delete('/api/media/:folder/:filename', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const folder = String(req.params.folder || '') as 'scenes' | 'audio' | 'thumbnails' | 'renders';
  const filename = String(req.params.filename || '');
  if (!['scenes', 'audio', 'thumbnails', 'renders'].includes(folder) || !isSafeFilename(filename)) {
    res.status(400).json({ error: 'Invalid file specifier.' });
    return;
  }
  const { deleteStoredFile } = await getMediaModule();
  const deleted = deleteStoredFile(folder, req.authUser!.uid, filename);
  res.json({ deleted });
});

// ---------- Gemini AI Studio Routes (Server-Side Only) ----------

const categoryEnum = z.enum([
  'World Explorer Comedy',
  'General Comedy',
  'Bible Stories',
  'Educational',
  'Other',
]);
const providerEnum = z.enum(['gemini', 'openai', 'anthropic']);

const characterProfileSchema = z.object({
  code: z.string().min(1).max(40),
  name: z.string().max(80).optional(),
  category: z.enum(['Main', 'Supporting']).optional(),
  role: z.string().max(120).optional(),
  relationship: z.string().max(300).optional(),
  personality: z.string().max(500).optional(),
  comedyStyle: z.string().max(500).optional(),
  catchphrase: z.string().max(160).optional(),
  visualTraits: z.string().max(1200).optional(),
  englishVoice: z.string().max(60).optional(),
  tamilVoice: z.string().max(60).optional(),
  referenceImageUrl: z.string().max(500).optional(),
  poseSheetUrl: z.string().max(500).optional(),
  enabled: z.boolean().optional(),
});

const ideaSchema = z.object({
  category: categoryEnum,
  language: z.enum(['English', 'Tamil']),
  targetAudience: z.string().min(1).max(120).default('Family & All Ages'),
  targetDurationSec: z.number().min(10).max(360).default(120),
  comedyStyle: z.string().min(1).max(160).default('Chennai Conversational Comedy'),
  characters: z.array(z.string().min(1).max(64)).min(1).max(10).default(['J', 'RAM', 'SIVA']),
  characterProfiles: z.array(characterProfileSchema).max(12).optional(),
  previousTitles: z.array(z.string().max(160)).max(20).optional(),
  topicHint: z.string().max(240).optional(),
  provider: providerEnum.optional().default('gemini'),
  episodeNumber: z.number().min(1).max(9999).optional(),
  location: z.string().max(160).optional(),
  previousEpisodeEnding: z.string().max(2000).optional(),
});

app.post('/api/ai/idea', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = ideaSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid idea generator input.' });
    return;
  }
  const { generateStoryIdea, formatGeminiError } = await getGeminiModule();
  try {
    const result = await generateStoryIdea(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Story idea generation failed.');
    console.error('[POST /api/ai/idea]', msg);
    // Avoid 502/503 here so the preview proxy never replaces this JSON error with warmup.html
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

const scriptSchema = z.object({
  title: z.string().min(1).max(140),
  idea: z.string().min(3).max(3000),
  category: categoryEnum,
  language: z.enum(['English', 'Tamil']),
  targetAudience: z.string().min(1).max(120),
  targetDurationSec: z.number().min(10).max(360),
  comedyStyle: z.string().min(1).max(160),
  characters: z.array(z.string().min(1).max(64)).min(1).max(10),
  characterProfiles: z.array(characterProfileSchema).max(12).optional(),
  voiceJ: z.string().min(1).max(60),
  voiceJK: z.string().min(1).max(60),
  provider: providerEnum.optional().default('gemini'),
  episodeNumber: z.number().min(1).max(9999).optional(),
  location: z.string().max(160).optional(),
  previousEpisodeEnding: z.string().max(2000).optional(),
  nextDestination: z.string().max(160).optional(),
});

app.post('/api/ai/script', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = scriptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid story input.' });
    return;
  }
  const { generateStoryScript, formatGeminiError } = await getGeminiModule();
  try {
    const result = await generateStoryScript(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Script generation failed.');
    console.error('[POST /api/ai/script]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

const polishSchema = z.object({
  provider: providerEnum.default('gemini'),
  language: z.enum(['English', 'Tamil']),
  targetDurationSec: z.number().min(10).max(360),
  location: z.string().max(160).optional(),
  previousEpisodeEnding: z.string().max(2000).optional(),
  voiceJ: z.string().min(1).max(60),
  voiceJK: z.string().min(1).max(60),
  characters: z.array(z.string().min(1).max(64)).max(10).optional(),
  characterProfiles: z.array(characterProfileSchema).max(12).optional(),
  polishNote: z.string().max(400).optional(),
  draft: z.object({
    title: z.string().min(1).max(160),
    openingHook: z.string().max(1000),
    introduction: z.string().max(2000),
    fullScript: z.string().min(1).max(45000),
    comedyBeats: z.string().max(8000),
    visualActions: z.string().max(8000),
    endingPunchline: z.string().max(1500),
    endingCliffhanger: z.string().max(1500).optional(),
    nextDestination: z.string().max(160).optional(),
    realFacts: z.string().max(6000).optional(),
    callToAction: z.string().max(1000),
  }),
});

app.post('/api/ai/polish', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = polishSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid polish input.' });
    return;
  }
  const { polishScriptDialogue, formatGeminiError } = await getGeminiModule();
  try {
    const result = await polishScriptDialogue(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Dialogue polishing failed.');
    console.error('[POST /api/ai/polish]', msg);
    const status = /429|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing|quota/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

const scenePromptsSchema = z.object({
  storyTitle: z.string().min(1).max(140),
  category: z.string().min(1).max(60),
  language: z.enum(['English', 'Tamil']),
  targetDurationSec: z.number().min(10).max(360),
  comedyStyle: z.string().min(1).max(160),
  characters: z.array(z.string()).max(10),
  characterProfiles: z.array(characterProfileSchema).max(12).optional(),
  voiceJ: z.string().min(1).max(60),
  voiceJK: z.string().min(1).max(60),
  approvedScript: z.object({
    title: z.string().min(1).max(160),
    openingHook: z.string().max(1000),
    introduction: z.string().max(2000),
    fullScript: z.string().min(1).max(45000),
    comedyBeats: z.string().max(8000),
    visualActions: z.string().max(8000),
    endingPunchline: z.string().max(1500),
    callToAction: z.string().max(1000),
  }),
});

app.post('/api/ai/scenes', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = scenePromptsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid script input.' });
    return;
  }
  const { generateScenePrompts, formatGeminiError } = await getGeminiModule();
  try {
    const scenes = await generateScenePrompts(parsed.data);
    res.json({ scenes });
  } catch (err) {
    const msg = formatGeminiError(err, 'Scene prompt generation failed.');
    console.error('[POST /api/ai/scenes]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

const metadataSchema = z.object({
  storyTitle: z.string().min(1).max(140),
  idea: z.string().max(3000),
  category: categoryEnum,
  language: z.enum(['English', 'Tamil']),
  targetAudience: z.string().max(120),
  targetDurationSec: z.number().min(10).max(360),
  scriptText: z.string().min(1).max(45000),
  punchline: z.string().max(1500),
  channelHandle: z.string().max(100).default(DEFAULT_TARGET_HANDLE),
  location: z.string().max(160).optional(),
  episodeNumber: z.number().min(1).max(9999).optional(),
});

app.post('/api/ai/metadata', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = metadataSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid metadata input.' });
    return;
  }
  const { generateYouTubeMetadata, formatGeminiError } = await getGeminiModule();
  try {
    const result = await generateYouTubeMetadata(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Metadata generation failed.');
    console.error('[POST /api/ai/metadata]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

const ttsSchema = z.object({
  text: z.string().min(1).max(1200),
  voiceName: z.string().min(1).max(60),
  style: z.string().max(240).optional(),
  saveAsTrack: z.boolean().optional(),
  format: z.enum(['binary', 'base64']).optional(),
});

app.post('/api/ai/tts', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = ttsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid voice preview request.' });
    return;
  }
  const { synthesizeVoicePreview, formatGeminiError } = await getGeminiModule();
  try {
    const synthesized = await synthesizeVoicePreview(parsed.data);
    const { buffer: audioBuffer, mimeType } = synthesized;
    if (parsed.data.saveAsTrack) {
      const uid = req.authUser!.uid;
      const userDir = safeResolve(AUDIO_DIR, uid);
      fs.mkdirSync(userDir, { recursive: true });
      const ext = mimeType === 'audio/mpeg' ? '.mp3' : mimeType === 'audio/ogg' ? '.ogg' : '.wav';
      const filename = `tts_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
      const outPath = safeResolve(userDir, filename);
      fs.writeFileSync(outPath, audioBuffer);
      const { probeMediaFile } = await getMediaModule();
      const probe = await probeMediaFile(outPath);
      res.json({
        filename,
        url: createSignedMediaUrl(uid, 'audio', filename),
        durationSec: probe.durationSec,
        sizeBytes: audioBuffer.length,
        provider: synthesized.provider,
        model: synthesized.model,
        fallbackReason: synthesized.fallbackReason,
      });
      return;
    }
    if (parsed.data.format === 'base64') {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        audioBase64: audioBuffer.toString('base64'),
        mimeType,
        sizeBytes: audioBuffer.length,
        provider: synthesized.provider,
        model: synthesized.model,
        cached: synthesized.cached,
        fallbackReason: synthesized.fallbackReason,
      });
      return;
    }
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(audioBuffer.length));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    res.end(audioBuffer);
  } catch (err) {
    const rawMsg = formatGeminiError(err, 'Voice preview synthesis failed.');
    console.error('[POST /api/ai/tts]', rawMsg);
    if (/not configured/i.test(rawMsg)) {
      res.status(500).json({ error: rawMsg });
      return;
    }
    if (/429|quota|rate limit|daily limit|RESOURCE_EXHAUSTED/i.test(rawMsg)) {
      res.status(429).json({
        error: rawMsg.includes('Gemini TTS')
          ? rawMsg
          : 'Voice preview quota reached — wait for reset or use Browser Voice below.',
      });
      return;
    }
    res.status(500).json({ error: rawMsg });
  }
});

// ---------- Local Media Upload & FFprobe Inspection Routes ----------

async function finalizeAndProbeSceneVideo(params: {
  uid: string;
  filePath: string;
  filename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}) {
  const { probeMediaFile } = await getMediaModule();
  const probed = await probeMediaFile(params.filePath);
  if (probed.width === 0 || probed.height === 0 || probed.durationSec <= 0) {
    if (fs.existsSync(params.filePath)) fs.unlinkSync(params.filePath);
    throw new Error('Uploaded file does not contain a valid video stream.');
  }
  return {
    filename: params.filename,
    originalName: params.originalName.slice(0, 260),
    mimeType: params.mimeType || 'video/mp4',
    sizeBytes: params.sizeBytes,
    durationSec: probed.durationSec,
    width: probed.width,
    height: probed.height,
    fps: probed.fps,
    hasAudio: probed.hasAudio,
    url: createSignedMediaUrl(params.uid, 'scenes', params.filename),
  };
}

app.post(
  '/api/uploads/scene',
  requireAuth,
  uploadSceneVideoSingle,
  async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.file) {
      res.status(400).json({ error: 'No video file received.' });
      return;
    }
    const uid = req.authUser!.uid;
    try {
      const dto = await finalizeAndProbeSceneVideo({
        uid,
        filePath: req.file.path,
        filename: req.file.filename,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype || 'video/mp4',
        sizeBytes: req.file.size,
      });
      res.json(dto);
    } catch (err) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to inspect uploaded scene video.',
      });
    }
  },
);

const chunkInitSchema = z.object({
  originalName: z.string().min(1).max(260),
  mimeType: z.string().max(120).optional(),
  totalSize: z.number().int().min(1).max(MAX_SCENE_VIDEO_BYTES),
  chunkSize: z.number().int().min(256 * 1024).max(MAX_CHUNK_BYTES).optional(),
});

app.post('/api/uploads/scene/init', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  pruneExpiredChunkSessions();
  const parsed = chunkInitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid video upload metadata.',
    });
    return;
  }
  const uid = req.authUser!.uid;
  if (!isSafeId(uid)) {
    res.status(401).json({ error: 'Unauthorized upload.' });
    return;
  }
  const { originalName, mimeType = '', totalSize } = parsed.data;
  const rawExt = path.extname(originalName).toLowerCase();
  if (!ALLOWED_VIDEO_EXTS.has(rawExt) && !ALLOWED_VIDEO_MIMES.has(mimeType)) {
    res.status(400).json({
      error: 'Unsupported video format. Upload MP4, MOV, WebM, MKV, or M4V.',
    });
    return;
  }
  const safeExt = ALLOWED_VIDEO_EXTS.has(rawExt) ? rawExt : '.mp4';
  const chunkSize = parsed.data.chunkSize ?? DEFAULT_CHUNK_BYTES;
  const totalChunks = Math.ceil(totalSize / chunkSize);
  if (totalChunks > MAX_TOTAL_CHUNKS) {
    res.status(400).json({ error: 'Video exceeds maximum chunk count.' });
    return;
  }

  const uploadId = crypto.randomUUID();
  const tempDir = safeResolve(CHUNKS_ROOT_DIR, uploadId);
  const partPath = safeResolve(tempDir, 'part.bin');
  try {
    await fs.promises.mkdir(tempDir, { recursive: true });
    const fh = await fs.promises.open(partPath, 'w');
    await fh.truncate(totalSize);
    await fh.close();

    const session: ChunkUploadSession = {
      uploadId,
      uid,
      originalName: originalName.slice(0, 260),
      mimeType: mimeType || 'video/mp4',
      safeExt,
      totalSize,
      chunkSize,
      totalChunks,
      tempDir,
      partPath,
      receivedChunks: new Set<number>(),
      createdAt: Date.now(),
    };
    await persistChunkSessionMeta(session);
    chunkUploadSessions.set(uploadId, session);
    res.json({ uploadId, chunkSize, totalChunks });
  } catch (err) {
    fs.rm(tempDir, { recursive: true, force: true }, () => {});
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to initialize video upload.',
    });
  }
});

app.post(
  '/api/uploads/scene/chunk',
  requireAuth,
  express.raw({ type: '*/*', limit: MAX_CHUNK_BYTES }),
  async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const uploadId = String(req.query.uploadId || req.headers['x-upload-id'] || '').trim();
    const chunkIndexRaw = String(req.query.chunkIndex ?? req.headers['x-chunk-index'] ?? '').trim();
    const chunkIndex = Number(chunkIndexRaw);

    if (!isValidUploadUuid(uploadId) || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
      res.status(400).json({ error: 'Invalid upload chunk parameters.' });
      return;
    }
    const session = await getOrRecoverChunkSession(uploadId);
    if (!session || session.uid !== req.authUser!.uid) {
      res.status(404).json({ error: 'Upload session expired or not found. Please retry upload.' });
      return;
    }
    if (chunkIndex >= session.totalChunks) {
      res.status(400).json({ error: 'Chunk index out of range.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Empty video chunk received.' });
      return;
    }

    const offset = chunkIndex * session.chunkSize;
    const expectedLen = Math.min(session.chunkSize, session.totalSize - offset);
    if (req.body.length !== expectedLen) {
      res.status(400).json({
        error: `Chunk ${chunkIndex + 1} size mismatch (expected ${expectedLen} bytes, got ${req.body.length}).`,
      });
      return;
    }

    let fh: fs.promises.FileHandle | null = null;
    try {
      fh = await fs.promises.open(session.partPath, 'r+');
      await fh.write(req.body, 0, req.body.length, offset);
      session.receivedChunks.add(chunkIndex);
      await persistChunkSessionMeta(session).catch(() => {});
      res.json({
        ok: true,
        chunkIndex,
        receivedCount: session.receivedChunks.size,
        totalChunks: session.totalChunks,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to write video chunk.',
      });
    } finally {
      if (fh) await fh.close().catch(() => {});
    }
  },
);

const chunkCompleteSchema = z.object({
  uploadId: z.string().min(1).max(64),
});

app.post('/api/uploads/scene/complete', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const parsed = chunkCompleteSchema.safeParse(req.body);
  if (!parsed.success || !isValidUploadUuid(parsed.data.uploadId)) {
    res.status(400).json({ error: 'Invalid upload session ID.' });
    return;
  }
  const { uploadId } = parsed.data;
  const session = await getOrRecoverChunkSession(uploadId);
  if (!session || session.uid !== req.authUser!.uid) {
    res.status(404).json({ error: 'Upload session expired or not found. Please retry upload.' });
    return;
  }
  if (session.receivedChunks.size !== session.totalChunks) {
    res.status(400).json({
      error: `Upload incomplete (${session.receivedChunks.size}/${session.totalChunks} chunks received).`,
    });
    return;
  }

  const userDir = safeResolve(SCENES_DIR, session.uid);
  const filename = `${Date.now()}_${crypto.randomUUID()}${session.safeExt}`;
  const finalPath = safeResolve(userDir, filename);

  try {
    const stat = await fs.promises.stat(session.partPath);
    if (stat.size !== session.totalSize) {
      cleanupChunkSession(uploadId);
      res.status(400).json({ error: 'Assembled video size does not match source file.' });
      return;
    }
    await fs.promises.mkdir(userDir, { recursive: true });
    await fs.promises.rename(session.partPath, finalPath);
    cleanupChunkSession(uploadId);

    const dto = await finalizeAndProbeSceneVideo({
      uid: session.uid,
      filePath: finalPath,
      filename,
      originalName: session.originalName,
      mimeType: session.mimeType,
      sizeBytes: stat.size,
    });
    res.json(dto);
  } catch (err) {
    cleanupChunkSession(uploadId);
    if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to finalize uploaded scene video.',
    });
  }
});

app.delete('/api/uploads/scene/:uploadId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const uploadId = String(req.params.uploadId || '').trim();
  if (isValidUploadUuid(uploadId)) {
    const session = await getOrRecoverChunkSession(uploadId);
    if (session && session.uid === req.authUser!.uid) {
      cleanupChunkSession(uploadId);
    }
  }
  res.json({ ok: true });
});

app.post(
  '/api/uploads/audio',
  requireAuth,
  uploadAudioTrackSingle,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'No audio file received.' });
      return;
    }
    const uid = req.authUser!.uid;
    try {
      const { probeMediaFile } = await getMediaModule();
      const probed = await probeMediaFile(req.file.path);
      res.json({
        filename: req.file.filename,
        originalName: req.file.originalname.slice(0, 260),
        mimeType: req.file.mimetype || 'audio/mpeg',
        sizeBytes: req.file.size,
        durationSec: probed.durationSec,
        url: createSignedMediaUrl(uid, 'audio', req.file.filename),
      });
    } catch (err) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid audio file.' });
    }
  },
);

app.post(
  '/api/uploads/thumbnail',
  requireAuth,
  uploadThumbnailSingle,
  async (req: AuthenticatedRequest, res: Response) => {
    if (!req.file) {
      res.status(400).json({ error: 'No thumbnail image received.' });
      return;
    }
    const uid = req.authUser!.uid;
    try {
      const { probeMediaFile } = await getMediaModule();
      const probed = await probeMediaFile(req.file.path).catch(() => ({
        width: 0,
        height: 0,
      }));
      res.json({
        filename: req.file.filename,
        originalName: req.file.originalname.slice(0, 260),
        mimeType: req.file.mimetype || 'image/png',
        sizeBytes: req.file.size,
        width: probed.width || 0,
        height: probed.height || 0,
        exceedsYouTube2Mb: req.file.size > 2 * 1024 * 1024,
        url: createSignedMediaUrl(uid, 'thumbnails', req.file.filename),
      });
    } catch (err) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image file.' });
    }
  },
);

// ---------- FFmpeg Video Render Routes ----------

const renderSchema = z.object({
  storyId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  clips: z
    .array(
      z.object({
        filename: z.string().min(1).max(200),
        trimStartSec: z.number().min(0).max(600),
        trimEndSec: z.number().min(0).max(600),
        volume: z.number().min(0).max(2),
        durationSec: z.number().min(0).max(600),
        hasAudio: z.boolean(),
      }),
    )
    .min(1)
    .max(100),
  resolutionPreset: z.enum(['1920x1080', '1280x720', '1080x1920']).default('1920x1080'),
  fps: z.number().min(15).max(60).default(30),
  transition: z.enum(['none', 'fade', 'dissolve', 'wipeleft']).default('none'),
  transitionDurationSec: z.number().min(0).max(1).default(0.35),
  bgmFilename: z.string().max(200).optional(),
  bgmVolume: z.number().min(0).max(2).default(0.2),
  sfxFilename: z.string().max(200).optional(),
  sfxVolume: z.number().min(0).max(2).default(0.6),
  narrationFilename: z.string().max(200).optional(),
  narrationVolume: z.number().min(0).max(2).default(1),
  normalizeAudio: z.boolean().default(true),
});

app.post('/api/video/render', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = renderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid render configuration.' });
    return;
  }
  try {
    const { startRenderJob } = await getMediaModule();
    const job = startRenderJob({
      uid: req.authUser!.uid,
      ...parsed.data,
    });
    res.status(202).json(job);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start render job.' });
  }
});

app.get('/api/video/render/:jobId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const rawJobId = String(req.params.jobId || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawJobId)) {
    res.status(400).json({ error: 'Invalid render job ID.' });
    return;
  }
  const { getRenderJob } = await getMediaModule();
  const job = getRenderJob(rawJobId, req.authUser!.uid);
  if (!job) {
    res.status(404).json({ error: 'Render job not found.' });
    return;
  }
  res.json(job);
});

// ---------- Standalone YouTube Shorts Routes (20-60s, isolated from episode continuity) ----------

const shortScriptSchema = z.object({
  topic: z.string().max(1500).optional(),
  vibe: z.string().max(80).optional(),
  language: z.enum(['English', 'Tamil']).default('Tamil'),
  targetDurationSec: z.number().min(20).max(60).default(20),
  voiceJ: z.string().min(1).max(100),
  voiceJK: z.string().min(1).max(100),
  characters: z.array(z.string().min(1).max(64)).max(10).optional(),
  characterProfiles: z.array(characterProfileSchema).max(12).optional(),
  channelHandle: z.string().max(100).optional(),
  provider: z.enum(['gemini', 'gemini-lite', 'openai', 'anthropic']).optional(),
  recentTitles: z.array(z.string().max(100)).max(20).optional(),
});

app.post(
  '/api/uploads/character-ref',
  requireAuth,
  (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    uploadThumbnailSingle(req, res, (err: unknown) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Character image upload failed.' });
        return;
      }
      next();
    });
  },
  (req: AuthenticatedRequest, res: Response) => {
    const file = req.file;
    const uid = req.authUser?.uid;
    if (!file || !uid || !isSafeId(uid)) {
      res.status(400).json({ error: 'No image file uploaded.' });
      return;
    }
    const url = `/api/character-refs/${encodeURIComponent(uid)}/${encodeURIComponent(file.filename)}`;
    res.json({
      filename: file.filename,
      originalName: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      url,
    });
  },
);

app.get('/api/character-refs/:uid/:filename', (req: Request, res: Response) => {
  const uid = String(req.params.uid || '');
  const filename = String(req.params.filename || '');
  if (!isSafeId(uid) || !isSafeFilename(filename)) {
    res.status(400).json({ error: 'Invalid image path.' });
    return;
  }
  const filePath = safeResolve(THUMBNAILS_DIR, uid, filename);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Character reference image not found.' });
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(filePath);
});

app.post('/api/ai/short-script', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = shortScriptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Shorts script request.' });
    return;
  }
  try {
    const { generateShortScript } = await getShortsModule();
    const result = await generateShortScript({
      ...parsed.data,
      channelHandle: parsed.data.channelHandle || DEFAULT_TARGET_HANDLE,
    });
    res.json(result);
  } catch (err) {
    const { formatGeminiError } = await getGeminiModule();
    const msg = formatGeminiError(err, 'Failed to generate YouTube Short script.');
    const isQuota = /quota|rate limit|429|resource_exhausted/i.test(msg);
    res.status(isQuota ? 429 : 500).json({ error: msg });
  }
});

const promoteShortSchema = z.object({
  shortId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  sceneFilename: z.string().min(1).max(200),
});

app.post('/api/shorts/promote-render', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = promoteShortSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid Short video request.' });
    return;
  }
  try {
    const { promoteShortClipToRender } = await getShortsModule();
    const result = await promoteShortClipToRender(
      req.authUser!.uid,
      parsed.data.shortId,
      parsed.data.sceneFilename,
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to prepare vertical Short video.',
    });
  }
});

const enhanceShortSchema = z.object({
  shortId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  renderFilename: z.string().min(1).max(200),
  quality: z.enum(['hd', '4k']),
});

app.post('/api/shorts/enhance-render', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = enhanceShortSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid enhance request.' });
    return;
  }
  try {
    const { enhanceShortRender } = await getShortsModule();
    const result = await enhanceShortRender(
      req.authUser!.uid,
      parsed.data.shortId,
      parsed.data.renderFilename,
      parsed.data.quality,
    );
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Unable to enhance Short video quality.',
    });
  }
});

// ---------- Triple Circuit Funny Meme Comic Routes (Dynamic 2–8 Panels, Free Resources) ----------

const memeCharEnum = z.enum(['J', 'RAM', 'SIVA', 'PRIYANKA', 'SENIOR_CRUSH', 'AARI']);

const memeComicSchema = z.object({
  category: z.string().min(1).max(80).default('Random Comedy (Surprise Me)'),
  topic: z.string().max(260).optional(),
  leadCharacter: z.union([memeCharEnum, z.literal('auto')]).optional().default('auto'),
  characters: z.array(memeCharEnum).min(1).max(6).optional(),
  storyLength: z.enum(['auto', 'short', 'medium', 'long']).optional().default('auto'),
  layout: z
    .enum(['auto', 'grid_2x2_square', 'vertical_3_4x5', 'vertical_4_4x5', 'grid_6_square'])
    .optional()
    .default('auto'),
  language: z.enum(['English', 'Tamil']).optional().default('English'),
  channelHandle: z.string().max(80).optional(),
  provider: z.enum(['gemini', 'gemini-lite', 'openai', 'anthropic']).optional().default('gemini'),
  recentTitles: z.array(z.string().max(100)).max(20).optional(),
});

app.post('/api/ai/meme-comic', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = memeComicSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid meme comic request.' });
    return;
  }
  try {
    const { generateMemeComic } = await getMemesModule();
    const result = await generateMemeComic({
      ...parsed.data,
      channelHandle: parsed.data.channelHandle || DEFAULT_TARGET_HANDLE,
    });
    res.json(result);
  } catch (err) {
    const { formatGeminiError } = await getGeminiModule();
    const msg = formatGeminiError(err, 'Failed to generate meme comic.');
    const isQuota = /quota|rate limit|429|resource_exhausted/i.test(msg);
    res.status(isQuota ? 429 : 500).json({ error: msg });
  }
});

// ---------- YouTube OAuth 2.0 & Data API v3 Routes ----------

app.get('/api/youtube/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const expectedHandle =
    typeof req.query.expectedHandle === 'string' && req.query.expectedHandle.trim()
      ? req.query.expectedHandle.trim().slice(0, 80)
      : DEFAULT_TARGET_HANDLE;
  const { getYouTubeConnectionStatus } = await getYouTubeModule();
  const status = await getYouTubeConnectionStatus(req.authUser!.uid, expectedHandle);
  res.json(status);
});

app.get('/api/youtube/auth-url', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const expectedHandle =
    typeof req.query.expectedHandle === 'string' && req.query.expectedHandle.trim()
      ? req.query.expectedHandle.trim().slice(0, 80)
      : DEFAULT_TARGET_HANDLE;
  try {
    const { buildYouTubeAuthUrl } = await getYouTubeModule();
    const url = buildYouTubeAuthUrl(req.authUser!.uid, expectedHandle);
    res.json({ url });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'YouTube OAuth not configured.',
    });
  }
});

async function oauthCallbackHandler(req: Request, res: Response): Promise<void> {
  const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  const renderPopupHtml = (payload: Record<string, unknown>, message: string) => {
    const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
    const safeMsg = message.replace(/[<>&"]/g, (ch) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[ch] || ch,
    );
    return `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>YouTube Connection</title></head>
  <body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f6f6f9;color:#111827;">
    <div style="background:#fff;border:1px solid #e4e6ec;border-radius:12px;padding:24px 28px;max-width:420px;text-align:center;">
      <p style="font-size:15px;font-weight:600;margin:0 0 8px;">${safeMsg}</p>
      <p style="font-size:13px;color:#525866;margin:0;">This window will close automatically.</p>
    </div>
    <script>
      if (window.opener) {
        window.opener.postMessage(${safeJson}, window.location.origin);
        setTimeout(() => window.close(), 350);
      }
    </script>
  </body>
</html>`;
  };

  if (errorParam) {
    res
      .status(200)
      .send(renderPopupHtml({ type: 'YOUTUBE_OAUTH_ERROR', error: errorParam }, 'YouTube authorization was cancelled.'));
    return;
  }

  if (!code || !state) {
    res
      .status(400)
      .send(renderPopupHtml({ type: 'YOUTUBE_OAUTH_ERROR', error: 'Missing authorization code.' }, 'Invalid OAuth callback.'));
    return;
  }

  try {
    const { handleYouTubeOAuthCallback } = await getYouTubeModule();
    const { channel } = await handleYouTubeOAuthCallback(code, state);
    res
      .status(200)
      .send(
        renderPopupHtml(
          { type: 'YOUTUBE_OAUTH_SUCCESS', channel },
          `Connected to ${channel.title} (${channel.handle}).`,
        ),
      );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to connect YouTube channel.';
    res
      .status(200)
      .send(renderPopupHtml({ type: 'YOUTUBE_OAUTH_ERROR', error: message }, message));
  }
}

app.get(['/auth/youtube/callback', '/auth/youtube/callback/'], (req, res) => {
  void oauthCallbackHandler(req, res);
});

app.post('/api/youtube/disconnect', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const { disconnectYouTubeChannel } = await getYouTubeModule();
  await disconnectYouTubeChannel(req.authUser!.uid);
  res.json({ disconnected: true });
});

const ytUploadSchema = z.object({
  storyId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  idempotencyKey: z.string().min(8).max(128),
  videoFilename: z.string().min(1).max(200),
  thumbnailFilename: z.string().max(200).optional(),
  title: z.string().trim().min(1).max(140),
  description: z.string().max(5500),
  tags: z.array(z.string().max(120)).max(50),
  categoryId: z.string().max(10).optional(),
  language: z.enum(['English', 'Tamil']),
  mode: z.enum(['now', 'schedule']),
  privacyStatus: z.enum(['private', 'unlisted', 'public']),
  scheduledAtUtc: z.string().max(64).optional(),
});

app.post('/api/youtube/upload', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const parsed = ytUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload payload.' });
    return;
  }
  try {
    const { startYouTubeResumableUpload } = await getYouTubeModule();
    const job = startYouTubeResumableUpload({
      uid: req.authUser!.uid,
      ...parsed.data,
    });
    res.status(202).json(job);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start YouTube upload.' });
  }
});

app.get('/api/youtube/upload/:jobId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const { getUploadJob } = await getYouTubeModule();
  const job = getUploadJob(String(req.params.jobId || ''), req.authUser!.uid);
  if (!job) {
    res.status(404).json({ error: 'Upload job not found.' });
    return;
  }
  res.json(job);
});

app.post('/api/youtube/community-post', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const middleware = await getMemoryImageUploadMiddleware('image');
    await new Promise<void>((resolve, reject) => {
      middleware(req, res, (err?: unknown) => {
        if (err) reject(err);
        else resolve();
      });
    });

    const file = (req as AuthenticatedRequest & { file?: Express.Multer.File }).file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: 'Please select an uploaded comic image to share.' });
      return;
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
    const { publishYouTubeCommunityPost } = await getYouTubeModule();
    const result = await publishYouTubeCommunityPost({
      uid: req.authUser!.uid,
      text: rawText,
      imageBuffer: file.buffer,
      mimeType: file.mimetype || 'image/png',
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/youtube/video-status/:videoId', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { checkYouTubeVideoStatus } = await getYouTubeModule();
    const status = await checkYouTubeVideoStatus(req.authUser!.uid, String(req.params.videoId || ''));
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to check YouTube video status.' });
  }
});

// ---------- Triple Circuit Comedy Story Engine (Modular Agent Skills + Master Prompt) ----------

const comedyFormatEnum = z.enum([
  'youtube_shorts',
  'instagram_reels',
  'short_episode',
  'long_episode',
  'travel_episode',
  'custom_video',
]);

const videoAspectEnum = z.enum(['9:16', '16:9']);

const comedyConceptSchema = z.object({
  id: z.string().min(1).max(32),
  title: z.string().min(1).max(160),
  angle: z.string().max(100).default('Situational Comedy'),
  storyIdea: z.string().min(3).max(1200),
  mainConflict: z.string().max(800).default(''),
  characterMotivations: z.string().max(800).default(''),
  comedyApproach: z.string().max(400).default(''),
  unexpectedTwist: z.string().max(800).default(''),
  endingPunchline: z.string().max(800).default(''),
  suggestedCast: z.array(z.string().max(40)).max(10).default(['J', 'RAM', 'SIVA']),
  contentCategories: z.array(z.string().max(80)).max(8).optional(),
});

const environmentReferenceSchema = z.object({
  locationId: z.string().max(40).default('LOC_1'),
  name: z.string().max(120).default('Story Setting'),
  roomTypeAndDimensions: z.string().max(300).default(''),
  wallFloorCeiling: z.string().max(350).default(''),
  furnitureAndLayout: z.string().max(350).default(''),
  doorsWindowsCurtains: z.string().max(300).default(''),
  decorAndProps: z.string().max(350).default(''),
  lightsAndAtmosphere: z.string().max(300).default(''),
  timeOfDayAndWeather: z.string().max(200).default(''),
  cameraOrientation: z.string().max(300).default(''),
  colorPalette: z.string().max(250).default(''),
  completeDescription: z.string().max(2000).default(''),
  environmentImagePrompt: z.string().max(2000).default(''),
});

const comedyStorySchema = z.object({
  title: z.string().min(1).max(160),
  format: comedyFormatEnum,
  aspectRatio: videoAspectEnum.default('9:16'),
  language: z.enum(['English', 'Tamil']),
  targetDurationSec: z.number().min(10).max(360),
  comedyStyle: z.string().max(180).default('Situational Comedy'),
  contentCategories: z.array(z.string().max(80)).max(12).default(['Friendship Comedy']),
  conceptSummary: z.string().max(1000).default(''),
  storyOutline: z.string().max(2500).default(''),
  characterRoles: z
    .array(
      z.object({
        code: z.string().max(40),
        name: z.string().max(80),
        roleInStory: z.string().max(300),
        voicePreset: z.string().max(80),
      }),
    )
    .max(12)
    .default([]),
  cast: z.array(z.string().max(40)).min(1).max(10),
  beats: z.object({
    hook: z.string().max(1000).default(''),
    setup: z.string().max(1200).default(''),
    interaction: z.string().max(1200).default(''),
    conflict: z.string().max(1200).default(''),
    escalation: z.string().max(1500).default(''),
    twist: z.string().max(1200).default(''),
    punchline: z.string().max(1000).default(''),
    ending: z.string().max(1000).default(''),
  }),
  fullScript: z.string().min(1).max(35000),
  endingSummary: z.string().max(1500).default(''),
  realFacts: z.string().max(4000).default(''),
  nextDestination: z.string().max(200).default(''),
  callToAction: z.string().max(800).default(''),
  environmentReferences: z.array(environmentReferenceSchema).max(10).default([]),
  scenes: z
    .array(
      z.object({
        sceneNumber: z.number().int().min(1).max(60),
        title: z.string().max(120),
        startSec: z.number().min(0).max(600),
        endSec: z.number().min(0).max(600),
        durationSec: z.number().min(1).max(10),
        locationId: z.string().max(40).default('LOC_1'),
        location: z.string().max(240),
        characters: z.array(z.string().max(50)).max(10),
        speaker: z.string().max(60),
        voicePreset: z.string().max(80),
        previousClipContinuity: z.string().max(600).default(''),
        startingFrameDescription: z.string().max(600).default(''),
        startingFrameImagePrompt: z.string().max(2000).default(''),
        endingFrameDescription: z.string().max(600).default(''),
        characterPositions: z.string().max(600).default(''),
        actions: z.string().max(800),
        expressions: z.string().max(400),
        cameraFraming: z.string().max(300),
        dialogue: z.string().max(1000),
        soundEffects: z.string().max(300),
        voiceAndAudio: z.string().max(600).default(''),
        transition: z.string().max(150),
        continuityRequirements: z.string().max(600).default(''),
        trimAndMergeNote: z.string().max(400).default(''),
        videoPrompt: z.string().max(12000),
      }),
    )
    .max(40),
  clipMergingGuide: z.string().max(4000).default(''),
  youtubeSeo: z
    .object({
      seoTitle: z.string().max(150).default(''),
      description: z.string().max(5000).default(''),
      keywords: z.array(z.string().max(80)).max(25).default([]),
      hashtags: z.array(z.string().max(60)).max(15).default([]),
      thumbnailImagePrompt: z.string().max(3000).default(''),
    })
    .default({
      seoTitle: '',
      description: '',
      keywords: [],
      hashtags: [],
      thumbnailImagePrompt: '',
    }),
  validationReport: z
    .object({
      clipDurationOk: z.boolean().default(true),
      totalDurationOk: z.boolean().default(true),
      environmentConsistencyOk: z.boolean().default(true),
      startingFramePromptsOk: z.boolean().default(true),
      seventeenFieldPromptsOk: z.boolean().default(true),
      characterLockOk: z.boolean().default(true),
      continuityPassed: z.boolean().default(true),
      storyArcOk: z.boolean().default(true),
      passed: z.boolean().default(true),
      checks: z
        .array(
          z.object({
            id: z.string().max(60),
            label: z.string().max(200),
            passed: z.boolean(),
            detail: z.string().max(400),
          }),
        )
        .default([]),
    })
    .default({
      clipDurationOk: true,
      totalDurationOk: true,
      environmentConsistencyOk: true,
      startingFramePromptsOk: true,
      seventeenFieldPromptsOk: true,
      characterLockOk: true,
      continuityPassed: true,
      storyArcOk: true,
      passed: true,
      checks: [],
    }),
});

app.get('/api/comedy-engine/skills', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
  const { getLoadedSkillsMetadata } = await getComedyEngineModule();
  res.json({ skills: getLoadedSkillsMetadata() });
});

app.post('/api/comedy-engine/ideas', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    simpleIdea: z.string().min(3).max(500),
    language: z.enum(['English', 'Tamil']),
    format: comedyFormatEnum.default('youtube_shorts'),
    aspectRatio: videoAspectEnum.optional(),
    targetDurationSec: z.number().min(15).max(300).optional(),
    comedyStyle: z.string().max(180).optional(),
    category: z.string().max(80).optional(),
    contentCategories: z.array(z.string().max(80)).max(16).optional(),
    autoSelectCategory: z.boolean().optional(),
    selectedCharacters: z.array(z.string().max(40)).max(10).optional(),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid idea generator input.' });
    return;
  }
  const { generateComedyConcepts } = await getComedyEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const result = await generateComedyConcepts(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Failed to generate comedy story concepts.');
    console.error('[POST /api/comedy-engine/ideas]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/comedy-engine/develop', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    simpleIdea: z.string().min(3).max(500),
    concept: comedyConceptSchema,
    language: z.enum(['English', 'Tamil']),
    format: comedyFormatEnum.default('youtube_shorts'),
    aspectRatio: videoAspectEnum.optional(),
    targetDurationSec: z.number().min(15).max(300).optional(),
    comedyStyle: z.string().max(180).optional(),
    category: z.string().max(80).optional(),
    contentCategories: z.array(z.string().max(80)).max(16).optional(),
    autoSelectCategory: z.boolean().optional(),
    selectedCharacters: z.array(z.string().max(40)).max(10).optional(),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid story development input.' });
    return;
  }
  const { developComedyStory } = await getComedyEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const story = await developComedyStory(parsed.data);
    res.json({ story });
  } catch (err) {
    const msg = formatGeminiError(err, 'Failed to develop comedy story.');
    console.error('[POST /api/comedy-engine/develop]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/comedy-engine/review', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    story: comedyStorySchema,
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
    skipRewrite: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid story review input.' });
    return;
  }
  const { reviewAndImproveComedyStory } = await getComedyEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const review = await reviewAndImproveComedyStory(parsed.data);
    res.json({ review });
  } catch (err) {
    const msg = formatGeminiError(err, 'AI Story Doctor review failed.');
    console.error('[POST /api/comedy-engine/review]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/comedy-engine/transform', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    story: comedyStorySchema,
    action: z.enum([
      'improve_comedy',
      'rewrite_dialogue',
      'change_ending',
      'add_character',
      'remove_character',
    ]),
    targetCharacterCode: z.string().max(40).optional(),
    note: z.string().max(500).optional(),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transform input.' });
    return;
  }
  const { transformComedyScript } = await getComedyEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const story = await transformComedyScript(parsed.data);
    res.json({ story });
  } catch (err) {
    const msg = formatGeminiError(err, 'Script transformation failed.');
    console.error('[POST /api/comedy-engine/transform]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

app.post('/api/comedy-engine/continuity', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    story: comedyStorySchema,
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid continuity check input.' });
    return;
  }
  const { runContinuityCheckForStory } = await getComedyEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const story = await runContinuityCheckForStory(parsed.data);
    res.json({ story, report: story.continuityReport });
  } catch (err) {
    const msg = formatGeminiError(err, 'Scene continuity check failed.');
    console.error('[POST /api/comedy-engine/continuity]', msg);
    const status = /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
      ? 429
      : /credit|billing/i.test(msg)
        ? 402
        : 500;
    res.status(status).json({ error: msg });
  }
});

// ---------- Custom Story Generator Endpoints (Video / Meme / Audio / Text -> J & JK Story) ----------
const customLangEnum = z.enum(['Tamil', 'English', 'Tamil-English']);

const referenceSummarySchema = z.object({
  whatIsHappening: z.string().min(1).max(3000),
  whoIsInvolved: z.array(z.string().max(200)).max(20),
  characterWants: z.array(z.string().max(300)).max(20),
  mainConflict: z.string().max(1500),
  whyItIsFunny: z.string().max(1500),
  comedyDevelopment: z.string().max(1500),
  unexpectedElement: z.string().max(1000),
  endingPunchline: z.string().max(1000),
  coreComedyConcept: z.string().min(1).max(1500),
  comedyTechnique: z.string().max(500),
  dialogueSummary: z.string().max(3000),
  visualActions: z.array(z.string().max(400)).max(30),
  importantElements: z.array(z.string().max(400)).max(30),
  originalityNote: z.string().max(1000),
});

const customConceptSchema = comedyConceptSchema.extend({
  description: z.string().max(1200).default(''),
  characterMotivations: z.string().max(1000).default(''),
  endingIdea: z.string().max(1000).default(''),
});

let customUploadMiddlewarePromise: Promise<ReturnType<typeof multer>['single']> | null = null;
async function getCustomUploadMiddleware() {
  if (!customUploadMiddlewarePromise) {
    customUploadMiddlewarePromise = getMulterLib().then((multerLib) => {
      const storage = multerLib.memoryStorage();
      const instance = multerLib({
        storage,
        limits: {
          fileSize: 80 * 1024 * 1024, // 80 MB max (validated further per media type)
          files: 1,
        },
      });
      return instance.single.bind(instance);
    });
  }
  const single = await customUploadMiddlewarePromise;
  return single('file');
}

// Chunked binary upload sessions for reliable proxy/mobile media analysis (up to 80 MB)
interface CustomRefUploadSession {
  refId: string;
  uid: string;
  mode: 'video' | 'image' | 'audio';
  ext: string;
  originalName: string;
  mimeType: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  workDir: string;
  savedPath: string;
  receivedChunks: Set<number>;
  createdAt: number;
}

const customRefSessions = new Map<string, CustomRefUploadSession>();
const CUSTOM_REF_SESSION_TTL_MS = 30 * 60 * 1000;

function pruneExpiredCustomRefSessions() {
  const now = Date.now();
  for (const [id, session] of customRefSessions.entries()) {
    if (now - session.createdAt > CUSTOM_REF_SESSION_TTL_MS) {
      customRefSessions.delete(id);
      fs.rm(session.workDir, { recursive: true, force: true }, () => {});
    }
  }
}

app.post('/api/custom-story/upload/init', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  pruneExpiredCustomRefSessions();

  const schema = z.object({
    originalName: z.string().min(1).max(260),
    mimeType: z.string().max(120).optional().default(''),
    totalSize: z.number().int().min(1).max(80 * 1024 * 1024),
    chunkSize: z.number().int().min(256 * 1024).max(4 * 1024 * 1024).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid upload metadata.' });
    return;
  }

  const uid = req.authUser?.uid || '';
  if (!isSafeId(uid)) {
    res.status(401).json({ error: 'Unauthorized upload.' });
    return;
  }

  const { classifyUploadedFile, createRefWorkDir } = await getCustomMediaModule();
  try {
    const { mode, ext } = classifyUploadedFile(
      parsed.data.originalName,
      parsed.data.mimeType,
      parsed.data.totalSize,
    );
    const chunkSize = parsed.data.chunkSize ?? 2 * 1024 * 1024;
    const totalChunks = Math.ceil(parsed.data.totalSize / chunkSize);
    if (totalChunks > 64) {
      res.status(400).json({ error: 'File exceeds maximum chunk count.' });
      return;
    }

    const refId = `ref_${crypto.randomBytes(8).toString('hex')}`;
    const workDir = createRefWorkDir(uid, refId);
    const savedPath = safeResolve(workDir, `source${ext}`);

    const fh = await fs.promises.open(savedPath, 'w');
    await fh.truncate(parsed.data.totalSize);
    await fh.close();

    customRefSessions.set(refId, {
      refId,
      uid,
      mode,
      ext,
      originalName: parsed.data.originalName,
      mimeType: parsed.data.mimeType,
      totalSize: parsed.data.totalSize,
      chunkSize,
      totalChunks,
      workDir,
      savedPath,
      receivedChunks: new Set<number>(),
      createdAt: Date.now(),
    });

    res.json({ refId, chunkSize, totalChunks });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to initialize upload.' });
  }
});

app.post(
  '/api/custom-story/upload/chunk',
  requireAuth,
  express.raw({ type: '*/*', limit: 4 * 1024 * 1024 }),
  async (req: AuthenticatedRequest, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const refId = String(req.query.refId || '').trim();
    const chunkIndex = Number(String(req.query.chunkIndex ?? '').trim());

    if (!isSafeId(refId) || !Number.isInteger(chunkIndex) || chunkIndex < 0) {
      res.status(400).json({ error: 'Invalid upload chunk parameters.' });
      return;
    }
    const session = customRefSessions.get(refId);
    if (!session || session.uid !== req.authUser?.uid) {
      res.status(404).json({ error: 'Upload session expired or not found. Please retry.' });
      return;
    }
    if (chunkIndex >= session.totalChunks) {
      res.status(400).json({ error: 'Chunk index out of range.' });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'Empty chunk received.' });
      return;
    }

    const offset = chunkIndex * session.chunkSize;
    const expectedLen = Math.min(session.chunkSize, session.totalSize - offset);
    if (req.body.length !== expectedLen) {
      res.status(400).json({
        error: `Chunk ${chunkIndex + 1} size mismatch (expected ${expectedLen}, got ${req.body.length}).`,
      });
      return;
    }

    let fh: fs.promises.FileHandle | null = null;
    try {
      fh = await fs.promises.open(session.savedPath, 'r+');
      await fh.write(req.body, 0, req.body.length, offset);
      session.receivedChunks.add(chunkIndex);
      res.json({ ok: true, received: session.receivedChunks.size, totalChunks: session.totalChunks });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store upload chunk.' });
    } finally {
      await fh?.close().catch(() => {});
    }
  },
);

app.post('/api/custom-story/upload/complete', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const schema = z.object({
    refId: z.string().min(4).max(128),
    pastedText: z.string().max(4000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid complete request.' });
    return;
  }

  const session = customRefSessions.get(parsed.data.refId);
  if (!session || session.uid !== req.authUser?.uid) {
    res.status(404).json({ error: 'Upload session expired or not found. Please retry.' });
    return;
  }
  if (session.receivedChunks.size < session.totalChunks) {
    res.status(400).json({
      error: `Upload incomplete (${session.receivedChunks.size}/${session.totalChunks} chunks received).`,
    });
    return;
  }

  customRefSessions.delete(session.refId);
  const { cleanupRefDir } = await getCustomMediaModule();
  const { runCustomMediaAnalysisPipeline } = await getCustomPipelineModule();
  const { formatGeminiError } = await getGeminiModule();

  try {
    const analysis = await runCustomMediaAnalysisPipeline({
      refId: session.refId,
      mode: session.mode,
      ext: session.ext,
      savedPath: session.savedPath,
      workDir: session.workDir,
      originalFilename: session.originalName,
      mimeType: session.mimeType,
      sizeBytes: session.totalSize,
      pastedNotes: parsed.data.pastedText,
    });
    res.json({ analysis });
  } catch (err) {
    const msg = formatGeminiError(err, 'Failed to analyze uploaded reference media.');
    console.error('[POST /api/custom-story/upload/complete]', msg);
    const status = /unsupported|exceeds|corrupt|invalid|no usable/i.test(msg)
      ? 400
      : /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
        ? 429
        : 500;
    res.status(status).json({ error: msg });
  } finally {
    cleanupRefDir(session.workDir);
  }
});

app.post('/api/custom-story/analyze', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const isMultipart = (req.headers['content-type'] || '').toLowerCase().includes('multipart/form-data');
  const {
    classifyUploadedFile,
    cleanupRefDir,
    createRefWorkDir,
    extractAudioFromVideo,
    normalizeAudioMime,
    normalizeImageMime,
    probeMediaFile,
    sampleVideoFrames,
  } = await getCustomMediaModule();
  const {
    analyzeMemeOrComicImage,
    analyzeVideoFrames,
    transcribeAudioFile,
    understandReferenceContent,
  } = await getCustomAnalysisModule();
  const { formatGeminiError } = await getGeminiModule();

  if (!isMultipart) {
    const schema = z.object({
      pastedText: z.string().min(3, 'Enter a dialogue, joke, or story idea.').max(8000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid text input.' });
      return;
    }
    try {
      const summary = await understandReferenceContent({
        inputMode: 'text',
        transcriptText: '',
        ocrText: '',
        visualSummary: '',
        visualComedy: '',
        visualActions: [],
        pastedText: parsed.data.pastedText,
      });
      res.json({
        analysis: {
          refId: `ref_${crypto.randomBytes(6).toString('hex')}`,
          inputMode: 'text',
          createdAt: new Date().toISOString(),
          media: null,
          audioExtraction: {
            attempted: false,
            succeeded: false,
            hasAudioStream: false,
            message: 'Text input mode — no audio extraction needed.',
          },
          transcription: {
            attempted: false,
            succeeded: false,
            speechDetected: false,
            detectedLanguage: /[\u0B80-\u0BFF]/.test(parsed.data.pastedText)
              ? /[a-zA-Z]{2,}/.test(parsed.data.pastedText)
                ? 'Tamil-English (Mixed)'
                : 'Tamil'
              : 'English',
            fullText: parsed.data.pastedText,
            segments: [],
            notes: 'Using user-provided text/dialogue directly.',
          },
          ocr: {
            attempted: false,
            succeeded: false,
            textFound: false,
            detectedLanguage: 'None',
            extractedText: '',
            notes: 'Text input mode — OCR not required.',
          },
          visualAnalysis: {
            attempted: false,
            succeeded: false,
            framesAnalyzed: 0,
            visualSummary: '',
            charactersVisible: [],
            expressions: [],
            actions: [],
            sceneChanges: [],
            visualComedy: '',
            notes: 'Text input mode — no visual media uploaded.',
          },
          summary,
          warnings: [],
        },
      });
    } catch (err) {
      const msg = formatGeminiError(err, 'Reference analysis failed.');
      console.error('[POST /api/custom-story/analyze text]', msg);
      res.status(/429|quota|rate limit/i.test(msg) ? 429 : 500).json({ error: msg });
    }
    return;
  }

  // Multipart media upload path
  let uploadHandler;
  try {
    uploadHandler = await getCustomUploadMiddleware();
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Upload middleware failed.' });
    return;
  }

  uploadHandler(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      const msg = uploadErr instanceof Error ? uploadErr.message : 'File upload failed.';
      res.status(/too large/i.test(msg) ? 413 : 400).json({ error: msg });
      return;
    }

    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(400).json({ error: 'Please upload a valid video, image, or audio file.' });
      return;
    }

    const refId = `ref_${crypto.randomBytes(6).toString('hex')}`;
    const uid = req.authUser?.uid || 'user';
    const workDir = createRefWorkDir(uid, refId);
    const warnings: string[] = [];

    try {
      const { mode, ext } = classifyUploadedFile(file.originalname, file.mimetype, file.buffer.length);
      const savedPath = safeResolve(workDir, `source${ext}`);
      fs.writeFileSync(savedPath, file.buffer);

      const pastedNotes = typeof req.body?.pastedText === 'string' ? req.body.pastedText.trim().slice(0, 4000) : '';

      if (mode === 'image') {
        const imgMime = normalizeImageMime(ext, file.mimetype);
        const { ocr, visual } = await analyzeMemeOrComicImage(savedPath, imgMime);
        if (!ocr.textFound) {
          warnings.push('No readable text detected in this image — story ideas will be inspired by the visual context.');
        }

        const summary = await understandReferenceContent({
          inputMode: 'image',
          transcriptText: '',
          ocrText: ocr.extractedText,
          visualSummary: visual.visualSummary,
          visualComedy: visual.visualComedy,
          visualActions: visual.actions,
          pastedText: pastedNotes,
        });

        res.json({
          analysis: {
            refId,
            inputMode: 'image',
            createdAt: new Date().toISOString(),
            media: {
              originalFilename: file.originalname,
              mimeType: imgMime,
              sizeBytes: file.buffer.length,
              ext,
              hasVideo: false,
              hasAudio: false,
            },
            audioExtraction: {
              attempted: false,
              succeeded: false,
              hasAudioStream: false,
              message: 'Image upload — no audio track.',
            },
            transcription: {
              attempted: false,
              succeeded: false,
              speechDetected: false,
              detectedLanguage: ocr.detectedLanguage,
              fullText: '',
              segments: [],
              notes: 'Image upload — speech transcription not required.',
            },
            ocr,
            visualAnalysis: visual,
            summary,
            warnings,
          },
        });
        return;
      }

      if (mode === 'audio') {
        const media = await probeMediaFile(savedPath, file.originalname, file.mimetype, file.buffer.length, ext);
        const audioMime = normalizeAudioMime(ext, file.mimetype);
        const transcription = await transcribeAudioFile(savedPath, audioMime);
        if (!transcription.speechDetected) {
          warnings.push(transcription.notes);
        }

        const summary = await understandReferenceContent({
          inputMode: 'audio',
          transcriptText: transcription.fullText,
          ocrText: '',
          visualSummary: '',
          visualComedy: '',
          visualActions: [],
          pastedText: pastedNotes,
        });

        res.json({
          analysis: {
            refId,
            inputMode: 'audio',
            createdAt: new Date().toISOString(),
            media,
            audioExtraction: {
              attempted: false,
              succeeded: true,
              hasAudioStream: true,
              mimeType: audioMime,
              sizeBytes: file.buffer.length,
              message: 'Audio file uploaded directly.',
            },
            transcription,
            ocr: {
              attempted: false,
              succeeded: false,
              textFound: false,
              detectedLanguage: 'None',
              extractedText: '',
              notes: 'Audio upload — OCR not required.',
            },
            visualAnalysis: {
              attempted: false,
              succeeded: false,
              framesAnalyzed: 0,
              visualSummary: '',
              charactersVisible: [],
              expressions: [],
              actions: [],
              sceneChanges: [],
              visualComedy: '',
              notes: 'Audio upload — no video frames.',
            },
            summary,
            warnings,
          },
        });
        return;
      }

      // Video mode: probe -> extract audio -> transcribe (if present) -> sample frames -> visual analysis -> reference summary
      const media = await probeMediaFile(savedPath, file.originalname, file.mimetype, file.buffer.length, ext);
      if (!media.hasVideo) {
        throw new Error('The uploaded file does not contain a readable video stream.');
      }

      const audioExtraction = await extractAudioFromVideo(savedPath, workDir, media.hasAudio);
      if (!audioExtraction.hasAudioStream) {
        warnings.push('No audio track detected in this video. Analyzed visual frames only.');
      } else if (!audioExtraction.succeeded) {
        warnings.push(audioExtraction.message);
      }

      let transcription = {
        attempted: false,
        succeeded: false,
        speechDetected: false,
        detectedLanguage: audioExtraction.hasAudioStream ? 'Unknown' : 'No audio',
        fullText: '',
        segments: [] as Array<{ speaker: string; timestamp: string; text: string }>,
        notes: audioExtraction.hasAudioStream
          ? 'Skipped transcription because audio extraction did not succeed.'
          : 'No audio stream present in the uploaded video.',
      };

      if (audioExtraction.succeeded && audioExtraction.extractedPath) {
        transcription = await transcribeAudioFile(
          audioExtraction.extractedPath,
          audioExtraction.mimeType || 'audio/mp3',
        );
        if (!transcription.speechDetected) {
          warnings.push(transcription.notes);
        }
      }

      const frames = await sampleVideoFrames(savedPath, workDir, media.durationSec);
      const visualAnalysis = await analyzeVideoFrames(frames, transcription.fullText);
      if (!visualAnalysis.succeeded) {
        warnings.push(visualAnalysis.notes);
      }

      const summary = await understandReferenceContent({
        inputMode: 'video',
        transcriptText: transcription.fullText,
        ocrText: '',
        visualSummary: visualAnalysis.visualSummary,
        visualComedy: visualAnalysis.visualComedy,
        visualActions: visualAnalysis.actions,
        pastedText: pastedNotes,
      });

      res.json({
        analysis: {
          refId,
          inputMode: 'video',
          createdAt: new Date().toISOString(),
          media,
          audioExtraction: {
            attempted: audioExtraction.attempted,
            succeeded: audioExtraction.succeeded,
            hasAudioStream: audioExtraction.hasAudioStream,
            mimeType: audioExtraction.mimeType,
            sizeBytes: audioExtraction.sizeBytes,
            message: audioExtraction.message,
          },
          transcription,
          ocr: {
            attempted: false,
            succeeded: false,
            textFound: false,
            detectedLanguage: 'None',
            extractedText: '',
            notes: 'Video upload — speech & visual frames analyzed.',
          },
          visualAnalysis,
          summary,
          warnings,
        },
      });
    } catch (err) {
      const msg = formatGeminiError(err, 'Failed to analyze uploaded reference media.');
      console.error('[POST /api/custom-story/analyze]', msg);
      const status = /unsupported|exceeds|corrupt|invalid|no usable/i.test(msg)
        ? 400
        : /429|quota|rate limit|RESOURCE_EXHAUSTED/i.test(msg)
          ? 429
          : 500;
      res.status(status).json({ error: msg });
    } finally {
      cleanupRefDir(workDir);
    }
  });
});

app.post('/api/custom-story/ideas', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    referenceSummary: referenceSummarySchema,
    language: customLangEnum.default('Tamil'),
    format: z
      .enum(['youtube_shorts', 'short_episode', 'long_episode', 'travel_episode'])
      .default('youtube_shorts'),
    durationSec: z.number().int().min(15).max(300).default(45),
    comedyStyle: z.string().min(1).max(120).default('Mixed Comedy'),
    dialogueMode: z.enum(['inspired', 'use_reference', 'exact_dialogue']).optional().default('inspired'),
    referenceDialogue: z.string().max(6000).optional(),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid idea generation input.' });
    return;
  }
  const { generateCustomStoryConcepts } = await getCustomStoryEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const result = await generateCustomStoryConcepts(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Failed to generate 5 story ideas.');
    console.error('[POST /api/custom-story/ideas]', msg);
    res.status(/429|quota|rate limit/i.test(msg) ? 429 : 500).json({ error: msg });
  }
});

app.post('/api/custom-story/develop', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    concept: customConceptSchema,
    referenceSummary: referenceSummarySchema,
    language: customLangEnum.default('Tamil'),
    format: z
      .enum(['youtube_shorts', 'short_episode', 'long_episode', 'travel_episode'])
      .default('youtube_shorts'),
    durationSec: z.number().int().min(15).max(300).default(45),
    comedyStyle: z.string().min(1).max(120).default('Mixed Comedy'),
    dialogueMode: z.enum(['inspired', 'use_reference', 'exact_dialogue']).optional().default('inspired'),
    referenceDialogue: z.string().max(6000).optional(),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid story develop input.' });
    return;
  }
  const { developCustomStory } = await getCustomStoryEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const story = await developCustomStory(parsed.data);
    res.json({ story });
  } catch (err) {
    const msg = formatGeminiError(err, 'Failed to develop full comedy story.');
    console.error('[POST /api/custom-story/develop]', msg);
    res.status(/429|quota|rate limit/i.test(msg) ? 429 : 500).json({ error: msg });
  }
});

app.post('/api/custom-story/review', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    story: comedyStorySchema,
    autoImprove: z.boolean().optional().default(true),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review input.' });
    return;
  }
  const { reviewCustomStory } = await getCustomStoryEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const result = await reviewCustomStory(parsed.data);
    res.json(result);
  } catch (err) {
    const msg = formatGeminiError(err, 'Story Doctor review failed.');
    console.error('[POST /api/custom-story/review]', msg);
    res.status(/429|quota|rate limit/i.test(msg) ? 429 : 500).json({ error: msg });
  }
});

app.post('/api/custom-story/transform', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const schema = z.object({
    story: comedyStorySchema,
    action: z.enum([
      'improve_comedy',
      'rewrite_dialogue',
      'change_ending',
      'improve_twist',
      'add_character',
      'remove_character',
    ]),
    targetCharacterCode: z.string().max(40).optional(),
    note: z.string().max(500).optional(),
    characterProfiles: z.array(characterProfileSchema).max(12).optional(),
    provider: providerEnum.optional().default('gemini'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transform input.' });
    return;
  }
  const { transformCustomStory } = await getCustomStoryEngineModule();
  const { formatGeminiError } = await getGeminiModule();
  try {
    const story = await transformCustomStory(parsed.data);
    res.json({ story });
  } catch (err) {
    const msg = formatGeminiError(err, 'Script transformation failed.');
    console.error('[POST /api/custom-story/transform]', msg);
    res.status(/429|quota|rate limit/i.test(msg) ? 429 : 500).json({ error: msg });
  }
});

// Ensure unmatched /api/* requests always return JSON 404 instead of SPA HTML 200
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Express error handler (Multer file limits, unsupported formats, malformed JSON, etc.)
app.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  const errObj = err as { name?: string; code?: string; status?: number; statusCode?: number; type?: string };
  let status = 500;
  if (errObj?.name === 'MulterError') {
    status = errObj.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  } else if (errObj?.type === 'entity.too.large') {
    status = 413;
  } else if (typeof errObj?.status === 'number' && errObj.status >= 400 && errObj.status < 600) {
    // Remap 403/502/503/504 so preview nginx proxy_intercept_errors never masks our JSON error body
    if (errObj.status === 403) status = 401;
    else if (errObj.status >= 502 && errObj.status <= 504) status = 500;
    else status = errObj.status;
  } else if (message.startsWith('Unsupported ')) {
    status = 400;
  }
  res.status(status).json({ error: message });
});

// ---------- Vite Dev Middleware / Production Static Serving ----------

function parseCliFlag(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const eq = process.argv.find((arg) => arg.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : undefined;
}

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const cliPortRaw = parseCliFlag('--port') || process.env.npm_config_port;
  // In dev, nginx occupies process.env.PORT (8080) and proxies to port 3000, so never inherit 8080.
  const defaultPort = isProd ? Number(process.env.PORT || 3000) : 3000;
  const parsedPort = Number(cliPortRaw || defaultPort);
  let port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const host = parseCliFlag('--host') || process.env.npm_config_host || '0.0.0.0';

  let viteInstance: Awaited<ReturnType<typeof import('vite').createServer>> | null = null;
  let viteReadyPromise: Promise<Awaited<ReturnType<typeof import('vite').createServer>>> | null = null;

  const ensureViteReady = () => {
    if (!viteReadyPromise) {
      viteReadyPromise = import('vite')
        .then(({ createServer: createViteServer }) =>
          createViteServer({
            server: {
              middlewareMode: true,
              hmr: false,
              ws: false,
              allowedHosts: true,
            },
            appType: 'spa',
          }),
        )
        .then((vite) => {
          viteInstance = vite;
          return vite;
        })
        .catch((err) => {
          console.error('[server] Failed to initialize Vite dev middleware:', err);
          process.exit(1);
        });
    }
    return viteReadyPromise;
  };

  if (!isProd) {
    // Prevent browsers from pinning stale pre-bundled chunk graphs across container restarts
    app.use((req, res, next) => {
      if (req.url.startsWith('/node_modules/.vite/')) {
        const origSetHeader = res.setHeader.bind(res);
        res.setHeader = ((name: string, value: number | string | readonly string[]) => {
          if (name.toLowerCase() === 'cache-control') {
            return origSetHeader(name, 'no-cache');
          }
          return origSetHeader(name, value);
        }) as typeof res.setHeader;
      }
      next();
    });

    app.use((req, res, next) => {
      if (viteInstance) {
        viteInstance.middlewares(req, res, next);
        return;
      }
      // Answer lightweight HEAD readiness probes immediately while Vite initializes in the background
      if (req.method === 'HEAD' && (req.path === '/' || req.path === '/index.html')) {
        res.status(200).type('text/html').end();
        return;
      }
      ensureViteReady()
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  // Keep sockets open longer than nginx/Cloud Run idle timeout to prevent 502 keep-alive races
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 300_000;

  let listenAttempts = 0;
  const maxListenAttempts = 30;

  const tryListen = () => {
    listenAttempts += 1;
    httpServer.listen(port, host);
  };

  httpServer.on('listening', () => {
    console.log(`Triple Circuit Studio server listening on http://${host}:${port}`);
    if (!isProd) {
      // Begin warming Vite immediately once port 3000 is open so the first browser load is fast
      void ensureViteReady().finally(() => {
        setTimeout(() => {
          void getAuthModule();
          void getMediaModule();
          void getYouTubeModule();
          void getGeminiModule();
          void getShortsModule();
          void getMemesModule();
          void getComedyEngineModule();
        }, 250).unref();
      });
    }
  });

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      // In nginx-fronted previews, PORT=8080 is owned by nginx while upstream is 3000.
      if (port === 8080) {
        console.warn('[server] Port 8080 is occupied by reverse proxy; falling back to port 3000.');
        port = 3000;
        listenAttempts = 0;
        setTimeout(tryListen, 50);
        return;
      }
      if (listenAttempts < maxListenAttempts) {
        console.warn(
          `[server] Port ${port} busy during restart (attempt ${listenAttempts}/${maxListenAttempts}), retrying...`,
        );
        setTimeout(tryListen, 250);
        return;
      }
    }
    console.error('[server] HTTP listen error:', err);
    process.exit(1);
  });

  tryListen();

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down cleanly...`);
    // Close keep-alive sockets immediately so port 3000 frees in milliseconds during restarts
    httpServer.closeIdleConnections?.();
    httpServer.close(() => {
      const closeVite = viteInstance ? viteInstance.close().catch(() => {}) : Promise.resolve();
      void closeVite.finally(() => process.exit(0));
    });
    httpServer.closeAllConnections?.();
    setTimeout(() => process.exit(0), 1500).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    console.error('[server] Unhandled promise rejection:', reason);
  });
}

startServer().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
