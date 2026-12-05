import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  DEFAULT_TARGET_HANDLE,
  RENDERS_DIR,
  THUMBNAILS_DIR,
  TOKENS_DIR,
  decryptText,
  encryptText,
  getAppBaseUrl,
  isSafeFilename,
  safeResolve,
  signPayload,
  verifySignedPayload,
  type EncryptedBlob,
} from './config.ts';

const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
].join(' ');

interface StoredTokenRecord {
  uid: string;
  encryptedAccessToken: EncryptedBlob;
  encryptedRefreshToken: EncryptedBlob;
  expiresAtMs: number;
  scope: string;
  channel: YouTubeChannelInfo | null;
  status: 'connected' | 'revoked';
  updatedAt: string;
}

export interface YouTubeChannelInfo {
  channelId: string;
  title: string;
  handle: string;
  thumbnailUrl: string;
  expectedHandle: string;
  isTargetVerified: boolean;
}

function getTokenVaultPath(): string {
  return safeResolve(TOKENS_DIR, 'youtube_tokens.enc.json');
}

function readVault(): Record<string, StoredTokenRecord> {
  const vaultPath = getTokenVaultPath();
  if (!fs.existsSync(vaultPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(vaultPath, 'utf8')) as Record<string, StoredTokenRecord>;
  } catch {
    return {};
  }
}

function writeVault(vault: Record<string, StoredTokenRecord>): void {
  const vaultPath = getTokenVaultPath();
  fs.mkdirSync(TOKENS_DIR, { recursive: true });
  fs.writeFileSync(vaultPath, JSON.stringify(vault, null, 2), { mode: 0o600 });
}

export function isYouTubeOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function getYouTubeRedirectUri(): string {
  return `${getAppBaseUrl()}/auth/youtube/callback`;
}

export function buildYouTubeAuthUrl(uid: string, expectedHandle = DEFAULT_TARGET_HANDLE): string {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET?.trim()) {
    throw new Error(
      'YouTube OAuth credentials (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET) are not configured on the server.',
    );
  }
  const state = signPayload({ uid, expectedHandle, nonce: crypto.randomBytes(12).toString('hex') }, 600);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getYouTubeRedirectUri(),
    response_type: 'code',
    scope: YOUTUBE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function normalizeHandle(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

async function fetchConnectedChannel(accessToken: string, expectedHandle: string): Promise<YouTubeChannelInfo> {
  const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await res.json()) as {
    items?: Array<{
      id?: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
      };
    }>;
    error?: { message?: string; errors?: Array<{ reason?: string }> };
  };

  if (!res.ok) {
    const reason = data.error?.errors?.[0]?.reason;
    if (reason === 'quotaExceeded') {
      throw new Error('YouTube Data API daily quota exceeded. Try again after midnight Pacific.');
    }
    throw new Error(data.error?.message || `Failed to retrieve YouTube channel (${res.status}).`);
  }

  const channel = data.items?.[0];
  if (!channel?.id) {
    throw new Error('No YouTube channel found on this Google account.');
  }

  const handle = channel.snippet?.customUrl
    ? channel.snippet.customUrl.startsWith('@')
      ? channel.snippet.customUrl
      : `@${channel.snippet.customUrl}`
    : '';
  const cleanExpected = expectedHandle || DEFAULT_TARGET_HANDLE;

  return {
    channelId: channel.id,
    title: channel.snippet?.title || 'Untitled Channel',
    handle: handle || channel.id,
    thumbnailUrl: channel.snippet?.thumbnails?.medium?.url || channel.snippet?.thumbnails?.default?.url || '',
    expectedHandle: cleanExpected,
    isTargetVerified: Boolean(handle && normalizeHandle(handle) === normalizeHandle(cleanExpected)),
  };
}

export async function handleYouTubeOAuthCallback(code: string, stateToken: string): Promise<{
  uid: string;
  channel: YouTubeChannelInfo;
}> {
  const state = verifySignedPayload<{ uid: string; expectedHandle?: string }>(stateToken);
  if (!state?.uid) {
    throw new Error('Invalid or expired OAuth state parameter. Please restart the connection flow.');
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('YouTube OAuth credentials are missing on the server.');
  }

  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: getYouTubeRedirectUri(),
    grant_type: 'authorization_code',
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed.');
  }

  const vault = readVault();
  const existing = vault[state.uid];
  const refreshToken =
    tokenData.refresh_token || (existing ? decryptText(existing.encryptedRefreshToken) : '');

  if (!refreshToken) {
    throw new Error('Google did not return an offline refresh token. Please disconnect and consent again.');
  }

  const expectedHandle = state.expectedHandle || DEFAULT_TARGET_HANDLE;
  const channel = await fetchConnectedChannel(tokenData.access_token, expectedHandle);

  vault[state.uid] = {
    uid: state.uid,
    encryptedAccessToken: encryptText(tokenData.access_token),
    encryptedRefreshToken: encryptText(refreshToken),
    expiresAtMs: Date.now() + Math.max(60, (tokenData.expires_in || 3500) - 60) * 1000,
    scope: tokenData.scope || YOUTUBE_SCOPES,
    channel,
    status: 'connected',
    updatedAt: new Date().toISOString(),
  };
  writeVault(vault);

  return { uid: state.uid, channel };
}

