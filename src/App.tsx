import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  CalendarClock,
  FileText,
  Film,
  History,
  Laugh,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Smartphone,
  Tags,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { StudioLoginGate } from '@/components/GoogleSignInButton';
import { StatusText } from '@/components/StatusText';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StudioView } from '@/components/views/StudioView';
import { ScriptScenesView } from '@/components/views/ScriptScenesView';
import { VideoEditorView } from '@/components/views/VideoEditorView';
import { MetadataView } from '@/components/views/MetadataView';
import { ScheduleView } from '@/components/views/ScheduleView';
import { HistoryView } from '@/components/views/HistoryView';
import { SettingsView } from '@/components/views/SettingsView';
import { YouTubeShortsView } from '@/components/views/YouTubeShortsView';
import { CharacterLibraryView } from '@/components/views/CharacterLibraryView';
import { ComedyStoryEngineView } from '@/components/views/ComedyStoryEngineView';
import { MemeGeneratorView, type MemeToShortSeed } from '@/components/views/MemeGeneratorView';
import { ApprovalModal } from '@/components/views/ApprovalModal';
import { auth, signInWithGoogleAccount, signOutGoogleAccount } from '@/lib/firebase';
import {
  addSingleScene,
  approveFinalVideoDoc,
  approveSceneVideosBatch,
  createStory,
  createYouTubeUploadRecord,
  deleteSceneDoc,
  deleteScenesBatch,
  deleteSceneVideoDoc,
  deleteStoryDraft,
  ensureUserProfile,
  listUserFinalVideos,
  listUserMetadata,
  listUserSchedules,
  listUserStories,
  listUserUploads,
  loadOrSeedOriginalCharacters,
  loadStoryWorkspace,
  persistSceneOrder,
  replaceStoryScenes,
  saveFinalVideo,
  saveMetadata,
  savePublishingSchedule,
  saveSceneVideo,
  saveScript,
  saveThumbnail,
  saveYouTubeChannelRecord,
  updateCharacterVoice,
  updateSceneFields,
  updateSceneStatus,
  updateSceneVideoControls,
  updateStoryProgress,
  updateThumbnailApproval,
  updateUserProfile,
  updateYouTubeUploadRecord,
} from '@/lib/firestore';
import {
  apiCheckYouTubeVideoStatus,
  apiDisconnectYouTube,
  apiGenerateMetadata,
  apiGenerateScenes,
  apiGenerateScript,
  apiGetRenderJob,
  apiGetYouTubeAuthUrl,
  apiGetYouTubeStatus,
  apiGetYouTubeUploadJob,
  apiPolishScript,
  apiStartRender,
  apiStartYouTubeUpload,
  apiUploadSceneVideo,
  apiUploadThumbnail,
  deleteMediaFile,
  fetchServerHealth,
  signMediaUrls,
  type YouTubeUploadJobDTO,
} from '@/lib/api';
import { sanitizeClientFlowPrompt } from '@/lib/flowClipRules';
import { planSceneDeduplication } from '@/lib/sceneDedup';
import {
  DEFAULT_TARGET_HANDLE,
  MANDATORY_PROMPT_HEADER,
  MAX_EPISODE_CLIPS,
  MAX_FLOW_CLIP_SECONDS,
  type AIProvider,
  type CharacterDoc,
  type FinalVideoDoc,
  type MetadataDoc,
  type NavSection,
  type ProviderStatusMap,
  type PublishingScheduleDoc,
  type SceneDoc,
  type SceneVideoDoc,
  type ScriptDoc,
  type StoryCategory,
  type StoryDoc,
  type StoryLanguage,
  type StoryWorkspaceBundle,
  type UserProfileDoc,
  type YouTubeStatusResponse,
  type YouTubeUploadDoc,
} from '@/types/studio';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'studio', label: 'Studio', icon: LayoutDashboard },
  { id: 'comedy-engine', label: 'Comedy Engine', icon: Wand2 },
  { id: 'characters', label: 'Character Library', icon: Users },
  { id: 'shorts', label: 'YouTube Shorts', icon: Smartphone },
  { id: 'memes', label: 'Funny Memes', icon: Laugh },
  { id: 'script-scenes', label: 'Script & Scenes', icon: FileText },
  { id: 'video-editor', label: 'Video Editor', icon: Film },
  { id: 'metadata', label: 'YouTube Metadata', icon: Tags },
  { id: 'schedule', label: 'Publishing Schedule', icon: CalendarClock },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message) as { error?: string };
    if (parsed.error) return parsed.error;
  } catch {
    // Plain error message
  }
  return err.message || fallback;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [nav, setNav] = useState<NavSection>('studio');
  const [pendingShortSeed, setPendingShortSeed] = useState<MemeToShortSeed | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [characters, setCharacters] = useState<CharacterDoc[]>([]);
  const [stories, setStories] = useState<StoryDoc[]>([]);
  const [activeStoryId, setActiveStoryId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<StoryWorkspaceBundle | null>(null);
  const [mediaUrls, setMediaUrls] = useState<Record<string, { url: string; exists: boolean }>>({});

  // Account-wide history/schedule caches
  const [allSchedules, setAllSchedules] = useState<PublishingScheduleDoc[]>([]);
  const [allUploads, setAllUploads] = useState<YouTubeUploadDoc[]>([]);
  const [metadataByStory, setMetadataByStory] = useState<Record<string, MetadataDoc>>({});
  const [finalVideosByStory, setFinalVideosByStory] = useState<Record<string, FinalVideoDoc>>({});

  // YouTube connection state
  const [ytStatus, setYtStatus] = useState<YouTubeStatusResponse | null>(null);
  const [ytLoading, setYtLoading] = useState(false);

  // AI provider availability from /api/health
  const [providerStatus, setProviderStatus] = useState<ProviderStatusMap>({
    gemini: true,
    openai: false,
    anthropic: false,
  });

  // Action states
  const [generatingScript, setGeneratingScript] = useState(false);
  const [polishingScript, setPolishingScript] = useState(false);
  const [approvingScript, setApprovingScript] = useState(false);
  const [generatingScenes, setGeneratingScenes] = useState(false);
  const [deduplicatingScenes, setDeduplicatingScenes] = useState(false);
  const [generatingMetadata, setGeneratingMetadata] = useState(false);
  const [uploadingSceneId, setUploadingSceneId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadingThumbnail, setUploadingThumbnail] = useState(false);
  const approvingScriptRef = useRef(false);
  const generatingScenesRef = useRef(false);
  const dedupingStoryIdsRef = useRef<Set<string>>(new Set());

  // FFmpeg render polling state
  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStage, setRenderStage] = useState('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const renderPollRef = useRef<number | null>(null);

  // Approval modal & YouTube upload polling state
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [activeUploadJob, setActiveUploadJob] = useState<YouTubeUploadJobDTO | null>(null);
  const uploadPollRef = useRef<number | null>(null);
  const idempotencyKeysRef = useRef<Record<string, string>>({});
  const launchingUploadRef = useRef(false);

  const targetHandle = profile?.targetChannelHandle || DEFAULT_TARGET_HANDLE;

  // Load AI provider availability & cleanup active polling timers on unmount
  useEffect(() => {
    void fetchServerHealth()
      .then((health) => {
        if (health.providers) {
          setProviderStatus(health.providers);
        } else {
          setProviderStatus({
            gemini: Boolean(health.geminiConfigured),
            openai: false,
            anthropic: false,
          });
        }
      })
      .catch(() => {});

    return () => {
      if (renderPollRef.current) window.clearInterval(renderPollRef.current);
      if (uploadPollRef.current) window.clearInterval(uploadPollRef.current);
    };
  }, []);

  const hydrateMediaUrls = useCallback(
    async (items: Array<{ folder: 'scenes' | 'audio' | 'thumbnails' | 'renders'; filename: string }>) => {
      const valid = items.filter((it) => it.filename && it.filename.trim().length > 0);
      if (valid.length === 0) return;
      try {
        const signed = await signMediaUrls(valid);
        setMediaUrls((prev) => ({ ...prev, ...signed }));
      } catch (err) {
        console.warn('Media URL signing failed:', err);
      }
    },
    [],
  );

  const refreshYouTubeStatus = useCallback(
    async (uid: string, expectedHandle: string) => {
      setYtLoading(true);
      try {
        const st = await apiGetYouTubeStatus(expectedHandle);
        setYtStatus(st);
        if (st.channel) {
          await saveYouTubeChannelRecord(uid, {
            channelId: st.channel.channelId,
            title: st.channel.title,
            handle: st.channel.handle,
            thumbnailUrl: st.channel.thumbnailUrl,
            expectedHandle: st.channel.expectedHandle,
            isTargetVerified: st.channel.isTargetVerified,
            status: st.status,
          }).catch(() => {});
        }
      } catch (err) {
        console.warn('YouTube status fetch failed:', err);
      } finally {
        setYtLoading(false);
      }
    },
    [],
  );

  const loadHistoryCaches = useCallback(
    async (uid: string) => {
      const [scheds, ups, metas, finals] = await Promise.all([
        listUserSchedules(uid),
        listUserUploads(uid),
        listUserMetadata(uid),
        listUserFinalVideos(uid),
      ]);
      setAllSchedules(scheds);
      setAllUploads(ups);
      setMetadataByStory(metas);
      setFinalVideosByStory(finals);

      const renderItems = Object.values(finals)
        .filter((f) => f.filename)
        .map((f) => ({ folder: 'renders' as const, filename: f.filename }));
      if (renderItems.length > 0) {
        await hydrateMediaUrls(renderItems);
      }
    },
    [hydrateMediaUrls],
  );

  const executeSceneDeduplication = useCallback(
    async (
      bundle: StoryWorkspaceBundle,
      signedMap: Record<string, { url: string; exists: boolean }>,
      exactOnly: boolean,
    ): Promise<{ removed: number; bundle: StoryWorkspaceBundle }> => {
      const storyId = bundle.story.id;
      if (bundle.story.status === 'published') return { removed: 0, bundle };
      if (dedupingStoryIdsRef.current.has(storyId)) return { removed: 0, bundle };

      const plan = planSceneDeduplication(bundle.scenes, bundle.sceneVideos, signedMap, {
        exactOnly,
      });
      if (plan.duplicateCount === 0) return { removed: 0, bundle };

      dedupingStoryIdsRef.current.add(storyId);
      try {
        const keptFilenames = new Set<string>();
        for (const sc of plan.kept) {
          const sv = bundle.sceneVideos[sc.id];
          if (sv?.filename) keptFilenames.add(sv.filename);
        }

        // Remove redundant duplicate scene_videos docs (and unreferenced duplicate disk clips)
        await Promise.allSettled(
          plan.duplicates.map(async (dup) => {
            const sv = bundle.sceneVideos[dup.id];
            if (sv) {
              await deleteSceneVideoDoc(dup.id).catch(() => {});
              if (sv.filename && !keptFilenames.has(sv.filename)) {
                await deleteMediaFile('scenes', sv.filename).catch(() => {});
              }
            }
          }),
        );

        await deleteScenesBatch(plan.duplicates.map((d) => d.id));
        await persistSceneOrder(plan.kept);

        let cursor = 0;
        const reindexed = plan.kept.map((sc, idx) => {
          const startSec = cursor;
          const endSec = cursor + sc.durationSec;
          cursor = endSec;
          return { ...sc, orderIndex: idx, sceneNumber: idx + 1, startSec, endSec };
        });

        const nextVideos: Record<string, SceneVideoDoc> = {};
        for (const sc of reindexed) {
          if (bundle.sceneVideos[sc.id]) {
            nextVideos[sc.id] = bundle.sceneVideos[sc.id];
          }
        }
        const uploadedCount = reindexed.filter((sc) => Boolean(nextVideos[sc.id])).length;

        await updateStoryProgress(storyId, {
          sceneCount: reindexed.length,
          uploadedSceneCount: uploadedCount,
        }).catch(() => {});

        const updatedStory: StoryDoc = {
          ...bundle.story,
          sceneCount: reindexed.length,
          uploadedSceneCount: uploadedCount,
        };
        const nextBundle: StoryWorkspaceBundle = {
          ...bundle,
          story: updatedStory,
          scenes: reindexed,
          sceneVideos: nextVideos,
        };

        setStories((prev) =>
          prev.map((s) =>
            s.id === storyId
              ? { ...s, sceneCount: reindexed.length, uploadedSceneCount: uploadedCount }
              : s,
          ),
        );
        setWorkspace((prev) => (prev?.story.id === storyId ? nextBundle : prev));
        return { removed: plan.duplicateCount, bundle: nextBundle };
      } finally {
        dedupingStoryIdsRef.current.delete(storyId);
      }
    },
    [],
  );

  const workspaceRef = useRef<StoryWorkspaceBundle | null>(null);
  workspaceRef.current = workspace;

  const refreshWorkspaceMediaUrls = useCallback(
    async (bundle: StoryWorkspaceBundle): Promise<Record<string, { url: string; exists: boolean }>> => {
      const toSign: Array<{ folder: 'scenes' | 'audio' | 'thumbnails' | 'renders'; filename: string }> = [];
      for (const sv of Object.values(bundle.sceneVideos)) {
        if (sv.filename) toSign.push({ folder: 'scenes', filename: sv.filename });
      }
      if (bundle.finalVideo?.filename) {
        toSign.push({ folder: 'renders', filename: bundle.finalVideo.filename });
      }
      if (bundle.finalVideo?.bgmFilename) {
        toSign.push({ folder: 'audio', filename: bundle.finalVideo.bgmFilename });
      }
      if (bundle.finalVideo?.sfxFilename) {
        toSign.push({ folder: 'audio', filename: bundle.finalVideo.sfxFilename });
      }
      if (bundle.thumbnail?.filename) {
        toSign.push({ folder: 'thumbnails', filename: bundle.thumbnail.filename });
      }
      if (toSign.length === 0) return {};
      try {
        const signedMap = await signMediaUrls(toSign);
        setMediaUrls((prev) => ({ ...prev, ...signedMap }));
        return signedMap;
      } catch {
        return {};
      }
    },
    [],
  );

  // Re-verify files on disk when switching to Video Editor (detects container restarts early)
  useEffect(() => {
    if (nav !== 'video-editor') return;
    const current = workspaceRef.current;
    if (!current || !user) return;
    void refreshWorkspaceMediaUrls(current);
  }, [nav, activeStoryId, user, refreshWorkspaceMediaUrls]);

  const openWorkspaceForStory = useCallback(
    async (uid: string, story: StoryDoc): Promise<StoryWorkspaceBundle> => {
      setActiveStoryId(story.id);
      const bundle = await loadStoryWorkspace(uid, story);
      setWorkspace(bundle);

      const signedMap = await refreshWorkspaceMediaUrls(bundle);

      // Automatically remove exact duplicate scene copies while preserving uploaded videos
      if (bundle.story.status !== 'published' && bundle.scenes.length > 1) {
        const res = await executeSceneDeduplication(bundle, signedMap, true).catch(() => ({
          removed: 0,
          bundle,
        }));
        if (res.removed > 0) {
          toast.info(
            `Removed ${res.removed} duplicate scene ${res.removed === 1 ? 'copy' : 'copies'} and kept your uploaded videos.`,
          );
          return res.bundle;
        }
      }

      return bundle;
    },
    [executeSceneDeduplication, refreshWorkspaceMediaUrls],
  );

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        setProfile(null);
        setCharacters([]);
        setStories([]);
        setActiveStoryId(null);
        setWorkspace(null);
        setYtStatus(null);
        setAllSchedules([]);
        setAllUploads([]);
        setMetadataByStory({});
        setFinalVideosByStory({});
        return;
      }

      void (async () => {
        try {
          const [prof, chars, userStories] = await Promise.all([
            ensureUserProfile(fbUser),
            loadOrSeedOriginalCharacters(fbUser.uid),
            listUserStories(fbUser.uid),
          ]);
          setProfile(prof);
          setCharacters(chars);
          setStories(userStories);

          if (userStories.length > 0) {
            await openWorkspaceForStory(fbUser.uid, userStories[0]);
          }
          await Promise.all([
            refreshYouTubeStatus(fbUser.uid, prof.targetChannelHandle || DEFAULT_TARGET_HANDLE),
            loadHistoryCaches(fbUser.uid),
          ]);
        } catch (err) {
          toast.error(extractErrorMessage(err, 'Failed to load studio workspace.'));
        }
      })();
    });
    return () => unsub();
  }, [loadHistoryCaches, openWorkspaceForStory, refreshYouTubeStatus]);

  // Listen for YouTube OAuth popup callback postMessage
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!event.origin.endsWith('.run.app') && !event.origin.includes('localhost') && !event.origin.includes('127.0.0.1')) {
        return;
      }
      const data = event.data as { type?: string; error?: string; channel?: { title?: string; handle?: string } } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'YOUTUBE_OAUTH_SUCCESS') {
        toast.success(
          `Connected YouTube channel${data.channel?.handle ? ` (${data.channel.handle})` : ''}.`,
        );
        if (user) {
          void refreshYouTubeStatus(user.uid, targetHandle);
        }
      } else if (data.type === 'YOUTUBE_OAUTH_ERROR') {
        toast.error(data.error || 'YouTube authorization was not completed.');
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [user, targetHandle, refreshYouTubeStatus]);

  // ---------- Auth & YouTube Handlers ----------

  async function handleSignIn() {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogleAccount();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Google sign-in failed.');
      setAuthError(msg);
      toast.error(msg);
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSignOut() {
    try {
      await signOutGoogleAccount();
      setNav('studio');
      toast.success('Signed out.');
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Sign-out failed.'));
    }
  }

  async function handleConnectYouTube() {
    if (!user) return;
    try {
      const url = await apiGetYouTubeAuthUrl(targetHandle);
      const popup = window.open(
        url,
        'jjk_youtube_oauth',
        'width=560,height=680,menubar=no,toolbar=no,location=yes,status=no',
      );
      if (!popup) {
        toast.error('Popup was blocked by the browser. Please allow popups and try again.');
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to start YouTube OAuth flow.'));
    }
  }

  async function handleDisconnectYouTube() {
    if (!user) return;
    setYtLoading(true);
    try {
      await apiDisconnectYouTube();
      if (ytStatus?.channel) {
        await saveYouTubeChannelRecord(user.uid, {
          ...ytStatus.channel,
          status: 'disconnected',
        }).catch(() => {});
      }
      await refreshYouTubeStatus(user.uid, targetHandle);
      toast.success('YouTube channel disconnected and tokens cleared.');
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Failed to disconnect YouTube channel.'));
    } finally {
      setYtLoading(false);
    }
  }

  // ---------- Helper to sync local stories list ----------

  function patchStoryInState(storyId: string, patch: Partial<StoryDoc>) {
    setStories((prev) => prev.map((s) => (s.id === storyId ? { ...s, ...patch } : s)));
    setWorkspace((prev) =>
      prev && prev.story.id === storyId
        ? { ...prev, story: { ...prev.story, ...patch } }
        : prev,
    );
  }

  // ---------- Story & Script Handlers ----------

  async function runGenerateScriptForStory(
    story: StoryDoc,
    currentVersion = 0,
    overrideProvider?: AIProvider,
  ) {
    if (!user) return;
    const provider: AIProvider = overrideProvider || story.scriptModel || 'gemini';
    setGeneratingScript(true);
    try {
      const generated = await apiGenerateScript({
        title: story.title,
        idea: story.idea,
        category: story.category,
        language: story.language,
        targetAudience: story.targetAudience,
        targetDurationSec: story.targetDurationSec,
        comedyStyle: story.comedyStyle,
        characters: story.characterIds,
        characterProfiles: characters.map((c) => ({
          code: c.code,
          name: c.name,
          category: c.category,
          role: c.role,
          relationship: c.relationship,
          personality: c.personality,
          comedyStyle: c.comedyStyle,
          catchphrase: c.catchphrase,
          visualTraits: c.visualTraits,
          englishVoice: c.englishVoice,
          tamilVoice: c.tamilVoice,
          referenceImageUrl: c.referenceImageUrl,
          poseSheetUrl: c.poseSheetUrl,
          enabled: c.enabled,
        })),
        voiceJ: story.voiceJ,
        voiceJK: story.voiceJK,
        provider,
        episodeNumber: story.episodeNumber,
        location: story.location,
        previousEpisodeEnding: story.previousEpisodeEnding,
        nextDestination: story.nextDestination,
      });
      const usedModel: AIProvider = generated.scriptModel || provider;
      const saved = await saveScript(user.uid, story.id, {
        title: generated.title || story.title,
        hookFormula: generated.hookFormula,
        openingHook: generated.openingHook,
        introduction: generated.introduction,
        fullScript: generated.fullScript,
        comedyBeats: generated.comedyBeats,
        visualActions: generated.visualActions,
        realFacts: generated.realFacts || '',
        endingPunchline: generated.endingPunchline,
        endingCliffhanger: generated.endingCliffhanger || '',
        nextDestination: generated.nextDestination || story.nextDestination || '',
        callToAction: generated.callToAction,
        scriptModel: usedModel,
        polishedBy: '',
        estimatedDurationSec: generated.estimatedDurationSec || story.targetDurationSec,
        version: currentVersion + 1,
        status: 'draft',
        approvedAt: '',
      });
      const endingSummary = (generated.endingCliffhanger || generated.endingPunchline || '')
        .trim()
        .slice(0, 2000);
      const nextDest = (generated.nextDestination || story.nextDestination || '').trim();
      const storyPatch: Partial<StoryDoc> = {
        scriptModel: usedModel,
        ...(endingSummary ? { endingSummary } : {}),
        ...(nextDest ? { nextDestination: nextDest } : {}),
        ...(story.status !== 'published' ? { status: 'script_generated' as const } : {}),
      };
      await updateStoryProgress(story.id, storyPatch);
      patchStoryInState(story.id, storyPatch);
      setWorkspace((prev) =>
        prev && prev.story.id === story.id ? { ...prev, script: saved } : prev,
      );
      toast.success('Script generated. Review, polish dialogue if desired, and approve.');
      if (generated.fallbackNotice) {
        toast.warning(generated.fallbackNotice);
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Script generation failed.'));
    } finally {
      setGeneratingScript(false);
    }
  }

  async function handlePolishScript(
    provider: AIProvider,
    draft: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
    polishNote?: string,
  ) {
    if (!user || !workspace) return;
    setPolishingScript(true);
    try {
      const res = await apiPolishScript({
        provider,
        language: workspace.story.language,
        targetDurationSec: workspace.story.targetDurationSec,
        location: workspace.story.location,
        previousEpisodeEnding: workspace.story.previousEpisodeEnding,
        voiceJ: workspace.story.voiceJ,
        voiceJK: workspace.story.voiceJK,
        characters: workspace.story.characterIds,
        characterProfiles: characters.map((c) => ({
          code: c.code,
          name: c.name,
          category: c.category,
          role: c.role,
          relationship: c.relationship,
          personality: c.personality,
          comedyStyle: c.comedyStyle,
          catchphrase: c.catchphrase,
          visualTraits: c.visualTraits,
          englishVoice: c.englishVoice,
          tamilVoice: c.tamilVoice,
          enabled: c.enabled,
        })),
        polishNote,
        draft: {
          title: draft.title,
          openingHook: draft.openingHook,
          introduction: draft.introduction,
          fullScript: draft.fullScript,
          comedyBeats: draft.comedyBeats,
          visualActions: draft.visualActions,
          endingPunchline: draft.endingPunchline,
          endingCliffhanger: draft.endingCliffhanger,
          nextDestination: draft.nextDestination,
          realFacts: draft.realFacts,
          callToAction: draft.callToAction,
        },
      });
      const saved = await saveScript(user.uid, workspace.story.id, {
        ...draft,
        openingHook: res.openingHook || draft.openingHook,
        fullScript: res.fullScript || draft.fullScript,
        endingPunchline: res.endingPunchline || draft.endingPunchline,
        endingCliffhanger: res.endingCliffhanger || draft.endingCliffhanger || '',
        callToAction: res.callToAction || draft.callToAction,
        polishedBy: res.polishedBy,
        version: draft.version + 1,
        status: 'draft',
        approvedAt: '',
      });
      const endingSummary = (saved.endingCliffhanger || saved.endingPunchline || '')
        .trim()
        .slice(0, 2000);
      if (endingSummary) {
        await updateStoryProgress(workspace.story.id, { endingSummary });
        patchStoryInState(workspace.story.id, { endingSummary });
      }
      setWorkspace((prev) =>
        prev && prev.story.id === workspace.story.id ? { ...prev, script: saved } : prev,
      );
      toast.success(res.polishSummary || 'Final dialogue polished.');
      if (res.fallbackNotice) {
        toast.warning(res.fallbackNotice);
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Dialogue polish failed.'));
    } finally {
      setPolishingScript(false);
    }
  }

  async function handleCreateStory(
    payload: {
      title: string;
      idea: string;
      category: StoryCategory;
      language: StoryLanguage;
      targetAudience: string;
      targetDurationSec: number;
      comedyStyle: string;
      characterIds: string[];
      voiceJ: string;
      voiceJK: string;
      episodeNumber?: number;
      location?: string;
      previousStoryId?: string;
      previousEpisodeEnding?: string;
      nextDestination?: string;
      scriptModel?: AIProvider;
    },
    autoGenerateScript: boolean,
  ) {
    if (!user) return;
    const created = await createStory(user.uid, payload);
    setStories((prev) => [created, ...prev]);
    await openWorkspaceForStory(user.uid, created);
    setNav('script-scenes');
    toast.success(`Created "${created.title}".`);
    if (autoGenerateScript) {
      await runGenerateScriptForStory(created, 0, payload.scriptModel);
    }
  }

  async function handleSelectStory(
    storyId: string,
    targetTab?: 'script-scenes' | 'video-editor' | 'metadata',
  ) {
    if (!user) return;
    const target = stories.find((s) => s.id === storyId);
    if (!target) return;
    try {
      await openWorkspaceForStory(user.uid, target);
      if (targetTab) setNav(targetTab);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to load story workspace.'));
    }
  }

  async function handleSaveScript(
    draft: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
    silent?: boolean,
  ) {
    if (!user || !workspace) return;
    const saved = await saveScript(user.uid, workspace.story.id, draft);
    setWorkspace((prev) => (prev ? { ...prev, script: saved } : prev));
    if (!silent) {
      const endingSummary = (draft.endingCliffhanger || draft.endingPunchline || '')
        .trim()
        .slice(0, 2000);
      const nextDest = (draft.nextDestination || '').trim();
      if (endingSummary || nextDest) {
        const patch: Partial<StoryDoc> = {
          ...(endingSummary ? { endingSummary } : {}),
          ...(nextDest ? { nextDestination: nextDest } : {}),
        };
        await updateStoryProgress(workspace.story.id, patch).catch(() => {});
        patchStoryInState(workspace.story.id, patch);
      }
      toast.success('Script saved.');
    }
  }

  async function handleApproveScript(
    draft: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
  ) {
    if (!user || !workspace) return;
    if (approvingScriptRef.current || generatingScenesRef.current) return;
    approvingScriptRef.current = true;
    setApprovingScript(true);
    try {
      const approved = await saveScript(user.uid, workspace.story.id, {
        ...draft,
        status: 'approved',
        approvedAt: new Date().toISOString(),
      });
      const endingSummary = (draft.endingCliffhanger || draft.endingPunchline || '')
        .trim()
        .slice(0, 2000);
      const nextDest = (draft.nextDestination || '').trim();
      const storyPatch: Partial<StoryDoc> = {
        ...(workspace.story.status !== 'published' ? { status: 'script_approved' as const } : {}),
        ...(endingSummary ? { endingSummary } : {}),
        ...(nextDest ? { nextDestination: nextDest } : {}),
      };
      if (Object.keys(storyPatch).length > 0) {
        await updateStoryProgress(workspace.story.id, storyPatch);
        patchStoryInState(workspace.story.id, storyPatch);
      }
      setWorkspace((prev) => (prev ? { ...prev, script: approved } : prev));
      toast.success('Script approved! Scene prompt generation is now unlocked.');

      // Auto-divide into scenes right after approval when no scenes exist yet
      if (workspace.scenes.length === 0) {
        await handleGenerateScenes(approved);
      }
    } finally {
      approvingScriptRef.current = false;
      setApprovingScript(false);
    }
  }

  // ---------- Scene Prompt & Upload Handlers ----------

  async function handleGenerateScenes(overrideScript?: ScriptDoc) {
    if (!user || !workspace) return;
    if (generatingScenesRef.current) return;
    const script = overrideScript || workspace.script;
    if (!script || script.status !== 'approved') {
      toast.error('Approve the script first before generating scene prompts.');
      return;
    }
    generatingScenesRef.current = true;
    setGeneratingScenes(true);
    try {
      const generated = await apiGenerateScenes({
        storyTitle: workspace.story.title,
        category: workspace.story.category,
        language: workspace.story.language,
        targetDurationSec: workspace.story.targetDurationSec,
        comedyStyle: workspace.story.comedyStyle,
        characters: workspace.story.characterIds,
        characterProfiles: characters.map((c) => ({
          code: c.code,
          name: c.name,
          category: c.category,
          role: c.role,
          relationship: c.relationship,
          personality: c.personality,
          comedyStyle: c.comedyStyle,
          catchphrase: c.catchphrase,
          visualTraits: c.visualTraits,
          englishVoice: c.englishVoice,
          tamilVoice: c.tamilVoice,
          referenceImageUrl: c.referenceImageUrl,
          poseSheetUrl: c.poseSheetUrl,
          enabled: c.enabled,
        })),
        voiceJ: workspace.story.voiceJ,
        voiceJK: workspace.story.voiceJK,
        approvedScript: {
          title: script.title,
          openingHook: script.openingHook,
          introduction: script.introduction,
          fullScript: script.fullScript,
          comedyBeats: script.comedyBeats,
          visualActions: script.visualActions,
          endingPunchline: script.endingPunchline,
          callToAction: script.callToAction,
        },
      });

      // Clean up previous scene video metadata if scenes are replaced
      for (const oldScene of workspace.scenes) {
        const oldSv = workspace.sceneVideos[oldScene.id];
        if (oldSv) {
          await deleteSceneVideoDoc(oldScene.id).catch(() => {});
          await deleteMediaFile('scenes', oldSv.filename).catch(() => {});
        }
      }

      const savedScenes = await replaceStoryScenes(
        user.uid,
        workspace.story.id,
        workspace.scenes.map((s) => s.id),
        generated.map((g) => ({
          title: g.title,
          startSec: g.startSec,
          endSec: g.endSec,
          durationSec: g.durationSec,
          characters: g.characters,
          speaker: g.speaker,
          voicePreset: g.voicePreset,
          dialogue: g.dialogue,
          actions: g.actions,
          cameraDirection: g.cameraDirection,
          background: g.background,
          soundEffects: g.soundEffects,
          videoPrompt: g.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
            ? g.videoPrompt
            : `${MANDATORY_PROMPT_HEADER}\n\n${g.videoPrompt}`,
        })),
      );

      await updateStoryProgress(workspace.story.id, {
        sceneCount: savedScenes.length,
        uploadedSceneCount: 0,
      });
      patchStoryInState(workspace.story.id, {
        sceneCount: savedScenes.length,
        uploadedSceneCount: 0,
      });
      setWorkspace((prev) =>
        prev ? { ...prev, scenes: savedScenes, sceneVideos: {} } : prev,
      );
      toast.success(`Generated ${savedScenes.length} locked character scene prompts.`);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Scene prompt generation failed.'));
    } finally {
      generatingScenesRef.current = false;
      setGeneratingScenes(false);
    }
  }

  async function handleDeduplicateScenes() {
    if (!workspace) return;
    setDeduplicatingScenes(true);
    try {
      const res = await executeSceneDeduplication(workspace, mediaUrls, false);
      if (res.removed > 0) {
        toast.success(
          `Removed ${res.removed} duplicate ${res.removed === 1 ? 'scene' : 'scenes'} and kept your uploaded videos.`,
        );
      } else {
        toast.info('No duplicate scenes found.');
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Unable to remove duplicate scenes.'));
    } finally {
      setDeduplicatingScenes(false);
    }
  }

  async function handleAddScene() {
    if (!user || !workspace) return;
    if (workspace.scenes.length >= MAX_EPISODE_CLIPS) {
      toast.error(`Maximum of ${MAX_EPISODE_CLIPS} clips per episode reached.`);
      return;
    }
    const last = workspace.scenes[workspace.scenes.length - 1];
    const startSec = last ? last.endSec : 0;
    const durationSec = 6;
    const nextIdx = workspace.scenes.length;
    const created = await addSingleScene(user.uid, workspace.story.id, {
      orderIndex: nextIdx,
      sceneNumber: nextIdx + 1,
      title: `Scene ${nextIdx + 1}`,
      startSec,
      endSec: startSec + durationSec,
      durationSec,
      characters: workspace.story.characterIds.length > 0 ? workspace.story.characterIds : ['J', 'JK'],
      speaker: 'J',
      voicePreset: workspace.story.voiceJ,
      dialogue: '',
      actions: '',
      cameraDirection: 'Medium two-shot, clean eye-level cartoon framing',
      background: 'Bright clean modern setting matching prior clip lighting',
      soundEffects: 'Subtle ambient room tone',
      videoPrompt: `${MANDATORY_PROMPT_HEADER}\nClip duration: ${durationSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per generated clip).\n\nClip ${nextIdx + 1}: Keep J (orange palm-tree sweatshirt, blue shorts) and JK (peach hoodie, sunglasses on head, black shorts, mint Crocs) visually identical to the attached original sheets.`,
      status: 'pending_upload',
    });
    const nextScenes = [...workspace.scenes, created];
    await updateStoryProgress(workspace.story.id, { sceneCount: nextScenes.length });
    patchStoryInState(workspace.story.id, { sceneCount: nextScenes.length });
    setWorkspace((prev) => (prev ? { ...prev, scenes: nextScenes } : prev));
    toast.success(`Added Scene ${created.sceneNumber} (${durationSec}s, max ${MAX_FLOW_CLIP_SECONDS}s).`);
  }

  async function handleUpdateScene(sceneId: string, updates: Partial<SceneDoc>) {
    if (!workspace) return;
    const current = workspace.scenes.find((s) => s.id === sceneId);
    const nextDuration =
      updates.durationSec !== undefined
        ? Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(updates.durationSec)))
        : current
          ? Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(current.durationSec)))
          : 6;
    const cleanUpdates: Partial<SceneDoc> = {
      ...updates,
      ...(updates.durationSec !== undefined ? { durationSec: nextDuration } : {}),
      ...(updates.videoPrompt !== undefined
        ? { videoPrompt: sanitizeClientFlowPrompt(updates.videoPrompt, nextDuration) }
        : {}),
    };

    await updateSceneFields(sceneId, cleanUpdates);
    const updatedList = workspace.scenes.map((s) => (s.id === sceneId ? { ...s, ...cleanUpdates } : s));
    if (cleanUpdates.durationSec !== undefined) {
      await persistSceneOrder(updatedList);
      let cursor = 0;
      const retimed = updatedList.map((sc, idx) => {
        const startSec = cursor;
        const endSec = cursor + sc.durationSec;
        cursor = endSec;
        return { ...sc, orderIndex: idx, sceneNumber: idx + 1, startSec, endSec };
      });
      setWorkspace((prev) => (prev ? { ...prev, scenes: retimed } : prev));
    } else {
      setWorkspace((prev) => (prev ? { ...prev, scenes: updatedList } : prev));
    }
    toast.success('Clip prompt updated (max 10s Google Flow rule applied).');
  }

  async function handleDeleteScene(sceneId: string) {
    if (!workspace) return;
    const existingVid = workspace.sceneVideos[sceneId];
    if (existingVid) {
      await deleteSceneVideoDoc(sceneId).catch(() => {});
      await deleteMediaFile('scenes', existingVid.filename).catch(() => {});
    }
    await deleteSceneDoc(sceneId);
    const remaining = workspace.scenes.filter((s) => s.id !== sceneId);
    await persistSceneOrder(remaining);
    let cursor = 0;
    const reindexed = remaining.map((sc, idx) => {
      const startSec = cursor;
      const endSec = cursor + sc.durationSec;
      cursor = endSec;
      return { ...sc, orderIndex: idx, sceneNumber: idx + 1, startSec, endSec };
    });
    const nextVideos = { ...workspace.sceneVideos };
    delete nextVideos[sceneId];
    const uploadedCount = reindexed.filter((s) => Boolean(nextVideos[s.id])).length;
    await updateStoryProgress(workspace.story.id, {
      sceneCount: reindexed.length,
      uploadedSceneCount: uploadedCount,
    });
    patchStoryInState(workspace.story.id, {
      sceneCount: reindexed.length,
      uploadedSceneCount: uploadedCount,
    });
    setWorkspace((prev) =>
      prev ? { ...prev, scenes: reindexed, sceneVideos: nextVideos } : prev,
    );
    toast.success('Scene deleted and timeline renumbered.');
  }

  async function handleReorderScene(sceneId: string, direction: 'up' | 'down') {
    if (!workspace) return;
    const idx = workspace.scenes.findIndex((s) => s.id === sceneId);
    if (idx < 0) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= workspace.scenes.length) return;
    const next = [...workspace.scenes];
    const [moved] = next.splice(idx, 1);
    next.splice(swapIdx, 0, moved);
    await persistSceneOrder(next);
    let cursor = 0;
    const reindexed = next.map((sc, i) => {
      const startSec = cursor;
      const endSec = cursor + sc.durationSec;
      cursor = endSec;
      return { ...sc, orderIndex: i, sceneNumber: i + 1, startSec, endSec };
    });
    setWorkspace((prev) => (prev ? { ...prev, scenes: reindexed } : prev));
  }

  async function handleUploadSceneVideo(sceneId: string, file: File) {
    if (!user || !workspace) return;
    setUploadingSceneId(sceneId);
    setUploadProgress(5);
    try {
      const oldVid = workspace.sceneVideos[sceneId];
      const uploaded = await apiUploadSceneVideo(file, (pct) => setUploadProgress(pct));
      const saved = await saveSceneVideo(user.uid, workspace.story.id, sceneId, {
        filename: uploaded.filename,
        originalName: uploaded.originalName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        durationSec: uploaded.durationSec,
        width: uploaded.width,
        height: uploaded.height,
        fps: uploaded.fps,
        hasAudio: uploaded.hasAudio,
        trimStartSec: 0,
        trimEndSec: uploaded.durationSec,
        volume: 1,
        approved: false,
      });
      await updateSceneStatus(sceneId, 'uploaded');

      if (oldVid && oldVid.filename !== uploaded.filename) {
        await deleteMediaFile('scenes', oldVid.filename).catch(() => {});
      }

      setMediaUrls((prev) => ({
        ...prev,
        [`scenes/${uploaded.filename}`]: { url: uploaded.url, exists: true },
      }));

      let computedUploadedCount = 0;
      let computedNextStatus: StoryDoc['status'] | undefined;
      setWorkspace((prev) => {
        if (!prev) return prev;
        const nextVideos = { ...prev.sceneVideos, [sceneId]: saved };
        const nextScenes = prev.scenes.map((s) =>
          s.id === sceneId ? { ...s, status: 'uploaded' as const } : s,
        );
        computedUploadedCount = nextScenes.filter((s) => Boolean(nextVideos[s.id])).length;
        computedNextStatus =
          prev.story.status !== 'published' &&
          computedUploadedCount === nextScenes.length &&
          nextScenes.length > 0 &&
          (prev.story.status === 'script_approved' ||
            prev.story.status === 'script_generated' ||
            prev.story.status === 'draft')
            ? 'scenes_ready'
            : undefined;
        return { ...prev, scenes: nextScenes, sceneVideos: nextVideos };
      });

      const uploadedCount =
        computedUploadedCount ||
        workspace.scenes.filter((s) => s.id === sceneId || Boolean(workspace.sceneVideos[s.id])).length;
      await updateStoryProgress(workspace.story.id, {
        uploadedSceneCount: uploadedCount,
        ...(computedNextStatus ? { status: computedNextStatus } : {}),
      });
      patchStoryInState(workspace.story.id, {
        uploadedSceneCount: uploadedCount,
        ...(computedNextStatus ? { status: computedNextStatus } : {}),
      });
      toast.success(
        `Uploaded ${uploaded.originalName} (${uploaded.width}×${uploaded.height}, ${uploaded.durationSec.toFixed(1)}s).`,
      );
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Scene video upload failed.'));
    } finally {
      setUploadingSceneId(null);
      setUploadProgress(0);
    }
  }

  async function handleBatchUploadSceneVideos(files: FileList) {
    if (!workspace) return;
    const list = Array.from(files);
    const pending = workspace.scenes.filter((s) => {
      const sv = workspace.sceneVideos[s.id];
      if (!sv) return true;
      const entry = mediaUrls[`scenes/${sv.filename}`];
      return entry ? !entry.exists : false;
    });
    const targets = pending.length > 0 ? pending : workspace.scenes;
    const count = Math.min(list.length, targets.length);
    for (let i = 0; i < count; i++) {
      await handleUploadSceneVideo(targets[i].id, list[i]);
    }
    if (list.length > targets.length) {
      toast.info(
        `Assigned first ${count} videos to available scenes. Add more scenes for the remaining files.`,
      );
    }
  }

  async function handleDeleteSceneVideo(sceneId: string) {
    if (!workspace) return;
    const existing = workspace.sceneVideos[sceneId];
    if (!existing) return;
    await deleteSceneVideoDoc(sceneId);
    await deleteMediaFile('scenes', existing.filename).catch(() => {});
    await updateSceneStatus(sceneId, 'pending_upload');
    const nextVideos = { ...workspace.sceneVideos };
    delete nextVideos[sceneId];
    const nextScenes = workspace.scenes.map((s) =>
      s.id === sceneId ? { ...s, status: 'pending_upload' as const } : s,
    );
    const uploadedCount = nextScenes.filter((s) => Boolean(nextVideos[s.id])).length;
    await updateStoryProgress(workspace.story.id, { uploadedSceneCount: uploadedCount });
    patchStoryInState(workspace.story.id, { uploadedSceneCount: uploadedCount });
    setWorkspace((prev) =>
      prev ? { ...prev, scenes: nextScenes, sceneVideos: nextVideos } : prev,
    );
    toast.success('Scene video removed.');
  }

  async function handleToggleSceneVideoApproval(sceneId: string, approved: boolean) {
    if (!workspace) return;
    await updateSceneVideoControls(sceneId, { approved });
    await updateSceneStatus(sceneId, approved ? 'approved' : 'uploaded');
    setWorkspace((prev) => {
      if (!prev) return prev;
      const sv = prev.sceneVideos[sceneId];
      if (!sv) return prev;
      return {
        ...prev,
        scenes: prev.scenes.map((s) =>
          s.id === sceneId ? { ...s, status: approved ? 'approved' : 'uploaded' } : s,
        ),
        sceneVideos: { ...prev.sceneVideos, [sceneId]: { ...sv, approved } },
      };
    });
  }

  async function handleApproveAllSceneVideos() {
    if (!workspace) return;
    const toApprove = workspace.scenes
      .map((s) => {
        const sv = workspace.sceneVideos[s.id];
        if (!sv || sv.approved) return null;
        const entry = mediaUrls[`scenes/${sv.filename}`];
        if (entry && !entry.exists) return null;
        return { sceneId: s.id, videoDocId: sv.id };
      })
      .filter((x): x is { sceneId: string; videoDocId: string } => x !== null);

    if (toApprove.length === 0) {
      toast.info('All uploaded scene clips are already approved.');
      return;
    }

    try {
      await approveSceneVideosBatch(toApprove);
      const approvedIds = new Set(toApprove.map((x) => x.sceneId));
      setWorkspace((prev) => {
        if (!prev) return prev;
        const nextVideos = { ...prev.sceneVideos };
        for (const sid of approvedIds) {
          if (nextVideos[sid]) {
            nextVideos[sid] = { ...nextVideos[sid], approved: true };
          }
        }
        return {
          ...prev,
          scenes: prev.scenes.map((s) =>
            approvedIds.has(s.id) ? { ...s, status: 'approved' as const } : s,
          ),
          sceneVideos: nextVideos,
        };
      });
      toast.success(`Approved ${toApprove.length} uploaded scene clip${toApprove.length === 1 ? '' : 's'}.`);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Could not approve all scene clips.'));
    }
  }

  // ---------- Video Editor / FFmpeg Handlers ----------

  async function handleUpdateClipControls(
    sceneId: string,
    updates: { trimStartSec?: number; trimEndSec?: number; volume?: number },
  ) {
    await updateSceneVideoControls(sceneId, updates);
    setWorkspace((prev) => {
      if (!prev) return prev;
      const sv = prev.sceneVideos[sceneId];
      if (!sv) return prev;
      return {
        ...prev,
        sceneVideos: { ...prev.sceneVideos, [sceneId]: { ...sv, ...updates } },
      };
    });
  }

  async function handleStartRender(opts: {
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
  }) {
    if (!user || !workspace) return;

    const storyId = workspace.story.id;
    const wasPublished = workspace.story.status === 'published';

    setRendering(true);
    setRenderProgress(2);
    setRenderStage('Checking uploaded scene clips on server...');
    setRenderError(null);

    try {
      // Freshly verify which scene files currently exist on local server storage
      const freshSigned = await refreshWorkspaceMediaUrls(workspace);
      const mergedMedia = { ...mediaUrls, ...freshSigned };

      const liveScenes = workspace.scenes.filter((s) => {
        const sv = workspace.sceneVideos[s.id];
        if (!sv?.filename) return false;
        const entry = mergedMedia[`scenes/${sv.filename}`];
        return entry ? entry.exists : true;
      });
      const expiredScenes = workspace.scenes.filter((s) => {
        const sv = workspace.sceneVideos[s.id];
        if (!sv?.filename) return false;
        const entry = mergedMedia[`scenes/${sv.filename}`];
        return Boolean(entry && !entry.exists);
      });

      const orderedClips = liveScenes.map((s) => workspace.sceneVideos[s.id]);

      if (orderedClips.length === 0) {
        setRendering(false);
        const msg =
          expiredScenes.length > 0
            ? `Your ${expiredScenes.length} previously uploaded scene video${expiredScenes.length === 1 ? '' : 's'} cleared after a server restart. Please re-upload your scene clips and render again.`
            : 'Upload at least one scene video before rendering.';
        setRenderError(msg);
        toast.error(msg);
        return;
      }

      if (orderedClips.length < workspace.scenes.length && !opts.allowPartial) {
        setRendering(false);
        const missingNums = workspace.scenes
          .filter((s) => !liveScenes.some((ls) => ls.id === s.id))
          .map((s) => `#${s.sceneNumber}`)
          .join(', ');
        const msg =
          expiredScenes.length > 0
            ? `Some scene files cleared after a server restart (${missingNums}). Re-upload them below or click the button again to merge the ${orderedClips.length} available clips.`
            : `Missing uploaded video for scene(s): ${missingNums}.`;
        setRenderError(msg);
        toast.error(msg);
        return;
      }

      const bgmEntry = opts.bgmFilename ? mergedMedia[`audio/${opts.bgmFilename}`] : undefined;
      const activeBgmFilename =
        opts.bgmFilename && (!bgmEntry || bgmEntry.exists) ? opts.bgmFilename : undefined;
      const sfxEntry = opts.sfxFilename ? mergedMedia[`audio/${opts.sfxFilename}`] : undefined;
      const activeSfxFilename =
        opts.sfxFilename && (!sfxEntry || sfxEntry.exists) ? opts.sfxFilename : undefined;

      setRenderProgress(5);
      setRenderStage(`Starting FFmpeg render for ${orderedClips.length} scene clip${orderedClips.length === 1 ? '' : 's'}...`);

      const job = await apiStartRender({
        storyId,
        clips: orderedClips.map((c) => ({
          filename: c.filename,
          trimStartSec: Math.max(0, Number(c.trimStartSec) || 0),
          trimEndSec:
            c.trimEndSec > c.trimStartSec ? Number(c.trimEndSec) : Math.max(0, Number(c.durationSec) || 0),
          volume: Math.min(2, Math.max(0, Number.isFinite(c.volume) ? c.volume : 1)),
          durationSec: Math.max(0, Number(c.durationSec) || 0),
          hasAudio: Boolean(c.hasAudio),
        })),
        resolutionPreset: opts.resolutionPreset,
        fps: Math.min(60, Math.max(15, Math.round(opts.fps || 30))),
        transition: opts.transition,
        transitionDurationSec: opts.transitionDurationSec,
        bgmFilename: activeBgmFilename,
        bgmVolume: opts.bgmVolume,
        sfxFilename: activeSfxFilename,
        sfxVolume: opts.sfxVolume,
        narrationFilename: opts.narrationFilename,
        narrationVolume: opts.narrationVolume,
        normalizeAudio: opts.normalizeAudio,
      });

      if (renderPollRef.current) window.clearInterval(renderPollRef.current);

      let pollInFlight = false;
      let consecutivePollErrors = 0;
      const MAX_CONSECUTIVE_POLL_ERRORS = 6;

      renderPollRef.current = window.setInterval(() => {
        if (pollInFlight) return;
        pollInFlight = true;
        void (async () => {
          try {
            const latest = await apiGetRenderJob(job.jobId);
            consecutivePollErrors = 0;
            setRenderProgress(latest.progress);
            setRenderStage(latest.stage);

            if (latest.status === 'ready' && latest.output) {
              if (renderPollRef.current) window.clearInterval(renderPollRef.current);
              renderPollRef.current = null;
              setRendering(false);
              setRenderProgress(100);
              setRenderStage('Render complete');

              const output = latest.output;
              setMediaUrls((prev) => ({
                ...prev,
                [`renders/${output.filename}`]: {
                  url: output.url,
                  exists: true,
                },
              }));

              const finalPayload = {
                filename: output.filename,
                durationSec: output.durationSec,
                width: output.width,
                height: output.height,
                fps: output.fps,
                sizeBytes: output.sizeBytes,
                resolutionPreset: opts.resolutionPreset,
                transition: opts.transition,
                bgmFilename: activeBgmFilename || '',
                bgmOriginalName: activeBgmFilename ? opts.bgmOriginalName || '' : '',
                bgmVolume: opts.bgmVolume,
                sfxFilename: activeSfxFilename || '',
                sfxOriginalName: activeSfxFilename ? opts.sfxOriginalName || '' : '',
                sfxVolume: opts.sfxVolume,
                normalizeAudio: opts.normalizeAudio,
                status: 'ready' as const,
                approved: false,
                approvedAt: '',
                errorMessage: '',
              };

              try {
                const savedFinal = await saveFinalVideo(user.uid, storyId, finalPayload);
                if (!wasPublished) {
                  await updateStoryProgress(storyId, { status: 'video_rendered' });
                  patchStoryInState(storyId, { status: 'video_rendered' });
                }
                setFinalVideosByStory((prev) => ({ ...prev, [storyId]: savedFinal }));
                setWorkspace((prev) =>
                  prev && prev.story.id === storyId ? { ...prev, finalVideo: savedFinal } : prev,
                );
                toast.success('Final MP4 rendered! Preview it and click APPROVE when ready.');
              } catch (saveErr) {
                const localFinal = {
                  id: `final_${storyId}`,
                  ownerId: user.uid,
                  storyId,
                  ...finalPayload,
                  createdAt: null,
                  updatedAt: null,
                };
                setWorkspace((prev) =>
                  prev && prev.story.id === storyId ? { ...prev, finalVideo: localFinal } : prev,
                );
                toast.warning(
                  `Video rendered and is ready to download, but saving metadata failed: ${extractErrorMessage(saveErr, 'Please retry.')}`,
                );
              }
            } else if (latest.status === 'failed') {
              if (renderPollRef.current) window.clearInterval(renderPollRef.current);
              renderPollRef.current = null;
              setRendering(false);
              const errText = latest.error || 'FFmpeg render failed.';
              setRenderError(errText);
              toast.error(errText);
            }
          } catch (pollErr) {
            consecutivePollErrors += 1;
            const msg = extractErrorMessage(pollErr, 'Lost connection while polling render job.');
            const isNotFound = /not found/i.test(msg);
            if (isNotFound || consecutivePollErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
              if (renderPollRef.current) window.clearInterval(renderPollRef.current);
              renderPollRef.current = null;
              setRendering(false);
              const friendly = isNotFound
                ? 'Render job was interrupted because the server restarted. Please click render again.'
                : msg;
              setRenderError(friendly);
              toast.error(friendly);
            } else if (consecutivePollErrors >= 2) {
              setRenderStage(`Reconnecting to render status (${consecutivePollErrors}/${MAX_CONSECUTIVE_POLL_ERRORS})...`);
            }
          } finally {
            pollInFlight = false;
          }
        })();
      }, 1200);
    } catch (err) {
      setRendering(false);
      const msg = extractErrorMessage(err, 'Unable to start FFmpeg render.');
      setRenderError(msg);
      toast.error(msg);
    }
  }

  // ---------- Metadata, Thumbnail, Schedule & YouTube Upload Handlers ----------

  async function handleGenerateMetadata() {
    if (!user || !workspace) return;
    setGeneratingMetadata(true);
    try {
      const generated = await apiGenerateMetadata({
        storyTitle: workspace.story.title,
        idea: workspace.story.idea,
        category: workspace.story.category,
        language: workspace.story.language,
        targetAudience: workspace.story.targetAudience,
        targetDurationSec: workspace.finalVideo?.durationSec || workspace.story.targetDurationSec,
        scriptText:
          workspace.script?.fullScript ||
          workspace.scenes.map((s) => `${s.title}: ${s.dialogue}`).join('\n') ||
          workspace.story.idea,
        punchline: workspace.script?.endingPunchline || '',
        channelHandle: targetHandle,
        location: workspace.story.location,
        episodeNumber: workspace.story.episodeNumber,
      });

      const saved = await saveMetadata(user.uid, workspace.story.id, {
        ...generated,
        approved: false,
      });
      setMetadataByStory((prev) => ({ ...prev, [workspace.story.id]: saved }));
      setWorkspace((prev) => (prev ? { ...prev, metadata: saved } : prev));
      toast.success('SEO metadata generated. Review and approve before uploading.');
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Metadata generation failed.'));
    } finally {
      setGeneratingMetadata(false);
    }
  }

  async function handleSaveMetadata(
    draft: Omit<MetadataDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
    silent?: boolean,
  ) {
    if (!user || !workspace) return;
    const saved = await saveMetadata(user.uid, workspace.story.id, draft);
    setMetadataByStory((prev) => ({ ...prev, [workspace.story.id]: saved }));
    setWorkspace((prev) => (prev ? { ...prev, metadata: saved } : prev));
    if (!silent) toast.success('Metadata saved.');
  }

  async function handleApproveForPublishing(
    draft: Omit<MetadataDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
  ) {
    if (!user || !workspace) return;
    const savedMeta = await saveMetadata(user.uid, workspace.story.id, {
      ...draft,
      approved: true,
    });
    let approvedAt = workspace.finalVideo?.approvedAt || '';
    if (workspace.finalVideo) {
      approvedAt = await approveFinalVideoDoc(workspace.story.id);
    }
    if (workspace.story.status !== 'published') {
      await updateStoryProgress(workspace.story.id, { status: 'video_approved' });
      patchStoryInState(workspace.story.id, { status: 'video_approved' });
    }
    setMetadataByStory((prev) => ({ ...prev, [workspace.story.id]: savedMeta }));
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            metadata: savedMeta,
            finalVideo: prev.finalVideo
              ? { ...prev.finalVideo, status: 'approved', approved: true, approvedAt }
              : null,
          }
        : prev,
    );
    toast.success('Video and metadata approved for publishing.');
  }

  async function handleUploadThumbnail(file: File, prompt?: string) {
    if (!user || !workspace) return;
    setUploadingThumbnail(true);
    try {
      const oldThumb = workspace.thumbnail;
      const uploaded = await apiUploadThumbnail(file);
      const saved = await saveThumbnail(user.uid, workspace.story.id, {
        filename: uploaded.filename,
        originalName: uploaded.originalName,
        mimeType: uploaded.mimeType,
        sizeBytes: uploaded.sizeBytes,
        width: uploaded.width,
        height: uploaded.height,
        prompt: prompt || workspace.metadata?.thumbnailPrompt || '',
        source: 'upload',
        approved: false,
      });
      if (oldThumb && oldThumb.filename !== uploaded.filename) {
        await deleteMediaFile('thumbnails', oldThumb.filename).catch(() => {});
      }
      setMediaUrls((prev) => ({
        ...prev,
        [`thumbnails/${uploaded.filename}`]: { url: uploaded.url, exists: true },
      }));
      setWorkspace((prev) => (prev ? { ...prev, thumbnail: saved } : prev));
      if (uploaded.exceedsYouTube2Mb) {
        toast.warning(
          'Thumbnail exceeds YouTube’s 2 MB custom thumbnail limit. Compress or resize below 2 MB before uploading.',
        );
      } else {
        toast.success('Thumbnail uploaded. Review and approve it before publishing.');
      }
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Thumbnail upload failed.'));
    } finally {
      setUploadingThumbnail(false);
    }
  }

  async function handleSetThumbnailApproval(approved: boolean, prompt?: string) {
    if (!workspace?.thumbnail) return;
    await updateThumbnailApproval(workspace.story.id, approved, prompt);
    setWorkspace((prev) =>
      prev && prev.thumbnail
        ? {
            ...prev,
            thumbnail: {
              ...prev.thumbnail,
              approved,
              ...(prompt !== undefined ? { prompt } : {}),
            },
          }
        : prev,
    );
  }

  async function handleSaveSchedule(
    sched: Omit<PublishingScheduleDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
  ) {
    if (!user || !workspace) return;
    const saved = await savePublishingSchedule(user.uid, workspace.story.id, sched);
    setWorkspace((prev) => (prev ? { ...prev, schedule: saved } : prev));
    setAllSchedules((prev) => {
      const without = prev.filter((p) => p.id !== saved.id);
      return [saved, ...without];
    });
    if (sched.mode === 'schedule' && sched.scheduledAtUtc && workspace.story.status !== 'published') {
      await updateStoryProgress(workspace.story.id, { scheduledAtUtc: sched.scheduledAtUtc });
      patchStoryInState(workspace.story.id, { scheduledAtUtc: sched.scheduledAtUtc });
    }
  }

  async function handleUploadToYouTube(params: {
    mode: 'now' | 'schedule';
    privacyStatus: 'private' | 'unlisted' | 'public';
    scheduledAtUtc?: string;
    retry?: boolean;
    metadataOverride?: { title: string; description: string; tags: string[] };
  }) {
    if (!user || !workspace || !workspace.finalVideo || !workspace.metadata) {
      toast.error('Approve both the rendered video and SEO metadata before uploading.');
      return;
    }
    if (ytStatus?.status !== 'connected' || !ytStatus.channel) {
      toast.error('Connect your YouTube channel before uploading.');
      return;
    }
    if (launchingUploadRef.current || (activeUploadJob?.status === 'uploading' && !params.retry)) {
      return;
    }

    launchingUploadRef.current = true;
    const storyId = workspace.story.id;
    const channelId = ytStatus.channel.channelId;
    const channelHandle = ytStatus.channel.handle;
    const effectivePrivacy = params.mode === 'schedule' ? 'private' : params.privacyStatus;

    if (params.retry || !idempotencyKeysRef.current[storyId]) {
      idempotencyKeysRef.current[storyId] = `jjk_${storyId}_${crypto.randomUUID().slice(0, 12)}`;
    }
    const idempotencyKey = idempotencyKeysRef.current[storyId];
    const priorRetries = workspace.uploads.length;

    const uploadTitle = (params.metadataOverride?.title ?? workspace.metadata.seoTitle).trim();
    const uploadDescription = params.metadataOverride?.description ?? workspace.metadata.description;
    const uploadTags = params.metadataOverride?.tags ?? workspace.metadata.tags;

    let uploadRec: YouTubeUploadDoc | null = null;

    setActiveUploadJob({
      jobId: `pending_${idempotencyKey}`,
      storyId,
      idempotencyKey,
      status: 'uploading',
      progress: 2,
      stage: 'Preparing YouTube upload session...',
      processingStatus: 'uploading',
      privacyStatus: effectivePrivacy,
      scheduledPublishAtUtc: params.mode === 'schedule' ? params.scheduledAtUtc : undefined,
      thumbnailUploaded: false,
      channelId,
      channelHandle,
    });

    try {
      uploadRec = await createYouTubeUploadRecord(user.uid, {
        storyId,
        idempotencyKey,
        channelId,
        channelHandle,
        uploadStatus: 'uploading',
        processingStatus: 'uploading',
        privacyStatus: effectivePrivacy,
        scheduledPublishAtUtc: params.mode === 'schedule' ? params.scheduledAtUtc || '' : '',
        thumbnailUploaded: false,
        errorMessage: '',
        retryCount: params.retry ? priorRetries : 0,
      });

      const createdRec = uploadRec;
      setWorkspace((prev) =>
        prev && prev.story.id === storyId ? { ...prev, uploads: [createdRec, ...prev.uploads] } : prev,
      );
      setAllUploads((prev) => [createdRec, ...prev]);

      const categoryId =
        workspace.story.category === 'General Comedy' ||
        workspace.story.category === 'World Explorer Comedy'
          ? '23' // Comedy
          : workspace.story.category === 'Educational'
            ? '27' // Education
            : '1'; // Film & Animation

      const job = await apiStartYouTubeUpload({
        storyId,
        idempotencyKey,
        videoFilename: workspace.finalVideo.filename,
        thumbnailFilename: workspace.thumbnail?.approved ? workspace.thumbnail.filename : undefined,
        title: uploadTitle || workspace.story.title,
        description: uploadDescription,
        tags: uploadTags,
        categoryId,
        language: workspace.story.language,
        mode: params.mode,
        privacyStatus: effectivePrivacy,
        scheduledAtUtc: params.mode === 'schedule' ? params.scheduledAtUtc : undefined,
      });

      setActiveUploadJob(job);

      if (uploadPollRef.current) window.clearInterval(uploadPollRef.current);
      let consecutivePollErrors = 0;
      let pollInFlight = false;
      const uploadRecId = createdRec.id;
      const scheduleTz = workspace.schedule?.timezone;

      uploadPollRef.current = window.setInterval(() => {
        if (pollInFlight) return;
        pollInFlight = true;
        void (async () => {
          try {
            const latest = await apiGetYouTubeUploadJob(job.jobId);
            consecutivePollErrors = 0;
            setActiveUploadJob(latest);

            if (
              latest.status === 'uploaded' ||
              latest.status === 'scheduled' ||
              latest.status === 'published'
            ) {
              if (uploadPollRef.current) window.clearInterval(uploadPollRef.current);
              uploadPollRef.current = null;

              const finalStoryStatus =
                latest.status === 'scheduled' ? 'scheduled' : 'published';

              await updateYouTubeUploadRecord(uploadRecId, {
                youtubeVideoId: latest.youtubeVideoId || '',
                youtubeUrl: latest.youtubeUrl || '',
                uploadStatus: latest.status,
                processingStatus: latest.processingStatus,
                privacyStatus: latest.privacyStatus,
                scheduledPublishAtUtc: latest.scheduledPublishAtUtc || '',
                thumbnailUploaded: latest.thumbnailUploaded,
                errorMessage: latest.error || '',
              }).catch(() => {});

              await updateStoryProgress(storyId, {
                status: finalStoryStatus,
                latestYoutubeUrl: latest.youtubeUrl || '',
                ...(latest.scheduledPublishAtUtc
                  ? { scheduledAtUtc: latest.scheduledPublishAtUtc }
                  : {}),
              }).catch(() => {});
              patchStoryInState(storyId, {
                status: finalStoryStatus,
                latestYoutubeUrl: latest.youtubeUrl || '',
                ...(latest.scheduledPublishAtUtc
                  ? { scheduledAtUtc: latest.scheduledPublishAtUtc }
                  : {}),
              });

              if (scheduleTz) {
                await savePublishingSchedule(user.uid, storyId, {
                  mode: params.mode,
                  scheduledAtUtc: params.scheduledAtUtc || '',
                  timezone: scheduleTz,
                  privacyStatus: latest.privacyStatus,
                  confirmed: true,
                  status: 'uploaded',
                }).catch(() => {});
              }

              await loadHistoryCaches(user.uid).catch(() => {});
              setWorkspace((prev) =>
                prev && prev.story.id === storyId
                  ? {
                      ...prev,
                      uploads: prev.uploads.map((u) =>
                        u.id === uploadRecId
                          ? {
                              ...u,
                              youtubeVideoId: latest.youtubeVideoId,
                              youtubeUrl: latest.youtubeUrl,
                              uploadStatus: latest.status,
                              processingStatus: latest.processingStatus,
                              privacyStatus: latest.privacyStatus,
                              scheduledPublishAtUtc: latest.scheduledPublishAtUtc,
                              thumbnailUploaded: latest.thumbnailUploaded,
                              errorMessage: latest.error,
                            }
                          : u,
                      ),
                    }
                  : prev,
              );

              toast.success(
                latest.status === 'scheduled'
                  ? 'Confirmed! Video uploaded and scheduled on YouTube.'
                  : 'Confirmed! Video uploaded to YouTube.',
              );
              if (latest.thumbnailWarning) {
                toast.warning(latest.thumbnailWarning);
              }
            } else if (latest.status === 'failed') {
              if (uploadPollRef.current) window.clearInterval(uploadPollRef.current);
              uploadPollRef.current = null;
              const errMsg = latest.error || 'YouTube upload failed.';
              await updateYouTubeUploadRecord(uploadRecId, {
                uploadStatus: 'failed',
                processingStatus: 'failed',
                errorMessage: errMsg,
              }).catch(() => {});
              await updateStoryProgress(storyId, { status: 'upload_failed' }).catch(() => {});
              patchStoryInState(storyId, { status: 'upload_failed' });
              setWorkspace((prev) =>
                prev && prev.story.id === storyId
                  ? {
                      ...prev,
                      uploads: prev.uploads.map((u) =>
                        u.id === uploadRecId
                          ? { ...u, uploadStatus: 'failed', errorMessage: errMsg }
                          : u,
                      ),
                    }
                  : prev,
              );
              toast.error(errMsg);
            }
          } catch (pollErr) {
            const pollMsg = extractErrorMessage(pollErr, 'Error checking YouTube upload progress.');
            const isJobGone =
              /\b404\b/i.test(pollMsg) || /upload job not found/i.test(pollMsg);
            consecutivePollErrors += 1;

            if (isJobGone || consecutivePollErrors >= 6) {
              if (uploadPollRef.current) window.clearInterval(uploadPollRef.current);
              uploadPollRef.current = null;
              const finalErr = isJobGone
                ? 'Upload job was interrupted (server restarted). Check YouTube Studio or retry the upload.'
                : `Lost connection while checking upload status: ${pollMsg}`;

              setActiveUploadJob((prev) =>
                prev
                  ? {
                      ...prev,
                      status: 'failed',
                      stage: 'Upload interrupted',
                      error: finalErr,
                    }
                  : null,
              );
              await updateYouTubeUploadRecord(uploadRecId, {
                uploadStatus: 'failed',
                processingStatus: 'failed',
                errorMessage: finalErr,
              }).catch(() => {});
              await updateStoryProgress(storyId, { status: 'upload_failed' }).catch(() => {});
              patchStoryInState(storyId, { status: 'upload_failed' });
              setWorkspace((prev) =>
                prev && prev.story.id === storyId
                  ? {
                      ...prev,
                      uploads: prev.uploads.map((u) =>
                        u.id === uploadRecId
                          ? { ...u, uploadStatus: 'failed', errorMessage: finalErr }
                          : u,
                      ),
                    }
                  : prev,
              );
              toast.error(finalErr);
            }
          } finally {
            pollInFlight = false;
          }
        })();
      }, 1500);
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to start YouTube upload.');
      setActiveUploadJob({
        jobId: `failed_${idempotencyKey}`,
        storyId,
        idempotencyKey,
        status: 'failed',
        progress: 0,
        stage: 'Upload failed',
        processingStatus: 'failed',
        privacyStatus: effectivePrivacy,
        scheduledPublishAtUtc: params.mode === 'schedule' ? params.scheduledAtUtc : undefined,
        thumbnailUploaded: false,
        channelId,
        channelHandle,
        error: msg,
      });
      if (uploadRec) {
        const failedRecId = uploadRec.id;
        await updateYouTubeUploadRecord(failedRecId, {
          uploadStatus: 'failed',
          processingStatus: 'failed',
          errorMessage: msg,
        }).catch(() => {});
        setWorkspace((prev) =>
          prev && prev.story.id === storyId
            ? {
                ...prev,
                uploads: prev.uploads.map((u) =>
                  u.id === failedRecId ? { ...u, uploadStatus: 'failed', errorMessage: msg } : u,
                ),
              }
            : prev,
        );
      }
      await updateStoryProgress(storyId, { status: 'upload_failed' }).catch(() => {});
      patchStoryInState(storyId, { status: 'upload_failed' });
      toast.error(msg);
    } finally {
      launchingUploadRef.current = false;
    }
  }

  async function handleRefreshVideoStatus(uploadId: string, youtubeVideoId: string) {
    try {
      const st = await apiCheckYouTubeVideoStatus(youtubeVideoId);
      const nextUploadStatus: YouTubeUploadDoc['uploadStatus'] = st.publishAt
        ? 'scheduled'
        : st.uploadStatus === 'processed' || st.processingStatus === 'succeeded'
          ? 'published'
          : 'uploaded';
      await updateYouTubeUploadRecord(uploadId, {
        processingStatus: st.processingStatus,
        privacyStatus:
          st.privacyStatus === 'public' || st.privacyStatus === 'unlisted'
            ? st.privacyStatus
            : 'private',
        uploadStatus: nextUploadStatus,
        errorMessage: st.failureReason || '',
      }).catch(() => {
        // Ignore if record is already locked in terminal published+succeeded state
      });
      setAllUploads((prev) =>
        prev.map((u) =>
          u.id === uploadId
            ? {
                ...u,
                processingStatus: st.processingStatus,
                uploadStatus: nextUploadStatus,
                errorMessage: st.failureReason || u.errorMessage,
              }
            : u,
        ),
      );
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              uploads: prev.uploads.map((u) =>
                u.id === uploadId
                  ? {
                      ...u,
                      processingStatus: st.processingStatus,
                      uploadStatus: nextUploadStatus,
                      errorMessage: st.failureReason || u.errorMessage,
                    }
                  : u,
              ),
            }
          : prev,
      );
      toast.success(`YouTube processing status: ${st.processingStatus}`);
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Could not fetch video processing status.'));
    }
  }

  async function handleDeleteDraft(storyId: string) {
    await deleteStoryDraft(storyId, user?.uid);
    const remaining = stories.filter((s) => s.id !== storyId);
    setStories(remaining);
    setAllSchedules((prev) => prev.filter((sc) => sc.storyId !== storyId));
    setMetadataByStory((prev) => {
      if (!(storyId in prev)) return prev;
      const next = { ...prev };
      delete next[storyId];
      return next;
    });
    setFinalVideosByStory((prev) => {
      if (!(storyId in prev)) return prev;
      const next = { ...prev };
      delete next[storyId];
      return next;
    });
    if (activeStoryId === storyId) {
      if (remaining.length > 0 && user) {
        await openWorkspaceForStory(user.uid, remaining[0]);
      } else {
        setActiveStoryId(null);
        setWorkspace(null);
      }
    }
    toast.success('Story deleted.');
  }

  async function handleSaveProfile(
    updates: Partial<
      Pick<
        UserProfileDoc,
        | 'displayName'
        | 'defaultLanguage'
        | 'defaultTimezone'
        | 'targetChannelHandle'
        | 'tamilVoiceJ'
        | 'tamilVoiceJK'
      >
    >,
  ) {
    if (!user || !profile) return;
    await updateUserProfile(user.uid, updates);
    const normalizedHandle = updates.targetChannelHandle
      ? updates.targetChannelHandle.trim().startsWith('@')
        ? updates.targetChannelHandle.trim()
        : `@${updates.targetChannelHandle.trim()}`
      : profile.targetChannelHandle;
    const nextProfile = { ...profile, ...updates, targetChannelHandle: normalizedHandle };
    setProfile(nextProfile);
    if (updates.targetChannelHandle) {
      await refreshYouTubeStatus(user.uid, normalizedHandle);
    }
  }

  async function handleUpdateCharacterVoice(
    characterId: string,
    voices: { englishVoice?: string; tamilVoice?: string },
  ) {
    await updateCharacterVoice(characterId, voices);
    setCharacters((prev) =>
      prev.map((c) => (c.id === characterId ? { ...c, ...voices } : c)),
    );
  }

  // ---------- Render Guards ----------

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F6F9] flex items-center justify-center">
        <p className="text-sm text-muted-foreground">Loading J &amp; JK Creators...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <StudioLoginGate onSignIn={() => void handleSignIn()} loading={signingIn} error={authError} />
        <Toaster position="bottom-right" richColors />
      </>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-[#F6F6F9] flex items-center justify-center">
        <p className="text-sm text-muted-foreground">Preparing your creator studio...</p>
      </div>
    );
  }

  const currentNavLabel = NAV_ITEMS.find((i) => i.id === nav)?.label || 'Studio';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-r border-border">
      <div className="h-16 px-5 flex items-center justify-between border-b border-border shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-violet-600 to-purple-600 flex items-center justify-center text-white font-display font-bold text-xs shrink-0">
            JK
          </div>
          <div className="min-w-0">
            <p className="font-display text-sm font-bold tracking-tight text-foreground truncate">
              J &amp; JK Creators
            </p>
            <p className="text-[11px] font-mono text-muted-foreground truncate">{targetHandle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-muted-foreground hover:bg-muted"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = nav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setNav(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-violet-50 text-violet-800'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-violet-700' : ''}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-border space-y-3 shrink-0 bg-[#FAFAFC]">
        <div className="space-y-1">
          <p className="text-[11px] font-medium text-muted-foreground">YouTube Upload Target</p>
          <p className="text-xs font-mono font-semibold text-foreground truncate">{targetHandle}</p>
          <StatusText
            label={
              ytStatus?.status === 'connected'
                ? ytStatus.channel?.isTargetVerified
                  ? 'Verified & Connected'
                  : 'Connected (Check handle)'
                : ytStatus?.status === 'revoked'
                  ? 'Token Revoked'
                  : 'Not Connected'
            }
            tone={
              ytStatus?.status === 'connected'
                ? ytStatus.channel?.isTargetVerified
                  ? 'green'
                  : 'amber'
                : ytStatus?.status === 'revoked'
                  ? 'red'
                  : 'neutral'
            }
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F6F9] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[82vw] h-full">{sidebarContent}</aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-border px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-md text-muted-foreground hover:bg-muted shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="font-display text-sm font-semibold text-foreground whitespace-nowrap shrink-0">
              {currentNavLabel}
            </span>
            {stories.length > 0 && (
              <div className="hidden sm:flex items-center gap-2 ml-2 pl-4 border-l border-border min-w-0">
                <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                  Episode
                </span>
                <Select
                  value={activeStoryId || undefined}
                  onValueChange={(id) => void handleSelectStory(id)}
                >
                  <SelectTrigger className="h-9 w-[220px] md:w-[270px] text-xs">
                    <SelectValue placeholder="Select active episode" />
                  </SelectTrigger>
                  <SelectContent>
                    {stories.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.episodeNumber ? `Ep ${s.episodeNumber}: ` : ''}
                        {s.title} ({s.language})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Button
              size="sm"
              variant={nav === 'memes' ? 'default' : 'outline'}
              onClick={() => setNav('memes')}
              className="whitespace-nowrap shrink-0"
            >
              <Laugh className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Funny Memes</span>
              <span className="sm:hidden">Memes</span>
            </Button>
            <Button
              size="sm"
              variant={nav === 'shorts' ? 'default' : 'outline'}
              onClick={() => setNav('shorts')}
              className="whitespace-nowrap shrink-0"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">YouTube Shorts</span>
              <span className="sm:hidden">Shorts</span>
            </Button>
            <div className="hidden md:flex items-center gap-2.5 min-w-0">
              {user.photoURL && (
                <img
                  src={user.photoURL}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className="h-7 w-7 rounded-full object-cover border border-border shrink-0"
                />
              )}
              <span className="text-xs font-medium text-foreground max-w-[160px] truncate whitespace-nowrap">
                {profile.displayName}
              </span>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void handleSignOut()}
              className="whitespace-nowrap shrink-0 text-muted-foreground hover:text-foreground"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {nav === 'studio' && (
            <StudioView
              profile={profile}
              stories={stories}
              activeStoryId={activeStoryId}
              ytStatus={ytStatus}
              ytLoading={ytLoading}
              providerStatus={providerStatus}
              onConnectYouTube={handleConnectYouTube}
              onDisconnectYouTube={handleDisconnectYouTube}
              onRefreshYouTube={() => refreshYouTubeStatus(user.uid, targetHandle)}
              onCreateStory={handleCreateStory}
              onOpenStory={(id, tab) => void handleSelectStory(id, tab)}
              onDeleteStory={handleDeleteDraft}
              characters={characters}
            />
          )}

          {nav === 'comedy-engine' && (
            <ComedyStoryEngineView
              uid={user.uid}
              profile={profile}
              characters={characters}
              providerStatus={providerStatus}
              onEpisodeSaved={async (created) => {
                setStories((prev) => [created, ...prev]);
                await openWorkspaceForStory(user.uid, created);
                setNav('script-scenes');
              }}
              onShortSaved={() => {
                setNav('shorts');
              }}
            />
          )}

          {nav === 'characters' && (
            <CharacterLibraryView
              characters={characters}
              onCharacterUpdated={(updated) => {
                setCharacters((prev) =>
                  prev.map((c) => (c.id === updated.id ? updated : c)),
                );
              }}
              notify={(message, tone) => {
                if (tone === 'error') toast.error(message);
                else if (tone === 'success') toast.success(message);
                else toast(message);
              }}
            />
          )}

          {nav === 'shorts' && (
            <YouTubeShortsView
              uid={user.uid}
              profile={profile}
              characters={characters}
              targetHandle={targetHandle}
              ytStatus={ytStatus}
              providerStatus={providerStatus}
              onConnectYouTube={handleConnectYouTube}
              seedFromMeme={pendingShortSeed}
              onSeedConsumed={() => setPendingShortSeed(null)}
            />
          )}

          {nav === 'memes' && (
            <MemeGeneratorView
              uid={user.uid}
              targetHandle={targetHandle}
              ytStatus={ytStatus}
              providerStatus={providerStatus}
              onConnectYouTube={handleConnectYouTube}
              onUseForShort={(seed) => {
                setPendingShortSeed(seed);
                setNav('shorts');
              }}
            />
          )}

          {nav === 'script-scenes' && (
            <ScriptScenesView
              workspace={workspace}
              mediaUrls={mediaUrls}
              providerStatus={providerStatus}
              generatingScript={generatingScript}
              polishingScript={polishingScript}
              approvingScript={approvingScript}
              generatingScenes={generatingScenes}
              deduplicatingScenes={deduplicatingScenes}
              uploadingSceneId={uploadingSceneId}
              uploadProgress={uploadProgress}
              onGenerateScript={(provider) =>
                workspace
                  ? runGenerateScriptForStory(
                      workspace.story,
                      workspace.script?.version || 0,
                      provider,
                    )
                  : Promise.resolve()
              }
              onPolishScript={handlePolishScript}
              onSaveScript={handleSaveScript}
              onApproveScript={handleApproveScript}
              onGenerateScenes={() => handleGenerateScenes()}
              onDeduplicateScenes={handleDeduplicateScenes}
              onAddScene={handleAddScene}
              onUpdateScene={handleUpdateScene}
              onDeleteScene={handleDeleteScene}
              onReorderScene={handleReorderScene}
              onUploadSceneVideo={handleUploadSceneVideo}
              onBatchUploadSceneVideos={handleBatchUploadSceneVideos}
              onDeleteSceneVideo={handleDeleteSceneVideo}
              onToggleSceneVideoApproval={handleToggleSceneVideoApproval}
              onGoToStudio={() => setNav('studio')}
              onGoToVideoEditor={() => setNav('video-editor')}
            />
          )}

          {nav === 'video-editor' && (
            <VideoEditorView
              workspace={workspace}
              mediaUrls={mediaUrls}
              rendering={rendering}
              renderProgress={renderProgress}
              renderStage={renderStage}
              renderError={renderError}
              uploadingSceneId={uploadingSceneId}
              uploadProgress={uploadProgress}
              deduplicatingScenes={deduplicatingScenes}
              onDeduplicateScenes={handleDeduplicateScenes}
              onUploadSceneVideo={handleUploadSceneVideo}
              onBatchUploadSceneVideos={handleBatchUploadSceneVideos}
              onApproveAllSceneVideos={handleApproveAllSceneVideos}
              onUpdateClipControls={handleUpdateClipControls}
              onStartRender={handleStartRender}
              onOpenApprovalModal={() => {
                setActiveUploadJob(null);
                setApprovalOpen(true);
              }}
              onGoToScenes={() => setNav('script-scenes')}
              onGoToStudio={() => setNav('studio')}
            />
          )}

          {nav === 'metadata' && (
            <MetadataView
              workspace={workspace}
              targetChannelHandle={targetHandle}
              mediaUrls={mediaUrls}
              generatingMetadata={generatingMetadata}
              uploadingThumbnail={uploadingThumbnail}
              onGenerateMetadata={handleGenerateMetadata}
              onSaveMetadata={handleSaveMetadata}
              onUploadThumbnail={handleUploadThumbnail}
              onSetThumbnailApproval={handleSetThumbnailApproval}
              onGoToStudio={() => setNav('studio')}
              onGoToSchedule={() => setNav('schedule')}
            />
          )}

          {nav === 'schedule' && (
            <ScheduleView
              workspace={workspace}
              stories={stories}
              schedules={allSchedules}
              defaultTimezone={profile.defaultTimezone || 'UTC'}
              targetChannelHandle={targetHandle}
              ytStatus={ytStatus}
              onSaveSchedule={handleSaveSchedule}
              onOpenApprovalModal={() => {
                setActiveUploadJob(null);
                setApprovalOpen(true);
              }}
              onOpenStory={(id) => void handleSelectStory(id)}
              onConnectYouTube={handleConnectYouTube}
              onGoToStudio={() => setNav('studio')}
              onGoToEditor={() => setNav('video-editor')}
            />
          )}

          {nav === 'history' && (
            <HistoryView
              stories={stories}
              uploads={allUploads}
              metadataByStory={metadataByStory}
              finalVideosByStory={finalVideosByStory}
              mediaUrls={mediaUrls}
              defaultTimezone={profile.defaultTimezone || 'UTC'}
              onRefreshHistory={async () => {
                const fresh = await listUserStories(user.uid);
                setStories(fresh);
                await loadHistoryCaches(user.uid);
                toast.success('History refreshed.');
              }}
              onReopenDraft={(id) => void handleSelectStory(id, 'script-scenes')}
              onOpenApprovalForStory={async (id) => {
                const target = stories.find((s) => s.id === id);
                if (!target) return;
                await openWorkspaceForStory(user.uid, target);
                setActiveUploadJob(null);
                setApprovalOpen(true);
              }}
              onRefreshYouTubeStatus={handleRefreshVideoStatus}
              onDeleteDraft={handleDeleteDraft}
            />
          )}

          {nav === 'settings' && (
            <SettingsView
              profile={profile}
              characters={characters}
              ytStatus={ytStatus}
              ytLoading={ytLoading}
              providerStatus={providerStatus}
              onSaveProfile={handleSaveProfile}
              onUpdateCharacterVoice={handleUpdateCharacterVoice}
              onConnectYouTube={handleConnectYouTube}
              onDisconnectYouTube={handleDisconnectYouTube}
              onRefreshYouTube={() => refreshYouTubeStatus(user.uid, targetHandle)}
            />
          )}
        </main>
      </div>

      {/* Final Video Approval, SEO, Thumbnail, Schedule & YouTube Upload Modal */}
      {workspace && (
        <ApprovalModal
          open={approvalOpen}
          onOpenChange={setApprovalOpen}
          workspace={workspace}
          defaultTimezone={profile.defaultTimezone || 'UTC'}
          targetChannelHandle={targetHandle}
          ytStatus={ytStatus}
          mediaUrls={mediaUrls}
          generatingMetadata={generatingMetadata}
          uploadingThumbnail={uploadingThumbnail}
          activeUploadJob={activeUploadJob}
          onGenerateMetadata={handleGenerateMetadata}
          onSaveMetadata={handleSaveMetadata}
          onApproveForPublishing={handleApproveForPublishing}
          onUploadThumbnail={handleUploadThumbnail}
          onSetThumbnailApproval={handleSetThumbnailApproval}
          onSaveSchedule={handleSaveSchedule}
          onUploadToYouTube={handleUploadToYouTube}
          onRefreshVideoStatus={handleRefreshVideoStatus}
          onConnectYouTube={handleConnectYouTube}
        />
      )}

      <Toaster position="bottom-right" richColors />
    </div>
  );
}

export default App;
