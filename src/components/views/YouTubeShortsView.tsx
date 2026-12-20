import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/controls';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { StatusText } from '@/components/StatusText';
import { CharacterCastSelector } from '@/components/studio/CharacterCastSelector';
import {
  apiCheckYouTubeVideoStatus,
  apiEnhanceShortRender,
  apiGenerateShortScript,
  apiGetRenderJob,
  apiGetYouTubeUploadJob,
  apiPromoteShortRender,
  apiStartRender,
  apiStartYouTubeUpload,
  apiSynthesizeVoicePreview,
  apiUploadSceneVideo,
  deleteMediaFile,
  signMediaUrls,
  stopActiveAudioPreview,
  type ShortAIModel,
  type YouTubeUploadJobDTO,
} from '@/lib/api';
import {
  deleteYouTubeShortDoc,
  listUserShorts,
  saveYouTubeShort,
} from '@/lib/firestore';
import { formatBytes } from '@/lib/utils';
import { sanitizeCompleteFlowPrompt } from '@/lib/flowClipRules';
import {
  ASSET_J_SHEET,
  ASSET_MEERA_SHEET,
  ASSET_RAM_SHEET,
  ASSET_SIVA_SHEET,
  DEFAULT_TARGET_HANDLE,
  MAX_FLOW_CLIP_SECONDS,
  ORIGINAL_CHARACTERS,
  type CharacterDoc,
  type CharacterSelectionMode,
  type ProviderStatusMap,
  type ShortClipPrompt,
  type ShortSourceClip,
  type StoryLanguage,
  type UserProfileDoc,
  type YouTubeShortDoc,
  type YouTubeShortStatus,
  type YouTubeStatusResponse,
} from '@/types/studio';

const SHORT_VIBES = [
  'Random Comedy (Surprise Me)',
  'Quick Standalone Comedy',
  'Chennai Conversational Banter',
  'Village-Flavoured Comedy',
  'Cinema Parody & Dramatic Exaggeration',
  'Wordplay & Double Meaning',
  'Relatable Daily Gag',
  'Roast Battle & Banter',
  'Food & Snack Theft',
  'Expectation vs Reality',
  'Savage Comeback & Counter',
  'Overreaction & Drama',
  'Lazy Excuses & Procrastination',
  'Phone, Wi-Fi & Battery Panic',
  'Budget vs Luxury Mindset',
  'Silly Misunderstanding',
  'Slapstick Cartoon Chaos',
  'Surprise Twist Loop',
  'Funny Comparison Gag',
  'Mind-Blowing Mini Fact',
  'Bible Short Thought',
];

const SHORT_DURATIONS = [20, 30, 40, 45, 50, 60] as const;
const MIN_SHORT_SEC = 20;
const MAX_SHORT_SEC = 60;
const MAX_SHORT_CLIPS = 8;

const SHORT_MODEL_OPTIONS: Array<{
  id: ShortAIModel;
  label: string;
  sublabel: string;
  statusKey: keyof ProviderStatusMap;
  envVar: string;
}> = [
  {
    id: 'gemini',
    label: 'Gemini Flash',
    sublabel: 'Default · Tamil humor',
    statusKey: 'gemini',
    envVar: 'GEMINI_API_KEY',
  },
  {
    id: 'gemini-lite',
    label: 'Gemini Lite',
    sublabel: 'Fast · High-demand backup',
    statusKey: 'gemini',
    envVar: 'GEMINI_API_KEY',
  },
  {
    id: 'openai',
    label: 'ChatGPT',
    sublabel: 'GPT-4o mini · Punchy',
    statusKey: 'openai',
    envVar: 'OPENAI_API_KEY',
  },
  {
    id: 'anthropic',
    label: 'Claude',
    sublabel: '3.5 Haiku · Natural banter',
    statusKey: 'anthropic',
    envVar: 'ANTHROPIC_API_KEY',
  },
];

function safeParseJson<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as T;
    return Array.isArray(fallback) ? (Array.isArray(parsed) ? parsed : fallback) : parsed;
  } catch {
    return fallback;
  }
}

function resolveCharacterVoices(
  language: StoryLanguage,
  profile: UserProfileDoc,
  characters: CharacterDoc[],
): { voiceJ: string; voiceJK: string } {
  const charJ = characters.find((c) => c.code === 'J');
  const charMeera = characters.find((c) => c.code === 'MEERA');
  const origMeera = ORIGINAL_CHARACTERS.find((c) => c.code === 'MEERA');
  if (language === 'Tamil') {
    return {
      voiceJ:
        profile.tamilVoiceJ ||
        charJ?.tamilVoice ||
        ORIGINAL_CHARACTERS[0].defaultTamilVoice,
      voiceJK:
        profile.tamilVoiceJK ||
        charMeera?.tamilVoice ||
        origMeera?.defaultTamilVoice ||
        'Aoede (Tamil Playful)',
    };
  }
  return {
    voiceJ: charJ?.englishVoice || ORIGINAL_CHARACTERS[0].defaultEnglishVoice,
    voiceJK:
      charMeera?.englishVoice || origMeera?.defaultEnglishVoice || 'Aoede',
  };
}

function getStatusMeta(status: YouTubeShortStatus): {
  label: string;
  tone: 'neutral' | 'violet' | 'amber' | 'green' | 'red';
} {
  switch (status) {
    case 'published':
      return { label: 'Published', tone: 'green' };
    case 'scheduled':
      return { label: 'Scheduled', tone: 'green' };
    case 'approved':
      return { label: 'Approved for Upload', tone: 'green' };
    case 'video_ready':
      return { label: 'Ready for Review', tone: 'violet' };
    case 'script_ready':
      return { label: 'Script Ready', tone: 'violet' };
    case 'upload_failed':
      return { label: 'Upload Failed', tone: 'red' };
    default:
      return { label: 'Draft', tone: 'neutral' };
  }
}

function isVerticalRatio(width?: number, height?: number): boolean {
  return Boolean(width && height && height > width);
}

interface YouTubeShortsViewProps {
  uid: string;
  profile: UserProfileDoc;
  characters: CharacterDoc[];
  targetHandle: string;
  ytStatus: YouTubeStatusResponse | null;
  providerStatus: ProviderStatusMap;
  onConnectYouTube: () => Promise<void>;
  seedFromMeme?: {
    title: string;
    category: string;
    topic: string;
    suggestedDurationSec: number;
  } | null;
  onSeedConsumed?: () => void;
}

