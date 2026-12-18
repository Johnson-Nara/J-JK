import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Unlink,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AudioSamplePlayer, type RenderedAudioSample } from '@/components/AudioSamplePlayer';
import { StatusText } from '@/components/StatusText';
import { apiSynthesizeVoicePreview, unlockAudioContext } from '@/lib/api';
import {
  COMMON_TIMEZONES,
  DEFAULT_CHANNEL_DESCRIPTION,
  DEFAULT_CHANNEL_NAME,
  DEFAULT_TARGET_HANDLE,
  ENGLISH_VOICE_PRESETS_J,
  ENGLISH_VOICE_PRESETS_JK,
  TAMIL_VOICE_PRESETS_J,
  TAMIL_VOICE_PRESETS_JK,
  type CharacterDoc,
  type ProviderStatusMap,
  type StoryLanguage,
  type UserProfileDoc,
  type YouTubeStatusResponse,
} from '@/types/studio';

interface SettingsViewProps {
  profile: UserProfileDoc;
  characters: CharacterDoc[];
  ytStatus: YouTubeStatusResponse | null;
  ytLoading: boolean;
  providerStatus: ProviderStatusMap;
  onSaveProfile: (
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
  ) => Promise<void>;
  onUpdateCharacterVoice: (
    characterId: string,
    voices: { englishVoice?: string; tamilVoice?: string },
  ) => Promise<void>;
  onConnectYouTube: () => Promise<void>;
  onDisconnectYouTube: () => Promise<void>;
  onRefreshYouTube: () => Promise<void>;
}