async function getValidAccessToken(uid: string): Promise<{ accessToken: string; record: StoredTokenRecord }> {
  const vault = readVault();
  const record = vault[uid];
  if (!record || record.status === 'revoked') {
    throw new Error('YouTube channel is not connected or authorization was revoked.');
  }

  if (Date.now() < record.expiresAtMs) {
    return { accessToken: decryptText(record.encryptedAccessToken), record };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('YouTube OAuth credentials missing on server.');
  }

  const refreshToken = decryptText(record.encryptedRefreshToken);
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    if (data.error === 'invalid_grant') {
      record.status = 'revoked';
      record.updatedAt = new Date().toISOString();
      vault[uid] = record;
      writeVault(vault);
      throw new Error('YouTube access was revoked or expired. Please reconnect your channel.');
    }
    throw new Error(data.error_description || data.error || 'Failed to refresh YouTube token.');
  }

  record.encryptedAccessToken = encryptText(data.access_token);
  record.expiresAtMs = Date.now() + Math.max(60, (data.expires_in || 3500) - 60) * 1000;
  record.updatedAt = new Date().toISOString();
  vault[uid] = record;
  writeVault(vault);

  return { accessToken: data.access_token, record };
}

export async function getYouTubeConnectionStatus(uid: string, expectedHandle = DEFAULT_TARGET_HANDLE): Promise<{
  oauthConfigured: boolean;
  redirectUri: string;
  status: 'connected' | 'disconnected' | 'revoked';
  channel: YouTubeChannelInfo | null;
  error?: string;
}> {
  const oauthConfigured = isYouTubeOAuthConfigured();
  const redirectUri = getYouTubeRedirectUri();
  const vault = readVault();
  const record = vault[uid];
  if (!record) {
    return { oauthConfigured, redirectUri, status: 'disconnected', channel: null };
  }
  if (record.status === 'revoked') {
    return {
      oauthConfigured,
      redirectUri,
      status: 'revoked',
      channel: record.channel,
      error: 'Authorization was revoked. Please reconnect your YouTube channel.',
    };
  }
  try {
    const { accessToken, record: refreshed } = await getValidAccessToken(uid);
    const channel = refreshed.channel
      ? {
          ...refreshed.channel,
          expectedHandle,
          isTargetVerified: normalizeHandle(refreshed.channel.handle) === normalizeHandle(expectedHandle),
        }
      : await fetchConnectedChannel(accessToken, expectedHandle);
    return { oauthConfigured, redirectUri, status: 'connected', channel };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      oauthConfigured,
      redirectUri,
      status: msg.toLowerCase().includes('revoked') ? 'revoked' : 'disconnected',
      channel: record.channel,
      error: msg,
    };
  }
}

