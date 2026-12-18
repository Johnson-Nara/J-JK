import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  ShieldCheck,
  Upload,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox, Progress } from '@/components/ui/controls';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatusText } from '@/components/StatusText';
import { formatBytes, formatTimestamp } from '@/lib/utils';
import {
  COMMON_TIMEZONES,
  type MetadataDoc,
  type PublishingScheduleDoc,
  type StoryWorkspaceBundle,
  type YouTubeStatusResponse,
} from '@/types/studio';
import type { YouTubeUploadJobDTO } from '@/lib/api';

export function buildMetadataChecklist(
  meta: {
    seoTitle: string;
    description: string;
    tags: string[];
    hashtags: string[];
    callToAction: string;
    thumbnailTextIdea?: string;
    scriptureReference?: string;
  },
  category: string,
) {
  const titleLen = meta.seoTitle.trim().length;
  const titleNotShouting =
    meta.seoTitle.trim().length > 0 &&
    meta.seoTitle.trim() !== meta.seoTitle.trim().toUpperCase();
  const titleThumbDistinct =
    !meta.thumbnailTextIdea?.trim() ||
    meta.seoTitle.trim().toLowerCase() !== meta.thumbnailTextIdea.trim().toLowerCase();

  const items = [
    {
      label: `Title length 25–70 chars (${titleLen}/100)`,
      pass: titleLen >= 25 && titleLen <= 70,
    },
    {
      label: 'Natural casing (no all-caps clickbait)',
      pass: titleNotShouting,
    },
    {
      label: `Description hook & context (${meta.description.trim().length} chars)`,
      pass: meta.description.trim().length >= 120,
    },
    {
      label: `Focused tags without stuffing (${meta.tags.length} tags)`,
      pass: meta.tags.length >= 5 && meta.tags.length <= 25,
    },
    {
      label: `Relevant hashtags (${meta.hashtags.length})`,
      pass: meta.hashtags.length >= 2 && meta.hashtags.length <= 8,
    },
    {
      label: 'Title & thumbnail text complement (no duplicate wording)',
      pass: titleThumbDistinct,
    },
    {
      label: 'Clear viewer call to action included',
      pass: meta.callToAction.trim().length >= 10,
    },
  ];
  if (category === 'Bible Stories') {
    items.push({
      label: 'Scripture reference included for biblical accuracy',
      pass: Boolean(meta.scriptureReference?.trim()),
    });
  }
  return items;
}

function localDateTimeToUtcIso(dateStr: string, timeStr: string, timezone: string): string | null {
  if (!dateStr || !timeStr) return null;
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null;
    // Interpret wall-clock date/time in selected timezone using Intl.DateTimeFormat offset computation
    const approxUtc = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(approxUtc);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
    const tzWallAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    const offsetMs = tzWallAsUtc - approxUtc.getTime();
    return new Date(approxUtc.getTime() - offsetMs).toISOString();
  } catch {
    const fallback = new Date(`${dateStr}T${timeStr}:00`);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }
}

