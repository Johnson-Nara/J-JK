import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  ExternalLink,
  Link2,
  Lock,
  Maximize2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlink,
  Volume2,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { AudioSamplePlayer, type RenderedAudioSample } from '@/components/AudioSamplePlayer';
import { CharacterLightbox } from '@/components/CharacterLightbox';
import { CharacterCastSelector } from '@/components/studio/CharacterCastSelector';
import { StatusText } from '@/components/StatusText';
import { apiGenerateStoryIdea, apiSynthesizeVoicePreview, unlockAudioContext } from '@/lib/api';
import { formatDurationLabel, formatTimestamp } from '@/lib/utils';
import {
  AI_MODEL_OPTIONS,
  ALL_IN_ONE_TRAVEL_STYLE,
  ASSET_DUO_SHEET,
  COMEDY_STYLES,
  DEFAULT_TARGET_HANDLE,
  DURATION_OPTIONS,
  ENGLISH_VOICE_PRESETS_J,
  ENGLISH_VOICE_PRESETS_JK,
  ORIGINAL_CHARACTERS,
  STARTING_LOCATION,
  STATUS_META,
  STORY_CATEGORIES,
  TAMIL_VOICE_PRESETS_J,
  TAMIL_VOICE_PRESETS_JK,
  TARGET_AUDIENCES,
  WORLD_JOURNEY_STOPS,
  type AIProvider,
  type CharacterDoc,
  type CharacterSelectionMode,
  type ProviderStatusMap,
  type StoryCategory,
  type StoryDoc,
  type StoryLanguage,
  type UserProfileDoc,
  type YouTubeStatusResponse,
} from '@/types/studio';

interface StudioViewProps {
  profile: UserProfileDoc;
  characters?: CharacterDoc[];
  stories: StoryDoc[];
  activeStoryId: string | null;
  ytStatus: YouTubeStatusResponse | null;
  ytLoading: boolean;
  providerStatus: ProviderStatusMap;
  onConnectYouTube: () => Promise<void>;
  onDisconnectYouTube: () => Promise<void>;
  onRefreshYouTube: () => Promise<void>;
  onCreateStory: (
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
  ) => Promise<void>;
  onOpenStory: (storyId: string, targetTab?: 'script-scenes' | 'video-editor' | 'metadata') => void;
  onDeleteStory: (storyId: string) => Promise<void>;
}