export async function disconnectYouTubeChannel(uid: string): Promise<void> {
  const vault = readVault();
  const record = vault[uid];
  if (!record) return;
  try {
    const refreshToken = decryptText(record.encryptedRefreshToken);
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch {
    // Proceed to remove local encrypted record even if remote revoke fails
  }
  delete vault[uid];
  writeVault(vault);
}

export interface YouTubeUploadParams {
  uid: string;
  storyId: string;
  idempotencyKey: string;
  videoFilename: string;
  thumbnailFilename?: string;
  title: string;
  description: string;
  tags: string[];
  categoryId?: string;
  language: 'English' | 'Tamil';
  mode: 'now' | 'schedule';
  privacyStatus: 'private' | 'unlisted' | 'public';
  scheduledAtUtc?: string;
}

export interface YouTubeUploadJob {
  jobId: string;
  uid: string;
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
  channelId: string;
  channelHandle: string;
  error?: string;
}

const uploadJobs = new Map<string, YouTubeUploadJob>();
const idempotencyIndex = new Map<string, string>();

export function getUploadJob(jobId: string, uid: string): YouTubeUploadJob | null {
  const job = uploadJobs.get(jobId);
  if (!job || job.uid !== uid) return null;
  return job;
}

export function startYouTubeResumableUpload(params: YouTubeUploadParams): YouTubeUploadJob {
  const idemKey = `${params.uid}:${params.idempotencyKey}`;
  const existingJobId = idempotencyIndex.get(idemKey);
  if (existingJobId) {
    const existing = uploadJobs.get(existingJobId);
    if (existing && existing.status !== 'failed') {
      return existing;
    }
  }

  // Validate scheduled timestamp strictly in the future
  let publishAt: string | undefined;
  let effectivePrivacy: 'private' | 'unlisted' | 'public' = params.privacyStatus;
  if (params.mode === 'schedule') {
    if (!params.scheduledAtUtc) {
      throw new Error('Scheduled publish datetime is required when scheduling for later.');
    }
    const scheduledDate = new Date(params.scheduledAtUtc);
    if (Number.isNaN(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now() + 60_000) {
      throw new Error('Scheduled publish time must be at least 1 minute in the future.');
    }
    publishAt = scheduledDate.toISOString();
    // YouTube Data API v3 requires privacyStatus: 'private' when publishAt is specified
    effectivePrivacy = 'private';
  }

  if (!isSafeFilename(params.videoFilename)) {
    throw new Error('Invalid rendered video filename.');
  }
  const videoPath = safeResolve(RENDERS_DIR, params.uid, params.videoFilename);
  if (!fs.existsSync(videoPath)) {
    throw new Error('Rendered video file not found in local storage. Please re-render before uploading.');
  }

  const jobId = crypto.randomUUID();
  const job: YouTubeUploadJob = {
    jobId,
    uid: params.uid,
    storyId: params.storyId,
    idempotencyKey: params.idempotencyKey,
    status: 'uploading',
    progress: 3,
    stage: 'Verifying YouTube authorization',
    processingStatus: 'pending',
    privacyStatus: effectivePrivacy,
    scheduledPublishAtUtc: publishAt,
    thumbnailUploaded: false,
    channelId: '',
    channelHandle: '',
  };
  uploadJobs.set(jobId, job);
  idempotencyIndex.set(idemKey, jobId);

  void executeResumableUpload(params, videoPath, effectivePrivacy, publishAt, job);
  return job;
}

async function executeResumableUpload(
  params: YouTubeUploadParams,
  videoPath: string,
  effectivePrivacy: 'private' | 'unlisted' | 'public',
  publishAt: string | undefined,
  job: YouTubeUploadJob,
): Promise<void> {
  try {
    const { accessToken, record } = await getValidAccessToken(params.uid);
    job.channelId = record.channel?.channelId || '';
    job.channelHandle = record.channel?.handle || '';

    const videoBuffer = fs.readFileSync(videoPath);
    const totalBytes = videoBuffer.length;
    const defaultAudioLanguage = params.language === 'Tamil' ? 'ta' : 'en';

    const snippetBody = {
      snippet: {
        title: params.title.trim().slice(0, 100),
        description: params.description.trim().slice(0, 5000),
        tags: params.tags.slice(0, 30),
        categoryId: params.categoryId || '23', // 23 = Comedy (1 = Film & Animation, 27 = Education)
        defaultLanguage: defaultAudioLanguage,
        defaultAudioLanguage,
      },
      status: {
        privacyStatus: effectivePrivacy,
        ...(publishAt ? { publishAt } : {}),
        selfDeclaredMadeForKids: false,
      },
    };

    job.stage = 'Initiating resumable upload session';
    job.progress = 8;

    const initRes = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(totalBytes),
          'X-Upload-Content-Type': 'video/mp4',
        },
        body: JSON.stringify(snippetBody),
      },
    );

    if (!initRes.ok) {
      const errJson = (await initRes.json().catch(() => ({}))) as {
        error?: { message?: string; errors?: Array<{ reason?: string }> };
      };
      const reason = errJson.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded') {
        throw new Error('YouTube API daily quota exceeded. Try again after quota resets (midnight Pacific).');
      }
      if (reason === 'uploadLimitExceeded') {
        throw new Error('YouTube channel daily upload limit reached. Please retry later.');
      }
      throw new Error(errJson.error?.message || `Failed to initiate YouTube upload (HTTP ${initRes.status}).`);
    }

    const uploadUri = initRes.headers.get('location');
    if (!uploadUri) {
      throw new Error('YouTube did not return a resumable upload session URL.');
    }

    // Upload in 2 MiB chunks (multiple of 256 KiB required by YouTube resumable protocol)
    const chunkSize = 2 * 1024 * 1024;
    let offset = 0;
    let uploadedVideo: { id?: string; status?: { privacyStatus?: string; uploadStatus?: string } } | null = null;

    job.stage = 'Uploading video chunks to YouTube';

    while (offset < totalBytes) {
      const end = Math.min(offset + chunkSize, totalBytes);
      const chunk = videoBuffer.subarray(offset, end);
      let chunkDone = false;

      for (let attempt = 1; attempt <= 3 && !chunkDone; attempt++) {
        const putRes = await fetch(uploadUri, {
          method: 'PUT',
          headers: {
            'Content-Length': String(chunk.length),
            'Content-Type': 'video/mp4',
            'Content-Range': `bytes ${offset}-${end - 1}/${totalBytes}`,
          },
          body: chunk,
        });

        if (putRes.status === 308) {
          offset = end;
          job.progress = Math.min(88, Math.round(10 + (offset / totalBytes) * 78));
          chunkDone = true;
        } else if (putRes.status === 200 || putRes.status === 201) {
          uploadedVideo = (await putRes.json()) as {
            id?: string;
            status?: { privacyStatus?: string; uploadStatus?: string };
          };
          offset = totalBytes;
          job.progress = 90;
          chunkDone = true;
        } else if (putRes.status >= 500 || putRes.status === 429) {
          if (attempt === 3) {
            throw new Error(`YouTube chunk upload failed after 3 retries (HTTP ${putRes.status}).`);
          }
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        } else {
          const text = await putRes.text();
          throw new Error(`YouTube rejected video upload (HTTP ${putRes.status}): ${text.slice(0, 300)}`);
        }
      }
    }

    if (!uploadedVideo?.id) {
      throw new Error('YouTube did not confirm a video ID after upload completed.');
    }

    job.youtubeVideoId = uploadedVideo.id;
    job.youtubeUrl = `https://www.youtube.com/watch?v=${uploadedVideo.id}`;

    // Optional thumbnail upload
    if (params.thumbnailFilename && isSafeFilename(params.thumbnailFilename)) {
      const thumbPath = safeResolve(THUMBNAILS_DIR, params.uid, params.thumbnailFilename);
      if (fs.existsSync(thumbPath)) {
        job.stage = 'Uploading custom thumbnail';
        job.progress = 94;
        const ext = params.thumbnailFilename.toLowerCase();
        const mime = ext.endsWith('.png') ? 'image/png' : ext.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        const thumbBytes = fs.readFileSync(thumbPath);
        const thumbRes = await fetch(
          `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(uploadedVideo.id)}&uploadType=media`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': mime,
              'Content-Length': String(thumbBytes.length),
            },
            body: thumbBytes,
          },
        );
        if (thumbRes.ok) {
          job.thumbnailUploaded = true;
        }
      }
    }

    job.progress = 100;
    job.processingStatus = 'processing';
    job.status = publishAt ? 'scheduled' : effectivePrivacy === 'public' ? 'published' : 'uploaded';
    job.stage = publishAt ? 'Scheduled on YouTube' : 'Confirmed on YouTube';
  } catch (err) {
    job.status = 'failed';
    job.stage = 'Upload failed';
    job.error = err instanceof Error ? err.message : String(err);
  }
}

export async function checkYouTubeVideoStatus(uid: string, videoId: string): Promise<{
  videoId: string;
  uploadStatus: string;
  privacyStatus: string;
  publishAt?: string;
  processingStatus: string;
  failureReason?: string;
}> {
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
    throw new Error('Invalid YouTube video ID.');
  }
  const { accessToken } = await getValidAccessToken(uid);
  const res = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(videoId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const data = (await res.json()) as {
    items?: Array<{
      status?: {
        uploadStatus?: string;
        privacyStatus?: string;
        publishAt?: string;
        failureReason?: string;
      };
      processingDetails?: { processingStatus?: string };
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || `Failed to query YouTube video status (HTTP ${res.status}).`);
  }
  const item = data.items?.[0];
  if (!item) {
    throw new Error('Video not found on connected YouTube channel.');
  }
  return {
    videoId,
    uploadStatus: item.status?.uploadStatus || 'uploaded',
    privacyStatus: item.status?.privacyStatus || 'private',
    publishAt: item.status?.publishAt,
    processingStatus: item.processingDetails?.processingStatus || 'unknown',
    failureReason: item.status?.failureReason,
  };
}