export function SettingsView({
  profile,
  characters,
  ytStatus,
  ytLoading,
  onSaveProfile,
  onUpdateCharacterVoice,
  onConnectYouTube,
  onDisconnectYouTube,
  onRefreshYouTube,
}: SettingsViewProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [defaultLanguage, setDefaultLanguage] = useState<StoryLanguage>(
    profile.defaultLanguage || 'Tamil',
  );
  const [defaultTimezone, setDefaultTimezone] = useState(profile.defaultTimezone || 'UTC');
  const [targetHandle, setTargetHandle] = useState(
    profile.targetChannelHandle || DEFAULT_TARGET_HANDLE,
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [copiedDesc, setCopiedDesc] = useState(false);

  const charJ = characters.find((c) => c.code === 'J');
  const charJK = characters.find((c) => c.code === 'MEERA');

  const [englishVoiceJ, setEnglishVoiceJ] = useState(charJ?.englishVoice || 'Fenrir');
  const [englishVoiceJK, setEnglishVoiceJK] = useState(charJK?.englishVoice || 'Aoede');
  const [tamilVoiceJ, setTamilVoiceJ] = useState(
    charJ?.tamilVoice || profile.tamilVoiceJ || TAMIL_VOICE_PRESETS_J[0],
  );
  const [tamilVoiceJK, setTamilVoiceJK] = useState(
    charJK?.tamilVoice || profile.tamilVoiceJK || TAMIL_VOICE_PRESETS_JK[0],
  );
  const [savingVoices, setSavingVoices] = useState(false);
  const [playingVoice, setPlayingVoice] = useState<string | null>(null);
  const [voiceSamples, setVoiceSamples] = useState<Partial<Record<'J' | 'JK', RenderedAudioSample>>>({});
  const [voiceErrors, setVoiceErrors] = useState<Partial<Record<'J' | 'JK', string>>>({});
  const [lastVoiceAttempt, setLastVoiceAttempt] = useState<
    Partial<Record<'J' | 'JK', { key: string; preset: string; language: StoryLanguage; text: string }>>
  >({});

  useEffect(() => {
    setDisplayName(profile.displayName);
    setDefaultLanguage(profile.defaultLanguage || 'Tamil');
    setDefaultTimezone(profile.defaultTimezone || 'UTC');
    setTargetHandle(profile.targetChannelHandle || DEFAULT_TARGET_HANDLE);
  }, [profile]);

  useEffect(() => {
    if (charJ) {
      setEnglishVoiceJ(charJ.englishVoice);
      setTamilVoiceJ(charJ.tamilVoice);
    }
    if (charJK) {
      setEnglishVoiceJK(charJK.englishVoice);
      setTamilVoiceJK(charJK.tamilVoice);
    }
  }, [charJ, charJK]);

  const tzOptions = useMemo(() => {
    const set = new Set<string>(COMMON_TIMEZONES);
    if (profile.defaultTimezone) set.add(profile.defaultTimezone);
    return Array.from(set);
  }, [profile.defaultTimezone]);

  async function handleSaveDefaults() {
    setSavingProfile(true);
    try {
      await onSaveProfile({
        displayName: displayName.trim() || profile.displayName,
        defaultLanguage,
        defaultTimezone,
        targetChannelHandle: targetHandle.trim() || DEFAULT_TARGET_HANDLE,
      });
      toast.success('Settings saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveVoices() {
    setSavingVoices(true);
    try {
      await Promise.all([
        onSaveProfile({ tamilVoiceJ, tamilVoiceJK }),
        charJ
          ? onUpdateCharacterVoice(charJ.id, {
              englishVoice: englishVoiceJ,
              tamilVoice: tamilVoiceJ,
            })
          : Promise.resolve(),
        charJK
          ? onUpdateCharacterVoice(charJK.id, {
              englishVoice: englishVoiceJK,
              tamilVoice: tamilVoiceJK,
            })
          : Promise.resolve(),
      ]);
      toast.success('Voice presets saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save voice presets.');
    } finally {
      setSavingVoices(false);
    }
  }

  const dismissVoiceSample = (slot: 'J' | 'JK') => {
    setVoiceSamples((prev) => {
      if (prev[slot]?.url) URL.revokeObjectURL(prev[slot]!.url);
      const next = { ...prev };
      delete next[slot];
      return next;
    });
    setVoiceErrors((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
  };

  async function previewVoice(key: string, voicePreset: string, language: StoryLanguage) {
    unlockAudioContext();
    const slot: 'J' | 'JK' = key.startsWith('J_') ? 'J' : 'JK';
    const baseVoice = voicePreset.split(' ')[0] || 'Fenrir';
    const sample =
      language === 'Tamil'
        ? slot === 'J'
          ? 'வணக்கம்! நான் ஜே. இன்னைக்கு ஒரு சூப்பர் காமெடி இருக்கு!'
          : 'ஹாய்! நான் மீரா. சிவா, இவன் சொல்றதை நம்பாத!'
        : slot === 'J'
          ? "Hey, I'm J! Trust me, this plan is totally going to work."
          : "I'm Meera. Siva, seriously—every time J says trust me, trouble follows.";

    setLastVoiceAttempt((prev) => ({
      ...prev,
      [slot]: { key, preset: voicePreset, language, text: sample },
    }));
    setPlayingVoice(key);
    setVoiceErrors((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
    try {
      const result = await apiSynthesizeVoicePreview({
        text: sample,
        voiceName: baseVoice,
        style: language === 'Tamil' ? 'Natural lively Tamil cartoon dialogue' : 'Upbeat cartoon comedy dialogue',
      });
      const url = URL.createObjectURL(result.blob);
      const rendered: RenderedAudioSample = {
        id: `${key}-${baseVoice}-${Date.now()}`,
        label: `${slot} · ${voicePreset} (${language})`,
        text: sample,
        blob: result.blob,
        url,
        dataUrl: result.dataUrl,
        sourceNote: result.fallbackReason || (result.cached ? 'Cached' : undefined),
      };
      setVoiceSamples((prev) => {
        if (prev[slot]?.url) URL.revokeObjectURL(prev[slot]!.url);
        return { ...prev, [slot]: rendered };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice preview failed.';
      setVoiceErrors((prev) => ({ ...prev, [slot]: msg }));
      toast.error(msg);
    } finally {
      setPlayingVoice((curr) => (curr === key ? null : curr));
    }
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
          Settings
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Set your default language, connect YouTube, and pick character voices.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Studio Defaults */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">General Defaults</CardTitle>
            <CardDescription>{profile.email}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="set-name">Display name</Label>
              <Input
                id="set-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={120}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Default language</Label>
                <Select
                  value={defaultLanguage}
                  onValueChange={(v) => setDefaultLanguage(v as StoryLanguage)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Tamil">Tamil</SelectItem>
                    <SelectItem value="English">English</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Timezone</Label>
                <Select value={defaultTimezone} onValueChange={setDefaultTimezone}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {tzOptions.map((tz) => (
                      <SelectItem key={tz} value={tz}>
                        {tz}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="set-handle">YouTube channel handle</Label>
              <Input
                id="set-handle"
                value={targetHandle}
                onChange={(e) => setTargetHandle(e.target.value)}
                placeholder={DEFAULT_TARGET_HANDLE}
              />
            </div>

            <Button onClick={() => void handleSaveDefaults()} disabled={savingProfile}>
              {savingProfile ? 'Saving...' : 'Save Defaults'}
            </Button>
          </CardContent>
        </Card>

        {/* YouTube Connection */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">YouTube Channel</CardTitle>
              <StatusText
                label={
                  ytStatus?.status === 'connected'
                    ? 'Connected'
                    : ytStatus?.status === 'revoked'
                      ? 'Reconnect Needed'
                      : 'Not Connected'
                }
                tone={
                  ytStatus?.status === 'connected'
                    ? 'green'
                    : ytStatus?.status === 'revoked'
                      ? 'red'
                      : 'neutral'
                }
              />
            </div>
            <CardDescription>
              Connect your channel to upload and schedule videos.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {ytStatus?.status === 'connected' && ytStatus.channel ? (
              <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-3.5">
                {ytStatus.channel.thumbnailUrl && (
                  <img
                    src={ytStatus.channel.thumbnailUrl}
                    alt={ytStatus.channel.title}
                    referrerPolicy="no-referrer"
                    className="h-11 w-11 rounded-full object-cover border border-border"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground truncate">
                    {ytStatus.channel.title}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {ytStatus.channel.handle}
                  </p>
                  <p className="mt-0.5 text-xs flex items-center gap-1">
                    {ytStatus.channel.isTargetVerified ? (
                      <span className="text-emerald-700 inline-flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Ready for uploads
                      </span>
                    ) : (
                      <span className="text-amber-700 inline-flex items-center gap-1">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Handle differs from {ytStatus.channel.expectedHandle}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground rounded-lg border border-border bg-muted/30 p-3.5">
                No channel connected yet. Click below to link {targetHandle}.
              </p>
            )}

            <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  {DEFAULT_CHANNEL_NAME} ({DEFAULT_TARGET_HANDLE}) Channel Description
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => {
                    void navigator.clipboard.writeText(DEFAULT_CHANNEL_DESCRIPTION).then(() => {
                      setCopiedDesc(true);
                      toast.success('Triple Circuit channel description copied.');
                      setTimeout(() => setCopiedDesc(false), 1800);
                    });
                  }}
                >
                  {copiedDesc ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copiedDesc ? 'Copied' : 'Copy Description'}
                </Button>
              </div>
              <pre className="text-[11px] leading-relaxed text-muted-foreground whitespace-pre-wrap font-sans max-h-40 overflow-y-auto">
                {DEFAULT_CHANNEL_DESCRIPTION}
              </pre>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ytStatus?.status === 'connected' ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => void onRefreshYouTube()}
                    disabled={ytLoading}
                  >
                    <RefreshCw className={`h-4 w-4 ${ytLoading ? 'animate-spin' : ''}`} />
                    Refresh Status
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => void onDisconnectYouTube()}
                    disabled={ytLoading}
                  >
                    <Unlink className="h-4 w-4" />
                    Disconnect
                  </Button>
                </>
              ) : (
                <Button onClick={() => void onConnectYouTube()} disabled={ytLoading}>
                  <Link2 className="h-4 w-4" />
                  Connect YouTube
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Character Voices */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Main Character Voices</CardTitle>
          <CardDescription>
            Choose default voices for J and JK. You can edit supporting characters in the Character Library tab.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* J */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <p className="text-sm font-semibold text-foreground">J</p>
              <div className="space-y-1.5">
                <Label>Tamil voice</Label>
                <div className="flex items-center gap-2">
                  <Select value={tamilVoiceJ} onValueChange={setTamilVoiceJ}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TAMIL_VOICE_PRESETS_J.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('J_ta', tamilVoiceJ, 'Tamil')}
                    title="Preview Tamil voice"
                  >
                    {playingVoice === 'J_ta' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>English voice</Label>
                <div className="flex items-center gap-2">
                  <Select value={englishVoiceJ} onValueChange={setEnglishVoiceJ}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ENGLISH_VOICE_PRESETS_J.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('J_en', englishVoiceJ, 'English')}
                    title="Preview English voice"
                  >
                    {playingVoice === 'J_en' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <AudioSamplePlayer
                loading={playingVoice === 'J_en' || playingVoice === 'J_ta'}
                loadingLabel="Loading preview..."
                sample={voiceSamples.J || null}
                error={voiceErrors.J || null}
                fallbackText={
                  lastVoiceAttempt.J?.text ||
                  "Hey, I'm J! Trust me, this plan is totally going to work."
                }
                fallbackLang={lastVoiceAttempt.J?.language || 'Tamil'}
                onRetry={
                  lastVoiceAttempt.J
                    ? () =>
                        void previewVoice(
                          lastVoiceAttempt.J!.key,
                          lastVoiceAttempt.J!.preset,
                          lastVoiceAttempt.J!.language,
                        )
                    : () => void previewVoice('J_ta', tamilVoiceJ, 'Tamil')
                }
                onDismiss={() => dismissVoiceSample('J')}
              />
            </div>

            {/* Meera */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <p className="text-sm font-semibold text-foreground">Meera (Siva&apos;s Girlfriend)</p>
              <div className="space-y-1.5">
                <Label>Tamil voice</Label>
                <div className="flex items-center gap-2">
                  <Select value={tamilVoiceJK} onValueChange={setTamilVoiceJK}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TAMIL_VOICE_PRESETS_JK.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('JK_ta', tamilVoiceJK, 'Tamil')}
                    title="Preview Tamil voice"
                  >
                    {playingVoice === 'JK_ta' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>English voice</Label>
                <div className="flex items-center gap-2">
                  <Select value={englishVoiceJK} onValueChange={setEnglishVoiceJK}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ENGLISH_VOICE_PRESETS_JK.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('JK_en', englishVoiceJK, 'English')}
                    title="Preview English voice"
                  >
                    {playingVoice === 'JK_en' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <AudioSamplePlayer
                loading={playingVoice === 'JK_en' || playingVoice === 'JK_ta'}
                loadingLabel="Loading preview..."
                sample={voiceSamples.JK || null}
                error={voiceErrors.JK || null}
                fallbackText={
                  lastVoiceAttempt.JK?.text ||
                  "I'm Meera. Siva, seriously—every time J says trust me, trouble follows."
                }
                fallbackLang={lastVoiceAttempt.JK?.language || 'Tamil'}
                onRetry={
                  lastVoiceAttempt.JK
                    ? () =>
                        void previewVoice(
                          lastVoiceAttempt.JK!.key,
                          lastVoiceAttempt.JK!.preset,
                          lastVoiceAttempt.JK!.language,
                        )
                    : () => void previewVoice('JK_ta', tamilVoiceJK, 'Tamil')
                }
                onDismiss={() => dismissVoiceSample('JK')}
              />
            </div>
          </div>

          <Button onClick={() => void handleSaveVoices()} disabled={savingVoices}>
            {savingVoices ? 'Saving...' : 'Save Voices'}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
