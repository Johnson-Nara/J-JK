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
  'https://www.googleapis.com/auth/youtube.force-ssl',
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
  let fallbackRefresh = '';
  if (!tokenData.refresh_token && existing) {
    try {
      fallbackRefresh = decryptText(existing.encryptedRefreshToken);
    } catch {
      fallbackRefresh = '';
    }
  }
  const refreshToken = tokenData.refresh_token || fallbackRefresh;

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
  thumbnailWarning?: string;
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

/**
 * Strips angle brackets rejected by YouTube Data API v3 (invalidTitle / invalidDescription)
 * and trims to maxLen UTF-16 code units.
 */
function sanitizeYouTubeText(raw: string, maxLen: number): string {
  return (raw || '')
    .replace(/[<>]/g, '')
    .replace(/\u0000/g, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * YouTube Data API v3 rejects `videos.insert` with HTTP 400 `invalidTags` if any tag
 * contains `<`, `>`, commas, or if the combined tag length exceeds 500 characters
 * (multi-word tags are counted wrapped in quotes plus commas between tags).
 */
export function sanitizeYouTubeTags(rawTags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  let totalCost = 0;
  const MAX_BUDGET = 480; // Safe margin below YouTube's strict 500-char limit

  for (const item of rawTags || []) {
    const cleaned = String(item || '')
      .replace(/^#+/, '')
      .replace(/[<>,\r\n\t"\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    if (!cleaned || cleaned.length < 2) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;

    // YouTube wraps tags containing spaces in double-quotes when counting the 500-char cap
    const tagCost = cleaned.includes(' ') ? cleaned.length + 2 : cleaned.length;
    const separatorCost = out.length > 0 ? 1 : 0;
    if (totalCost + separatorCost + tagCost > MAX_BUDGET) {
      continue;
    }
    seen.add(key);
    out.push(cleaned);
    totalCost += separatorCost + tagCost;
    if (out.length >= 30) break;
  }
  return out;
}

function formatYouTubeApiError(status: number, bodyText: string, fallback: string): string {
  try {
    const errJson = JSON.parse(bodyText) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    const reason = errJson.error?.errors?.[0]?.reason;
    const msg = errJson.error?.message || errJson.error?.errors?.[0]?.message;
    if (reason === 'quotaExceeded') {
      return 'YouTube API daily quota exceeded. Try again after quota resets (midnight Pacific).';
    }
    if (reason === 'uploadLimitExceeded') {
      return 'YouTube channel daily upload limit reached. Please retry later.';
    }
    if (reason === 'youtubeSignupRequired') {
      return 'This Google account does not have an active YouTube channel created yet.';
    }
    if (reason === 'forbidden' || reason === 'insufficientPermissions') {
      return 'Missing YouTube upload permission. Disconnect and reconnect your channel, making sure to check the YouTube upload permission box.';
    }
    if (reason === 'invalidTags') {
      return `YouTube rejected one or more tags: ${msg || 'remove special characters or shorten tags.'}`;
    }
    if (reason === 'invalidTitle') {
      return `YouTube rejected the title: ${msg || 'keep under 100 characters without < or >.'}`;
    }
    if (reason === 'invalidPublishAt') {
      return 'YouTube rejected the scheduled publish time. Choose a date/time further in the future.';
    }
    if (status === 401) {
      return 'YouTube authorization expired. Please reconnect your YouTube channel and retry.';
    }
    if (msg) {
      return `${msg} (HTTP ${status}${reason ? ` · ${reason}` : ''})`;
    }
  } catch {
    // Non-JSON response
  }
  const snippet = bodyText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
  return snippet ? `${fallback} (HTTP ${status}): ${snippet}` : `${fallback} (HTTP ${status}).`;
}

function parseCommittedRangeEnd(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = /bytes=\d+-(\d+)/i.exec(rangeHeader);
  if (!match) return null;
  const end = Number(match[1]);
  return Number.isFinite(end) && end >= 0 ? end : null;
}

async function queryResumableUploadOffset(
  uploadUri: string,
  totalBytes: number,
): Promise<
  | { kind: 'offset'; nextOffset: number }
  | { kind: 'done'; video: { id?: string; status?: { privacyStatus?: string; uploadStatus?: string } } }
  | { kind: 'expired' }
> {
  const probeRes = await fetch(uploadUri, {
    method: 'PUT',
    redirect: 'manual',
    headers: {
      'Content-Length': '0',
      'Content-Range': `bytes */${totalBytes}`,
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (probeRes.status === 200 || probeRes.status === 201) {
    const video = (await probeRes.json()) as {
      id?: string;
      status?: { privacyStatus?: string; uploadStatus?: string };
    };
    return { kind: 'done', video };
  }
  if (probeRes.status === 308) {
    const committedEnd = parseCommittedRangeEnd(probeRes.headers.get('range'));
    return { kind: 'offset', nextOffset: committedEnd !== null ? committedEnd + 1 : 0 };
  }
  if (probeRes.status === 404 || probeRes.status === 410) {
    return { kind: 'expired' };
  }
  return { kind: 'offset', nextOffset: 0 };
}

async function executeResumableUpload(
  params: YouTubeUploadParams,
  videoPath: string,
  effectivePrivacy: 'private' | 'unlisted' | 'public',
  publishAt: string | undefined,
  job: YouTubeUploadJob,
): Promise<void> {
  let fileHandle: fs.promises.FileHandle | null = null;
  try {
    const { accessToken, record } = await getValidAccessToken(params.uid);
    job.channelId = record.channel?.channelId || '';
    job.channelHandle = record.channel?.handle || '';

    const stat = await fs.promises.stat(videoPath);
    const totalBytes = stat.size;
    if (totalBytes <= 0) {
      throw new Error('Rendered video file is empty. Please re-render the video before uploading.');
    }
    const defaultAudioLanguage = params.language === 'Tamil' ? 'ta' : 'en';
    const cleanTitle = sanitizeYouTubeText(params.title, 100) || 'Triple Circuit Episode';
    const cleanDescription = sanitizeYouTubeText(params.description, 5000);
    const cleanTags = sanitizeYouTubeTags(params.tags);

    const snippetBody = {
      snippet: {
        title: cleanTitle,
        description: cleanDescription,
        ...(cleanTags.length > 0 ? { tags: cleanTags } : {}),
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
        signal: AbortSignal.timeout(45_000),
      },
    );

    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(formatYouTubeApiError(initRes.status, errText, 'Failed to initiate YouTube upload'));
    }

    const uploadUri = initRes.headers.get('location');
    if (!uploadUri) {
      throw new Error('YouTube did not return a resumable upload session URL.');
    }

    // Stream in 8 MiB chunks (strict multiple of 256 KiB required by YouTube resumable protocol)
    const chunkSize = 8 * 1024 * 1024;
    fileHandle = await fs.promises.open(videoPath, 'r');
    let offset = 0;
    let uploadedVideo: { id?: string; status?: { privacyStatus?: string; uploadStatus?: string } } | null = null;
    const totalChunks = Math.ceil(totalBytes / chunkSize);

    while (offset < totalBytes) {
      const currentChunkNum = Math.floor(offset / chunkSize) + 1;
      const chunkLen = Math.min(chunkSize, totalBytes - offset);
      const end = offset + chunkLen;
      const chunkBuf = Buffer.allocUnsafe(chunkLen);
      let bytesReadTotal = 0;
      while (bytesReadTotal < chunkLen) {
        const { bytesRead } = await fileHandle.read(
          chunkBuf,
          bytesReadTotal,
          chunkLen - bytesReadTotal,
          offset + bytesReadTotal,
        );
        if (bytesRead <= 0) break;
        bytesReadTotal += bytesRead;
      }
      if (bytesReadTotal !== chunkLen) {
        throw new Error('Unexpected end of rendered video file while reading upload chunk.');
      }

      job.stage = `Uploading to YouTube (part ${currentChunkNum}/${totalChunks})`;
      let chunkDone = false;

      for (let attempt = 1; attempt <= 4 && !chunkDone; attempt++) {
        try {
          const putRes = await fetch(uploadUri, {
            method: 'PUT',
            redirect: 'manual',
            headers: {
              'Content-Length': String(chunkLen),
              'Content-Type': 'video/mp4',
              'Content-Range': `bytes ${offset}-${end - 1}/${totalBytes}`,
            },
            body: chunkBuf,
            signal: AbortSignal.timeout(120_000),
          });

          if (putRes.status === 308) {
            const committedEnd = parseCommittedRangeEnd(putRes.headers.get('range'));
            offset = committedEnd !== null ? Math.min(totalBytes, committedEnd + 1) : end;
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
            if (attempt === 4) {
              const errText = await putRes.text().catch(() => '');
              throw new Error(
                formatYouTubeApiError(putRes.status, errText, 'YouTube chunk upload failed after retries'),
              );
            }
            await new Promise((r) => setTimeout(r, 1200 * attempt));
            const resumed = await queryResumableUploadOffset(uploadUri, totalBytes).catch(() => null);
            if (resumed?.kind === 'done') {
              uploadedVideo = resumed.video;
              offset = totalBytes;
              job.progress = 90;
              chunkDone = true;
            } else if (resumed?.kind === 'expired') {
              throw new Error('YouTube upload session expired mid-transfer. Click Retry Upload to start a fresh session.');
            } else if (resumed?.kind === 'offset' && resumed.nextOffset !== offset) {
              offset = resumed.nextOffset;
              job.progress = Math.min(88, Math.round(10 + (offset / totalBytes) * 78));
              chunkDone = true;
            }
          } else {
            const text = await putRes.text().catch(() => '');
            throw new Error(formatYouTubeApiError(putRes.status, text, 'YouTube rejected video upload'));
          }
        } catch (chunkErr) {
          const isTimeoutOrNet =
            chunkErr instanceof Error &&
            (chunkErr.name === 'TimeoutError' ||
              chunkErr.name === 'AbortError' ||
              /fetch failed|ECONNRESET|ETIMEDOUT|socket|network/i.test(chunkErr.message));
          if (isTimeoutOrNet && attempt < 4) {
            await new Promise((r) => setTimeout(r, 1500 * attempt));
            const resumed = await queryResumableUploadOffset(uploadUri, totalBytes).catch(() => null);
            if (resumed?.kind === 'done') {
              uploadedVideo = resumed.video;
              offset = totalBytes;
              job.progress = 90;
              chunkDone = true;
            } else if (resumed?.kind === 'offset' && resumed.nextOffset !== offset) {
              offset = resumed.nextOffset;
              job.progress = Math.min(88, Math.round(10 + (offset / totalBytes) * 78));
              chunkDone = true;
            }
            continue;
          }
          throw chunkErr;
        }
      }
    }

    if (!uploadedVideo?.id) {
      throw new Error('YouTube did not confirm a video ID after upload completed.');
    }

    job.youtubeVideoId = uploadedVideo.id;
    job.youtubeUrl = `https://www.youtube.com/watch?v=${uploadedVideo.id}`;

    // Optional thumbnail upload (never fails an already-confirmed video upload)
    if (params.thumbnailFilename && isSafeFilename(params.thumbnailFilename)) {
      const thumbPath = safeResolve(THUMBNAILS_DIR, params.uid, params.thumbnailFilename);
      if (fs.existsSync(thumbPath)) {
        try {
          job.stage = 'Uploading custom thumbnail';
          job.progress = 94;
          const ext = params.thumbnailFilename.toLowerCase();
          const mime = ext.endsWith('.png') ? 'image/png' : ext.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
          const thumbBytes = await fs.promises.readFile(thumbPath);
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
              signal: AbortSignal.timeout(45_000),
            },
          );
          if (thumbRes.ok) {
            job.thumbnailUploaded = true;
          } else {
            const thumbErr = await thumbRes.text().catch(() => '');
            job.thumbnailWarning =
              thumbRes.status === 403
                ? 'Video uploaded, but YouTube requires phone verification on your channel to set custom thumbnails.'
                : formatYouTubeApiError(thumbRes.status, thumbErr, 'Video uploaded, but custom thumbnail could not be applied');
          }
        } catch {
          job.thumbnailWarning = 'Video uploaded, but the custom thumbnail upload timed out. You can set it in YouTube Studio.';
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
  } finally {
    if (fileHandle) {
      await fileHandle.close().catch(() => {});
    }
  }
}

export async function checkYouTubeVideoStatus(uid: string, videoId: string): Promise<{
  videoId: string;
  uploadStatus: string;
  privacyStatus: string;
  publishAt?: string;
  processingStatus: string;
  definition?: string;
  failureReason?: string;
}> {
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
    throw new Error('Invalid YouTube video ID.');
  }
  const { accessToken } = await getValidAccessToken(uid);
  const res = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails,contentDetails&id=${encodeURIComponent(videoId)}`,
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
      contentDetails?: { definition?: string };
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
    definition: item.contentDetails?.definition || undefined,
    failureReason: item.status?.failureReason,
  };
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

export async function publishYouTubeCommunityPost(params: {
  uid: string;
  text: string;
  imageBuffer: Buffer;
  mimeType: string;
}): Promise<PublishCommunityPostResult> {
  const { accessToken, record } = await getValidAccessToken(params.uid);
  const channelHandle = record.channel?.handle || DEFAULT_TARGET_HANDLE;
  const channelUrl = channelHandle.startsWith('@')
    ? `https://www.youtube.com/${channelHandle}/posts`
    : record.channel?.channelId
      ? `https://www.youtube.com/channel/${record.channel.channelId}/posts`
      : `https://www.youtube.com/${DEFAULT_TARGET_HANDLE}/posts`;

  if (!params.imageBuffer || params.imageBuffer.length === 0) {
    throw new Error('Please upload a comic image before sharing to YouTube.');
  }
  if (params.imageBuffer.length > 15 * 1024 * 1024) {
    throw new Error('Image exceeds YouTube Community Post 15 MB limit.');
  }

  // Step 1: Upload image bytes via YouTube posts.imageUpload endpoint
  const imgUploadRes = await fetch(
    'https://youtube.googleapis.com/upload/youtube/v3/posts/image?uploadType=media',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': params.mimeType || 'image/png',
        'Content-Length': String(params.imageBuffer.length),
      },
      body: new Uint8Array(params.imageBuffer),
      signal: AbortSignal.timeout(45_000),
    },
  );

  const imgBodyText = await imgUploadRes.text().catch(() => '');
  if (!imgUploadRes.ok) {
    const hasForceSsl = (record.scope || '').includes('youtube.force-ssl');
    if (imgUploadRes.status === 403 && !hasForceSsl) {
      return {
        published: false,
        requiresReconnect: true,
        channelUrl,
        channelHandle,
        fallbackReason:
          'Your YouTube connection needs Community Post permission. Reconnect YouTube in Settings, or use the quick YouTube Posts composer link below.',
      };
    }
    if (imgUploadRes.status === 404 || imgUploadRes.status === 403) {
      return {
        published: false,
        pilotRestricted: true,
        channelUrl,
        channelHandle,
        fallbackReason:
          'YouTube currently restricts automated Community Image Post API publishing to approved pilot apps. Your caption is copied and your 1:1 square image is ready for the YouTube Posts composer.',
      };
    }
    throw new Error(
      formatYouTubeApiError(imgUploadRes.status, imgBodyText, 'Failed to upload community post image'),
    );
  }

  let uploadToken = '';
  try {
    const parsedImg = JSON.parse(imgBodyText) as {
      uploadToken?: string;
      imageUploadToken?: string;
      token?: string;
    };
    uploadToken = parsedImg.uploadToken || parsedImg.imageUploadToken || parsedImg.token || '';
  } catch {
    uploadToken = '';
  }

  if (!uploadToken) {
    return {
      published: false,
      pilotRestricted: true,
      channelUrl,
      channelHandle,
      fallbackReason:
        'YouTube did not return an image upload token for Community Posts on this project. Use the quick YouTube Posts composer link with your copied caption and 1:1 image.',
    };
  }

  // Step 2: Create the Community Post via YouTube posts.insert
  const cleanText = sanitizeYouTubeText(params.text, 2000) || `${channelHandle} comic post`;
  const postRes = await fetch(
    'https://www.googleapis.com/youtube/v3/posts?part=snippet,attachments',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        snippet: {
          textOriginal: cleanText,
        },
        attachments: {
          imageAttachments: [{ uploadToken }],
        },
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );

  const postBodyText = await postRes.text().catch(() => '');
  if (!postRes.ok) {
    const hasForceSsl = (record.scope || '').includes('youtube.force-ssl');
    if (postRes.status === 403 && !hasForceSsl) {
      return {
        published: false,
        requiresReconnect: true,
        channelUrl,
        channelHandle,
        fallbackReason:
          'Your YouTube connection needs Community Post permission. Reconnect YouTube in Settings, or use the quick YouTube Posts composer link below.',
      };
    }
    if (postRes.status === 404 || postRes.status === 403) {
      return {
        published: false,
        pilotRestricted: true,
        channelUrl,
        channelHandle,
        fallbackReason:
          'YouTube currently restricts automated Community Post API publishing to approved pilot apps. Your caption is copied and your 1:1 square image is ready for the YouTube Posts composer.',
      };
    }
    throw new Error(
      formatYouTubeApiError(postRes.status, postBodyText, 'Failed to publish YouTube Community Post'),
    );
  }

  let postId: string | undefined;
  try {
    const postJson = JSON.parse(postBodyText) as { id?: string };
    postId = postJson.id;
  } catch {
    postId = undefined;
  }

  return {
    published: true,
    postId,
    postUrl: postId ? `https://www.youtube.com/post/${postId}` : channelUrl,
    channelUrl,
    channelHandle,
  };
}