export function StudioView({
  profile,
  characters = [],
  stories,
  activeStoryId,
  ytStatus,
  ytLoading,
  providerStatus,
  onConnectYouTube,
  onDisconnectYouTube,
  onRefreshYouTube,
  onCreateStory,
  onOpenStory,
  onDeleteStory,
}: StudioViewProps) {
  const worldStories = useMemo(
    () =>
      stories
        .filter((s) => s.category === 'World Explorer Comedy' || Boolean(s.episodeNumber))
        .sort((a, b) => (b.episodeNumber || 0) - (a.episodeNumber || 0)),
    [stories],
  );
  const latestContinuityStory = worldStories[0] || stories[0] || null;
  const suggestedEpisodeNumber = useMemo(() => {
    const maxEp = worldStories.reduce((m, s) => Math.max(m, s.episodeNumber || 0), 0);
    return maxEp > 0 ? maxEp + 1 : 1;
  }, [worldStories]);

  const suggestedLocation = useMemo(() => {
    if (worldStories.length === 0) return STARTING_LOCATION;
    const latest = worldStories[0];
    if (latest.nextDestination?.trim()) return latest.nextDestination.trim();
    const visited = new Set(worldStories.map((s) => (s.location || '').toLowerCase()));
    const nextUnvisited = WORLD_JOURNEY_STOPS.find((stop) => !visited.has(stop.toLowerCase()));
    return nextUnvisited || STARTING_LOCATION;
  }, [worldStories]);

  const [title, setTitle] = useState('');
  const [idea, setIdea] = useState('');
  const [category, setCategory] = useState<StoryCategory>('World Explorer Comedy');
  const [language, setLanguage] = useState<StoryLanguage>(profile.defaultLanguage || 'Tamil');
  const [targetAudience, setTargetAudience] = useState(TARGET_AUDIENCES[0]);
  const [targetDurationSec, setTargetDurationSec] = useState<number>(270);
  const [comedyStyle, setComedyStyle] = useState(ALL_IN_ONE_TRAVEL_STYLE);
  const [deleteTarget, setDeleteTarget] = useState<StoryDoc | null>(null);
  const [deletingStory, setDeletingStory] = useState(false);

  const confirmDeleteStory = async () => {
    if (!deleteTarget) return;
    setDeletingStory(true);
    try {
      await onDeleteStory(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete story.');
    } finally {
      setDeletingStory(false);
    }
  };
  const [scriptModel, setScriptModel] = useState<AIProvider>('gemini');
  const [episodeNumber, setEpisodeNumber] = useState<number>(suggestedEpisodeNumber);
  const [locationPreset, setLocationPreset] = useState<string>(
    WORLD_JOURNEY_STOPS.includes(suggestedLocation) ? suggestedLocation : '__custom__',
  );
  const [customLocation, setCustomLocation] = useState<string>(
    WORLD_JOURNEY_STOPS.includes(suggestedLocation) ? '' : suggestedLocation,
  );
  const [previousStoryId, setPreviousStoryId] = useState<string>(
    worldStories[0]?.id || '',
  );
  const [previousEpisodeEnding, setPreviousEpisodeEnding] = useState<string>(
    worldStories[0]?.endingSummary || '',
  );
  const [nextDestination, setNextDestination] = useState<string>('');
  const [castMode, setCastMode] = useState<CharacterSelectionMode>('main');
  const [selectedChars, setSelectedChars] = useState<string[]>(['J', 'JK']);
  const [voiceJ, setVoiceJ] = useState(
    language === 'Tamil'
      ? profile.tamilVoiceJ || ORIGINAL_CHARACTERS[0].defaultTamilVoice
      : ORIGINAL_CHARACTERS[0].defaultEnglishVoice,
  );
  const [voiceJK, setVoiceJK] = useState(
    language === 'Tamil'
      ? profile.tamilVoiceJK || ORIGINAL_CHARACTERS[1].defaultTamilVoice
      : ORIGINAL_CHARACTERS[1].defaultEnglishVoice,
  );
  const [submitting, setSubmitting] = useState(false);
  const [generatingIdea, setGeneratingIdea] = useState(false);
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const [recentGeneratedTitles, setRecentGeneratedTitles] = useState<string[]>([]);
  const [showOAuthGuide, setShowOAuthGuide] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState<'J' | 'JK' | null>(null);
  const [voiceSamples, setVoiceSamples] = useState<Partial<Record<'J' | 'JK', RenderedAudioSample>>>({});
  const [voiceSampleErrors, setVoiceSampleErrors] = useState<Partial<Record<'J' | 'JK', string>>>({});
  const [lightbox, setLightbox] = useState<{
    title: string;
    subtitle: string;
    imageUrl: string;
    traits?: string;
    swatches?: Array<{ label: string; hex: string }>;
  } | null>(null);

  // Sync smart defaults when stories finish loading or after creating a new episode
  useEffect(() => {
    setEpisodeNumber(suggestedEpisodeNumber);
    if (WORLD_JOURNEY_STOPS.includes(suggestedLocation)) {
      setLocationPreset(suggestedLocation);
      setCustomLocation('');
    } else {
      setLocationPreset('__custom__');
      setCustomLocation(suggestedLocation);
    }
    if (worldStories[0]) {
      setPreviousStoryId(worldStories[0].id);
      setPreviousEpisodeEnding(
        worldStories[0].endingSummary ||
          `At the end of "${worldStories[0].title}"${worldStories[0].location ? ` in ${worldStories[0].location}` : ''}, J & JK wrapped up their adventure${worldStories[0].nextDestination ? ` and set off for ${worldStories[0].nextDestination}` : ''}.`,
      );
    }
  }, [suggestedEpisodeNumber, suggestedLocation, worldStories]);

  const effectiveLocation =
    locationPreset === '__custom__'
      ? customLocation.trim() || STARTING_LOCATION
      : locationPreset;

  const handleSelectPreviousEpisode = (storyId: string) => {
    if (storyId === '__none__') {
      setPreviousStoryId('');
      setPreviousEpisodeEnding('');
      return;
    }
    setPreviousStoryId(storyId);
    const found = stories.find((s) => s.id === storyId);
    if (!found) return;
    if (found.endingSummary?.trim()) {
      setPreviousEpisodeEnding(found.endingSummary.trim());
    } else {
      setPreviousEpisodeEnding(
        `Continuing right after "${found.title}"${found.location ? ` (${found.location})` : ''}: ${found.idea.slice(0, 260)}`,
      );
    }
    if (found.nextDestination?.trim()) {
      if (WORLD_JOURNEY_STOPS.includes(found.nextDestination.trim())) {
        setLocationPreset(found.nextDestination.trim());
        setCustomLocation('');
      } else {
        setLocationPreset('__custom__');
        setCustomLocation(found.nextDestination.trim());
      }
    }
  };

  const handleLanguageChange = (next: StoryLanguage) => {
    setLanguage(next);
    if (next === 'English') {
      setVoiceJ(ORIGINAL_CHARACTERS[0].defaultEnglishVoice);
      setVoiceJK(ORIGINAL_CHARACTERS[1].defaultEnglishVoice);
    } else {
      setVoiceJ(profile.tamilVoiceJ || TAMIL_VOICE_PRESETS_J[0]);
      setVoiceJK(profile.tamilVoiceJK || TAMIL_VOICE_PRESETS_JK[0]);
    }
  };

  const handleAutoGenerateIdea = async (
    topicHint?: string,
  ): Promise<{ title: string; idea: string; nextDestination?: string } | null> => {
    setGeneratingIdea(true);
    setIdeaError(null);
    try {
      const avoid = [
        ...stories.map((s) => s.title),
        ...recentGeneratedTitles,
        ...(title.trim() ? [title.trim()] : []),
      ].slice(0, 18);
      const generated = await apiGenerateStoryIdea({
        category,
        language,
        targetAudience,
        targetDurationSec,
        comedyStyle,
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
        previousTitles: avoid,
        topicHint: topicHint?.trim() || undefined,
        provider: scriptModel,
        episodeNumber,
        location: effectiveLocation,
        previousEpisodeEnding: previousEpisodeEnding.trim() || undefined,
      });
      setTitle(generated.title);
      setIdea(generated.idea);
      if (generated.nextDestination?.trim()) {
        setNextDestination(generated.nextDestination.trim());
      }
      setRecentGeneratedTitles((prev) => [generated.title, ...prev].slice(0, 12));
      const usedProvider = generated.generatedBy || scriptModel;
      const modelLabel = AI_MODEL_OPTIONS.find((m) => m.id === usedProvider)?.label || 'AI';
      toast.success(`Generated Ep ${episodeNumber} concept using ${modelLabel}!`);
      if (generated.fallbackNotice) {
        toast.warning(generated.fallbackNotice);
      }
      return generated;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate story idea.';
      setIdeaError(message);
      toast.error(message);
      return null;
    } finally {
      setGeneratingIdea(false);
    }
  };

  const voiceSamplesRef = useRef<Partial<Record<'J' | 'JK', RenderedAudioSample>>>({});
  useEffect(() => {
    voiceSamplesRef.current = voiceSamples;
  }, [voiceSamples]);

  useEffect(() => {
    return () => {
      Object.values(voiceSamplesRef.current).forEach((s) => {
        if (s?.url) URL.revokeObjectURL(s.url);
      });
    };
  }, []);

  const dismissVoiceSample = (charCode: 'J' | 'JK') => {
    setVoiceSamples((prev) => {
      const existing = prev[charCode];
      if (existing?.url) URL.revokeObjectURL(existing.url);
      const next = { ...prev };
      delete next[charCode];
      return next;
    });
    setVoiceSampleErrors((prev) => {
      const next = { ...prev };
      delete next[charCode];
      return next;
    });
  };

  const getVoiceSampleText = (charCode: 'J' | 'JK') =>
    language === 'Tamil'
      ? charCode === 'J'
        ? 'ஹே ஜே.கே! இன்று என் காபி கப்பை யார் எடுத்தது?'
        : 'நானில்லை ஜே... ஆனா அந்த கப் ரொம்ப சூப்பரா இருந்தது!'
      : charCode === 'J'
        ? 'Hey JK, wait a second—did you seriously drink my iced coffee again?'
        : 'Me? Never! I was just protecting it from getting warm.';

  const handleTestVoice = async (charCode: 'J' | 'JK') => {
    unlockAudioContext();
    const rawVoice = charCode === 'J' ? voiceJ : voiceJK;
    const baseVoiceName = rawVoice.split(' ')[0].trim();
    const sampleText = getVoiceSampleText(charCode);
    setPreviewingVoice(charCode);
    setVoiceSampleErrors((prev) => {
      const next = { ...prev };
      delete next[charCode];
      return next;
    });
    try {
      const result = await apiSynthesizeVoicePreview({
        text: sampleText,
        voiceName: baseVoiceName,
        style:
          charCode === 'J'
            ? 'Playful, expressive young male cartoon character with crisp comedic timing'
            : 'Witty, cheerful young female cartoon character with bright comedic timing',
      });
      const url = URL.createObjectURL(result.blob);
      const rendered: RenderedAudioSample = {
        id: `${charCode}-${baseVoiceName}-${Date.now()}`,
        label: `${charCode} · ${rawVoice} (${language})`,
        text: sampleText,
        blob: result.blob,
        url,
        dataUrl: result.dataUrl,
        sourceNote: result.fallbackReason || (result.cached ? 'Cached' : undefined),
      };
      setVoiceSamples((prev) => {
        if (prev[charCode]?.url) URL.revokeObjectURL(prev[charCode]!.url);
        return { ...prev, [charCode]: rendered };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to render voice sample.';
      setVoiceSampleErrors((prev) => ({ ...prev, [charCode]: msg }));
      toast.error(msg);
    } finally {
      setPreviewingVoice((curr) => (curr === charCode ? null : curr));
    }
  };

  const handleSubmit = async (autoGenerateScript: boolean) => {
    let finalTitle = title.trim();
    let finalIdea = idea.trim();
    let finalNextDest = nextDestination.trim();

    setSubmitting(true);
    try {
      // Automatically generate title & idea when left blank
      if (!finalTitle || finalIdea.length < 8) {
        const hint = finalTitle || finalIdea || undefined;
        const generated = await handleAutoGenerateIdea(hint);
        if (!generated) return;
        finalTitle = finalTitle || generated.title;
        finalIdea = finalIdea.length >= 8 ? finalIdea : generated.idea;
        finalNextDest = finalNextDest || generated.nextDestination || '';
      }

      await onCreateStory(
        {
          title: finalTitle,
          idea: finalIdea,
          category,
          language,
          targetAudience,
          targetDurationSec,
          comedyStyle,
          characterIds: selectedChars,
          voiceJ,
          voiceJK,
          episodeNumber,
          location: effectiveLocation,
          previousStoryId: previousStoryId || undefined,
          previousEpisodeEnding: previousEpisodeEnding.trim() || undefined,
          nextDestination: finalNextDest || undefined,
          scriptModel,
        },
        autoGenerateScript,
      );
      setTitle('');
      setIdea('');
      setNextDestination('');
    } finally {
      setSubmitting(false);
    }
  };

  const stats = {
    total: stories.length,
    approvedScripts: stories.filter((s) =>
      ['script_approved', 'scenes_ready', 'video_rendered', 'video_approved', 'scheduled', 'published'].includes(
        s.status,
      ),
    ).length,
    scheduled: stories.filter((s) => s.status === 'scheduled').length,
    published: stories.filter((s) => s.status === 'published').length,
  };

  const targetHandle = profile.targetChannelHandle || DEFAULT_TARGET_HANDLE;
  const targetChannelUrl = `https://www.youtube.com/${targetHandle.startsWith('@') ? targetHandle : `@${targetHandle}`}`;
  const isYtConnected = ytStatus?.status === 'connected' && ytStatus.channel;

  return (
    <div className="space-y-8">
      {/* Page Title */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Creator Studio
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            YouTube Upload Target:{' '}
            <a
              href={targetChannelUrl}
              target="_blank"
              rel="noreferrer"
              className="font-mono font-medium text-foreground hover:text-primary hover:underline inline-flex items-center gap-1"
            >
              {targetHandle}
              <ExternalLink className="h-3 w-3" />
            </a>
            <span className="mx-2 text-border" aria-hidden="true">·</span>
            <span>Manual approval before every render and upload</span>
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            setLightbox({
              title: 'J & JK Duo Reference Sheet (Locked)',
              subtitle: 'Original saved duo design — never alter faces, hair, clothing, or proportions.',
              imageUrl: ASSET_DUO_SHEET,
            })
          }
        >
          <Maximize2 className="h-3.5 w-3.5" />
          View Duo Sheet
        </Button>
      </div>

      {/* 4-Column Tabular KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Stories', value: stats.total, sub: 'Saved in Firestore' },
          { label: 'Approved Scripts', value: stats.approvedScripts, sub: 'Ready for scenes' },
          { label: 'Scheduled', value: stats.scheduled, sub: 'Queued on YouTube' },
          { label: 'Published', value: stats.published, sub: targetHandle },
        ].map((item) => (
          <Card key={item.label} className="px-5 py-4">
            <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
            <p className="mt-1.5 font-display text-2xl font-bold tabular-nums text-foreground">
              {item.value}
            </p>
            <p className="mt-1 text-xs text-muted-foreground truncate">{item.sub}</p>
          </Card>
        ))}
      </div>

      {/* YouTube Channel Connection Banner */}
      <Card>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 px-6 py-5">
          <div className="flex items-start gap-4 min-w-0">
            {isYtConnected && ytStatus.channel?.thumbnailUrl ? (
              <img
                src={ytStatus.channel.thumbnailUrl}
                alt={ytStatus.channel.title}
                referrerPolicy="no-referrer"
                className="h-12 w-12 rounded-full border border-border object-cover shrink-0"
              />
            ) : (
              <div className="h-12 w-12 rounded-full border border-border bg-muted flex items-center justify-center shrink-0 text-sm font-display font-bold text-primary">
                YT
              </div>
            )}
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 className="font-display text-sm font-semibold text-foreground">
                  YouTube Channel Connection
                </h2>
                <span className="text-xs text-border" aria-hidden="true">·</span>
                {isYtConnected ? (
                  <StatusText
                    label={
                      ytStatus.channel?.isTargetVerified
                        ? `Verified Target (${ytStatus.channel.handle})`
                        : `Connected (${ytStatus.channel?.handle})`
                    }
                    tone={ytStatus.channel?.isTargetVerified ? 'green' : 'amber'}
                  />
                ) : ytStatus?.status === 'revoked' ? (
                  <StatusText label="Access Revoked" tone="red" />
                ) : (
                  <StatusText label="Not Connected" tone="neutral" />
                )}
              </div>

              {isYtConnected && ytStatus.channel ? (
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{ytStatus.channel.title}</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="font-mono">{ytStatus.channel.handle}</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="font-mono">ID: {ytStatus.channel.channelId}</span>
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Upload permission is separate from Google sign-in. Refresh tokens are AES-256-GCM
                  encrypted strictly on the backend for scheduled publishing.
                </p>
              )}

              {isYtConnected && ytStatus.channel && !ytStatus.channel.isTargetVerified && (
                <p className="text-xs text-amber-700 flex items-center gap-1.5 pt-0.5">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  Connected channel ({ytStatus.channel.handle}) does not match expected upload
                  target {targetHandle}. Verify before publishing.
                </p>
              )}

              {ytStatus && !ytStatus.oauthConfigured && (
                <div className="pt-1.5 text-xs text-amber-800 space-y-1.5">
                  <p>
                    Server environment variables{' '}
                    <code className="font-mono text-foreground">GOOGLE_CLIENT_ID</code> and{' '}
                    <code className="font-mono text-foreground">GOOGLE_CLIENT_SECRET</code> are
                    required to authorize YouTube Data API v3 uploads.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                    <span>OAuth redirect URI:</span>
                    <code className="font-mono text-[11px] text-foreground break-all">
                      {ytStatus.redirectUri}
                    </code>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                      onClick={() => {
                        void navigator.clipboard.writeText(ytStatus.redirectUri);
                        toast.success('OAuth redirect URI copied.');
                      }}
                    >
                      <Copy className="h-3 w-3" />
                      Copy
                    </button>
                    <span className="text-border" aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary cursor-pointer"
                      onClick={() => setShowOAuthGuide((v) => !v)}
                    >
                      {showOAuthGuide ? (
                        <>
                          Hide setup steps
                          <ChevronUp className="h-3 w-3" />
                        </>
                      ) : (
                        <>
                          How to connect {targetHandle}
                          <ChevronDown className="h-3 w-3" />
                        </>
                      )}
                    </button>
                  </div>
                  {showOAuthGuide && (
                    <ol className="mt-2 rounded-lg border border-border bg-[#FAFAFC] p-3.5 text-xs text-foreground space-y-1.5 list-decimal list-inside">
                      <li>
                        Open{' '}
                        <a
                          href="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary underline"
                        >
                          Google Cloud Console → YouTube Data API v3
                        </a>{' '}
                        and click <span className="font-medium">Enable</span>.
                      </li>
                      <li>
                        Go to <span className="font-medium">APIs &amp; Services → OAuth consent screen</span>,
                        choose <span className="font-medium">External</span>, and add{' '}
                        <code className="font-mono">{profile.email}</code> under{' '}
                        <span className="font-medium">Test users</span>.
                      </li>
                      <li>
                        Go to <span className="font-medium">Credentials → Create Credentials → OAuth client ID</span>,
                        select <span className="font-medium">Web application</span>, and add the exact
                        redirect URI shown above under{' '}
                        <span className="font-medium">Authorized redirect URIs</span>.
                      </li>
                      <li>
                        Copy the generated Client ID &amp; Client Secret into your AI Studio app{' '}
                        <span className="font-medium">Settings → Secrets</span> as{' '}
                        <code className="font-mono">GOOGLE_CLIENT_ID</code> and{' '}
                        <code className="font-mono">GOOGLE_CLIENT_SECRET</code>, then reload and click{' '}
                        <span className="font-medium">Connect YouTube Channel</span>.
                      </li>
                    </ol>
                  )}
                </div>
              )}

              {ytStatus?.error && (
                <p className="text-xs text-red-700 pt-0.5">{ytStatus.error}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void onRefreshYouTube()}
              disabled={ytLoading}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${ytLoading ? 'animate-spin' : ''}`} />
              Check Status
            </Button>
            {isYtConnected ? (
              <Button
                variant="outline"
                size="sm"
                className="text-red-700 hover:bg-red-50 hover:text-red-800"
                onClick={() => void onDisconnectYouTube()}
                disabled={ytLoading}
              >
                <Unlink className="h-3.5 w-3.5" />
                Disconnect Channel
              </Button>
            ) : (
              <Button
                size="sm"
                onClick={() => void onConnectYouTube()}
                disabled={ytLoading || (ytStatus !== null && !ytStatus.oauthConfigured)}
              >
                <Link2 className="h-3.5 w-3.5" />
                Connect YouTube Channel
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Main 2-Column Split: Story Creation + Locked Original Character References */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Story Creation Interface */}
        <Card className="xl:col-span-7">
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <CardTitle>Create New Episode</CardTitle>
                <CardDescription className="mt-1">
                  4–5 minute J &amp; JK World Explorer episodes — one destination per story, blending
                  funny travel adventure, real facts, comedy vlog, and animated documentary.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 border-violet-300 text-violet-700 hover:bg-violet-50 hover:text-violet-800"
                disabled={generatingIdea || submitting}
                onClick={() => void handleAutoGenerateIdea()}
              >
                {generatingIdea ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {generatingIdea ? 'Generating...' : 'Auto-Generate Title & Idea'}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {ideaError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-red-700" />
                <span>{ideaError}</span>
              </div>
            )}

            {/* 3-Model Script Writer Picker (Gemini / ChatGPT / Claude) */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="inline-flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  AI Script Model (3 models)
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  Tip: Draft with any model, polish final dialogue with Claude in Script view
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {AI_MODEL_OPTIONS.map((opt) => {
                  const selected = scriptModel === opt.id;
                  const ready = providerStatus[opt.id];
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScriptModel(opt.id)}
                      className={`text-left rounded-lg border px-3 py-2.5 transition-colors cursor-pointer ${
                        selected
                          ? 'border-primary bg-violet-50/70 ring-1 ring-primary/30'
                          : 'border-border bg-white hover:bg-[#FAFAFC]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-display text-xs font-semibold text-foreground">
                          {opt.label}
                        </span>
                        <span
                          className={`text-[10.5px] font-medium ${
                            ready ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {ready ? 'Ready' : 'Add key'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground leading-snug">
                        {opt.note}
                      </p>
                    </button>
                  );
                })}
              </div>
              {!providerStatus[scriptModel] && (
                <p className="text-[11.5px] text-amber-800">
                  Add{' '}
                  <code className="font-mono text-foreground">
                    {AI_MODEL_OPTIONS.find((m) => m.id === scriptModel)?.envVar}
                  </code>{' '}
                  in AI Studio <span className="font-medium">Settings → Secrets</span> to run{' '}
                  {AI_MODEL_OPTIONS.find((m) => m.id === scriptModel)?.label}, or select{' '}
                  <span className="font-medium">Gemini</span> to write immediately.
                </p>
              )}
            </div>

            {/* World Journey Destination & Episode Continuity */}
            <div className="rounded-xl border border-border bg-[#FAFAFC] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Compass className="h-3.5 w-3.5 text-primary" />
                  World Explorer Route &amp; Episode Continuity
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Journey starts in India (Tamil Nadu) · One place per episode
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-3 space-y-1">
                  <Label htmlFor="episode-num">Episode #</Label>
                  <Input
                    id="episode-num"
                    type="number"
                    min={1}
                    max={999}
                    value={episodeNumber}
                    onChange={(e) => setEpisodeNumber(Math.max(1, Number(e.target.value) || 1))}
                    className="bg-white font-mono"
                  />
                </div>
                <div className="sm:col-span-9 space-y-1">
                  <Label>Featured place (one location per story)</Label>
                  <Select value={locationPreset} onValueChange={setLocationPreset}>
                    <SelectTrigger className="bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WORLD_JOURNEY_STOPS.map((stop, idx) => (
                        <SelectItem key={stop} value={stop}>
                          {idx === 0 ? `${stop} (Start)` : stop}
                        </SelectItem>
                      ))}
                      <SelectItem value="__custom__">Custom world place...</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {locationPreset === '__custom__' && (
                <div className="space-y-1">
                  <Label htmlFor="custom-loc">Custom destination</Label>
                  <Input
                    id="custom-loc"
                    className="bg-white"
                    placeholder="e.g., Morocco — Marrakech Markets or New Zealand — Queenstown"
                    maxLength={160}
                    value={customLocation}
                    onChange={(e) => setCustomLocation(e.target.value)}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Continues from previous episode</Label>
                  <Select
                    value={previousStoryId || '__none__'}
                    onValueChange={handleSelectPreviousEpisode}
                  >
                    <SelectTrigger className="bg-white">
                      <SelectValue placeholder="Series premiere (no prior episode)" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">
                        None — Series premiere (Start in Tamil Nadu)
                      </SelectItem>
                      {stories.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.episodeNumber ? `Ep ${s.episodeNumber}: ` : ''}
                          {s.title}
                          {s.location ? ` (${s.location.split('(')[0].trim()})` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="next-dest">Next episode teaser destination (optional)</Label>
                  <Input
                    id="next-dest"
                    className="bg-white"
                    placeholder="Auto-suggested at episode end"
                    maxLength={160}
                    value={nextDestination}
                    onChange={(e) => setNextDestination(e.target.value)}
                  />
                </div>
              </div>

              {(previousStoryId || previousEpisodeEnding || latestContinuityStory) && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="prev-ending">
                      Previous episode ending (new script picks up right here)
                    </Label>
                    {!previousStoryId && latestContinuityStory && (
                      <button
                        type="button"
                        onClick={() => handleSelectPreviousEpisode(latestContinuityStory.id)}
                        className="text-[11px] text-primary hover:underline cursor-pointer"
                      >
                        Load latest ending
                      </button>
                    )}
                  </div>
                  <Textarea
                    id="prev-ending"
                    rows={2}
                    maxLength={2000}
                    className="bg-white text-xs"
                    placeholder="Leave blank for Episode 1 launch in India (Tamil Nadu), or paste/load the previous episode's final scene so Scene 1 continues directly."
                    value={previousEpisodeEnding}
                    onChange={(e) => setPreviousEpisodeEnding(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="story-title">Story title</Label>
                <span className="text-[11px] text-muted-foreground">
                  Leave blank to auto-generate on create
                </span>
              </div>
              <Input
                id="story-title"
                placeholder={`Click Auto-Generate above or type your Ep ${episodeNumber} title...`}
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="story-idea">Story idea</Label>
                {title.trim() && (
                  <button
                    type="button"
                    disabled={generatingIdea || submitting}
                    onClick={() => void handleAutoGenerateIdea(title)}
                    className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${generatingIdea ? 'animate-spin' : ''}`} />
                    Regenerate
                  </button>
                )}
              </div>
              <Textarea
                id="story-idea"
                rows={4}
                maxLength={3000}
                placeholder="Auto-generated travel adventure, real facts, vlog comedy twist, punchline, and next-stop cliffhanger will appear here..."
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Story category</Label>
                <Select value={category} onValueChange={(v) => setCategory(v as StoryCategory)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STORY_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Story language</Label>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 h-10">
                  {(['English', 'Tamil'] as StoryLanguage[]).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => handleLanguageChange(lang)}
                      className={`rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        language === lang
                          ? 'bg-white text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {lang}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Target audience</Label>
                <Select value={targetAudience} onValueChange={setTargetAudience}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TARGET_AUDIENCES.map((aud) => (
                      <SelectItem key={aud} value={aud}>
                        {aud}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Target duration (4–5 min series)</Label>
                <Select
                  value={String(targetDurationSec)}
                  onValueChange={(v) => setTargetDurationSec(Number(v))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DURATION_OPTIONS.map((sec) => (
                      <SelectItem key={sec} value={String(sec)}>
                        {formatDurationLabel(sec)}
                        {sec === 270
                          ? ' (Recommended · 4.5 min)'
                          : sec === 240
                            ? ' (4 min)'
                            : sec === 300
                              ? ' (5 min)'
                              : sec <= 40
                                ? ' (Short clip)'
                                : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Comedy / tone style</Label>
              <Select value={comedyStyle} onValueChange={setComedyStyle}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COMEDY_STYLES.map((style) => (
                    <SelectItem key={style} value={style}>
                      {style}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Locked Consistent Voices */}
            <div className="border-t border-border pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-foreground">
                  Character voice presets ({language})
                </p>
                <span className="text-xs text-muted-foreground">
                  Kept consistent across every scene
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>J (Boy) voice</Label>
                    <button
                      type="button"
                      onClick={() => void handleTestVoice('J')}
                      disabled={previewingVoice !== null}
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer disabled:opacity-50"
                    >
                      <Volume2 className="h-3 w-3" />
                      {previewingVoice === 'J' ? 'Rendering...' : 'Preview Sample'}
                    </button>
                  </div>
                  <Select value={voiceJ} onValueChange={setVoiceJ}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(language === 'English' ? ENGLISH_VOICE_PRESETS_J : TAMIL_VOICE_PRESETS_J).map(
                        (v) => (
                          <SelectItem key={v} value={v}>
                            {v}
                            {v === ORIGINAL_CHARACTERS[0].defaultEnglishVoice ||
                            v === ORIGINAL_CHARACTERS[0].defaultTamilVoice
                              ? ' (Default)'
                              : ''}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                  <AudioSamplePlayer
                    loading={previewingVoice === 'J'}
                    loadingLabel={`Rendering J (${voiceJ.split(' ')[0]}) sample...`}
                    sample={voiceSamples.J || null}
                    error={voiceSampleErrors.J || null}
                    fallbackText={getVoiceSampleText('J')}
                    fallbackLang={language}
                    onRetry={() => void handleTestVoice('J')}
                    onDismiss={() => dismissVoiceSample('J')}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label>JK (Girl) voice</Label>
                    <button
                      type="button"
                      onClick={() => void handleTestVoice('JK')}
                      disabled={previewingVoice !== null}
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer disabled:opacity-50"
                    >
                      <Volume2 className="h-3 w-3" />
                      {previewingVoice === 'JK' ? 'Rendering...' : 'Preview Sample'}
                    </button>
                  </div>
                  <Select value={voiceJK} onValueChange={setVoiceJK}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(language === 'English' ? ENGLISH_VOICE_PRESETS_JK : TAMIL_VOICE_PRESETS_JK).map(
                        (v) => (
                          <SelectItem key={v} value={v}>
                            {v}
                            {v === ORIGINAL_CHARACTERS[1].defaultEnglishVoice ||
                            v === ORIGINAL_CHARACTERS[1].defaultTamilVoice
                              ? ' (Default)'
                              : ''}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                  <AudioSamplePlayer
                    loading={previewingVoice === 'JK'}
                    loadingLabel={`Rendering JK (${voiceJK.split(' ')[0]}) sample...`}
                    sample={voiceSamples.JK || null}
                    error={voiceSampleErrors.JK || null}
                    fallbackText={getVoiceSampleText('JK')}
                    fallbackLang={language}
                    onRetry={() => void handleTestVoice('JK')}
                    onDismiss={() => dismissVoiceSample('JK')}
                  />
                </div>
              </div>
            </div>

            {/* 6-Mode Character Cast Selection System */}
            <CharacterCastSelector
              characters={characters}
              mode={castMode}
              selectedCodes={selectedChars}
              onModeChange={setCastMode}
              onSelectedCodesChange={setSelectedChars}
            />

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Button
                size="lg"
                onClick={() => void handleSubmit(true)}
                disabled={submitting}
              >
                <Plus className="h-4 w-4" />
                {submitting ? 'Creating & Writing Script...' : 'Create Story & Generate Script'}
              </Button>
              <Button
                variant="outline"
                size="lg"
                onClick={() => void handleSubmit(false)}
                disabled={submitting}
              >
                Save Draft Only
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Saved Locked Original Character References */}
        <Card className="xl:col-span-5">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Original Character References</CardTitle>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                <Lock className="h-3 w-3" />
                Locked
              </span>
            </div>
            <CardDescription>
              Saved model sheets injected automatically into scene video prompts. Faces, hairstyles,
              clothing, colors, and proportions are never redesigned.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 max-h-[680px] overflow-y-auto pr-2">
            {ORIGINAL_CHARACTERS.map((char, idx) => {
              const saved = characters.find((c) => c.code === char.code);
              const sheetUrl = saved?.referenceImageUrl || char.sheetUrl;
              const displayVoice =
                char.code === 'J'
                  ? voiceJ
                  : char.code === 'JK'
                    ? voiceJK
                    : language === 'Tamil'
                      ? saved?.tamilVoice || char.defaultTamilVoice
                      : saved?.englishVoice || char.defaultEnglishVoice;
              return (
              <div
                key={char.code}
                className={idx > 0 ? 'border-t border-border pt-4' : ''}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div>
                    <h4 className="font-display text-sm font-semibold text-foreground">
                      {saved?.name || char.name}{' '}
                      <span className="text-[10px] font-normal text-muted-foreground">
                        ({char.category})
                      </span>
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      Voice: <span className="font-mono text-foreground">{displayVoice}</span>
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setLightbox({
                        title: `${saved?.name || char.name} — Original Model Sheet`,
                        subtitle: saved?.relationship || char.relationship,
                        imageUrl: sheetUrl,
                        traits: saved?.visualTraits || char.visualTraits,
                        swatches: char.swatches,
                      })
                    }
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Inspect
                  </Button>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      title: `${saved?.name || char.name} — Original Model Sheet`,
                      subtitle: saved?.relationship || char.relationship,
                      imageUrl: sheetUrl,
                      traits: saved?.visualTraits || char.visualTraits,
                      swatches: char.swatches,
                    })
                  }
                  className="block w-full overflow-hidden rounded-lg border border-border bg-[#F8F8FA] hover:opacity-95 transition-opacity cursor-pointer"
                >
                  <img
                    src={sheetUrl}
                    alt={`${saved?.name || char.name} character pose template and expressions sheet`}
                    referrerPolicy="no-referrer"
                    className="w-full h-36 object-contain bg-white p-1"
                  />
                </button>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {char.swatches.map((sw) => (
                    <span
                      key={sw.label}
                      className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-xs border border-black/15"
                        style={{ backgroundColor: sw.hex }}
                      />
                      {sw.label}
                    </span>
                  ))}
                </div>
              </div>
              );
            })}
          </CardContent>
        </Card>
      </div>

      {/* Recent Stories Table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Active Stories &amp; Drafts</CardTitle>
            <CardDescription>
              Select any project to resume scripting, upload scene videos, render, or publish.
            </CardDescription>
          </div>
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {stories.length} total
          </span>
        </CardHeader>
        <CardContent className="p-0">
          {stories.length === 0 ? (
            <div className="px-6 py-12 text-center border-t border-border">
              <p className="text-sm font-medium text-foreground">No stories created yet</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Use the form above to draft your first 30–40 second J &amp; JK cartoon episode.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-border">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-[#FAFAFC] text-xs font-medium text-muted-foreground">
                    <th className="py-3 pl-6 pr-4">Story Title</th>
                    <th className="py-3 px-4">Category · Language</th>
                    <th className="py-3 px-4 text-right">Target</th>
                    <th className="py-3 px-4 text-right">Scenes</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Updated</th>
                    <th className="py-3 pl-4 pr-6 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {stories.slice(0, 8).map((s) => {
                    const meta = STATUS_META[s.status] || STATUS_META.draft;
                    const isActive = s.id === activeStoryId;
                    return (
                      <tr
                        key={s.id}
                        className={`transition-colors hover:bg-[#FAFAFC] ${
                          isActive ? 'bg-violet-50/40' : ''
                        }`}
                      >
                        <td className="py-3 pl-6 pr-4 font-medium text-foreground max-w-[290px]">
                          <div className="truncate">
                            {isActive && (
                              <CheckCircle2
                                className="inline h-3.5 w-3.5 text-primary mr-1.5 -mt-0.5"
                                aria-label="Active story"
                              />
                            )}
                            {s.episodeNumber ? (
                              <span className="font-mono text-xs text-primary mr-1.5">
                                Ep {s.episodeNumber}
                              </span>
                            ) : null}
                            {s.title}
                          </div>
                          {s.location && (
                            <p className="text-[11px] font-normal text-muted-foreground truncate mt-0.5">
                              {s.location}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-muted-foreground whitespace-nowrap">
                          {s.category}
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          {s.language}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {formatDurationLabel(s.targetDurationSec)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-muted-foreground">
                          {s.uploadedSceneCount}/{s.sceneCount}
                        </td>
                        <td className="py-3 px-4">
                          <StatusText label={meta.label} tone={meta.tone} />
                        </td>
                        <td className="py-3 px-4 text-xs tabular-nums text-muted-foreground whitespace-nowrap">
                          {formatTimestamp(s.updatedAt ?? s.createdAt, profile.defaultTimezone)}
                        </td>
                        <td className="py-3 pl-4 pr-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {s.latestYoutubeUrl && (
                              <a
                                href={s.latestYoutubeUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                            <Button
                              variant={isActive ? 'default' : 'outline'}
                              size="sm"
                              onClick={() => onOpenStory(s.id, 'script-scenes')}
                            >
                              Open
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                            {s.status !== 'published' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-red-600 hover:text-red-700 hover:bg-red-50 px-2"
                                onClick={() => setDeleteTarget(s)}
                                aria-label={`Delete ${s.title}`}
                                title="Delete story"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {lightbox && (
        <CharacterLightbox
          open={Boolean(lightbox)}
          onOpenChange={(open) => !open && setLightbox(null)}
          {...lightbox}
        />
      )}

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deletingStory) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-md p-6">
          <DialogHeader>
            <DialogTitle>Delete story?</DialogTitle>
            <DialogDescription>
              This permanently removes{' '}
              <span className="font-medium text-foreground">{deleteTarget?.title}</span> and its
              draft script and scene prompts from your studio. Published episodes cannot be deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deletingStory}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void confirmDeleteStory()}
              disabled={deletingStory}
            >
              {deletingStory ? 'Deleting...' : 'Delete'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
