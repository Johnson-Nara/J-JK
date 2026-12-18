import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderOpen,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StatusText } from '@/components/StatusText';
import { formatBytes, formatTimestamp } from '@/lib/utils';
import {
  STATUS_META,
  STORY_CATEGORIES,
  type FinalVideoDoc,
  type MetadataDoc,
  type StoryDoc,
  type StoryStatus,
  type YouTubeUploadDoc,
} from '@/types/studio';

interface HistoryViewProps {
  stories: StoryDoc[];
  uploads: YouTubeUploadDoc[];
  metadataByStory: Record<string, MetadataDoc>;
  finalVideosByStory: Record<string, FinalVideoDoc>;
  mediaUrls: Record<string, { url: string; exists: boolean }>;
  defaultTimezone: string;
  onRefreshHistory: () => Promise<void>;
  onReopenDraft: (storyId: string) => void;
  onOpenApprovalForStory: (storyId: string) => Promise<void>;
  onRefreshYouTubeStatus: (uploadId: string, youtubeVideoId: string) => Promise<void>;
  onDeleteDraft: (storyId: string) => Promise<void>;
}

export function HistoryView({
  stories,
  uploads,
  metadataByStory,
  finalVideosByStory,
  mediaUrls,
  defaultTimezone,
  onRefreshHistory,
  onReopenDraft,
  onOpenApprovalForStory,
  onRefreshYouTubeStatus,
  onDeleteDraft,
}: HistoryViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [languageFilter, setLanguageFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [previewStory, setPreviewStory] = useState<StoryDoc | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StoryDoc | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [checkingUploadId, setCheckingUploadId] = useState<string | null>(null);

  const uploadsByStory = useMemo(() => {
    const map: Record<string, YouTubeUploadDoc[]> = {};
    for (const u of uploads) {
      if (!map[u.storyId]) map[u.storyId] = [];
      map[u.storyId].push(u);
    }
    return map;
  }, [uploads]);

  const filteredStories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stories.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && s.category !== categoryFilter) return false;
      if (languageFilter !== 'all' && s.language !== languageFilter) return false;
      if (!q) return true;
      const meta = metadataByStory[s.id];
      return (
        s.title.toLowerCase().includes(q) ||
        s.idea.toLowerCase().includes(q) ||
        (meta?.seoTitle || '').toLowerCase().includes(q)
      );
    });
  }, [stories, statusFilter, categoryFilter, languageFilter, search, metadataByStory]);

  const previewFinal = previewStory ? finalVideosByStory[previewStory.id] : null;
  const previewMedia = previewFinal ? mediaUrls[`renders/${previewFinal.filename}`] : undefined;

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefreshHistory();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCheckStatus(uploadId: string, videoId: string) {
    setCheckingUploadId(uploadId);
    try {
      await onRefreshYouTubeStatus(uploadId, videoId);
    } finally {
      setCheckingUploadId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteDraft(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            History
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Track every story draft, rendered MP4, scheduled release, YouTube upload attempt, and
            saved SEO metadata.
          </p>
        </div>
        <Button variant="outline" onClick={() => void handleRefresh()} disabled={refreshing}>
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh History
        </Button>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5 relative">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, idea, or SEO title..."
                className="pl-9"
              />
            </div>
            <div className="md:col-span-3">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {(Object.keys(STATUS_META) as StoryStatus[]).map((st) => (
                    <SelectItem key={st} value={st}>
                      {STATUS_META[st].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-2">
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {STORY_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-2">
              <Select value={languageFilter} onValueChange={setLanguageFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All languages" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All languages</SelectItem>
                  <SelectItem value="English">English</SelectItem>
                  <SelectItem value="Tamil">Tamil</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Story history list */}
      {filteredStories.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            {stories.length === 0
              ? 'No stories created yet. Start your first Triple Circuit story from the Studio page.'
              : 'No stories match the current filters.'}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filteredStories.map((story) => {
            const finalVid = finalVideosByStory[story.id];
            const signedFinal = finalVid ? mediaUrls[`renders/${finalVid.filename}`] : undefined;
            const meta = metadataByStory[story.id];
            const storyUploads = uploadsByStory[story.id] || [];
            const latestUpload = storyUploads[0];
            const expanded = expandedId === story.id;
            const statusInfo = STATUS_META[story.status];

            return (
              <Card key={story.id}>
                <CardContent className="p-5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <h3 className="font-display text-base font-semibold text-foreground truncate">
                          {story.title}
                        </h3>
                        <StatusText label={statusInfo.label} tone={statusInfo.tone} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>{story.language}</span>
                        <span>{story.category}</span>
                        <span className="font-mono tabular-nums">
                          Target {story.targetDurationSec}s
                        </span>
                        <span className="font-mono tabular-nums">
                          Scenes {story.uploadedSceneCount}/{story.sceneCount}
                        </span>
                        <span>Created {formatTimestamp(story.createdAt, defaultTimezone)}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-0.5">
                        {story.scheduledAtUtc && (
                          <span className="text-violet-700 font-medium">
                            Scheduled: {formatTimestamp(story.scheduledAtUtc, defaultTimezone)}
                          </span>
                        )}
                        {(latestUpload?.youtubeUrl || story.latestYoutubeUrl) && (
                          <a
                            href={latestUpload?.youtubeUrl || story.latestYoutubeUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                          >
                            Open on YouTube
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {latestUpload && (
                          <span className="font-mono text-muted-foreground">
                            YT: {latestUpload.uploadStatus} · processing:{' '}
                            {latestUpload.processingStatus}
                          </span>
                        )}
                        {latestUpload?.errorMessage && (
                          <span className="text-red-700">{latestUpload.errorMessage}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {finalVid && signedFinal?.exists && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setPreviewStory(story)}
                        >
                          <Play className="h-3.5 w-3.5" />
                          Preview
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onReopenDraft(story.id)}
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        Reopen
                      </Button>
                      {finalVid &&
                        (story.status === 'video_rendered' ||
                          story.status === 'video_approved' ||
                          story.status === 'upload_failed') && (
                          <Button
                            size="sm"
                            variant={story.status === 'upload_failed' ? 'default' : 'secondary'}
                            onClick={() => void onOpenApprovalForStory(story.id)}
                          >
                            {story.status === 'upload_failed' ? (
                              <>
                                <RotateCcw className="h-3.5 w-3.5" />
                                Retry Upload
                              </>
                            ) : (
                              <>
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Approve / Upload
                              </>
                            )}
                          </Button>
                        )}
                      {latestUpload?.youtubeVideoId && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={checkingUploadId === latestUpload.id}
                          onClick={() =>
                            void handleCheckStatus(latestUpload.id, latestUpload.youtubeVideoId!)
                          }
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              checkingUploadId === latestUpload.id ? 'animate-spin' : ''
                            }`}
                          />
                          YT Status
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setExpandedId(expanded ? null : story.id)}
                        aria-label="Toggle metadata details"
                      >
                        {expanded ? (
                          <ChevronUp className="h-4 w-4" />
                        ) : (
                          <ChevronDown className="h-4 w-4" />
                        )}
                      </Button>
                      {story.status !== 'published' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-700 hover:text-red-800 hover:bg-red-50"
                          onClick={() => setDeleteTarget(story)}
                          aria-label="Delete draft"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-4 pt-4 border-t border-border grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
                      <div className="space-y-2">
                        <p className="font-semibold text-foreground">Story Brief &amp; Output</p>
                        <p className="text-muted-foreground leading-relaxed">{story.idea}</p>
                        <p className="font-mono text-muted-foreground">
                          Voices: J ({story.voiceJ}) · Meera/Female ({story.voiceJK})
                        </p>
                        {finalVid ? (
                          <p className="font-mono text-foreground">
                            Render: {finalVid.width}×{finalVid.height} · {finalVid.fps} fps ·{' '}
                            {finalVid.durationSec.toFixed(1)}s · {formatBytes(finalVid.sizeBytes)}
                            {signedFinal && !signedFinal.exists && (
                              <span className="text-amber-700 ml-2">
                                (local file unavailable on current server disk)
                              </span>
                            )}
                          </p>
                        ) : (
                          <p className="text-muted-foreground">No final MP4 rendered yet.</p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <p className="font-semibold text-foreground">YouTube SEO Metadata</p>
                        {meta ? (
                          <>
                            <p className="text-foreground font-medium">{meta.seoTitle}</p>
                            <p className="text-muted-foreground whitespace-pre-line line-clamp-4">
                              {meta.description}
                            </p>
                            {meta.scriptureReference && (
                              <p className="text-violet-700">
                                Scripture: {meta.scriptureReference}
                              </p>
                            )}
                            {meta.tags.length > 0 && (
                              <p className="text-muted-foreground">
                                <span className="font-medium text-foreground">Tags:</span>{' '}
                                {meta.tags.join(', ')}
                              </p>
                            )}
                            {meta.hashtags.length > 0 && (
                              <p className="font-mono text-primary">
                                {meta.hashtags.join(' ')}
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-muted-foreground">
                            No metadata generated yet for this story.
                          </p>
                        )}
                      </div>

                      {storyUploads.length > 0 && (
                        <div className="lg:col-span-2 pt-3 border-t border-border/70">
                          <p className="font-semibold text-foreground mb-2">
                            Upload Log ({storyUploads.length})
                          </p>
                          <div className="space-y-1.5">
                            {storyUploads.map((up) => (
                              <div
                                key={up.id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-[#FAFAFC] px-3 py-2"
                              >
                                <div className="flex flex-wrap items-center gap-3 font-mono">
                                  <span className="text-foreground">{up.uploadStatus}</span>
                                  <span className="text-muted-foreground">
                                    proc: {up.processingStatus}
                                  </span>
                                  <span className="text-muted-foreground">
                                    {up.privacyStatus}
                                  </span>
                                  {up.youtubeVideoId && (
                                    <span className="text-foreground">id: {up.youtubeVideoId}</span>
                                  )}
                                  {up.thumbnailUploaded && (
                                    <span className="text-emerald-700">thumb ok</span>
                                  )}
                                </div>
                                <span className="text-muted-foreground">
                                  {formatTimestamp(up.createdAt, defaultTimezone)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Video preview modal */}
      <Dialog open={Boolean(previewStory)} onOpenChange={(o) => !o && setPreviewStory(null)}>
        <DialogContent className="max-w-3xl p-6">
          <DialogHeader>
            <DialogTitle>{previewStory?.title}</DialogTitle>
            <DialogDescription>
              {previewFinal
                ? `${previewFinal.width}×${previewFinal.height} · ${previewFinal.fps} fps · ${previewFinal.durationSec.toFixed(1)}s · ${formatBytes(previewFinal.sizeBytes)}`
                : 'Rendered video preview'}
            </DialogDescription>
          </DialogHeader>
          {previewMedia?.url ? (
            <video
              key={previewMedia.url}
              src={previewMedia.url}
              controls
              playsInline
              preload="metadata"
              className="w-full aspect-video rounded-lg bg-black object-contain"
            />
          ) : (
            <p className="text-sm text-muted-foreground py-8 text-center">
              Preview file is no longer present in local development storage. Re-render from scene
              clips in the Video Editor.
            </p>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation modal */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="max-w-md p-6">
          <DialogHeader>
            <DialogTitle>Delete story draft?</DialogTitle>
            <DialogDescription>
              This removes <span className="font-medium text-foreground">{deleteTarget?.title}</span>{' '}
              from your studio history. Published stories are locked and cannot be deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete Draft'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