export function YouTubeShortsView({
  uid,
  profile,
  characters,
  targetHandle,
  ytStatus,
  providerStatus,
  onConnectYouTube,
  seedFromMeme,
  onSeedConsumed,
}: YouTubeShortsViewProps) {
  const defaultLang: StoryLanguage = profile.defaultLanguage === 'English' ? 'English' : 'Tamil';
  const channelHandle = targetHandle || DEFAULT_TARGET_HANDLE;

  const [shorts, setShorts] = useState<YouTubeShortDoc[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);

  // Editable draft fields (strictly standalone — never writes to stories/episodes!)
  const [language, setLanguage] = useState<StoryLanguage>(defaultLang);
  const [targetDurationSec, setTargetDurationSec] = useState<number>(20);
  const [vibe, setVibe] = useState<string>(SHORT_VIBES[0]);
  const [castMode, setCastMode] = useState<CharacterSelectionMode>('main');
  const [selectedChars, setSelectedChars] = useState<string[]>(['J', 'RAM', 'SIVA']);
  const [shortModel, setShortModel] = useState<ShortAIModel>('gemini');
  const [topic, setTopic] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [hook, setHook] = useState<string>('');
  const [fullScript, setFullScript] = useState<string>('');
  const [punchline, setPunchline] = useState<string>('');
  const [clips, setClips] = useState<ShortClipPrompt[]>([]);
  const [sourceClips, setSourceClips] = useState<ShortSourceClip[]>([]);

  // Prepared vertical MP4 in storage/renders/<uid>
  const [renderMeta, setRenderMeta] = useState<{
    filename: string;
    durationSec: number;
    width: number;
    height: number;
    fps: number;
    sizeBytes: number;
  } | null>(null);
  const [signedUrls, setSignedUrls] = useState<Record<string, { url: string; exists: boolean }>>({});

  // Review, SEO & Approval fields
  const [seoTitle, setSeoTitle] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [tagsText, setTagsText] = useState<string>('shorts, youtube shorts, Triple Circuit, Tamil comedy, 2d cartoon');
  const [hashtags, setHashtags] = useState<string[]>(['#Shorts', '#TripleCircuit']);
  const [privacyStatus, setPrivacyStatus] = useState<'private' | 'unlisted' | 'public'>('public');
  const [publishMode, setPublishMode] = useState<'now' | 'schedule'>('now');
  const [scheduledLocal, setScheduledLocal] = useState<string>('');
  const [checkVideo, setCheckVideo] = useState(false);
  const [checkMetadata, setCheckMetadata] = useState(false);
  const [approved, setApproved] = useState(false);
  const [approvedAt, setApprovedAt] = useState('');
  const [status, setStatus] = useState<YouTubeShortStatus>('draft');
  const [youtubeVideoId, setYoutubeVideoId] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Action states
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enhancingQuality, setEnhancingQuality] = useState<'hd' | '4k' | null>(null);
  const [copiedClip, setCopiedClip] = useState<number | null>(null);
  const [playingClipAudio, setPlayingClipAudio] = useState<number | null>(null);
  const [clipAudioUrls, setClipAudioUrls] = useState<Record<number, string>>({});

  const [uploadMode, setUploadMode] = useState<'single' | 'multi-clips'>('multi-clips');
  const [multiClipSlots, setMultiClipSlots] = useState<number>(2);
  const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [mergeTransition, setMergeTransition] = useState<'none' | 'fade' | 'dissolve'>('none');
  const [preparingVideo, setPreparingVideo] = useState(false);
  const [preparePct, setPreparePct] = useState(0);
  const [prepareStage, setPrepareStage] = useState('');

  const [videoReloadNonce, setVideoReloadNonce] = useState(0);
  const [videoLoadError, setVideoLoadError] = useState(false);

  const [ytUploading, setYtUploading] = useState(false);
  const [ytUploadJob, setYtUploadJob] = useState<YouTubeUploadJobDTO | null>(null);
  const [checkingYtQuality, setCheckingYtQuality] = useState(false);
  const [ytQualityInfo, setYtQualityInfo] = useState<{
    processingStatus: string;
    definition?: string;
    uploadStatus: string;
  } | null>(null);

  const renderPollRef = useRef<number | null>(null);
  const ytPollRef = useRef<number | null>(null);
  const uploadLaunchingRef = useRef(false);
  const hasConsumedSeedRef = useRef(false);
  const renderMetaRef = useRef(renderMeta);
  useEffect(() => {
    renderMetaRef.current = renderMeta;
  }, [renderMeta]);

  const { voiceJ, voiceJK } = resolveCharacterVoices(language, profile, characters);
  const isPublished = status === 'published' && Boolean(youtubeVideoId);
  const isScheduled = status === 'scheduled' && Boolean(youtubeVideoId);
  const isLockedPublished = isPublished || isScheduled;

  const hydrateShortMedia = useCallback(async (doc: YouTubeShortDoc | null) => {
    if (!doc) return;
    const toSign: Array<{ folder: 'scenes' | 'renders'; filename: string }> = [];
    const srcs = safeParseJson<ShortSourceClip[]>(doc.sourceClipsJson, []);
    for (const s of srcs) {
      if (s.filename) toSign.push({ folder: 'scenes', filename: s.filename });
    }
    if (doc.renderFilename) {
      toSign.push({ folder: 'renders', filename: doc.renderFilename });
    }
    if (toSign.length === 0) return;
    try {
      const map = await signMediaUrls(toSign);
      setSignedUrls((prev) => ({ ...prev, ...map }));
    } catch {
      // Non-fatal
    }
  }, []);

  const loadIntoForm = useCallback(
    (doc: YouTubeShortDoc) => {
      setActiveId(doc.id);
      setLanguage(doc.language === 'English' ? 'English' : 'Tamil');
      const clampedDur = Math.min(MAX_SHORT_SEC, Math.max(MIN_SHORT_SEC, doc.targetDurationSec || 20));
      setTargetDurationSec(clampedDur);
      setVibe(doc.vibe || SHORT_VIBES[0]);
      setTopic(doc.topic || '');
      setTitle(doc.title || '');
      setHook(doc.hook || '');
      setFullScript(doc.fullScript || '');
      setPunchline(doc.punchline || '');
      const parsedClips = safeParseJson<ShortClipPrompt[]>(doc.clipsJson, []);
      setClips(parsedClips);
      const parsedSources = safeParseJson<ShortSourceClip[]>(doc.sourceClipsJson, []);
      setSourceClips(parsedSources);
      const maxSlotCount = Math.min(
        MAX_SHORT_CLIPS,
        Math.max(
          2,
          parsedClips.length || Math.ceil(clampedDur / MAX_FLOW_CLIP_SECONDS),
          parsedSources.reduce((m, c) => Math.max(m, (c.slotIndex ?? 0) + 1), 0),
        ),
      );
      setMultiClipSlots(maxSlotCount);
      setUploadMode(parsedSources.length === 1 && parsedClips.length <= 1 ? 'single' : 'multi-clips');
      setRenderMeta(
        doc.renderFilename
          ? {
              filename: doc.renderFilename,
              durationSec: doc.renderDurationSec || 0,
              width: doc.renderWidth || 0,
              height: doc.renderHeight || 0,
              fps: doc.renderFps || 30,
              sizeBytes: doc.renderSizeBytes || 0,
            }
          : null,
      );
      setSeoTitle(doc.seoTitle || doc.title || '');
      setDescription(doc.description || '');
      setTagsText((doc.tags || []).join(', '));
      setHashtags(doc.hashtags?.length ? doc.hashtags : ['#Shorts', '#TripleCircuit']);
      setPrivacyStatus(doc.privacyStatus || 'public');
      setPublishMode(doc.publishMode || 'now');
      if (doc.scheduledAtUtc) {
        const d = new Date(doc.scheduledAtUtc);
        if (!Number.isNaN(d.getTime())) {
          const pad = (n: number) => String(n).padStart(2, '0');
          setScheduledLocal(
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`,
          );
        } else {
          setScheduledLocal('');
        }
      } else {
        setScheduledLocal('');
      }
      setApproved(Boolean(doc.approved));
      setApprovedAt(doc.approvedAt || '');
      setCheckVideo(Boolean(doc.approved));
      setCheckMetadata(Boolean(doc.approved));
      setStatus(doc.status || 'draft');
      setYoutubeVideoId(doc.youtubeVideoId || '');
      setYoutubeUrl(doc.youtubeUrl || '');
      setErrorMessage(doc.errorMessage || '');
      setVideoLoadError(false);
      setYtUploadJob(null);
      setYtQualityInfo(null);
      setClipAudioUrls({});
      void hydrateShortMedia(doc);
    },
    [hydrateShortMedia],
  );

  const resetForNewShort = useCallback(() => {
    stopActiveAudioPreview();
    setActiveId(null);
    setLanguage(defaultLang);
    setTargetDurationSec(20);
    setVibe(SHORT_VIBES[0]);
    setTopic('');
    setTitle('');
    setHook('');
    setFullScript('');
    setPunchline('');
    setClips([]);
    setSourceClips([]);
    setMultiClipSlots(2);
    setUploadMode('multi-clips');
    setRenderMeta(null);
    setSeoTitle('');
    setDescription('');
    setTagsText(
      defaultLang === 'Tamil'
        ? 'shorts, youtube shorts, Triple Circuit, tamil comedy shorts, 2d cartoon'
        : 'shorts, youtube shorts, Triple Circuit, funny cartoon shorts, 2d cartoon',
    );
    setHashtags(['#Shorts', '#TripleCircuit', defaultLang === 'Tamil' ? '#TamilShorts' : '#ComedyShorts']);
    setPrivacyStatus('public');
    setPublishMode('now');
    setScheduledLocal('');
    setCheckVideo(false);
    setCheckMetadata(false);
    setApproved(false);
    setApprovedAt('');
    setStatus('draft');
    setYoutubeVideoId('');
    setYoutubeUrl('');
    setErrorMessage('');
    setVideoLoadError(false);
    setYtUploadJob(null);
    setYtQualityInfo(null);
    setClipAudioUrls({});
  }, [defaultLang]);

  useEffect(() => {
    let mounted = true;
    setLoadingList(true);
    void listUserShorts(uid)
      .then((list) => {
        if (!mounted) return;
        setShorts(list);
        if (list.length > 0 && !hasConsumedSeedRef.current && !seedFromMeme) {
          loadIntoForm(list[0]);
        }
      })
      .catch((err) => {
        if (mounted) {
          toast.error(err instanceof Error ? err.message : 'Unable to load saved Shorts.');
        }
      })
      .finally(() => {
        if (mounted) setLoadingList(false);
      });
    return () => {
      mounted = false;
      if (renderPollRef.current) window.clearInterval(renderPollRef.current);
      if (ytPollRef.current) window.clearInterval(ytPollRef.current);
      stopActiveAudioPreview();
    };
  }, [uid, loadIntoForm]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!seedFromMeme) return;
    hasConsumedSeedRef.current = true;
    resetForNewShort();
    setTitle(seedFromMeme.title);
    setTopic(seedFromMeme.topic);
    setTargetDurationSec(
      Math.min(MAX_SHORT_SEC, Math.max(MIN_SHORT_SEC, seedFromMeme.suggestedDurationSec || 30)),
    );
    setVibe('Quick Standalone Comedy');
    toast.info(`Loaded "${seedFromMeme.title}" from Funny Memes — click Generate Short Script!`);
    onSeedConsumed?.();
  }, [seedFromMeme, onSeedConsumed, resetForNewShort]);

  const upsertShortInList = (saved: YouTubeShortDoc) => {
    setShorts((prev) => {
      const idx = prev.findIndex((s) => s.id === saved.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [saved, ...prev];
    });
  };

  const persistCurrentShort = async (
    overrides: Partial<Omit<YouTubeShortDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>> = {},
    idOverride?: string | null,
  ): Promise<YouTubeShortDoc> => {
    const parsedTags = tagsText
      .split(',')
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter((t) => t.length >= 2)
      .slice(0, 25);

    const scheduledAtUtc =
      publishMode === 'schedule' && scheduledLocal
        ? (() => {
            const d = new Date(scheduledLocal);
            return Number.isNaN(d.getTime()) ? '' : d.toISOString();
          })()
        : '';

    const payload: Omit<YouTubeShortDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'> = {
      title: (title || seoTitle || topic || 'Triple Circuit Quick Short').trim().slice(0, 140),
      topic: topic.trim(),
      vibe,
      language,
      targetDurationSec: Math.min(MAX_SHORT_SEC, Math.max(MIN_SHORT_SEC, targetDurationSec)),
      voiceJ,
      voiceJK,
      hook: hook.trim(),
      fullScript: fullScript.trim(),
      punchline: punchline.trim(),
      clipsJson: JSON.stringify(clips),
      sourceClipsJson: JSON.stringify(sourceClips),
      renderFilename: renderMeta?.filename || '',
      renderDurationSec: renderMeta?.durationSec || 0,
      renderWidth: renderMeta?.width || 0,
      renderHeight: renderMeta?.height || 0,
      renderFps: renderMeta?.fps || 30,
      renderSizeBytes: renderMeta?.sizeBytes || 0,
      seoTitle: (seoTitle || title || 'Triple Circuit Quick Short #Shorts').trim().slice(0, 100),
      description: description.trim(),
      tags: parsedTags,
      hashtags,
      privacyStatus,
      publishMode,
      scheduledAtUtc,
      approved,
      approvedAt,
      status,
      youtubeVideoId,
      youtubeUrl,
      errorMessage,
      ...overrides,
    };

    const targetId = idOverride !== undefined ? idOverride : activeId;
    const saved = await saveYouTubeShort(uid, targetId, payload);
    setActiveId(saved.id);
    upsertShortInList(saved);
    return saved;
  };

  const invalidateApproval = () => {
    if (approved && !isLockedPublished) {
      setApproved(false);
      setApprovedAt('');
      setCheckVideo(false);
      setCheckMetadata(false);
      setStatus(renderMeta?.filename ? 'video_ready' : clips.length > 0 ? 'script_ready' : 'draft');
    }
  };

  // ---------- Step 1: Generate Standalone Short Script (20s–60s) ----------

  const handleGenerateScript = async () => {
    if (isLockedPublished) return;
    setGenerating(true);
    setErrorMessage('');
    try {
      const clampedDur = Math.min(MAX_SHORT_SEC, Math.max(MIN_SHORT_SEC, targetDurationSec));
      const recentTitles = shorts.slice(0, 12).map((s) => s.title).filter(Boolean);
      const res = await apiGenerateShortScript({
        topic: topic.trim() || undefined,
        vibe,
        language,
        targetDurationSec: clampedDur,
        voiceJ,
        voiceJK,
        characters: selectedChars,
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
        channelHandle,
        provider: shortModel,
        recentTitles,
      });
      setTitle(res.title);
      setHook(res.hook);
      setFullScript(res.fullScript);
      setPunchline(res.punchline);
      setClips(res.clips);
      setSeoTitle(res.seoTitle);
      setDescription(res.description);
      setTagsText(res.tags.join(', '));
      setHashtags(res.hashtags);
      setApproved(false);
      setApprovedAt('');
      setCheckVideo(false);
      setCheckMetadata(false);
      setClipAudioUrls({});
      const maxSlotCount = Math.min(
        MAX_SHORT_CLIPS,
        Math.max(
          2,
          res.clips.length || Math.ceil(clampedDur / MAX_FLOW_CLIP_SECONDS),
          sourceClips.reduce((m, c) => Math.max(m, (c.slotIndex ?? 0) + 1), 0),
        ),
      );
      setMultiClipSlots(maxSlotCount);
      setUploadMode(res.clips.length > 1 ? 'multi-clips' : 'single');
      const nextStatus: YouTubeShortStatus = renderMeta?.filename ? 'video_ready' : 'script_ready';
      setStatus(nextStatus);

      await persistCurrentShort({
        title: res.title,
        hook: res.hook,
        fullScript: res.fullScript,
        punchline: res.punchline,
        targetDurationSec: clampedDur,
        clipsJson: JSON.stringify(res.clips),
        seoTitle: res.seoTitle,
        description: res.description,
        tags: res.tags,
        hashtags: res.hashtags,
        approved: false,
        approvedAt: '',
        status: nextStatus,
        errorMessage: '',
      });
      const usedLabel =
        res.generatedByLabel ||
        SHORT_MODEL_OPTIONS.find((m) => m.id === (res.generatedBy || shortModel))?.label ||
        'AI';
      toast.success(
        `Generated ${clampedDur}s standalone Short using ${usedLabel} (${res.clips.length} vertical 9:16 clip${res.clips.length === 1 ? '' : 's'}).`,
      );
      if (res.fallbackNotice) {
        toast.warning(res.fallbackNotice);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate Short script.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveDraft = async () => {
    if (isLockedPublished) return;
    setSaving(true);
    try {
      await persistCurrentShort();
      toast.success('Short draft saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save Short draft.');
    } finally {
      setSaving(false);
    }
  };

  const ensurePromptIncludesDialogue = (clip: ShortClipPrompt): string => {
    let prompt = (clip.videoPrompt || '').trim();
    const dlg = (clip.dialogue || '').trim();
    if (dlg) {
      const spokenOnly = dlg.replace(/^[^:\n]{1,32}:\s*/, '').trim();
      if (spokenOnly && !prompt.includes(spokenOnly) && !prompt.includes(dlg)) {
        const speakerLabel = (clip.speaker || 'Character').trim();
        prompt = `${prompt}\n\nSpeaker: ${speakerLabel} (accurate lip-sync, only speaker moves lips)\nDialogue: "${dlg}"`;
      }
    }
    return sanitizeCompleteFlowPrompt(prompt);
  };

  const handleCopyPrompt = async (clip: ShortClipPrompt) => {
    try {
      await navigator.clipboard.writeText(ensurePromptIncludesDialogue(clip));
      setCopiedClip(clip.clipNumber);
      toast.success(`Clip #${clip.clipNumber} vertical 9:16 prompt copied.`);
      window.setTimeout(() => {
        setCopiedClip((curr) => (curr === clip.clipNumber ? null : curr));
      }, 1800);
    } catch {
      toast.error('Copy failed — select the prompt text manually.');
    }
  };

  const handlePreviewClipVoice = async (clip: ShortClipPrompt) => {
    const text = clip.dialogue.trim();
    if (!text) {
      toast.info('No spoken dialogue in this clip.');
      return;
    }
    const speakerUpper = clip.speaker.toUpperCase();
    const useFemale =
      /\b(MEERA|PRIYANKA|SENIOR|CRUSH|JK)\b/.test(speakerUpper) &&
      !speakerUpper.startsWith('J:');
    const baseVoice = (useFemale ? voiceJK : voiceJ).split(' ')[0].trim();
    setPlayingClipAudio(clip.clipNumber);
    try {
      const sample = await apiSynthesizeVoicePreview({
        text,
        voiceName: baseVoice,
        style: `Expressive ${language} YouTube Shorts cartoon comedy (${useFemale ? 'expressive witty' : 'J playful energetic'})`,
      });
      setClipAudioUrls((prev) => ({ ...prev, [clip.clipNumber]: sample.dataUrl }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Voice preview failed.');
    } finally {
      setPlayingClipAudio(null);
    }
  };

  // ---------- Step 2: Upload Vertical Short Video & Prepare 9:16 MP4 ----------

  const runVerticalRender = async (
    clipsToRender: ShortSourceClip[],
    shortDocId: string,
    trimToMaxShortSec = false,
  ) => {
    if (clipsToRender.length === 0) return;
    setPreparingVideo(true);
    setPreparePct(5);
    setPrepareStage(
      clipsToRender.length > 1
        ? `Merging ${clipsToRender.length} clips into 9:16 Short (1080×1920)...`
        : trimToMaxShortSec
          ? 'Trimming to 60s & formatting 9:16 Short (1080×1920)...'
          : 'Formatting vertical 9:16 Short (1080×1920)...',
    );
    setErrorMessage('');

    try {
      let remainingBudget = trimToMaxShortSec ? MAX_SHORT_SEC : 180;
      const mappedClips = clipsToRender
        .map((c) => {
          const rawDur = Math.max(0.5, c.durationSec || 1);
          const allowed = trimToMaxShortSec ? Math.min(rawDur, remainingBudget) : rawDur;
          remainingBudget = Math.max(0, remainingBudget - allowed);
          return {
            filename: c.filename,
            trimStartSec: 0,
            trimEndSec: Math.round(allowed * 100) / 100,
            volume: 1,
            durationSec: rawDur,
            hasAudio: c.hasAudio,
          };
        })
        .filter((c) => c.trimEndSec >= 0.25);

      const job = await apiStartRender({
        storyId: shortDocId,
        clips: mappedClips,
        resolutionPreset: '1080x1920',
        fps: 30,
        transition: mappedClips.length > 1 ? mergeTransition : 'none',
        transitionDurationSec: 0.25,
        bgmVolume: 0,
        sfxVolume: 0,
        narrationVolume: 1,
        normalizeAudio: true,
      });

      if (renderPollRef.current) window.clearInterval(renderPollRef.current);
      let inFlight = false;
      let errCount = 0;

      renderPollRef.current = window.setInterval(() => {
        if (inFlight) return;
        inFlight = true;
        void (async () => {
          try {
            const latest = await apiGetRenderJob(job.jobId);
            errCount = 0;
            setPreparePct(latest.progress);
            setPrepareStage(latest.stage);

            if (latest.status === 'ready' && latest.output) {
              if (renderPollRef.current) window.clearInterval(renderPollRef.current);
              renderPollRef.current = null;
              setPreparingVideo(false);
              setPreparePct(100);
              setPrepareStage('9:16 Short ready');

              const out = latest.output;
              const nextRender = {
                filename: out.filename,
                durationSec: out.durationSec,
                width: out.width,
                height: out.height,
                fps: out.fps,
                sizeBytes: out.sizeBytes,
              };
              setRenderMeta(nextRender);
              setSignedUrls((prev) => ({
                ...prev,
                [`renders/${out.filename}`]: { url: out.url, exists: true },
              }));
              setApproved(false);
              setApprovedAt('');
              setCheckVideo(false);
              setCheckMetadata(false);
              setStatus('video_ready');
              setVideoLoadError(false);

              await persistCurrentShort(
                {
                  sourceClipsJson: JSON.stringify(clipsToRender),
                  renderFilename: out.filename,
                  renderDurationSec: out.durationSec,
                  renderWidth: out.width,
                  renderHeight: out.height,
                  renderFps: out.fps,
                  renderSizeBytes: out.sizeBytes,
                  approved: false,
                  approvedAt: '',
                  status: 'video_ready',
                },
                shortDocId,
              );
              toast.success(
                `Vertical Short ready (${out.width}×${out.height}, ${out.durationSec.toFixed(1)}s). Review & approve to upload.`,
              );
            } else if (latest.status === 'failed') {
              if (renderPollRef.current) window.clearInterval(renderPollRef.current);
              renderPollRef.current = null;
              setPreparingVideo(false);
              const msg = latest.error || 'Failed to prepare 9:16 Short video.';
              setErrorMessage(msg);
              toast.error(msg);
            }
          } catch (pollErr) {
            errCount += 1;
            if (errCount >= 6) {
              if (renderPollRef.current) window.clearInterval(renderPollRef.current);
              renderPollRef.current = null;
              setPreparingVideo(false);
              toast.error(pollErr instanceof Error ? pollErr.message : 'Lost render status connection.');
            }
          } finally {
            inFlight = false;
          }
        })();
      }, 1100);
    } catch (err) {
      setPreparingVideo(false);
      toast.error(err instanceof Error ? err.message : 'Could not start 9:16 Short formatting.');
    }
  };

  const handleUploadSlotVideo = async (slotIndex: number, file: File) => {
    if (isLockedPublished) return;
    setUploadingSlot(slotIndex);
    setUploadPct(5);
    setErrorMessage('');
    try {
      const uploaded = await apiUploadSceneVideo(file, (pct) => setUploadPct(pct));
      const newClip: ShortSourceClip = {
        slotIndex,
        filename: uploaded.filename,
        originalName: uploaded.originalName,
        durationSec: uploaded.durationSec,
        width: uploaded.width,
        height: uploaded.height,
        fps: uploaded.fps || 30,
        hasAudio: uploaded.hasAudio,
        sizeBytes: uploaded.sizeBytes,
      };

      const nextSources =
        uploadMode === 'single'
          ? [newClip]
          : [...sourceClips.filter((c) => c.slotIndex !== slotIndex), newClip].sort(
              (a, b) => a.slotIndex - b.slotIndex,
            );

      setSourceClips(nextSources);
      setSignedUrls((prev) => ({
        ...prev,
        [`scenes/${uploaded.filename}`]: { url: uploaded.url, exists: true },
      }));
      invalidateApproval();

      const savedDoc = await persistCurrentShort({
        sourceClipsJson: JSON.stringify(nextSources),
        approved: false,
        approvedAt: '',
      });

      const vertical = isVerticalRatio(uploaded.width, uploaded.height);
      const isMp4 = uploaded.filename.toLowerCase().endsWith('.mp4');

      if (uploadMode === 'single') {
        if (vertical && isMp4) {
          // Instant zero-reencode promotion into renders/ so user can review & upload right away
          const promoted = await apiPromoteShortRender({
            shortId: savedDoc.id,
            sceneFilename: uploaded.filename,
          });
          setRenderMeta({
            filename: promoted.filename,
            durationSec: promoted.durationSec,
            width: promoted.width,
            height: promoted.height,
            fps: promoted.fps,
            sizeBytes: promoted.sizeBytes,
          });
          setSignedUrls((prev) => ({
            ...prev,
            [`renders/${promoted.filename}`]: { url: promoted.url, exists: true },
          }));
          setStatus('video_ready');
          setVideoLoadError(false);
          await persistCurrentShort(
            {
              sourceClipsJson: JSON.stringify(nextSources),
              renderFilename: promoted.filename,
              renderDurationSec: promoted.durationSec,
              renderWidth: promoted.width,
              renderHeight: promoted.height,
              renderFps: promoted.fps,
              renderSizeBytes: promoted.sizeBytes,
              approved: false,
              approvedAt: '',
              status: 'video_ready',
            },
            savedDoc.id,
          );
          if (promoted.durationSec > MAX_SHORT_SEC + 0.5) {
            toast.info(
              `Uploaded vertical Short (${promoted.durationSec.toFixed(1)}s). Click "Trim to 60s & Export 9:16" if you want it capped at 60 seconds.`,
            );
          } else {
            toast.success(
              `9:16 vertical Short ready (${promoted.width}×${promoted.height}, ${promoted.durationSec.toFixed(1)}s)!`,
            );
          }
        } else {
          toast.info(
            vertical
              ? 'Uploaded vertical clip. Click "Format to 9:16 MP4" to prepare it for YouTube Shorts.'
              : `Uploaded ${uploaded.width}×${uploaded.height} (non-vertical). Click "Convert to 9:16 (1080×1920)" below.`,
          );
        }
      } else {
        toast.success(
          `Clip #${slotIndex + 1} uploaded (${uploaded.width}×${uploaded.height}, ${uploaded.durationSec.toFixed(1)}s).`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Short video upload failed.');
    } finally {
      setUploadingSlot(null);
      setUploadPct(0);
    }
  };

  const handleEnhanceVideo = async (quality: 'hd' | '4k') => {
    const activeRender = renderMetaRef.current || renderMeta;
    if (isLockedPublished || !activeRender?.filename || enhancingQuality) return;
    setEnhancingQuality(quality);
    try {
      const savedDoc = await persistCurrentShort();
      const enhanced = await apiEnhanceShortRender({
        shortId: savedDoc.id,
        renderFilename: activeRender.filename,
        quality,
      });
      const nextMeta = {
        filename: enhanced.filename,
        durationSec: enhanced.durationSec,
        width: enhanced.width,
        height: enhanced.height,
        fps: enhanced.fps,
        sizeBytes: enhanced.sizeBytes,
      };
      renderMetaRef.current = nextMeta;
      setRenderMeta(nextMeta);
      setSignedUrls((prev) => ({
        ...prev,
        [`renders/${enhanced.filename}`]: { url: enhanced.url, exists: true },
      }));
      setVideoLoadError(false);
      setVideoReloadNonce((n) => n + 1);
      invalidateApproval();
      setStatus('video_ready');
      await persistCurrentShort(
        {
          renderFilename: enhanced.filename,
          renderDurationSec: enhanced.durationSec,
          renderWidth: enhanced.width,
          renderHeight: enhanced.height,
          renderFps: enhanced.fps,
          renderSizeBytes: enhanced.sizeBytes,
          approved: false,
          approvedAt: '',
          status: 'video_ready',
        },
        savedDoc.id,
      );
      toast.success(
        `Enhanced to ${quality.toUpperCase()} (${enhanced.width}×${enhanced.height}, ${formatBytes(enhanced.sizeBytes)})! Re-approve to upload this enhanced file.`,
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : `Failed to enhance video to ${quality.toUpperCase()}.`,
      );
    } finally {
      setEnhancingQuality(null);
    }
  };

  const handleCheckYouTubeQuality = async () => {
    if (!youtubeVideoId || checkingYtQuality) return;
    setCheckingYtQuality(true);
    try {
      const st = await apiCheckYouTubeVideoStatus(youtubeVideoId);
      setYtQualityInfo({
        processingStatus: st.processingStatus,
        definition: st.definition,
        uploadStatus: st.uploadStatus,
      });
      if (st.definition === 'hd') {
        toast.success('YouTube HD/4K processing is ready!');
      } else if (st.processingStatus === 'processing') {
        toast.info('YouTube is still processing HD/4K — 360p SD plays first until encoding completes.');
      } else {
        toast.info(`YouTube status: ${st.processingStatus} (${(st.definition || 'sd').toUpperCase()})`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to check YouTube quality status.');
    } finally {
      setCheckingYtQuality(false);
    }
  };

  const handleRemoveSourceClip = async (slotIndex: number) => {
    if (isLockedPublished) return;
    const target = sourceClips.find((c) => c.slotIndex === slotIndex);
    const next = sourceClips.filter((c) => c.slotIndex !== slotIndex);
    setSourceClips(next);
    if (target?.filename) {
      await deleteMediaFile('scenes', target.filename).catch(() => {});
    }
    invalidateApproval();
    if (activeId) {
      await persistCurrentShort({
        sourceClipsJson: JSON.stringify(next),
        approved: false,
        approvedAt: '',
      }).catch(() => {});
    }
  };

  const handlePrepareVerticalClick = async (trimTo20 = false) => {
    if (isLockedPublished || liveSourceClips.length === 0) return;
    const savedDoc = activeId ? { id: activeId } : await persistCurrentShort();
    await runVerticalRender(liveSourceClips, savedDoc.id, trimTo20);
  };

  // ---------- Step 3: Approve Short ----------

  const handleApproveShort = async () => {
    if (isLockedPublished) return;
    if (!hasLiveRender || !renderMeta) {
      toast.error('Upload and prepare your vertical Short video before approving.');
      return;
    }
    if (!seoTitle.trim()) {
      toast.error('Enter a YouTube Shorts title before approving.');
      return;
    }
    if (!checkVideo || !checkMetadata) {
      toast.error('Confirm both review checkboxes before approving.');
      return;
    }
    if (publishMode === 'schedule') {
      const d = scheduledLocal ? new Date(scheduledLocal) : null;
      if (!d || Number.isNaN(d.getTime()) || d.getTime() <= Date.now() + 60_000) {
        toast.error('Pick a scheduled publish time at least 1 minute in the future.');
        return;
      }
    }
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      setApproved(true);
      setApprovedAt(nowIso);
      setStatus('approved');
      await persistCurrentShort({
        approved: true,
        approvedAt: nowIso,
        status: 'approved',
        errorMessage: '',
      });
      toast.success('Short approved! Click UPLOAD SHORT TO YOUTUBE when ready.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save approval.');
    } finally {
      setSaving(false);
    }
  };

  // ---------- Step 4: Upload Directly to YouTube Shorts ----------

  const handleUploadToYouTube = async () => {
    if (uploadLaunchingRef.current || ytUploading || isLockedPublished) return;
    if (!approved || !hasLiveRender || !renderMeta) {
      toast.error('Approve your prepared 9:16 Short video before uploading.');
      return;
    }
    if (ytStatus?.status !== 'connected' || !ytStatus.channel) {
      toast.error('Connect your YouTube channel first.');
      return;
    }

    let scheduledAtUtc: string | undefined;
    if (publishMode === 'schedule') {
      const d = scheduledLocal ? new Date(scheduledLocal) : null;
      if (!d || Number.isNaN(d.getTime()) || d.getTime() <= Date.now() + 60_000) {
        toast.error('Scheduled publish time must be at least 1 minute in the future.');
        return;
      }
      scheduledAtUtc = d.toISOString();
    }

    uploadLaunchingRef.current = true;
    setYtUploading(true);
    setErrorMessage('');

    try {
      const savedDoc = await persistCurrentShort();
      const shortDocId = savedDoc.id;

      let finalTitle = seoTitle.trim().slice(0, 100);
      if (!/#shorts\b/i.test(finalTitle) && finalTitle.length <= 92) {
        finalTitle = `${finalTitle} #Shorts`;
      }
      let finalDesc = description.trim();
      if (!/#shorts\b/i.test(finalDesc)) {
        finalDesc = `${finalDesc}${finalDesc ? '\n\n' : ''}#Shorts #TripleCircuit`;
      }
      const tags = Array.from(
        new Set([
          ...tagsText
            .split(',')
            .map((t) => t.trim().replace(/^#+/, ''))
            .filter((t) => t.length >= 2),
          'shorts',
          'youtube shorts',
          'Triple Circuit',
        ]),
      ).slice(0, 25);

      const uploadMeta = renderMetaRef.current || renderMeta;
      const idempotencyKey = `short_${shortDocId}_${uploadMeta.filename.slice(-16)}_${Date.now()}`;

      const job = await apiStartYouTubeUpload({
        storyId: shortDocId,
        idempotencyKey,
        videoFilename: uploadMeta.filename,
        title: finalTitle,
        description: finalDesc,
        tags,
        categoryId: '23', // Comedy (Triple Circuit)
        language,
        mode: publishMode,
        privacyStatus: publishMode === 'schedule' ? 'private' : privacyStatus,
        scheduledAtUtc,
      });

      setYtUploadJob(job);
      if (ytPollRef.current) window.clearInterval(ytPollRef.current);

      let inFlight = false;
      let errCount = 0;

      ytPollRef.current = window.setInterval(() => {
        if (inFlight) return;
        inFlight = true;
        void (async () => {
          try {
            const latest = await apiGetYouTubeUploadJob(job.jobId);
            errCount = 0;
            setYtUploadJob(latest);

            if (
              (latest.status === 'published' || latest.status === 'scheduled' || latest.status === 'uploaded') &&
              latest.youtubeVideoId
            ) {
              if (ytPollRef.current) window.clearInterval(ytPollRef.current);
              ytPollRef.current = null;
              setYtUploading(false);
              const vidId = latest.youtubeVideoId;
              const shortUrl = `https://www.youtube.com/shorts/${vidId}`;
              const nextStatus: YouTubeShortStatus = publishMode === 'schedule' ? 'scheduled' : 'published';
              setYoutubeVideoId(vidId);
              setYoutubeUrl(shortUrl);
              setStatus(nextStatus);
              await persistCurrentShort(
                {
                  seoTitle: finalTitle,
                  description: finalDesc,
                  youtubeVideoId: vidId,
                  youtubeUrl: shortUrl,
                  status: nextStatus,
                  errorMessage: '',
                },
                shortDocId,
              );
              toast.success(
                publishMode === 'schedule'
                  ? 'YouTube Short scheduled! Video ID confirmed.'
                  : 'YouTube Short uploaded & published! Video ID confirmed.',
              );
            } else if (latest.status === 'failed') {
              if (ytPollRef.current) window.clearInterval(ytPollRef.current);
              ytPollRef.current = null;
              setYtUploading(false);
              const msg = latest.error || 'YouTube Short upload failed.';
              setErrorMessage(msg);
              setStatus('upload_failed');
              await persistCurrentShort(
                { status: 'upload_failed', errorMessage: msg },
                shortDocId,
              ).catch(() => {});
              toast.error(msg);
            }
          } catch (pollErr) {
            errCount += 1;
            if (errCount >= 6) {
              if (ytPollRef.current) window.clearInterval(ytPollRef.current);
              ytPollRef.current = null;
              setYtUploading(false);
              const msg = pollErr instanceof Error ? pollErr.message : 'Lost connection while polling upload.';
              setErrorMessage(msg);
              toast.error(msg);
            }
          } finally {
            inFlight = false;
          }
        })();
      }, 1400);
    } catch (err) {
      setYtUploading(false);
      const msg = err instanceof Error ? err.message : 'Unable to start YouTube Short upload.';
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      uploadLaunchingRef.current = false;
    }
  };

  const handleDeleteShort = async (doc: YouTubeShortDoc) => {
    if (doc.status === 'published') return;
    try {
      await deleteYouTubeShortDoc(doc.id);
      if (doc.renderFilename) {
        await deleteMediaFile('renders', doc.renderFilename).catch(() => {});
      }
      const next = shorts.filter((s) => s.id !== doc.id);
      setShorts(next);
      if (activeId === doc.id) {
        if (next.length > 0) loadIntoForm(next[0]);
        else resetForNewShort();
      }
      toast.success('Short draft deleted.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete Short.');
    }
  };

  const liveSourceClips = sourceClips.filter((c) => {
    const entry = signedUrls[`scenes/${c.filename}`];
    return entry ? entry.exists : true;
  });
  const totalSourceSec = liveSourceClips.reduce((sum, c) => sum + (c.durationSec || 0), 0);
  const renderSigned = renderMeta?.filename ? signedUrls[`renders/${renderMeta.filename}`] : undefined;
  const hasLiveRender = Boolean(renderMeta?.filename && renderSigned?.exists && renderSigned?.url);
  const renderIsVertical = isVerticalRatio(renderMeta?.width, renderMeta?.height);
  const isYtConnected = ytStatus?.status === 'connected' && Boolean(ytStatus.channel);
  const statusMeta = getStatusMeta(status);

  const expectedSlots =
    uploadMode === 'single'
      ? [0]
      : Array.from({ length: Math.min(MAX_SHORT_CLIPS, Math.max(2, multiClipSlots)) }, (_, idx) => idx);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <Smartphone className="h-6 w-6 text-primary shrink-0" />
              YouTube Shorts
            </h1>
            <StatusText label={statusMeta.label} tone={statusMeta.tone} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>Standalone mini-videos (20–60s · 9:16 vertical)</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 font-medium">Standalone 9:16 Short (≤{MAX_FLOW_CLIP_SECONDS}s clips)</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{channelHandle}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isLockedPublished && (title || fullScript || clips.length > 0) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleSaveDraft()}
              disabled={saving || generating}
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Draft'}
            </Button>
          )}
          <Button size="sm" onClick={resetForNewShort}>
            <Plus className="h-3.5 w-3.5" />
            New Short
          </Button>
        </div>
      </div>

      {/* Saved Shorts Switcher + Locked Characters & Voices Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-7 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center -space-x-2 shrink-0">
              {(selectedChars.length > 0 ? selectedChars : ['J', 'RAM', 'SIVA']).slice(0, 4).map((code) => {
                const matched = characters.find((c) => c.code === code);
                const imgSrc =
                  matched?.referenceImageUrl ||
                  matched?.poseSheetUrl ||
                  (code === 'RAM'
                    ? ASSET_RAM_SHEET
                    : code === 'SIVA'
                      ? ASSET_SIVA_SHEET
                      : code === 'MEERA'
                        ? ASSET_MEERA_SHEET
                        : ASSET_J_SHEET);
                return (
                  <img
                    key={code}
                    src={imgSrc}
                    alt={matched?.name || code}
                    className="h-10 w-10 rounded-full object-cover object-top border-2 border-white bg-[#F6F6F9]"
                  />
                );
              })}
            </div>
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-foreground">
                Triple Circuit Cast &amp; Locked Voices ({language})
              </p>
              <p className="text-muted-foreground truncate">
                <span className="font-medium text-foreground">Cast:</span>{' '}
                {(selectedChars.length > 0 ? selectedChars : ['J', 'RAM', 'SIVA'])
                  .map((code) => characters.find((c) => c.code === code)?.name || code)
                  .join(', ')}
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-medium text-foreground">J:</span> {voiceJ}
                {selectedChars.some((c) => ['MEERA', 'PRIYANKA', 'SENIOR_CRUSH'].includes(c)) && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-medium text-foreground">Meera/Female:</span> {voiceJK}
                  </>
                )}
              </p>
            </div>
          </div>
          <span className="font-mono text-[11px] text-primary font-medium shrink-0">
            9:16 · 20–60s
          </span>
        </Card>

        <Card className="lg:col-span-5 p-4 flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <Label className="text-[11px] text-muted-foreground block mb-1">
              Saved Shorts ({shorts.length})
            </Label>
            {loadingList ? (
              <p className="text-xs text-muted-foreground py-1.5">Loading Shorts...</p>
            ) : shorts.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1.5">No saved Shorts yet — generate one below.</p>
            ) : (
              <Select
                value={activeId || undefined}
                onValueChange={(id) => {
                  const found = shorts.find((s) => s.id === id);
                  if (found) loadIntoForm(found);
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="New unsaved Short" />
                </SelectTrigger>
                <SelectContent>
                  {shorts.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.title} ({s.targetDurationSec}s · {getStatusMeta(s.status).label})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {activeId && !isPublished && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-4 text-red-600 hover:text-red-700 hover:bg-red-50 px-2"
              title="Delete Short draft"
              onClick={() => {
                const found = shorts.find((s) => s.id === activeId);
                if (found) void handleDeleteShort(found);
              }}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </Card>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Step 1 (Script) + Step 2 (Upload Short Ratio Video) */}
        <div className="xl:col-span-7 space-y-6">
          {/* STEP 1: Generate Short Script (20s–60s) */}
          <Card>
            <CardHeader>
              <CardTitle>1. Generate Short Script (20s–60s)</CardTitle>
              <CardDescription>
                Creates a standalone 20–60s vertical mini-script for Triple Circuit using your locked
                voices and Google Flow prompts (≤{MAX_FLOW_CLIP_SECONDS}s per clip). Your main stories stay untouched.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label>AI Script Model (auto-fallback on high demand)</Label>
                  <span className="text-[11px] text-muted-foreground">
                    Switches automatically if busy
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SHORT_MODEL_OPTIONS.map((opt) => {
                    const selected = shortModel === opt.id;
                    const configured = providerStatus[opt.statusKey];
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isLockedPublished || generating}
                        onClick={() => setShortModel(opt.id)}
                        className={`text-left rounded-lg border px-2.5 py-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                          selected
                            ? 'border-primary bg-violet-50/70 ring-1 ring-primary/30'
                            : 'border-border bg-white hover:bg-[#FAFAFC]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-semibold text-foreground truncate">
                            {opt.label}
                          </span>
                          {!configured && (
                            <span className="text-[10px] font-medium text-amber-700 shrink-0">
                              Key
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[10.5px] text-muted-foreground truncate">
                          {opt.sublabel}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label>Language</Label>
                  <Select
                    value={language}
                    onValueChange={(v) => setLanguage(v as StoryLanguage)}
                    disabled={isLockedPublished || generating}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Tamil">Tamil (Default)</SelectItem>
                      <SelectItem value="English">English</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Duration (20s–60s)</Label>
                  <Select
                    value={String(targetDurationSec)}
                    onValueChange={(v) => {
                      const nextDur = Math.min(MAX_SHORT_SEC, Math.max(MIN_SHORT_SEC, Number(v) || 20));
                      setTargetDurationSec(nextDur);
                      if (sourceClips.length <= 1 && clips.length === 0) {
                        setMultiClipSlots(Math.min(MAX_SHORT_CLIPS, Math.max(2, Math.ceil(nextDur / MAX_FLOW_CLIP_SECONDS))));
                      }
                    }}
                    disabled={isLockedPublished || generating}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SHORT_DURATIONS.map((sec) => {
                        const clipCnt = Math.max(2, Math.ceil(sec / MAX_FLOW_CLIP_SECONDS));
                        return (
                          <SelectItem key={sec} value={String(sec)}>
                            {sec}s ({clipCnt} clips · ≤{MAX_FLOW_CLIP_SECONDS}s ea)
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label>Category / Funny Vibe</Label>
                  <Select
                    value={vibe}
                    onValueChange={setVibe}
                    disabled={isLockedPublished || generating}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {(SHORT_VIBES.includes(vibe) ? SHORT_VIBES : [vibe, ...SHORT_VIBES]).map(
                        (item) => (
                          <SelectItem key={item} value={item}>
                            {item}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <CharacterCastSelector
                characters={characters}
                mode={castMode}
                selectedCodes={selectedChars}
                onModeChange={setCastMode}
                onSelectedCodesChange={setSelectedChars}
                compact
              />

              <div className="space-y-1.5">
                <Label>Topic or joke idea (optional)</Label>
                <Input
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  disabled={isLockedPublished || generating}
                  placeholder={
                    language === 'Tamil'
                      ? 'Leave blank for a surprise standalone Tamil comedy gag (e.g. phone battery 1%, coffee vs tea)...'
                      : 'Leave blank for a surprise standalone comedy gag (e.g. 1% battery panic, Wi-Fi down)...'
                  }
                />
              </div>

              <Button
                onClick={() => void handleGenerateScript()}
                disabled={generating || isLockedPublished}
                className="w-full sm:w-auto"
              >
                {generating ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {generating
                  ? 'Generating Short Script...'
                  : clips.length > 0
                    ? `Regenerate ${targetDurationSec}s Short Script`
                    : `Generate ${targetDurationSec}s Short Script`}
              </Button>

              {(fullScript || title) && (
                <div className="space-y-4 border-t border-border pt-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Short Title</Label>
                      <Input
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        disabled={isLockedPublished}
                        maxLength={140}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">0–2s Opening Hook</Label>
                      <Input
                        value={hook}
                        onChange={(e) => setHook(e.target.value)}
                        disabled={isLockedPublished}
                        maxLength={400}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Short Script (≤ {targetDurationSec}s)</Label>
                    <Textarea
                      value={fullScript}
                      onChange={(e) => setFullScript(e.target.value)}
                      disabled={isLockedPublished}
                      className="min-h-[120px] text-xs font-mono leading-relaxed"
                    />
                  </div>

                  {punchline && (
                    <div className="rounded-lg bg-[#F7F7FA] px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-foreground">Punchline / Loop: </span>
                      <span className="text-muted-foreground">{punchline}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Generated Vertical 9:16 Google Flow Clip Prompts */}
              {clips.length > 0 && (
                <div className="space-y-3 border-t border-border pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-foreground">
                      Google Flow Prompts — 9:16 Vertical (≤{MAX_FLOW_CLIP_SECONDS}s per clip)
                    </p>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {clips.length} clip{clips.length === 1 ? '' : 's'} ·{' '}
                      {clips.reduce((s, c) => s + c.durationSec, 0)}s total
                    </span>
                  </div>

                  {clips.length > 1 && (
                    <p className="rounded-md border border-violet-200/80 bg-violet-50/60 px-3 py-2 text-[11px] text-violet-950">
                      <span className="font-semibold">Google Flow Tip:</span> Clip 1 uses your
                      character sheets; for Clip 2+, attach the previous clip&apos;s last frame +
                      character sheets in Flow instead of repeating outfit text. TTS voice presets
                      stay in your editor audio preview only.
                    </p>
                  )}

                  {clips.map((clip) => (
                    <div
                      key={clip.clipNumber}
                      className="rounded-lg border border-border bg-[#FAFAFC] p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs">
                          <span className="font-mono font-semibold text-primary">
                            Clip #{clip.clipNumber}
                          </span>
                          <span className="mx-1.5 text-border">·</span>
                          <span className="font-medium text-foreground">{clip.title}</span>
                          <span className="mx-1.5 text-border">·</span>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            00:{String(clip.startSec).padStart(2, '0')}–00:
                            {String(clip.endSec).padStart(2, '0')} ({clip.durationSec}s)
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px]"
                            onClick={() => void handlePreviewClipVoice(clip)}
                            disabled={playingClipAudio === clip.clipNumber || !clip.dialogue.trim()}
                          >
                            <Volume2 className="h-3 w-3" />
                            {playingClipAudio === clip.clipNumber ? 'Loading...' : 'Voice'}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px]"
                            onClick={() => void handleCopyPrompt(clip)}
                          >
                            {copiedClip === clip.clipNumber ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {copiedClip === clip.clipNumber ? 'Copied' : 'Copy Prompt'}
                          </Button>
                        </div>
                      </div>

                      <p className="text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground">{clip.speaker}</span> (
                        {clip.voicePreset}): {clip.dialogue || 'Visual reaction / action beat'}
                      </p>

                      {clipAudioUrls[clip.clipNumber] && (
                        <audio
                          src={clipAudioUrls[clip.clipNumber]}
                          controls
                          autoPlay
                          className="h-8 w-full"
                        />
                      )}

                      <pre className="rounded-md border border-border bg-white p-2.5 text-[11px] font-mono text-foreground/90 whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
                        {ensurePromptIncludesDialogue(clip)}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* STEP 2: Upload Video (9:16 Short Ratio) */}
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <CardTitle>2. Upload Video (9:16 Short Ratio)</CardTitle>
                <CardDescription>
                  Upload one ready vertical Short (1080×1920) or merge {expectedSlots.length > 1 ? expectedSlots.length : `2–${MAX_SHORT_CLIPS}`} Google Flow clips (≤{MAX_FLOW_CLIP_SECONDS}s each).
                </CardDescription>
              </div>
              <div className="inline-flex rounded-lg border border-border bg-[#F6F6F9] p-0.5 shrink-0">
                <button
                  type="button"
                  disabled={isLockedPublished}
                  onClick={() => setUploadMode('single')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    uploadMode === 'single'
                      ? 'bg-white text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Single Video
                </button>
                <button
                  type="button"
                  disabled={isLockedPublished}
                  onClick={() => setUploadMode('multi-clips')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    uploadMode === 'multi-clips'
                      ? 'bg-white text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Multi-Clip ({Math.min(MAX_SHORT_CLIPS, Math.max(2, multiClipSlots))})
                </button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className={`grid gap-3 ${uploadMode === 'multi-clips' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                {expectedSlots.map((slot) => {
                  const existing = sourceClips.find((c) => c.slotIndex === slot);
                  const entry = existing ? signedUrls[`scenes/${existing.filename}`] : undefined;
                  const expired = Boolean(existing && entry && !entry.exists);
                  const vertical = existing ? isVerticalRatio(existing.width, existing.height) : false;
                  const isBusy = uploadingSlot === slot;

                  return (
                    <div
                      key={slot}
                      className="rounded-lg border border-dashed border-border bg-[#FAFAFC] p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {uploadMode === 'single'
                            ? 'Vertical Short Video (9:16)'
                            : `Short Clip #${slot + 1} (≤${MAX_FLOW_CLIP_SECONDS}s)`}
                        </span>
                        {existing && !expired && !isLockedPublished && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveSourceClip(slot)}
                            className="text-[11px] text-red-600 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>

                      {existing && !expired ? (
                        <div className="text-xs space-y-1">
                          <p className="truncate font-medium text-foreground">{existing.originalName}</p>
                          <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {existing.width}×{existing.height} · {existing.durationSec.toFixed(1)}s ·{' '}
                            {formatBytes(existing.sizeBytes)}
                            {!existing.hasAudio ? ' · silent' : ''}
                          </p>
                          {vertical ? (
                            <StatusText label="9:16 Vertical ratio verified" tone="green" />
                          ) : (
                            <StatusText label="Not vertical — click Convert to 9:16" tone="amber" />
                          )}
                        </div>
                      ) : expired ? (
                        <p className="text-[11px] text-amber-700">
                          Previous file cleared after server restart — please re-upload.
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          MP4, MOV, or WebM · Recommended 1080×1920 (9:16 portrait)
                        </p>
                      )}

                      {isBusy && <Progress value={uploadPct} />}

                      {!isLockedPublished && (
                        <label className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-medium text-primary hover:bg-violet-50 transition-colors cursor-pointer">
                          <Upload className="h-3.5 w-3.5" />
                          {isBusy
                            ? `Uploading ${uploadPct}%...`
                            : existing && !expired
                              ? 'Replace Video'
                              : uploadMode === 'single'
                                ? 'Upload Short Video'
                                : `Upload Clip #${slot + 1}`}
                          <input
                            type="file"
                            accept="video/*,.mp4,.mov,.webm,.mkv"
                            disabled={uploadingSlot !== null || preparingVideo}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) void handleUploadSlotVideo(slot, f);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>

              {preparingVideo && (
                <div className="space-y-2 rounded-lg border border-border bg-[#FAFAFC] p-3.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="flex items-center gap-2 font-medium text-foreground truncate">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                      <span className="truncate">{prepareStage || 'Preparing 9:16 Short...'}</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-primary shrink-0">
                      {preparePct}%
                    </span>
                  </div>
                  <Progress value={preparePct} />
                </div>
              )}

              {uploadMode === 'multi-clips' && !isLockedPublished && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    {liveSourceClips.length}/{expectedSlots.length} clip slot
                    {expectedSlots.length === 1 ? '' : 's'} uploaded
                    {totalSourceSec > 0 ? ` · ${totalSourceSec.toFixed(1)}s total` : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    {expectedSlots.length > 2 &&
                      !sourceClips.some((c) => c.slotIndex === expectedSlots.length - 1) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => setMultiClipSlots((n) => Math.max(2, n - 1))}
                        >
                          Remove Empty Slot
                        </Button>
                      )}
                    {expectedSlots.length < MAX_SHORT_CLIPS && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-[11px]"
                        onClick={() => setMultiClipSlots((n) => Math.min(MAX_SHORT_CLIPS, n + 1))}
                      >
                        <Plus className="h-3 w-3" />
                        Add Clip Slot (Max {MAX_SHORT_CLIPS})
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {liveSourceClips.length > 0 && !isLockedPublished && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                  {uploadMode === 'multi-clips' && liveSourceClips.length > 1 && (
                    <div className="flex items-center gap-2">
                      <Label className="text-xs whitespace-nowrap">Transition</Label>
                      <Select
                        value={mergeTransition}
                        onValueChange={(v) => setMergeTransition(v as 'none' | 'fade' | 'dissolve')}
                      >
                        <SelectTrigger className="h-8 w-[130px] text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Hard Cut</SelectItem>
                          <SelectItem value="fade">Cross Fade</SelectItem>
                          <SelectItem value="dissolve">Dissolve</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 ml-auto">
                    {totalSourceSec > MAX_SHORT_SEC + 0.5 && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={preparingVideo || uploadingSlot !== null}
                        onClick={() => void handlePrepareVerticalClick(true)}
                      >
                        <Film className="h-3.5 w-3.5" />
                        Trim to 60s &amp; Export 9:16
                      </Button>
                    )}
                    {(uploadMode === 'multi-clips' ||
                      !hasLiveRender ||
                      !isVerticalRatio(liveSourceClips[0]?.width, liveSourceClips[0]?.height)) && (
                      <Button
                        size="sm"
                        disabled={preparingVideo || uploadingSlot !== null}
                        onClick={() => void handlePrepareVerticalClick(false)}
                      >
                        <Film className="h-3.5 w-3.5" />
                        {liveSourceClips.length > 1
                          ? `Merge ${liveSourceClips.length} Clips to 9:16 Short`
                          : 'Convert to 9:16 (1080×1920)'}
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT: Step 3 (Review & Approval) + Step 4 (Upload Button) */}
        <div className="xl:col-span-5 space-y-6">
          {/* STEP 3: Review & Approval */}
          <Card>
            <CardHeader>
              <CardTitle>3. Review &amp; Approval</CardTitle>
              <CardDescription>
                Preview your 9:16 vertical Short, check title &amp; visibility, and approve before upload.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* 9:16 Vertical Preview Frame */}
              <div className="relative mx-auto w-full max-w-[260px] aspect-[9/16] overflow-hidden rounded-xl border border-border bg-[#0F1117] flex items-center justify-center">
                {hasLiveRender && renderSigned?.url ? (
                  <>
                    <video
                      key={`${renderSigned.url}_${videoReloadNonce}`}
                      src={renderSigned.url}
                      controls
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={() => setVideoLoadError(false)}
                      onError={() => setVideoLoadError(true)}
                      className="h-full w-full object-contain"
                    />
                    {videoLoadError && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0F1117]/90 p-4 text-center">
                        <p className="text-xs font-medium text-white">Preview interrupted</p>
                        <Button
                          size="sm"
                          variant="outline"
                          className="bg-white text-foreground hover:bg-slate-100 h-7 text-xs"
                          onClick={() => {
                            setVideoLoadError(false);
                            setVideoReloadNonce((n) => n + 1);
                          }}
                        >
                          <RefreshCw className="h-3 w-3" />
                          Reload
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-center px-5 text-slate-300 space-y-2">
                    <Smartphone className="h-7 w-7 mx-auto text-slate-400" />
                    <p className="text-xs font-medium text-white">
                      {renderMeta?.filename
                        ? 'Previous file expired — re-upload clip'
                        : '9:16 Vertical Preview'}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Upload a Short video on the left to preview it in portrait ratio.
                    </p>
                  </div>
                )}
              </div>

              {renderMeta && hasLiveRender && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] border-y border-border py-2.5">
                  <span className="font-mono tabular-nums text-foreground">
                    {renderMeta.durationSec.toFixed(1)}s · {renderMeta.width}×{renderMeta.height} ·{' '}
                    {formatBytes(renderMeta.sizeBytes)}
                  </span>
                  <div className="flex items-center gap-3">
                    {renderIsVertical ? (
                      <span className="text-emerald-700 font-medium">9:16 OK</span>
                    ) : (
                      <span className="text-amber-700 font-medium">Not 9:16</span>
                    )}
                    <a
                      href={`${renderSigned!.url}&download=1`}
                      download={`${(title || 'triple_circuit_short').replace(/[^a-zA-Z0-9_-]+/g, '_')}.mp4`}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      <Download className="h-3 w-3" />
                      MP4
                    </a>
                  </div>
                </div>
              )}

              {renderMeta && hasLiveRender && !isLockedPublished && (() => {
                const isAlreadyHd = /_hd_\d+_/i.test(renderMeta.filename);
                const isAlready4k = /_4k_\d+_/i.test(renderMeta.filename);
                const hasLowResSource = liveSourceClips.some(
                  (c) => Math.min(c.width || 0, c.height || 0) > 0 && Math.min(c.width || 0, c.height || 0) < 720,
                );
                return (
                  <div className="rounded-lg border border-border bg-muted/40 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-foreground inline-flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-primary" />
                        Enhance Video Quality
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {isAlready4k ? '4K Enhanced' : isAlreadyHd ? 'HD Enhanced' : 'Before approval'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={Boolean(enhancingQuality) || isAlreadyHd || isAlready4k}
                        onClick={() => void handleEnhanceVideo('hd')}
                        className="h-8 text-xs"
                      >
                        {enhancingQuality === 'hd' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {enhancingQuality === 'hd'
                          ? 'Enhancing HD...'
                          : isAlreadyHd
                            ? 'HD Enhanced'
                            : 'Enhance HD'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={Boolean(enhancingQuality) || isAlready4k}
                        onClick={() => void handleEnhanceVideo('4k')}
                        className="h-8 text-xs"
                      >
                        {enhancingQuality === '4k' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {enhancingQuality === '4k'
                          ? 'Enhancing 4K...'
                          : isAlready4k
                            ? '4K Enhanced'
                            : 'Enhance 4K'}
                      </Button>
                    </div>
                    {hasLowResSource && (
                      <p className="text-[10.5px] leading-snug text-amber-800">
                        Source clip is under 720p — Enhance upscales cleanly for YouTube HD/4K, though native 720p/1080p exports give the sharpest lines.
                      </p>
                    )}
                  </div>
                );
              })()}

              {renderMeta && hasLiveRender && renderMeta.durationSec > MAX_SHORT_SEC + 0.5 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    Video is {renderMeta.durationSec.toFixed(1)}s (YouTube Shorts max is 60s). Click{' '}
                    <strong>Trim to 60s &amp; Export 9:16</strong> on the left so YouTube classifies
                    it as a Short.
                  </span>
                </div>
              )}

              {/* Shorts YouTube Metadata */}
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs">YouTube Shorts Title</Label>
                    <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                      {seoTitle.length}/100
                    </span>
                  </div>
                  <Input
                    value={seoTitle}
                    onChange={(e) => {
                      setSeoTitle(e.target.value);
                      invalidateApproval();
                    }}
                    disabled={isLockedPublished}
                    maxLength={100}
                    placeholder="Catchy title... #Shorts"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Description</Label>
                  <Textarea
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      invalidateApproval();
                    }}
                    disabled={isLockedPublished}
                    className="min-h-[76px] text-xs"
                    placeholder={`Short description for ${channelHandle} #Shorts`}
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Tags (comma-separated)</Label>
                  <Input
                    value={tagsText}
                    onChange={(e) => {
                      setTagsText(e.target.value);
                      invalidateApproval();
                    }}
                    disabled={isLockedPublished}
                    className="text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Visibility</Label>
                    <Select
                      value={privacyStatus}
                      onValueChange={(v) => {
                        setPrivacyStatus(v as 'private' | 'unlisted' | 'public');
                        invalidateApproval();
                      }}
                      disabled={isLockedPublished || publishMode === 'schedule'}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="public">Public</SelectItem>
                        <SelectItem value="unlisted">Unlisted</SelectItem>
                        <SelectItem value="private">Private</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Publish Timing</Label>
                    <Select
                      value={publishMode}
                      onValueChange={(v) => {
                        setPublishMode(v as 'now' | 'schedule');
                        invalidateApproval();
                      }}
                      disabled={isLockedPublished}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="now">Upload Now</SelectItem>
                        <SelectItem value="schedule">Schedule Later</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {publishMode === 'schedule' && (
                  <div className="space-y-1">
                    <Label className="text-xs">Scheduled Publish Date &amp; Time</Label>
                    <Input
                      type="datetime-local"
                      value={scheduledLocal}
                      onChange={(e) => {
                        setScheduledLocal(e.target.value);
                        invalidateApproval();
                      }}
                      disabled={isLockedPublished}
                      className="h-9 text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Manual Review Checkboxes & Approve Button */}
              {!isLockedPublished && (
                <div className="space-y-3 border-t border-border pt-3">
                  <label className="flex items-start gap-2.5 text-xs text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checkVideo}
                      onChange={(e) => {
                        setCheckVideo(e.target.checked);
                        if (!e.target.checked) setApproved(false);
                      }}
                      disabled={!hasLiveRender}
                      className="mt-0.5 h-4 w-4 rounded border-border accent-violet-600"
                    />
                    <span>I reviewed the vertical 9:16 video, audio, and Triple Circuit character voices.</span>
                  </label>
                  <label className="flex items-start gap-2.5 text-xs text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checkMetadata}
                      onChange={(e) => {
                        setCheckMetadata(e.target.checked);
                        if (!e.target.checked) setApproved(false);
                      }}
                      disabled={!hasLiveRender}
                      className="mt-0.5 h-4 w-4 rounded border-border accent-violet-600"
                    />
                    <span>Title, description, tags, and visibility are approved for {channelHandle}.</span>
                  </label>

                  <Button
                    variant={approved ? 'outline' : 'solid'}
                    className="w-full"
                    disabled={!hasLiveRender || !checkVideo || !checkMetadata || !seoTitle.trim() || saving}
                    onClick={() => void handleApproveShort()}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {approved ? 'Short Approved (Click to Re-save)' : 'APPROVE SHORT'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* STEP 4: Upload Button */}
          <Card>
            <CardHeader>
              <CardTitle>4. Upload to YouTube</CardTitle>
              <CardDescription>
                Uploads directly to {channelHandle} via YouTube Data API v3 after approval.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-border bg-[#FAFAFC] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-medium text-foreground">
                    Channel:{' '}
                    <span className="font-mono">
                      {ytStatus?.channel?.title
                        ? `${ytStatus.channel.title} (${ytStatus.channel.handle})`
                        : channelHandle}
                    </span>
                  </p>
                  {isYtConnected ? (
                    <p
                      className={
                        ytStatus?.channel?.isTargetVerified
                          ? 'text-emerald-700 mt-0.5'
                          : 'text-amber-700 mt-0.5'
                      }
                    >
                      {ytStatus?.channel?.isTargetVerified
                        ? `Verified match with ${channelHandle}`
                        : `Connected (${ytStatus?.channel?.handle}) differs from target ${channelHandle}`}
                    </p>
                  ) : (
                    <p className="text-amber-700 mt-0.5">Connect your YouTube channel to upload.</p>
                  )}
                </div>
                {!isYtConnected && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void onConnectYouTube()}
                    disabled={ytStatus !== null && !ytStatus.oauthConfigured}
                  >
                    Connect Channel
                  </Button>
                )}
              </div>

              {ytUploading && ytUploadJob && (
                <div className="space-y-2 rounded-lg border border-border bg-[#FAFAFC] p-3.5">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="flex items-center gap-2 font-medium text-foreground truncate">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                      <span className="truncate">{ytUploadJob.stage || 'Uploading Short...'}</span>
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-primary shrink-0">
                      {ytUploadJob.progress}%
                    </span>
                  </div>
                  <Progress value={ytUploadJob.progress} />
                </div>
              )}

              {errorMessage && (
                <div
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900"
                  role="alert"
                >
                  {errorMessage}
                </div>
              )}

              {isLockedPublished && youtubeVideoId ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-2.5 text-xs">
                  <p className="font-semibold text-emerald-900 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    {isScheduled ? 'Short Scheduled on YouTube' : 'Short Uploaded to YouTube'}
                  </p>
                  <p className="font-mono text-[11px] text-emerald-800">
                    Video ID: {youtubeVideoId}
                    {renderMeta?.width && renderMeta?.height
                      ? ` · Uploaded ${renderMeta.width}×${renderMeta.height}`
                      : ''}
                  </p>
                  {ytQualityInfo ? (
                    <p className="text-[11px] text-emerald-900">
                      YouTube stream:{' '}
                      <span className="font-semibold uppercase">
                        {ytQualityInfo.definition || 'sd'}
                      </span>{' '}
                      · Processing: {ytQualityInfo.processingStatus}
                      {ytQualityInfo.definition !== 'hd'
                        ? ' (YouTube shows 360p SD first while HD/4K finishes processing)'
                        : ''}
                    </p>
                  ) : (
                    <p className="text-[11px] text-emerald-800/90">
                      Note: YouTube always plays 360p SD first after upload while 720p/1080p/4K finish processing on YouTube&apos;s servers.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    <a
                      href={youtubeUrl || `https://www.youtube.com/shorts/${youtubeVideoId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-medium text-emerald-900 underline"
                    >
                      Open on YouTube Shorts
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-[11px] bg-white"
                      disabled={checkingYtQuality}
                      onClick={() => void handleCheckYouTubeQuality()}
                    >
                      <RefreshCw className={`h-3 w-3 ${checkingYtQuality ? 'animate-spin' : ''}`} />
                      {checkingYtQuality ? 'Checking...' : 'Check YouTube Quality'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {renderMeta && hasLiveRender && (
                    <p className="text-[11px] text-muted-foreground font-mono text-center">
                      Upload file: {renderMeta.width}×{renderMeta.height} · {formatBytes(renderMeta.sizeBytes)}
                      {/_4k_\d+_/i.test(renderMeta.filename)
                        ? ' (4K enhanced)'
                        : /_hd_\d+_/i.test(renderMeta.filename)
                          ? ' (HD enhanced)'
                          : ''}
                    </p>
                  )}
                  <Button
                    size="lg"
                    className="w-full"
                    disabled={!approved || !hasLiveRender || !isYtConnected || ytUploading || preparingVideo}
                    onClick={() => void handleUploadToYouTube()}
                  >
                    <Upload className="h-4 w-4" />
                    {ytUploading
                      ? `Uploading (${ytUploadJob?.progress ?? 0}%)...`
                      : publishMode === 'schedule'
                        ? 'SCHEDULE SHORT ON YOUTUBE'
                        : 'UPLOAD SHORT TO YOUTUBE'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
