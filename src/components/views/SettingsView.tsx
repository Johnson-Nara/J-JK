import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  Lock,
  Maximize2,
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
import { CharacterLightbox } from '@/components/CharacterLightbox';
import { StatusText } from '@/components/StatusText';
import { apiSynthesizeVoicePreview, unlockAudioContext } from '@/lib/api';
import {
  AI_MODEL_OPTIONS,
  ASSET_DUO_SHEET,
  COMMON_TIMEZONES,
  DEFAULT_TARGET_HANDLE,
  ENGLISH_VOICE_PRESETS_J,
  ENGLISH_VOICE_PRESETS_JK,
  ORIGINAL_CHARACTERS,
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
  providerStatus,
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

  const charJ = characters.find((c) => c.code === 'J');
  const charJK = characters.find((c) => c.code === 'JK');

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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [lightbox, setLightbox] = useState<{
    title: string;
    subtitle: string;
    imageUrl: string;
    traits?: string;
    swatches?: Array<{ label: string; hex: string }>;
  } | null>(null);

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

  const callbackUrl =
    ytStatus?.redirectUri || `${window.location.origin}/auth/youtube/callback`;

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success('Copied to clipboard.');
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast.error('Clipboard copy failed.');
    }
  }

  async function handleSaveDefaults() {
    setSavingProfile(true);
    try {
      await onSaveProfile({
        displayName: displayName.trim() || profile.displayName,
        defaultLanguage,
        defaultTimezone,
        targetChannelHandle: targetHandle.trim() || DEFAULT_TARGET_HANDLE,
      });
      toast.success('Studio defaults saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save studio defaults.');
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
      toast.success('Character voice presets updated.');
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
          : 'ஹாய்! நான் ஜே.கே. அவன் சொல்றதை நம்பாதீங்க!'
        : slot === 'J'
          ? "Hey, I'm J! Trust me, this plan is totally going to work."
          : "I'm JK. Every time he says trust me, we end up in trouble.";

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
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
          Settings
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage default episode settings, locked J &amp; JK character references, voice presets,
          and your YouTube channel OAuth connection.
        </p>
      </div>

      {/* Studio Profile & Defaults */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle>Studio Profile &amp; Defaults</CardTitle>
            <CardDescription>
              Signed in with Google as <span className="font-mono">{profile.email}</span>
            </CardDescription>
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
                <Label>Default story language</Label>
                <Select
                  value={defaultLanguage}
                  onValueChange={(v) => setDefaultLanguage(v as StoryLanguage)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="English">English</SelectItem>
                    <SelectItem value="Tamil">Tamil</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Default schedule timezone</Label>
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
              <Label htmlFor="set-handle">Expected YouTube upload target handle</Label>
              <Input
                id="set-handle"
                value={targetHandle}
                onChange={(e) => setTargetHandle(e.target.value)}
                placeholder={DEFAULT_TARGET_HANDLE}
                className="font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Used to verify the connected YouTube channel matches your intended destination
                before publishing.
              </p>
            </div>

            <div className="pt-2">
              <Button onClick={() => void handleSaveDefaults()} disabled={savingProfile}>
                {savingProfile ? 'Saving...' : 'Save Studio Defaults'}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* YouTube OAuth Connection & Setup Reference */}
        <Card className="lg:col-span-6">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle>YouTube Channel Connection</CardTitle>
                <CardDescription>
                  Separate OAuth 2.0 authorization-code flow with encrypted server-side tokens.
                </CardDescription>
              </div>
              <StatusText
                label={
                  ytStatus?.status === 'connected'
                    ? 'Connected'
                    : ytStatus?.status === 'revoked'
                      ? 'Token Revoked'
                      : 'Disconnected'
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
          </CardHeader>
          <CardContent className="space-y-4">
            {ytStatus?.status === 'connected' && ytStatus.channel ? (
              <div className="flex items-center gap-3 rounded-lg border border-border bg-[#FAFAFC] p-3.5">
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
                  <p className="text-xs font-mono text-muted-foreground truncate">
                    {ytStatus.channel.handle} · ID {ytStatus.channel.channelId}
                  </p>
                  <p className="mt-0.5 text-xs flex items-center gap-1">
                    {ytStatus.channel.isTargetVerified ? (
                      <span className="text-emerald-700 inline-flex items-center gap-1">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Verified upload target ({ytStatus.channel.expectedHandle})
                      </span>
                    ) : (
                      <span className="text-amber-700 inline-flex items-center gap-1">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Connected handle differs from {ytStatus.channel.expectedHandle}
                      </span>
                    )}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground leading-relaxed rounded-lg border border-border bg-[#FAFAFC] p-3.5">
                {ytStatus?.oauthConfigured
                  ? `No YouTube channel is currently connected. Click Connect YouTube Channel to grant upload permission for ${targetHandle}.`
                  : 'YouTube Data API v3 OAuth requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to be configured in your server environment variables.'}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {ytStatus?.status === 'connected' ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => void onRefreshYouTube()}
                    disabled={ytLoading}
                  >
                    <RefreshCw className={`h-4 w-4 ${ytLoading ? 'animate-spin' : ''}`} />
                    Verify Status
                  </Button>
                  <Button
                    variant="destructive"
                    onClick={() => void onDisconnectYouTube()}
                    disabled={ytLoading}
                  >
                    <Unlink className="h-4 w-4" />
                    Disconnect Channel
                  </Button>
                </>
              ) : (
                <Button onClick={() => void onConnectYouTube()} disabled={ytLoading}>
                  <Link2 className="h-4 w-4" />
                  Connect YouTube Channel
                </Button>
              )}
            </div>

            <div className="pt-3 border-t border-border space-y-2.5 text-xs">
              <p className="font-medium text-foreground">Authorized Redirect URI (Google Cloud)</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded border border-border bg-[#FAFAFC] px-2.5 py-2 font-mono text-[11px] text-foreground">
                  {callbackUrl}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyText('redirect', callbackUrl)}
                >
                  {copiedKey === 'redirect' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </Button>
              </div>
              <p className="text-muted-foreground leading-relaxed">
                Required server environment variables (never entered in browser UI):{' '}
                <code className="font-mono text-foreground">GOOGLE_CLIENT_ID</code>,{' '}
                <code className="font-mono text-foreground">GOOGLE_CLIENT_SECRET</code>, and
                optional{' '}
                <code className="font-mono text-foreground">TOKEN_ENCRYPTION_KEY</code> (32-byte
                base64/hex for AES-256-GCM token storage across restarts).
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* AI Script & Dialogue Polish Models (Read-Only Status) */}
      <Card>
        <CardHeader>
          <CardTitle>AI Script &amp; Dialogue Polish Models</CardTitle>
          <CardDescription>
            Choose Gemini, ChatGPT, or Claude when generating scripts or polishing final dialogue.
            API keys are stored strictly on the server in AI Studio Settings → Secrets (never
            entered in the browser).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {AI_MODEL_OPTIONS.map((opt) => {
              const ready = providerStatus[opt.id];
              return (
                <div
                  key={opt.id}
                  className="rounded-lg border border-border bg-[#FAFAFC] p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-foreground">
                      {opt.label}
                    </span>
                    <StatusText
                      label={ready ? 'Ready' : 'Optional Key'}
                      tone={ready ? 'green' : 'neutral'}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">{opt.note}</p>
                  <p className="text-[11px] font-mono text-muted-foreground pt-1">
                    Secret: <span className="text-foreground">{opt.envVar}</span>
                  </p>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Consistent Character Voice Presets */}
      <Card>
        <CardHeader>
          <CardTitle>Consistent Character Voice Presets</CardTitle>
          <CardDescription>
            Default voices keep J on Fenrir and JK on Aoede (Tamil: Fenrir Conversational &amp;
            Aoede Playful). Configure presets used across all scripts, scene prompts, and optional
            TTS narration tracks.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* J (Boy) */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <p className="text-sm font-semibold text-foreground">J (Boy)</p>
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
                          {v === 'Fenrir' ? ' (Default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('J_en', englishVoiceJ, 'English')}
                    title="Preview English voice sample"
                  >
                    {playingVoice === 'J_en' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Tamil voice preset</Label>
                <div className="flex items-center gap-2">
                  <Select value={tamilVoiceJ} onValueChange={setTamilVoiceJ}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TAMIL_VOICE_PRESETS_J.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                          {v === 'Fenrir (Tamil Conversational)' ? ' (Default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('J_ta', tamilVoiceJ, 'Tamil')}
                    title="Preview Tamil voice sample"
                  >
                    {playingVoice === 'J_ta' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <AudioSamplePlayer
                loading={playingVoice === 'J_en' || playingVoice === 'J_ta'}
                loadingLabel="Rendering J voice sample..."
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

            {/* JK (Girl) */}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <p className="text-sm font-semibold text-foreground">JK (Girl)</p>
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
                          {v === 'Aoede' ? ' (Default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('JK_en', englishVoiceJK, 'English')}
                    title="Preview English voice sample"
                  >
                    {playingVoice === 'JK_en' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Tamil voice preset</Label>
                <div className="flex items-center gap-2">
                  <Select value={tamilVoiceJK} onValueChange={setTamilVoiceJK}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TAMIL_VOICE_PRESETS_JK.map((v) => (
                        <SelectItem key={v} value={v}>
                          {v}
                          {v === 'Aoede (Tamil Playful)' ? ' (Default)' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    size="icon"
                    variant="outline"
                    disabled={playingVoice !== null}
                    onClick={() => void previewVoice('JK_ta', tamilVoiceJK, 'Tamil')}
                    title="Preview Tamil voice sample"
                  >
                    {playingVoice === 'JK_ta' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
              <AudioSamplePlayer
                loading={playingVoice === 'JK_en' || playingVoice === 'JK_ta'}
                loadingLabel="Rendering JK voice sample..."
                sample={voiceSamples.JK || null}
                error={voiceErrors.JK || null}
                fallbackText={
                  lastVoiceAttempt.JK?.text ||
                  "I'm JK. Every time he says trust me, we end up in trouble."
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
            {savingVoices ? 'Saving...' : 'Save Voice Presets'}
          </Button>
        </CardContent>
      </Card>

      {/* Locked Original Character Sheets */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" />
            Original Saved Character References (Locked)
          </CardTitle>
          <CardDescription>
            Original J &amp; JK sheets cannot be deleted or redesigned. Faces, hairstyles, clothing,
            colors, and proportions stay consistent across every generated scene prompt.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-lg border border-border overflow-hidden bg-white flex flex-col">
              <button
                type="button"
                onClick={() =>
                  setLightbox({
                    title: 'J & JK Original Duo Reference',
                    subtitle: 'Locked master proportions & height comparison sheet',
                    imageUrl: ASSET_DUO_SHEET,
                  })
                }
                className="relative group bg-[#FAFAFC] aspect-video overflow-hidden"
              >
                <img
                  src={ASSET_DUO_SHEET}
                  alt="J and JK original duo sheet"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain p-1"
                />
                <span className="absolute right-2 top-2 rounded bg-black/60 p-1 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </button>
              <div className="p-3 border-t border-border text-xs">
                <p className="font-semibold text-foreground">Duo Master Reference</p>
                <p className="text-muted-foreground mt-0.5">
                  Side-by-side scale, faces, and outfit baseline
                </p>
              </div>
            </div>

            {ORIGINAL_CHARACTERS.map((orig) => (
              <div
                key={orig.code}
                className="rounded-lg border border-border overflow-hidden bg-white flex flex-col"
              >
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      title: `${orig.name} — Original Model Sheet`,
                      subtitle: orig.role,
                      imageUrl: orig.sheetUrl,
                      traits: orig.visualTraits,
                      swatches: orig.swatches,
                    })
                  }
                  className="relative group bg-[#FAFAFC] aspect-video overflow-hidden"
                >
                  <img
                    src={orig.sheetUrl}
                    alt={`${orig.name} model sheet`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain p-1"
                  />
                  <span className="absolute right-2 top-2 rounded bg-black/60 p-1 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                    <Maximize2 className="h-3.5 w-3.5" />
                  </span>
                </button>
                <div className="p-3 border-t border-border text-xs space-y-1.5">
                  <p className="font-semibold text-foreground">{orig.name}</p>
                  <p className="text-muted-foreground line-clamp-2">{orig.visualTraits}</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {lightbox && (
        <CharacterLightbox
          open={Boolean(lightbox)}
          onOpenChange={(o) => !o && setLightbox(null)}
          title={lightbox.title}
          subtitle={lightbox.subtitle}
          imageUrl={lightbox.imageUrl}
          traits={lightbox.traits}
          swatches={lightbox.swatches}
        />
      )}
    </div>
  );
}