interface ApprovalModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: StoryWorkspaceBundle;
  defaultTimezone: string;
  targetChannelHandle: string;
  ytStatus: YouTubeStatusResponse | null;
  mediaUrls: Record<string, { url: string; exists: boolean }>;
  generatingMetadata: boolean;
  uploadingThumbnail: boolean;
  activeUploadJob: YouTubeUploadJobDTO | null;
  onGenerateMetadata: () => Promise<void>;
  onSaveMetadata: (
    draft: Omit<MetadataDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
    silent?: boolean,
  ) => Promise<void>;
  onApproveForPublishing: (
    draft: Omit<MetadataDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onUploadThumbnail: (file: File, prompt?: string) => Promise<void>;
  onSetThumbnailApproval: (approved: boolean, prompt?: string) => Promise<void>;
  onSaveSchedule: (
    sched: Omit<PublishingScheduleDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onUploadToYouTube: (params: {
    mode: 'now' | 'schedule';
    privacyStatus: 'private' | 'unlisted' | 'public';
    scheduledAtUtc?: string;
    retry?: boolean;
    metadataOverride?: { title: string; description: string; tags: string[] };
  }) => Promise<void>;
  onRefreshVideoStatus: (uploadId: string, youtubeVideoId: string) => Promise<void>;
  onConnectYouTube: () => Promise<void>;
}

export function ApprovalModal({
  open,
  onOpenChange,
  workspace,
  defaultTimezone,
  targetChannelHandle,
  ytStatus,
  mediaUrls,
  generatingMetadata,
  uploadingThumbnail,
  activeUploadJob,
  onGenerateMetadata,
  onSaveMetadata,
  onApproveForPublishing,
  onUploadThumbnail,
  onSetThumbnailApproval,
  onSaveSchedule,
  onUploadToYouTube,
  onRefreshVideoStatus,
  onConnectYouTube,
}: ApprovalModalProps) {
  const { story, finalVideo, metadata, thumbnail, schedule, uploads } = workspace;

  const [tab, setTab] = useState<'metadata' | 'thumbnail' | 'publish'>('metadata');
  const [editingMeta, setEditingMeta] = useState(true);
  const [metaDraft, setMetaDraft] = useState({
    seoTitle: '',
    description: '',
    storySummary: '',
    lessonOrTakeaway: '',
    scriptureReference: '',
    callToAction: '',
    tagsText: '',
    keywordsText: '',
    longTailText: '',
    hashtagsText: '',
    thumbnailPrompt: '',
    thumbnailTextIdea: '',
    searchIntent: '',
    promiseAlignment: '',
    approved: false,
  });

  const [mode, setMode] = useState<'now' | 'schedule'>(schedule?.mode || 'now');
  const [privacyStatus, setPrivacyStatus] = useState<'private' | 'unlisted' | 'public'>(
    schedule?.privacyStatus || 'private',
  );
  const [timezone, setTimezone] = useState<string>(schedule?.timezone || defaultTimezone || 'UTC');
  const [schedDate, setSchedDate] = useState<string>(() => {
    const tmr = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return tmr.toISOString().slice(0, 10);
  });
  const [schedTime, setSchedTime] = useState<string>('18:00');
  const [scheduleConfirmed, setScheduleConfirmed] = useState<boolean>(schedule?.confirmed || false);
  const [skipThumbConfirmed, setSkipThumbConfirmed] = useState<boolean>(false);
  const [confirmUploadOpen, setConfirmUploadOpen] = useState<boolean>(false);
  const [launchingUpload, setLaunchingUpload] = useState<boolean>(false);
  const [approvingInline, setApprovingInline] = useState<boolean>(false);
  const [autosaveLabel, setAutosaveLabel] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [copiedThumbPrompt, setCopiedThumbPrompt] = useState(false);

  const autosaveRef = useRef<number | null>(null);
  const skipAutosaveRef = useRef(true);

  useEffect(() => {
    skipAutosaveRef.current = true;
    if (metadata) {
      setMetaDraft({
        seoTitle: metadata.seoTitle,
        description: metadata.description,
        storySummary: metadata.storySummary,
        lessonOrTakeaway: metadata.lessonOrTakeaway,
        scriptureReference: metadata.scriptureReference || '',
        callToAction: metadata.callToAction,
        tagsText: metadata.tags.join(', '),
        keywordsText: metadata.keywords.join(', '),
        longTailText: metadata.longTailKeywords.join(', '),
        hashtagsText: metadata.hashtags.join(' '),
        thumbnailPrompt: metadata.thumbnailPrompt,
        thumbnailTextIdea: metadata.thumbnailTextIdea || '',
        searchIntent: metadata.searchIntent,
        promiseAlignment: metadata.promiseAlignment,
        approved: metadata.approved,
      });
    } else {
      setMetaDraft({
        seoTitle: story.title,
        description: '',
        storySummary: story.idea,
        lessonOrTakeaway: '',
        scriptureReference: '',
        callToAction: `Subscribe to ${targetChannelHandle} for more Triple Circuit stories!`,
        tagsText: 'Triple Circuit, Three Engineers, Tamil comedy, cartoon comedy, animated short',
        keywordsText: 'Triple Circuit comedy, Three Engineers, animated short',
        longTailText: '',
        hashtagsText: '#TripleCircuit #CartoonComedy #Animation',
        thumbnailPrompt: `Refer the Uploaded image, don't change the character face  appearences. 16:9 bold clean 2D cartoon YouTube thumbnail featuring John (J), Ram, and Siva reacting to "${story.title}". Bright uncluttered background, crisp silhouettes, no watermark.`,
        thumbnailTextIdea: '',
        searchIntent: '',
        promiseAlignment: '',
        approved: false,
      });
    }
    setAutosaveLabel('idle');
  }, [story.id, metadata?.seoTitle, metadata?.approved, open]);

  const toMetadataPayload = (approvedOverride?: boolean) => ({
    seoTitle: metaDraft.seoTitle.trim().slice(0, 100),
    description: metaDraft.description.trim().slice(0, 5000),
    storySummary: metaDraft.storySummary.trim().slice(0, 1500),
    lessonOrTakeaway: metaDraft.lessonOrTakeaway.trim().slice(0, 1000),
    scriptureReference: metaDraft.scriptureReference.trim().slice(0, 300),
    callToAction: metaDraft.callToAction.trim().slice(0, 600),
    tags: metaDraft.tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30),
    keywords: metaDraft.keywordsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20),
    longTailKeywords: metaDraft.longTailText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 15),
    hashtags: metaDraft.hashtagsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (s.startsWith('#') ? s : `#${s}`))
      .slice(0, 12),
    thumbnailPrompt: metaDraft.thumbnailPrompt.trim().slice(0, 3000),
    thumbnailTextIdea: metaDraft.thumbnailTextIdea.trim().slice(0, 120),
    searchIntent: metaDraft.searchIntent.trim().slice(0, 800),
    promiseAlignment: metaDraft.promiseAlignment.trim().slice(0, 800),
    approved: approvedOverride !== undefined ? approvedOverride : metaDraft.approved,
  });

  // Debounced autosave when editing inside modal
  useEffect(() => {
    if (!open || !editingMeta || !metadata) return;
    if (skipAutosaveRef.current) {
      skipAutosaveRef.current = false;
      return;
    }
    setAutosaveLabel('saving');
    if (autosaveRef.current) window.clearTimeout(autosaveRef.current);
    autosaveRef.current = window.setTimeout(() => {
      void onSaveMetadata(toMetadataPayload(), true).then(() => setAutosaveLabel('saved'));
    }, 1800);
    return () => {
      if (autosaveRef.current) window.clearTimeout(autosaveRef.current);
    };
  }, [metaDraft, open, editingMeta]);

  const checklist = useMemo(
    () => buildMetadataChecklist(toMetadataPayload(), story.category),
    [metaDraft, story.category],
  );
  const checklistPassed = checklist.filter((c) => c.pass).length;

  const finalMedia = finalVideo?.filename ? mediaUrls[`renders/${finalVideo.filename}`] : undefined;
  const thumbMedia = thumbnail?.filename ? mediaUrls[`thumbnails/${thumbnail.filename}`] : undefined;

  const scheduledUtcIso = useMemo(
    () => (mode === 'schedule' ? localDateTimeToUtcIso(schedDate, schedTime, timezone) : null),
    [mode, schedDate, schedTime, timezone],
  );
  const isScheduleInFuture = useMemo(() => {
    if (mode !== 'schedule') return true;
    if (!scheduledUtcIso) return false;
    return Date.parse(scheduledUtcIso) > Date.now() + 60_000;
  }, [mode, scheduledUtcIso]);

  const isThumbReady = thumbnail ? thumbnail.approved : skipThumbConfirmed;
  const isYtConnected = ytStatus?.status === 'connected' && Boolean(ytStatus.channel);
  const latestUpload = uploads[0] || null;

  const buildMetadataOverride = () => {
    const payload = toMetadataPayload();
    return {
      title: payload.seoTitle,
      description: payload.description,
      tags: payload.tags,
    };
  };

  const uploadBlockers: Array<{
    key: string;
    label: string;
    actionLabel?: string;
    onAction?: () => void;
    disabled?: boolean;
  }> = [];

  if (!finalVideo) {
    uploadBlockers.push({
      key: 'no-video',
      label: 'Render the final video in the Video Editor first.',
    });
  } else if (finalMedia && !finalMedia.exists) {
    uploadBlockers.push({
      key: 'missing-video-file',
      label: 'Rendered video file is missing on the server. Re-render in the Video Editor.',
    });
  } else if (!finalMedia) {
    uploadBlockers.push({
      key: 'checking-video',
      label: 'Checking rendered video file availability on the server...',
    });
  }

  if (!metaDraft.seoTitle.trim()) {
    uploadBlockers.push({
      key: 'missing-title',
      label: 'SEO video title is empty.',
      actionLabel: 'Edit Metadata',
      onAction: () => setTab('metadata'),
    });
  } else if (!finalVideo?.approved || !metadata?.approved) {
    const missingPart =
      !finalVideo?.approved && !metadata?.approved
        ? 'Final video & SEO metadata are not approved yet.'
        : !finalVideo?.approved
          ? 'Final rendered video is not approved yet.'
          : 'SEO metadata is not approved yet.';
    uploadBlockers.push({
      key: 'approval-gate',
      label: missingPart,
      actionLabel: approvingInline ? 'Approving...' : 'Approve Now',
      disabled: approvingInline,
      onAction: () => {
        if (approvingInline) return;
        setApprovingInline(true);
        void onApproveForPublishing(toMetadataPayload(true))
          .catch((err) => {
            toast.error(err instanceof Error ? err.message : 'Failed to approve video & metadata.');
          })
          .finally(() => setApprovingInline(false));
      },
    });
  }

  if (thumbnail && !thumbnail.approved) {
    uploadBlockers.push({
      key: 'thumb-approve',
      label: 'Uploaded thumbnail needs approval before publishing.',
      actionLabel: 'Review Thumbnail',
      onAction: () => setTab('thumbnail'),
    });
  } else if (!thumbnail && !skipThumbConfirmed) {
    uploadBlockers.push({
      key: 'thumb-missing',
      label: 'No custom thumbnail uploaded yet.',
      actionLabel: 'Continue Without Thumbnail',
      onAction: () => setSkipThumbConfirmed(true),
    });
  }

  if (!isYtConnected) {
    uploadBlockers.push({
      key: 'yt-disconnected',
      label: 'YouTube channel is not connected.',
      actionLabel: 'Connect YouTube',
      onAction: () => {
        void onConnectYouTube();
      },
    });
  }

  if (mode === 'schedule' && !isScheduleInFuture) {
    uploadBlockers.push({
      key: 'sched-past',
      label: 'Scheduled publish time must be at least 1 minute in the future.',
    });
  } else if (mode === 'schedule' && isScheduleInFuture && !scheduleConfirmed) {
    uploadBlockers.push({
      key: 'sched-unconfirmed',
      label: 'Confirm the scheduled publish date & time above.',
      actionLabel: 'Confirm Time',
      onAction: () => setScheduleConfirmed(true),
    });
  }

  const canLaunchUpload =
    uploadBlockers.length === 0 &&
    !launchingUpload &&
    activeUploadJob?.status !== 'uploading';

  const thumbChecks = thumbnail
    ? [
        { label: 'Valid image format (PNG / JPG / WebP)', pass: true },
        {
          label: `File size under YouTube 2 MB limit (${formatBytes(thumbnail.sizeBytes)})`,
          pass: thumbnail.sizeBytes <= 2 * 1024 * 1024,
        },
        {
          label:
            thumbnail.width && thumbnail.height
              ? `16:9 ratio check (${thumbnail.width}×${thumbnail.height})`
              : 'Preview framed cleanly at 16:9',
          pass:
            !thumbnail.width ||
            !thumbnail.height ||
            Math.abs(thumbnail.width / thumbnail.height - 16 / 9) < 0.15,
        },
        { label: 'Preserves original Triple Circuit character faces', pass: thumbnail.approved },
      ]
    : [];

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[1200px] w-[calc(100vw-2rem)] h-[90vh] p-0 overflow-hidden flex flex-col gap-0">
          {/* Top Modal Bar */}
          <div className="flex items-center justify-between gap-4 border-b border-border px-6 py-4 pr-14 shrink-0 bg-white">
            <div className="min-w-0">
              <DialogHeader className="pr-0">
                <DialogTitle className="truncate">
                  Final Video Approval &amp; YouTube Publishing — {story.title}
                </DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-x-2">
                  <span>Target: {targetChannelHandle}</span>
                  <span aria-hidden="true">·</span>
                  <span>{story.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{story.language}</span>
                  {autosaveLabel === 'saving' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Autosaving...</span>
                    </>
                  )}
                  {autosaveLabel === 'saved' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-700">Autosaved</span>
                    </>
                  )}
                </DialogDescription>
              </DialogHeader>
            </div>
            <div className="hidden md:flex items-center gap-3 shrink-0">
              <StatusText
                label={finalVideo?.approved && metadata?.approved ? 'Approved for Upload' : 'Pending Approval'}
                tone={finalVideo?.approved && metadata?.approved ? 'green' : 'amber'}
              />
            </div>
          </div>

          {/* 2-Column Split Body */}
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
            {/* LEFT: Final Video Preview & Gate Checklist */}
            <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-border bg-[#FAFAFC] p-6 overflow-y-auto space-y-5">
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-foreground">Final rendered MP4 preview</p>
                <div className="aspect-video w-full overflow-hidden rounded-lg border border-border bg-black">
                  {finalMedia?.url && finalMedia.exists ? (
                    <video
                      key={finalMedia.url}
                      src={finalMedia.url}
                      controls
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center text-xs text-slate-400 p-4 text-center">
                      Rendered file unavailable on disk. Re-render in Video Editor first.
                    </div>
                  )}
                </div>
                {finalVideo && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground font-mono tabular-nums">
                    <span>Duration: {finalVideo.durationSec.toFixed(1)}s</span>
                    <span>
                      {finalVideo.width}×{finalVideo.height} · {Math.round(finalVideo.fps)} FPS
                    </span>
                    <span>{formatBytes(finalVideo.sizeBytes)}</span>
                  </div>
                )}
              </div>

              {/* Packaging Title + Thumbnail Preview */}
              <div className="border-t border-border pt-4 space-y-2.5">
                <p className="text-xs font-medium text-foreground">YouTube card preview</p>
                <div className="rounded-lg border border-border bg-white overflow-hidden">
                  <div className="aspect-video bg-muted flex items-center justify-center relative">
                    {thumbMedia?.url && thumbMedia.exists ? (
                      <img
                        src={thumbMedia.url}
                        alt="Video thumbnail preview"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">No thumbnail uploaded yet</span>
                    )}
                    {finalVideo && (
                      <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] text-white tabular-nums">
                        0:{String(Math.round(finalVideo.durationSec)).padStart(2, '0')}
                      </span>
                    )}
                  </div>
                  <div className="p-3">
                    <p className="text-sm font-semibold text-foreground line-clamp-2 leading-snug">
                      {metaDraft.seoTitle || story.title}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground font-mono">
                      {targetChannelHandle}
                    </p>
                  </div>
                </div>
              </div>

              {/* Pre-Publish Approval Gates */}
              <div className="border-t border-border pt-4 space-y-2 text-xs">
                <p className="font-medium text-foreground">Publishing gates</p>
                {[
                  {
                    label: 'Final MP4 rendered & available',
                    ok: Boolean(finalMedia?.exists),
                  },
                  {
                    label: 'Video & SEO metadata approved',
                    ok: Boolean(finalVideo?.approved && metadata?.approved),
                  },
                  {
                    label: 'Thumbnail approved (or explicitly skipped)',
                    ok: isThumbReady,
                  },
                  {
                    label: `YouTube channel connected (${ytStatus?.channel?.handle || 'required'})`,
                    ok: isYtConnected,
                  },
                  {
                    label:
                      mode === 'schedule'
                        ? 'Future schedule time confirmed'
                        : `Privacy selected (${privacyStatus})`,
                    ok: mode === 'now' || (isScheduleInFuture && scheduleConfirmed),
                  },
                ].map((g) => (
                  <div key={g.label} className="flex items-center gap-2">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 shrink-0 ${
                        g.ok ? 'text-emerald-700' : 'text-slate-300'
                      }`}
                    />
                    <span className={g.ok ? 'text-foreground' : 'text-muted-foreground'}>
                      {g.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* RIGHT: Editable Metadata, Thumbnail, Schedule & Upload */}
            <div className="lg:col-span-7 p-6 overflow-y-auto bg-white">
              <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
                <TabsList className="w-full justify-start">
                  <TabsTrigger value="metadata">1. SEO Metadata</TabsTrigger>
                  <TabsTrigger value="thumbnail">2. Thumbnail</TabsTrigger>
                  <TabsTrigger value="publish">3. Schedule &amp; Upload</TabsTrigger>
                </TabsList>

                {/* TAB 1: SEO METADATA */}
                <TabsContent value="metadata" className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Checklist:{' '}
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {checklistPassed}/{checklist.length} passed
                      </span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void onGenerateMetadata()}
                        disabled={generatingMetadata}
                      >
                        <Wand2 className={`h-3.5 w-3.5 ${generatingMetadata ? 'animate-spin' : ''}`} />
                        {generatingMetadata
                          ? 'Generating...'
                          : metadata
                            ? 'Regenerate Metadata'
                            : 'Generate Metadata'}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setEditingMeta((v) => !v)}
                      >
                        {editingMeta ? 'Preview Mode' : 'Edit Metadata'}
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label>SEO Title</Label>
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                          {metaDraft.seoTitle.length}/100
                        </span>
                      </div>
                      <Input
                        maxLength={100}
                        readOnly={!editingMeta}
                        value={metaDraft.seoTitle}
                        onChange={(e) => setMetaDraft({ ...metaDraft, seoTitle: e.target.value })}
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label>Description</Label>
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                          {metaDraft.description.length}/5000
                        </span>
                      </div>
                      <Textarea
                        rows={5}
                        maxLength={5000}
                        readOnly={!editingMeta}
                        value={metaDraft.description}
                        onChange={(e) => setMetaDraft({ ...metaDraft, description: e.target.value })}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1">
                        <Label>Story summary</Label>
                        <Textarea
                          rows={2}
                          readOnly={!editingMeta}
                          value={metaDraft.storySummary}
                          onChange={(e) =>
                            setMetaDraft({ ...metaDraft, storySummary: e.target.value })
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>
                          {story.category === 'Bible Stories'
                            ? 'Bible lesson / takeaway'
                            : 'Lesson or takeaway'}
                        </Label>
                        <Textarea
                          rows={2}
                          readOnly={!editingMeta}
                          value={metaDraft.lessonOrTakeaway}
                          onChange={(e) =>
                            setMetaDraft({ ...metaDraft, lessonOrTakeaway: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    {story.category === 'Bible Stories' && (
                      <div className="space-y-1">
                        <Label>Scripture reference</Label>
                        <Input
                          readOnly={!editingMeta}
                          placeholder="e.g., Proverbs 17:22"
                          value={metaDraft.scriptureReference}
                          onChange={(e) =>
                            setMetaDraft({ ...metaDraft, scriptureReference: e.target.value })
                          }
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <Label>Call to action</Label>
                      <Input
                        readOnly={!editingMeta}
                        value={metaDraft.callToAction}
                        onChange={(e) => setMetaDraft({ ...metaDraft, callToAction: e.target.value })}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1">
                        <Label>Tags (comma-separated)</Label>
                        <Textarea
                          rows={2}
                          readOnly={!editingMeta}
                          value={metaDraft.tagsText}
                          onChange={(e) => setMetaDraft({ ...metaDraft, tagsText: e.target.value })}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>Core keywords (comma-separated)</Label>
                        <Textarea
                          rows={2}
                          readOnly={!editingMeta}
                          value={metaDraft.keywordsText}
                          onChange={(e) =>
                            setMetaDraft({ ...metaDraft, keywordsText: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1">
                        <Label>Long-tail keywords</Label>
                        <Input
                          readOnly={!editingMeta}
                          value={metaDraft.longTailText}
                          onChange={(e) =>
                            setMetaDraft({ ...metaDraft, longTailText: e.target.value })
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label>Hashtags</Label>
                        <Input
                          readOnly={!editingMeta}
                          value={metaDraft.hashtagsText}
                          onChange={(e) =>
                            setMetaDraft({ ...metaDraft, hashtagsText: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label>Thumbnail prompt</Label>
                      <Textarea
                        rows={2}
                        className="font-mono text-xs"
                        readOnly={!editingMeta}
                        value={metaDraft.thumbnailPrompt}
                        onChange={(e) =>
                          setMetaDraft({ ...metaDraft, thumbnailPrompt: e.target.value })
                        }
                      />
                    </div>

                    {/* Metadata Quality Checklist */}
                    <div className="rounded-lg bg-[#F7F7FA] p-4 space-y-2">
                      <p className="text-xs font-medium text-foreground">Metadata quality checklist</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                        {checklist.map((item) => (
                          <div key={item.label} className="flex items-center gap-1.5">
                            <CheckCircle2
                              className={`h-3.5 w-3.5 shrink-0 ${
                                item.pass ? 'text-emerald-700' : 'text-amber-600'
                              }`}
                            />
                            <span className={item.pass ? 'text-foreground' : 'text-muted-foreground'}>
                              {item.label}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                    <Button
                      variant="outline"
                      onClick={() => void onSaveMetadata(toMetadataPayload(false))}
                    >
                      Save Draft
                    </Button>
                    <Button
                      onClick={async () => {
                        await onApproveForPublishing(toMetadataPayload(true));
                        setTab('thumbnail');
                      }}
                    >
                      <ShieldCheck className="h-4 w-4" />
                      Approve for Publishing
                    </Button>
                  </div>
                </TabsContent>

                {/* TAB 2: THUMBNAIL CREATION & APPROVAL */}
                <TabsContent value="thumbnail" className="space-y-5">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Label>Thumbnail prompt (locked Triple Circuit character appearance)</Label>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(metaDraft.thumbnailPrompt);
                          setCopiedThumbPrompt(true);
                          toast.success('Thumbnail prompt copied.');
                          setTimeout(() => setCopiedThumbPrompt(false), 1600);
                        }}
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer"
                      >
                        {copiedThumbPrompt ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedThumbPrompt ? 'Copied' : 'Copy Prompt'}
                      </button>
                    </div>
                    <Textarea
                      rows={3}
                      className="font-mono text-xs"
                      value={metaDraft.thumbnailPrompt}
                      onChange={(e) =>
                        setMetaDraft({ ...metaDraft, thumbnailPrompt: e.target.value })
                      }
                    />
                    {metaDraft.thumbnailTextIdea && (
                      <p className="text-xs text-muted-foreground">
                        Suggested overlay text (2–4 words):{' '}
                        <span className="font-semibold text-foreground">
                          &ldquo;{metaDraft.thumbnailTextIdea}&rdquo;
                        </span>
                      </p>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      Direct AI image generation requires a paid image model integration; copy this
                      prompt with your saved character sheets and upload the 16:9 image below.
                    </p>
                  </div>

                  {/* 16:9 Preview & Manual Upload */}
                  {thumbnail && thumbMedia?.exists && thumbMedia.url ? (
                    <div className="space-y-3">
                      <div className="aspect-video w-full overflow-hidden rounded-lg border border-border bg-muted">
                        <img
                          src={thumbMedia.url}
                          alt="Uploaded 16:9 thumbnail"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>{thumbnail.originalName}</span>
                        <span className="font-mono tabular-nums text-foreground">
                          {thumbnail.width ? `${thumbnail.width}×${thumbnail.height} · ` : ''}
                          {formatBytes(thumbnail.sizeBytes)}
                        </span>
                      </div>

                      {thumbnail.sizeBytes > 2 * 1024 * 1024 && (
                        <p className="text-xs text-amber-700 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          YouTube rejects custom thumbnails larger than 2 MB. Compress and replace
                          before uploading.
                        </p>
                      )}

                      <div className="rounded-lg bg-[#F7F7FA] p-4 space-y-1.5 text-xs">
                        <p className="font-medium text-foreground mb-1">
                          Thumbnail quality checklist
                        </p>
                        {thumbChecks.map((c) => (
                          <div key={c.label} className="flex items-center gap-2">
                            <CheckCircle2
                              className={`h-3.5 w-3.5 shrink-0 ${
                                c.pass ? 'text-emerald-700' : 'text-amber-600'
                              }`}
                            />
                            <span>{c.label}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                        <label className="inline-flex items-center gap-2 text-sm font-medium text-foreground cursor-pointer">
                          <Checkbox
                            checked={thumbnail.approved}
                            onCheckedChange={(checked) =>
                              void onSetThumbnailApproval(Boolean(checked), metaDraft.thumbnailPrompt)
                            }
                          />
                          <span>Approve this thumbnail for publishing</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-2 text-xs font-medium text-foreground hover:bg-muted cursor-pointer">
                          <Upload className="h-3.5 w-3.5" />
                          {uploadingThumbnail ? 'Uploading...' : 'Replace Thumbnail'}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void onUploadThumbnail(f, metaDraft.thumbnailPrompt);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <label className="aspect-video w-full rounded-lg border border-dashed border-input bg-[#FAFAFC] hover:bg-accent/40 hover:border-primary/60 transition-colors flex flex-col items-center justify-center p-6 text-center cursor-pointer">
                        <ImageIcon className="h-7 w-7 text-primary mb-2" />
                        <p className="text-sm font-medium text-foreground">
                          {uploadingThumbnail ? 'Uploading thumbnail...' : 'Upload 16:9 Thumbnail'}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Recommended 1280 × 720 · PNG, JPG, or WebP · Max 2 MB for YouTube
                        </p>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                          className="hidden"
                          disabled={uploadingThumbnail}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void onUploadThumbnail(f, metaDraft.thumbnailPrompt);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                        <Checkbox
                          checked={skipThumbConfirmed}
                          onCheckedChange={(v) => setSkipThumbConfirmed(Boolean(v))}
                        />
                        <span>
                          Continue without a custom thumbnail (let YouTube auto-select a frame)
                        </span>
                      </label>
                    </div>
                  )}

                  <div className="flex justify-end border-t border-border pt-4">
                    <Button onClick={() => setTab('publish')}>
                      Continue to Schedule &amp; Upload
                    </Button>
                  </div>
                </TabsContent>

                {/* TAB 3: PUBLISHING SCHEDULE & UPLOAD TO YOUTUBE */}
                <TabsContent value="publish" className="space-y-5">
                  {/* Channel Verification Check */}
                  <div className="rounded-lg border border-border bg-[#FAFAFC] p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs space-y-0.5">
                      <p className="font-medium text-foreground">
                        Destination channel:{' '}
                        <span className="font-mono">
                          {ytStatus?.channel?.handle || targetChannelHandle}
                        </span>
                      </p>
                      {isYtConnected ? (
                        <p
                          className={
                            ytStatus?.channel?.isTargetVerified
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }
                        >
                          {ytStatus?.channel?.isTargetVerified
                            ? `Verified match with ${targetChannelHandle}`
                            : `Warning: Connected channel (${ytStatus?.channel?.handle}) differs from target ${targetChannelHandle}`}
                        </p>
                      ) : (
                        <p className="text-amber-700">
                          YouTube channel not connected. Connect your channel before uploading.
                        </p>
                      )}
                    </div>
                    {!isYtConnected && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void onConnectYouTube()}
                        disabled={ytStatus !== null && !ytStatus.oauthConfigured}
                      >
                        Connect YouTube Channel
                      </Button>
                    )}
                  </div>

                  {/* Publish Now vs Schedule */}
                  <div className="space-y-2">
                    <Label>Publishing option</Label>
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-1">
                      <button
                        type="button"
                        onClick={() => setMode('now')}
                        className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer ${
                          mode === 'now'
                            ? 'bg-white text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Publish Now
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('schedule');
                          setPrivacyStatus('private');
                        }}
                        className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer ${
                          mode === 'schedule'
                            ? 'bg-white text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Schedule for Later
                      </button>
                    </div>
                  </div>

                  {mode === 'now' ? (
                    <div className="space-y-1.5">
                      <Label>Privacy setting</Label>
                      <Select
                        value={privacyStatus}
                        onValueChange={(v) =>
                          setPrivacyStatus(v as 'private' | 'unlisted' | 'public')
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="private">Private (Safest default)</SelectItem>
                          <SelectItem value="unlisted">Unlisted (Shareable by link)</SelectItem>
                          <SelectItem value="public">Public (Immediately live)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <div className="space-y-4 rounded-lg border border-border p-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <Label>Scheduled date</Label>
                          <Input
                            type="date"
                            value={schedDate}
                            onChange={(e) => {
                              setSchedDate(e.target.value);
                              setScheduleConfirmed(false);
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Scheduled time</Label>
                          <Input
                            type="time"
                            value={schedTime}
                            onChange={(e) => {
                              setSchedTime(e.target.value);
                              setScheduleConfirmed(false);
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label>Timezone</Label>
                          <Select
                            value={timezone}
                            onValueChange={(v) => {
                              setTimezone(v);
                              setScheduleConfirmed(false);
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Array.from(new Set([defaultTimezone, ...COMMON_TIMEZONES].filter(Boolean))).map(
                                (tz) => (
                                  <SelectItem key={tz} value={tz}>
                                    {tz}
                                  </SelectItem>
                                ),
                              )}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div className="text-xs text-muted-foreground space-y-1">
                        <p>
                          Per YouTube Data API v3 rules, scheduled videos are uploaded as{' '}
                          <strong className="text-foreground">private</strong> with{' '}
                          <code className="font-mono text-foreground">publishAt</code> stored in UTC.
                        </p>
                        {scheduledUtcIso && (
                          <p className="font-mono text-foreground tabular-nums">
                            {formatTimestamp(scheduledUtcIso, timezone)} ({timezone}) · UTC:{' '}
                            {scheduledUtcIso}
                          </p>
                        )}
                        {!isScheduleInFuture && (
                          <p className="text-red-700 font-medium">
                            Scheduled time must be at least 1 minute in the future.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                          <Checkbox
                            checked={scheduleConfirmed}
                            disabled={!isScheduleInFuture}
                            onCheckedChange={(v) => setScheduleConfirmed(Boolean(v))}
                          />
                          <span>I confirm this scheduled publish time</span>
                        </label>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!isScheduleInFuture}
                          onClick={() =>
                            void onSaveSchedule({
                              mode: 'schedule',
                              scheduledAtUtc: scheduledUtcIso || '',
                              timezone,
                              privacyStatus: 'private',
                              confirmed: scheduleConfirmed,
                              status: scheduleConfirmed ? 'confirmed' : 'draft',
                            })
                          }
                        >
                          <CalendarClock className="h-3.5 w-3.5" />
                          Save Schedule
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Active Upload Progress */}
                  {activeUploadJob && (
                    <div className="rounded-lg border border-border bg-[#FAFAFC] p-4 space-y-2.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">{activeUploadJob.stage}</span>
                        <span className="font-mono tabular-nums font-semibold text-primary">
                          {activeUploadJob.progress}%
                        </span>
                      </div>
                      <Progress value={activeUploadJob.progress} />
                      {activeUploadJob.status === 'failed' && activeUploadJob.error && (
                        <div className="text-xs text-red-700 space-y-2 pt-1">
                          <p>{activeUploadJob.error}</p>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={launchingUpload}
                            onClick={() =>
                              void onUploadToYouTube({
                                mode,
                                privacyStatus: mode === 'schedule' ? 'private' : privacyStatus,
                                scheduledAtUtc: mode === 'schedule' ? scheduledUtcIso || undefined : undefined,
                                retry: true,
                                metadataOverride: buildMetadataOverride(),
                              })
                            }
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Retry Upload
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Last Failed Upload Error (when no active in-memory job is shown) */}
                  {!activeUploadJob &&
                    latestUpload?.uploadStatus === 'failed' &&
                    latestUpload.errorMessage && (
                      <div className="rounded-lg border border-red-200 bg-red-50/70 p-4 space-y-2 text-xs text-red-800">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>Previous upload attempt failed</span>
                        </div>
                        <p>{latestUpload.errorMessage}</p>
                        {canLaunchUpload && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void onUploadToYouTube({
                                mode,
                                privacyStatus: mode === 'schedule' ? 'private' : privacyStatus,
                                scheduledAtUtc: mode === 'schedule' ? scheduledUtcIso || undefined : undefined,
                                retry: true,
                                metadataOverride: buildMetadataOverride(),
                              })
                            }
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Retry Upload
                          </Button>
                        )}
                      </div>
                    )}

                  {/* Confirmed YouTube Upload Result */}
                  {latestUpload && latestUpload.youtubeVideoId && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <StatusText label="Confirmed on YouTube" tone="green" />
                        <button
                          type="button"
                          onClick={() =>
                            void onRefreshVideoStatus(latestUpload.id, latestUpload.youtubeVideoId!)
                          }
                          className="inline-flex items-center gap-1 text-emerald-900 hover:underline cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Refresh Status
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-emerald-950 font-mono">
                        <span>Video ID: {latestUpload.youtubeVideoId}</span>
                        <span>Upload: {latestUpload.uploadStatus}</span>
                        <span>Processing: {latestUpload.processingStatus}</span>
                        <span>Privacy: {latestUpload.privacyStatus}</span>
                        {latestUpload.scheduledPublishAtUtc && (
                          <span className="sm:col-span-2">
                            Scheduled:{' '}
                            {formatTimestamp(latestUpload.scheduledPublishAtUtc, timezone)} ({timezone})
                          </span>
                        )}
                      </div>
                      {activeUploadJob?.youtubeVideoId === latestUpload.youtubeVideoId &&
                        activeUploadJob.thumbnailWarning && (
                          <p className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900 font-sans">
                            {activeUploadJob.thumbnailWarning}
                          </p>
                        )}
                      {latestUpload.youtubeUrl && (
                        <a
                          href={latestUpload.youtubeUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 font-sans font-semibold text-emerald-900 underline pt-1"
                        >
                          Open on YouTube
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  )}

                  {/* Inline Upload Readiness Checklist */}
                  {uploadBlockers.length > 0 && activeUploadJob?.status !== 'uploading' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 space-y-2 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-950">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                        <span>Complete before uploading ({uploadBlockers.length})</span>
                      </div>
                      <ul className="space-y-1.5">
                        {uploadBlockers.map((blocker) => (
                          <li
                            key={blocker.key}
                            className="flex flex-wrap items-center justify-between gap-2 text-amber-900"
                          >
                            <span>{blocker.label}</span>
                            {blocker.actionLabel && blocker.onAction && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={blocker.disabled}
                                className="h-7 px-2.5 text-[11px] bg-white border-amber-300 text-amber-950 hover:bg-amber-100"
                                onClick={blocker.onAction}
                              >
                                {blocker.actionLabel}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="border-t border-border pt-4 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[11px] text-muted-foreground max-w-xs">
                      Duplicate submissions are blocked automatically. Upload success is reported
                      only after YouTube Data API v3 confirms the video ID.
                    </p>
                    <Button
                      size="lg"
                      disabled={!canLaunchUpload}
                      onClick={() => setConfirmUploadOpen(true)}
                    >
                      <Upload className="h-4 w-4" />
                      {activeUploadJob?.status === 'uploading'
                        ? `Uploading (${activeUploadJob.progress}%)...`
                        : launchingUpload
                          ? 'Starting upload...'
                          : 'UPLOAD TO YOUTUBE'}
                    </Button>
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Final Confirmation Before Mutating YouTube API */}
      <Dialog open={confirmUploadOpen} onOpenChange={setConfirmUploadOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm YouTube Upload</DialogTitle>
            <DialogDescription>
              Review the exact upload target and visibility before sending your video to YouTube
              Data API v3.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs text-muted-foreground border-y border-border py-3">
            <p>
              <span className="font-medium text-foreground">Channel:</span>{' '}
              <span className="font-mono">
                {ytStatus?.channel?.title} ({ytStatus?.channel?.handle})
              </span>
            </p>
            <p>
              <span className="font-medium text-foreground">Title:</span> {metaDraft.seoTitle}
            </p>
            <p>
              <span className="font-medium text-foreground">Mode:</span>{' '}
              {mode === 'schedule'
                ? `Scheduled (${formatTimestamp(scheduledUtcIso, timezone)} · ${timezone}, uploaded private)`
                : `Immediate (${privacyStatus})`}
            </p>
            <p>
              <span className="font-medium text-foreground">Thumbnail:</span>{' '}
              {thumbnail?.approved ? thumbnail.originalName : 'None (auto-generated by YouTube)'}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmUploadOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={launchingUpload}
              onClick={async () => {
                if (launchingUpload) return;
                setLaunchingUpload(true);
                setConfirmUploadOpen(false);
                try {
                  await onSaveSchedule({
                    mode,
                    scheduledAtUtc: mode === 'schedule' ? scheduledUtcIso || '' : '',
                    timezone,
                    privacyStatus: mode === 'schedule' ? 'private' : privacyStatus,
                    confirmed: true,
                    status: 'confirmed',
                  }).catch(() => {});
                  await onUploadToYouTube({
                    mode,
                    privacyStatus: mode === 'schedule' ? 'private' : privacyStatus,
                    scheduledAtUtc: mode === 'schedule' ? scheduledUtcIso || undefined : undefined,
                    metadataOverride: buildMetadataOverride(),
                  });
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Failed to launch YouTube upload.');
                } finally {
                  setLaunchingUpload(false);
                }
              }}
            >
              {launchingUpload ? 'Starting...' : 'Confirm & Upload'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
