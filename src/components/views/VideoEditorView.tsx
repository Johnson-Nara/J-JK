import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  Download,
  Film,
  Mic,
  Music,
  RefreshCw,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress, Slider, Switch } from '@/components/ui/controls';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StatusText } from '@/components/StatusText';
import { apiSynthesizeVoiceTrack, apiUploadAudio } from '@/lib/api';
import { planSceneDeduplication } from '@/lib/sceneDedup';
import { formatBytes, formatSeconds } from '@/lib/utils';
import type { StoryWorkspaceBundle } from '@/types/studio';

function snapFpsPreset(raw?: number): 24 | 30 | 60 {
  if (!raw || !Number.isFinite(raw)) return 30;
  if (raw <= 26) return 24;
  if (raw >= 45) return 60;
  return 30;
}

interface AudioTrackState {
  filename: string;
  name: string;
  duration: number;
  url?: string;
}

interface VideoEditorViewProps {
  workspace: StoryWorkspaceBundle | null;
  mediaUrls: Record<string, { url: string; exists: boolean }>;
  rendering: boolean;
  renderProgress: number;
  renderStage: string;
  renderError: string | null;
  uploadingSceneId?: string | null;
  uploadProgress?: number;
  deduplicatingScenes?: boolean;
  onDeduplicateScenes?: () => Promise<void>;
  onUploadSceneVideo?: (sceneId: string, file: File) => Promise<void>;
  onBatchUploadSceneVideos?: (files: FileList) => Promise<void>;
  onApproveAllSceneVideos?: () => Promise<void>;
  onUpdateClipControls: (
    sceneId: string,
    updates: { trimStartSec?: number; trimEndSec?: number; volume?: number },
  ) => Promise<void>;
  onStartRender: (opts: {
    resolutionPreset: '1920x1080' | '1280x720' | '1080x1920';
    fps: number;
    transition: 'none' | 'fade' | 'dissolve' | 'wipeleft';
    transitionDurationSec: number;
    bgmFilename?: string;
    bgmOriginalName?: string;
    bgmVolume: number;
    sfxFilename?: string;
    sfxOriginalName?: string;
    sfxVolume: number;
    narrationFilename?: string;
    narrationVolume: number;
    normalizeAudio: boolean;
    allowPartial?: boolean;
  }) => Promise<void>;
  onOpenApprovalModal: () => void;
  onGoToScenes: () => void;
  onGoToStudio: () => void;
}

export function VideoEditorView({
  workspace,
  mediaUrls,
  rendering,
  renderProgress,
  renderStage,
  renderError,
  uploadingSceneId = null,
  uploadProgress = 0,
  deduplicatingScenes = false,
  onDeduplicateScenes,
  onUploadSceneVideo,
  onBatchUploadSceneVideos,
  onApproveAllSceneVideos,
  onUpdateClipControls,
  onStartRender,
  onOpenApprovalModal,
  onGoToScenes,
  onGoToStudio,
}: VideoEditorViewProps) {
  const [resolutionPreset, setResolutionPreset] = useState<'1920x1080' | '1280x720' | '1080x1920'>(
    workspace?.finalVideo?.resolutionPreset || '1920x1080',
  );
  const [fps, setFps] = useState<24 | 30 | 60>(() => snapFpsPreset(workspace?.finalVideo?.fps));
  const [transition, setTransition] = useState<'none' | 'fade' | 'dissolve' | 'wipeleft'>(
    workspace?.finalVideo?.transition || 'fade',
  );
  const [transitionDurationSec, setTransitionDurationSec] = useState<number>(0.35);
  const [normalizeAudio, setNormalizeAudio] = useState<boolean>(
    workspace?.finalVideo?.normalizeAudio ?? true,
  );

  const [bgmTrack, setBgmTrack] = useState<AudioTrackState | null>(
    workspace?.finalVideo?.bgmFilename
      ? {
          filename: workspace.finalVideo.bgmFilename,
          name: workspace.finalVideo.bgmOriginalName || workspace.finalVideo.bgmFilename,
          duration: 0,
          url: mediaUrls[`audio/${workspace.finalVideo.bgmFilename}`]?.url,
        }
      : null,
  );
  const [bgmVolume, setBgmVolume] = useState<number>(workspace?.finalVideo?.bgmVolume ?? 0.2);

  const [sfxTrack, setSfxTrack] = useState<AudioTrackState | null>(
    workspace?.finalVideo?.sfxFilename
      ? {
          filename: workspace.finalVideo.sfxFilename,
          name: workspace.finalVideo.sfxOriginalName || workspace.finalVideo.sfxFilename,
          duration: 0,
          url: mediaUrls[`audio/${workspace.finalVideo.sfxFilename}`]?.url,
        }
      : null,
  );
  const [sfxVolume, setSfxVolume] = useState<number>(workspace?.finalVideo?.sfxVolume ?? 0.65);

  const [narrationTrack, setNarrationTrack] = useState<AudioTrackState | null>(null);
  const [narrationVolume, setNarrationVolume] = useState<number>(1.0);
  const [uploadingAudioType, setUploadingAudioType] = useState<'bgm' | 'sfx' | 'narration' | null>(null);
  const [generatingNarration, setGeneratingNarration] = useState(false);
  const [approvingAll, setApprovingAll] = useState(false);
  const [videoReloadNonce, setVideoReloadNonce] = useState(0);
  const [videoLoadError, setVideoLoadError] = useState(false);

  const activeStoryId = workspace?.story.id ?? '';
  const finalMediaUrl = workspace?.finalVideo?.filename
    ? mediaUrls[`renders/${workspace.finalVideo.filename}`]?.url
    : undefined;

  useEffect(() => {
    setVideoLoadError(false);
  }, [finalMediaUrl, activeStoryId]);

  // Sync editor specifications and audio references when switching stories
  useEffect(() => {
    const fv = workspace?.finalVideo;
    setResolutionPreset(fv?.resolutionPreset || '1920x1080');
    setFps(snapFpsPreset(fv?.fps));
    setTransition(fv?.transition || 'fade');
    setNormalizeAudio(fv?.normalizeAudio ?? true);
    setBgmVolume(fv?.bgmVolume ?? 0.2);
    setSfxVolume(fv?.sfxVolume ?? 0.65);
    setBgmTrack(
      fv?.bgmFilename
        ? {
            filename: fv.bgmFilename,
            name: fv.bgmOriginalName || fv.bgmFilename,
            duration: 0,
            url: mediaUrls[`audio/${fv.bgmFilename}`]?.url,
          }
        : null,
    );
    setSfxTrack(
      fv?.sfxFilename
        ? {
            filename: fv.sfxFilename,
            name: fv.sfxOriginalName || fv.sfxFilename,
            duration: 0,
            url: mediaUrls[`audio/${fv.sfxFilename}`]?.url,
          }
        : null,
    );
    setNarrationTrack(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStoryId]);

  if (!workspace) {
    return (
      <Card className="p-12 text-center">
        <p className="font-display text-base font-semibold text-foreground">No active story selected</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Select a story from Studio after uploading scene videos to assemble your final MP4.
        </p>
        <Button className="mt-5" onClick={onGoToStudio}>
          Go to Studio
        </Button>
      </Card>
    );
  }

  const { story, scenes, sceneVideos, finalVideo } = workspace;

  const liveUploadedScenes = scenes.filter((sc) => {
    const vid = sceneVideos[sc.id];
    if (!vid?.filename) return false;
    const entry = mediaUrls[`scenes/${vid.filename}`];
    return entry ? entry.exists : true;
  });

  const expiredOnDiskScenes = scenes.filter((sc) => {
    const vid = sceneVideos[sc.id];
    if (!vid?.filename) return false;
    const entry = mediaUrls[`scenes/${vid.filename}`];
    return Boolean(entry && !entry.exists);
  });

  const neverUploadedScenes = scenes.filter((sc) => !sceneVideos[sc.id]);
  const missingScenes = scenes.filter((sc) => !liveUploadedScenes.some((ls) => ls.id === sc.id));
  const unapprovedLiveScenes = liveUploadedScenes.filter((sc) => !sceneVideos[sc.id]?.approved);

  // Unlock rendering whenever at least one uploaded scene clip exists on the server.
  // Users can still approve individual clips or review & click final APPROVE after rendering.
  const canRender = liveUploadedScenes.length > 0;
  const isPartialRender = canRender && missingScenes.length > 0;
  const isUploadingAny = Boolean(uploadingSceneId);

  const bgmMedia = bgmTrack ? mediaUrls[`audio/${bgmTrack.filename}`] : undefined;
  const bgmExpired = Boolean(bgmTrack && bgmMedia && !bgmMedia.exists);
  const bgmPlayUrl = bgmTrack ? (bgmMedia?.exists ? bgmMedia.url : bgmTrack.url) : undefined;

  const sfxMedia = sfxTrack ? mediaUrls[`audio/${sfxTrack.filename}`] : undefined;
  const sfxExpired = Boolean(sfxTrack && sfxMedia && !sfxMedia.exists);
  const sfxPlayUrl = sfxTrack ? (sfxMedia?.exists ? sfxMedia.url : sfxTrack.url) : undefined;

  // Calculate trimmed output duration estimate for the live clips that will actually be merged
  const rawClipSum = liveUploadedScenes.reduce((sum, sc) => {
    const vid = sceneVideos[sc.id];
    if (!vid) return sum;
    const end = vid.trimEndSec > vid.trimStartSec ? vid.trimEndSec : vid.durationSec;
    return sum + Math.max(0.25, end - vid.trimStartSec);
  }, 0);
  const overlapLoss =
    transition !== 'none' && liveUploadedScenes.length > 1
      ? Math.max(0, (liveUploadedScenes.length - 1) * transitionDurationSec)
      : 0;
  const estimatedOutputDuration = Math.max(0, Math.round((rawClipSum - overlapLoss) * 10) / 10);
  const maxAllowedDuration = Math.max(story.targetDurationSec + 15, story.targetDurationSec <= 40 ? 42 : 360);
  const durationExceedsLimit = estimatedOutputDuration > maxAllowedDuration;
  const durationDelta = Math.abs(estimatedOutputDuration - story.targetDurationSec);

  const finalMedia = finalVideo?.filename
    ? mediaUrls[`renders/${finalVideo.filename}`]
    : undefined;
  const hasLiveFinalVideo = Boolean(finalVideo?.filename && finalMedia?.exists && finalMedia?.url);

  const handleAudioUpload = async (kind: 'bgm' | 'sfx' | 'narration', file: File) => {
    setUploadingAudioType(kind);
    try {
      const uploaded = await apiUploadAudio(file);
      const item = {
        filename: uploaded.filename,
        name: uploaded.originalName,
        duration: uploaded.durationSec,
        url: uploaded.url,
      };
      if (kind === 'bgm') setBgmTrack(item);
      else if (kind === 'sfx') setSfxTrack(item);
      else setNarrationTrack(item);
      toast.success(`${kind.toUpperCase()} audio uploaded (${uploaded.durationSec.toFixed(1)}s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Audio upload failed.');
    } finally {
      setUploadingAudioType(null);
    }
  };

  const handleSynthesizeNarration = async () => {
    const lines = scenes
      .map((s) => s.dialogue.trim())
      .filter(Boolean)
      .join(' ');
    if (!lines) {
      toast.error('No scene dialogue found to synthesize narration.');
      return;
    }
    const baseVoice = story.voiceJ.split(' ')[0].trim();
    setGeneratingNarration(true);
    try {
      const track = await apiSynthesizeVoiceTrack({
        text: lines,
        voiceName: baseVoice,
        style: `Clear ${story.language} cartoon voiceover with ${story.comedyStyle} pacing`,
      });
      setNarrationTrack({
        filename: track.filename,
        name: `TTS Narration (${baseVoice}).wav`,
        duration: track.durationSec,
        url: track.url,
      });
      toast.success(`Generated narration audio track (${track.durationSec.toFixed(1)}s).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Narration synthesis failed.');
    } finally {
      setGeneratingNarration(false);
    }
  };

  const handleApproveAllClick = async () => {
    if (!onApproveAllSceneVideos) return;
    setApprovingAll(true);
    try {
      await onApproveAllSceneVideos();
    } finally {
      setApprovingAll(false);
    }
  };

  const handleRenderClick = async () => {
    if (!canRender) {
      toast.error(
        expiredOnDiskScenes.length > 0
          ? 'Your uploaded scene videos cleared after a server restart. Please re-upload your clips first.'
          : 'Upload at least one scene video before rendering.',
      );
      return;
    }
    await onStartRender({
      resolutionPreset,
      fps,
      transition,
      transitionDurationSec,
      bgmFilename: bgmExpired ? undefined : bgmTrack?.filename,
      bgmOriginalName: bgmExpired ? undefined : bgmTrack?.name,
      bgmVolume,
      sfxFilename: sfxExpired ? undefined : sfxTrack?.filename,
      sfxOriginalName: sfxExpired ? undefined : sfxTrack?.name,
      sfxVolume,
      narrationFilename: narrationTrack?.filename,
      narrationVolume,
      normalizeAudio,
      allowPartial: isPartialRender,
    });
  };

  const formatSceneNumbers = (list: typeof scenes) => {
    if (list.length <= 12) return list.map((s) => `#${s.sceneNumber}`).join(', ');
    const shown = list
      .slice(0, 10)
      .map((s) => `#${s.sceneNumber}`)
      .join(', ');
    return `${shown} (+${list.length - 10} more)`;
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            FFmpeg Video Editor
          </h1>
          <p className="mt-1 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-foreground">{story.title}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {liveUploadedScenes.length}/{scenes.length} clips ready
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Target {story.targetDurationSec}s</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">H.264 / AAC MP4</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onBatchUploadSceneVideos && scenes.length > 0 && (
            <label className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-medium text-foreground hover:bg-muted/60 transition-colors cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-primary" />
              {isUploadingAny ? `Uploading (${uploadProgress}%)...` : 'Batch Upload Clips'}
              <input
                type="file"
                accept="video/*,.mp4,.mov,.webm,.mkv"
                multiple
                disabled={isUploadingAny || rendering}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    void onBatchUploadSceneVideos(e.target.files);
                  }
                  e.target.value = '';
                }}
              />
            </label>
          )}
          <Button variant="outline" size="sm" onClick={onGoToScenes}>
            Back to Scenes
          </Button>
          {hasLiveFinalVideo && (
            <Button size="default" onClick={onOpenApprovalModal}>
              <CheckCircle2 className="h-4 w-4" />
              APPROVE
            </Button>
          )}
        </div>
      </div>

      {/* Scene Availability Banner */}
      {scenes.length === 0 ? (
        <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-amber-50/60 border-amber-200">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-semibold text-amber-950 text-sm">No scenes available yet</p>
              <p className="text-amber-900">
                Approve your script and generate scene prompts first, then upload your Google Flow video clips.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={onGoToScenes} className="shrink-0">
            Go to Script &amp; Scenes
          </Button>
        </Card>
      ) : missingScenes.length > 0 ? (
        <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-amber-50/60 border-amber-200">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-semibold text-amber-950 text-sm">
                {liveUploadedScenes.length === 0
                  ? expiredOnDiskScenes.length > 0
                    ? 'Previously uploaded scene files expired after a server restart'
                    : 'Upload scene videos to create your final MP4'
                  : `${liveUploadedScenes.length} of ${scenes.length} scene clips ready — you can render now or upload the rest`}
              </p>
              {expiredOnDiskScenes.length > 0 && (
                <p className="text-amber-900">
                  Needs re-upload ({expiredOnDiskScenes.length}): {formatSceneNumbers(expiredOnDiskScenes)}.
                  Local preview storage clears when the server goes idle.
                </p>
              )}
              {neverUploadedScenes.length > 0 && (
                <p className="text-amber-900">
                  Not uploaded yet ({neverUploadedScenes.length}): {formatSceneNumbers(neverUploadedScenes)}.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onBatchUploadSceneVideos && (
              <label className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                {expiredOnDiskScenes.length > 0 ? 'Re-upload Clips' : 'Upload Clips'}
                <input
                  type="file"
                  accept="video/*,.mp4,.mov,.webm,.mkv"
                  multiple
                  disabled={isUploadingAny || rendering}
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void onBatchUploadSceneVideos(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            )}
            <Button variant="outline" size="sm" onClick={onGoToScenes}>
              Open Scenes
            </Button>
          </div>
        </Card>
      ) : unapprovedLiveScenes.length > 0 ? (
        <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F6F5FF] border-[#DDD8FE]">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="h-4.5 w-4.5 text-primary shrink-0 mt-0.5" />
            <p className="text-xs text-foreground">
              All <span className="font-mono font-semibold">{scenes.length}</span> scene videos are uploaded
              and ready to merge ({unapprovedLiveScenes.length} not yet ticked approved — you can render
              right away or mark all approved in one click).
            </p>
          </div>
          {onApproveAllSceneVideos && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleApproveAllClick()}
              disabled={approvingAll || rendering}
              className="shrink-0"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {approvingAll ? 'Approving...' : 'Approve All Clips'}
            </Button>
          )}
        </Card>
      ) : null}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Final Preview & Render Action */}
        <div className="xl:col-span-7 space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle>Final Video Preview</CardTitle>
                <CardDescription>
                  Merged in exact scene order with normalized resolution, frame rate, and audio.
                </CardDescription>
              </div>
              {finalVideo && (
                <StatusText
                  label={
                    finalVideo.approved
                      ? 'Approved'
                      : finalVideo.status === 'ready'
                        ? 'Ready for Approval'
                        : finalVideo.status === 'failed'
                          ? 'Render Failed'
                          : 'Rendering'
                  }
                  tone={
                    finalVideo.approved
                      ? 'green'
                      : finalVideo.status === 'ready'
                        ? 'violet'
                        : finalVideo.status === 'failed'
                          ? 'red'
                          : 'amber'
                  }
                />
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-border bg-[#0F1117] flex items-center justify-center">
                {hasLiveFinalVideo && finalMedia?.url ? (
                  <>
                    <video
                      key={`${finalMedia.url}_${videoReloadNonce}`}
                      src={finalMedia.url}
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={() => setVideoLoadError(false)}
                      onError={() => setVideoLoadError(true)}
                      className="h-full w-full object-contain"
                    />
                    {videoLoadError && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0F1117]/90 px-6 text-center">
                        <p className="text-sm font-medium text-white">
                          Video stream paused or interrupted
                        </p>
                        <p className="text-xs text-slate-300 max-w-sm">
                          Click Reload Preview to reconnect streaming, or use Download MP4 below.
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setVideoLoadError(false);
                            setVideoReloadNonce((n) => n + 1);
                          }}
                          className="bg-white text-foreground hover:bg-slate-100"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Reload Preview
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-center px-6 text-slate-300 space-y-2">
                    <Film className="h-8 w-8 mx-auto text-slate-400" />
                    <p className="text-sm font-medium text-white">
                      {finalVideo?.filename
                        ? 'Previous local render expired — click below to re-render'
                        : 'No merged video rendered yet'}
                    </p>
                    <p className="text-xs text-slate-400">
                      Configure resolution, transitions, and audio tracks on the right, then click
                      CREATE VIDEO FROM UPLOADED SCENE VIDEOS.
                    </p>
                  </div>
                )}
              </div>

              {/* Rendering Progress */}
              {rendering && (
                <div className="space-y-2 rounded-lg border border-border bg-[#FAFAFC] p-4">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-foreground flex items-center gap-2 min-w-0 truncate">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                      <span className="truncate">{renderStage || 'Rendering with FFmpeg...'}</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-primary shrink-0">
                      {renderProgress}%
                    </span>
                  </div>
                  <Progress value={renderProgress} />
                </div>
              )}

              {/* Render Error Details */}
              {(renderError || (finalVideo?.status === 'failed' && finalVideo.errorMessage)) && (
                <div
                  className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-900 space-y-1"
                  role="alert"
                >
                  <p className="font-semibold">Video Render Notice</p>
                  <pre className="font-mono text-[11px] whitespace-pre-wrap break-words">
                    {renderError || finalVideo?.errorMessage}
                  </pre>
                </div>
              )}

              {/* Output Specs + Primary Buttons */}
              {finalVideo && hasLiveFinalVideo && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground border-t border-border pt-3">
                  <span className="font-mono tabular-nums text-foreground">
                    {finalVideo.durationSec.toFixed(1)}s · {finalVideo.width}×{finalVideo.height} ·{' '}
                    {Math.round(finalVideo.fps)} FPS · {formatBytes(finalVideo.sizeBytes)}
                  </span>
                  <a
                    href={`${finalMedia!.url}&download=1`}
                    download={`${story.title.replace(/[^a-zA-Z0-9_-]+/g, '_')}.mp4`}
                    className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download MP4
                  </a>
                </div>
              )}

              {/* Target Duration Validation Readout */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F7F7FA] px-4 py-3 text-xs">
                <span className="text-muted-foreground">
                  Estimated merged duration:{' '}
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      durationExceedsLimit ? 'text-red-700' : 'text-foreground'
                    }`}
                  >
                    {estimatedOutputDuration.toFixed(1)}s
                  </span>{' '}
                  <span className="font-mono tabular-nums">
                    (target {formatSeconds(story.targetDurationSec)})
                  </span>
                </span>
                {durationExceedsLimit ? (
                  <span className="text-red-700 font-medium">
                    Exceeds target ({formatSeconds(story.targetDurationSec)}) — trim clips below
                  </span>
                ) : isPartialRender ? (
                  <span className="text-amber-700 font-medium">
                    Merging {liveUploadedScenes.length} of {scenes.length} clips
                  </span>
                ) : durationDelta > (story.targetDurationSec > 60 ? 20 : 6) && estimatedOutputDuration > 0 ? (
                  <span className="text-amber-700 font-medium">
                    Differs from target by {durationDelta.toFixed(1)}s
                  </span>
                ) : estimatedOutputDuration > 0 ? (
                  <span className="text-emerald-700 font-medium">Duration within target</span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  size="lg"
                  onClick={() => void handleRenderClick()}
                  disabled={!canRender || rendering || isUploadingAny}
                  className="flex-1 min-w-[260px]"
                >
                  <Film className="h-4 w-4" />
                  {rendering
                    ? `Rendering (${renderProgress}%)...`
                    : isPartialRender
                      ? `CREATE VIDEO FROM ${liveUploadedScenes.length}/${scenes.length} UPLOADED SCENES`
                      : 'CREATE VIDEO FROM UPLOADED SCENE VIDEOS'}
                </Button>
                {hasLiveFinalVideo && (
                  <Button
                    variant="solid"
                    size="lg"
                    onClick={onOpenApprovalModal}
                    disabled={rendering}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    APPROVE
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Ordered Scene Timeline: Per-Scene Trim, Volume & Quick Re-upload */}
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle>Scene Timeline — Trimming &amp; Clip Volume</CardTitle>
                <CardDescription>
                  Scenes are merged in exact numeric order. Adjust start/end trim points, clip audio
                  gain, or upload missing clips right here before rendering.
                </CardDescription>
              </div>
              {(() => {
                const dupCount = planSceneDeduplication(scenes, sceneVideos, mediaUrls).duplicateCount;
                if (dupCount === 0 || !onDeduplicateScenes) return null;
                return (
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 shrink-0"
                    onClick={() => void onDeduplicateScenes()}
                    disabled={deduplicatingScenes || rendering}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {deduplicatingScenes
                      ? 'Removing...'
                      : `Remove ${dupCount} Duplicate${dupCount === 1 ? '' : 's'}`}
                  </Button>
                );
              })()}
            </CardHeader>
            <CardContent className="p-0">
              {scenes.length === 0 ? (
                <p className="px-6 py-8 text-xs text-muted-foreground text-center border-t border-border">
                  No scenes created yet.
                </p>
              ) : (
                <div className="divide-y divide-border border-t border-border">
                  {scenes.map((sc) => {
                    const vid = sceneVideos[sc.id];
                    const mediaEntry = vid ? mediaUrls[`scenes/${vid.filename}`] : undefined;
                    const isExpired = Boolean(vid && mediaEntry && !mediaEntry.exists);
                    const isUploadingThis = uploadingSceneId === sc.id;
                    return (
                      <div key={sc.id} className="px-6 py-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                              #{sc.sceneNumber}
                            </span>
                            <span className="text-sm font-medium text-foreground truncate">
                              {sc.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {vid && !isExpired ? (
                              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                                {vid.width}×{vid.height} · {vid.durationSec.toFixed(1)}s source
                                {!vid.hasAudio ? ' · silent' : ''}
                              </span>
                            ) : isExpired ? (
                              <StatusText label="Re-upload Needed" tone="amber" />
                            ) : (
                              <StatusText label="Missing Video" tone="amber" />
                            )}
                            {onUploadSceneVideo && (
                              <label className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer">
                                <Upload className="h-3 w-3" />
                                {isUploadingThis
                                  ? `${uploadProgress}%`
                                  : isExpired
                                    ? 'Re-upload'
                                    : vid
                                      ? 'Replace'
                                      : 'Upload'}
                                <input
                                  type="file"
                                  accept="video/*,.mp4,.mov,.webm,.mkv"
                                  disabled={isUploadingAny || rendering}
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0];
                                    if (f) void onUploadSceneVideo(sc.id, f);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                            )}
                          </div>
                        </div>

                        {isUploadingThis && <Progress value={uploadProgress} />}

                        {vid && !isExpired && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">
                                Trim start (sec)
                              </Label>
                              <Input
                                key={`${vid.filename}_s_${vid.trimStartSec}`}
                                type="number"
                                step={0.1}
                                min={0}
                                max={Math.max(0, vid.durationSec - 0.3)}
                                defaultValue={vid.trimStartSec}
                                className="h-9 font-mono text-xs tabular-nums"
                                onBlur={(e) => {
                                  const val = Math.max(
                                    0,
                                    Math.min(vid.durationSec - 0.25, Number(e.target.value) || 0),
                                  );
                                  if (val !== vid.trimStartSec) {
                                    void onUpdateClipControls(sc.id, { trimStartSec: val });
                                  }
                                }}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">
                                Trim end (sec)
                              </Label>
                              <Input
                                key={`${vid.filename}_e_${vid.trimEndSec || vid.durationSec}`}
                                type="number"
                                step={0.1}
                                min={0.3}
                                max={vid.durationSec}
                                defaultValue={vid.trimEndSec || vid.durationSec}
                                className="h-9 font-mono text-xs tabular-nums"
                                onBlur={(e) => {
                                  const raw = Number(e.target.value) || vid.durationSec;
                                  const val = Math.min(
                                    vid.durationSec,
                                    Math.max(vid.trimStartSec + 0.25, raw),
                                  );
                                  if (val !== vid.trimEndSec) {
                                    void onUpdateClipControls(sc.id, { trimEndSec: val });
                                  }
                                }}
                              />
                            </div>
                            <div className="space-y-2 pb-1">
                              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                <span className="inline-flex items-center gap-1">
                                  <Volume2 className="h-3 w-3" />
                                  Clip volume
                                </span>
                                <span className="font-mono tabular-nums text-foreground">
                                  {Math.round(vid.volume * 100)}%
                                </span>
                              </div>
                              <Slider
                                min={0}
                                max={200}
                                step={5}
                                value={[Math.round(vid.volume * 100)]}
                                onValueCommit={(vals) => {
                                  const v = (vals[0] ?? 100) / 100;
                                  void onUpdateClipControls(sc.id, { volume: v });
                                }}
                                disabled={!vid.hasAudio}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right: Export Config & Audio Tracks */}
        <div className="xl:col-span-5 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Output Specifications</CardTitle>
              <CardDescription>
                Default: MP4 · H.264 video · AAC 192 kbps audio · 16:9 landscape.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>Output resolution</Label>
                <Select
                  value={resolutionPreset}
                  onValueChange={(v) =>
                    setResolutionPreset(v as '1920x1080' | '1280x720' | '1080x1920')
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1920x1080">1920 × 1080 (16:9 Full HD · Default)</SelectItem>
                    <SelectItem value="1280x720">1280 × 720 (16:9 HD · Faster)</SelectItem>
                    <SelectItem value="1080x1920">1080 × 1920 (9:16 Vertical Shorts)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Frame rate</Label>
                  <Select
                    value={String(fps)}
                    onValueChange={(v) => setFps(snapFpsPreset(Number(v)))}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="24">24 FPS (Cinematic)</SelectItem>
                      <SelectItem value="30">30 FPS (Default)</SelectItem>
                      <SelectItem value="60">60 FPS (Smooth)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Scene transition</Label>
                  <Select
                    value={transition}
                    onValueChange={(v) =>
                      setTransition(v as 'none' | 'fade' | 'dissolve' | 'wipeleft')
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Hard Cut (None)</SelectItem>
                      <SelectItem value="fade">Cross Fade</SelectItem>
                      <SelectItem value="dissolve">Dissolve</SelectItem>
                      <SelectItem value="wipeleft">Wipe Left</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {transition !== 'none' && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <Label>Transition duration</Label>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {transitionDurationSec.toFixed(2)}s
                    </span>
                  </div>
                  <Slider
                    min={20}
                    max={60}
                    step={5}
                    value={[Math.round(transitionDurationSec * 100)]}
                    onValueChange={(v) => setTransitionDurationSec((v[0] ?? 35) / 100)}
                  />
                </div>
              )}

              <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
                <div>
                  <p className="text-xs font-medium text-foreground">Normalize audio levels</p>
                  <p className="text-[11px] text-muted-foreground">
                    EBU R128 loudness target (−14 LUFS) for YouTube playback
                  </p>
                </div>
                <Switch checked={normalizeAudio} onCheckedChange={setNormalizeAudio} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Audio Mixing Tracks</CardTitle>
              <CardDescription>
                Optional narration, background music, and sound effects mixed via FFmpeg.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Background Music */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Music className="h-3.5 w-3.5 text-primary" />
                    Background music
                  </span>
                  {bgmTrack ? (
                    <button
                      type="button"
                      onClick={() => setBgmTrack(null)}
                      className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  ) : (
                    <label className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer">
                      <Upload className="h-3 w-3" />
                      {uploadingAudioType === 'bgm' ? 'Uploading...' : 'Upload audio'}
                      <input
                        type="file"
                        accept="audio/*,.mp3,.wav,.m4a,.ogg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleAudioUpload('bgm', f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
                {bgmTrack ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground truncate">{bgmTrack.name}</p>
                    {bgmExpired ? (
                      <p className="text-[11px] text-amber-700">
                        Previous audio file expired after a server restart — remove and re-upload to include it.
                      </p>
                    ) : (
                      bgmPlayUrl && (
                        <audio src={bgmPlayUrl} controls preload="metadata" className="h-8 w-full" />
                      )
                    )}
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Music level (auto-looped to video length)</span>
                      <span className="font-mono tabular-nums text-foreground">
                        {Math.round(bgmVolume * 100)}%
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={100}
                      step={5}
                      value={[Math.round(bgmVolume * 100)]}
                      onValueChange={(v) => setBgmVolume((v[0] ?? 20) / 100)}
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    No music added (MP3, WAV, M4A, OGG up to 50 MB).
                  </p>
                )}
              </div>

              {/* Sound Effects */}
              <div className="space-y-2.5 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Volume2 className="h-3.5 w-3.5 text-primary" />
                    Sound effects track
                  </span>
                  {sfxTrack ? (
                    <button
                      type="button"
                      onClick={() => setSfxTrack(null)}
                      className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  ) : (
                    <label className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer">
                      <Upload className="h-3 w-3" />
                      {uploadingAudioType === 'sfx' ? 'Uploading...' : 'Upload SFX'}
                      <input
                        type="file"
                        accept="audio/*,.mp3,.wav,.m4a,.ogg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleAudioUpload('sfx', f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
                {sfxTrack ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground truncate">{sfxTrack.name}</p>
                    {sfxExpired ? (
                      <p className="text-[11px] text-amber-700">
                        Previous SFX file expired after a server restart — remove and re-upload to include it.
                      </p>
                    ) : (
                      sfxPlayUrl && (
                        <audio src={sfxPlayUrl} controls preload="metadata" className="h-8 w-full" />
                      )
                    )}
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>SFX level</span>
                      <span className="font-mono tabular-nums text-foreground">
                        {Math.round(sfxVolume * 100)}%
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={150}
                      step={5}
                      value={[Math.round(sfxVolume * 100)]}
                      onValueChange={(v) => setSfxVolume((v[0] ?? 65) / 100)}
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Optional cartoon stingers or combined SFX stem.
                  </p>
                )}
              </div>

              {/* Narration / Voiceover Sync */}
              <div className="space-y-2.5 border-t border-border pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Mic className="h-3.5 w-3.5 text-primary" />
                    Narration / dialogue stem
                  </span>
                  {narrationTrack ? (
                    <button
                      type="button"
                      onClick={() => setNarrationTrack(null)}
                      className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      Remove
                    </button>
                  ) : (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleSynthesizeNarration()}
                        disabled={generatingNarration || scenes.length === 0}
                        className="text-xs font-medium text-primary hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {generatingNarration ? 'Synthesizing...' : 'Generate TTS'}
                      </button>
                      <label className="text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer">
                        {uploadingAudioType === 'narration' ? 'Uploading...' : 'Upload'}
                        <input
                          type="file"
                          accept="audio/*,.mp3,.wav,.m4a,.ogg"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleAudioUpload('narration', f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
                {narrationTrack ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground truncate">
                      {narrationTrack.name} ({narrationTrack.duration.toFixed(1)}s)
                    </p>
                    {narrationTrack.url && (
                      <audio
                        src={narrationTrack.url}
                        controls
                        preload="metadata"
                        className="h-8 w-full"
                      />
                    )}
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Voiceover level</span>
                      <span className="font-mono tabular-nums text-foreground">
                        {Math.round(narrationVolume * 100)}%
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={180}
                      step={5}
                      value={[Math.round(narrationVolume * 100)]}
                      onValueChange={(v) => setNarrationVolume((v[0] ?? 100) / 100)}
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Use if uploaded clips are silent or need an extra synced dialogue track.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
