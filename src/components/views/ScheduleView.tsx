import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Globe,
  Link2,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/controls';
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
import { formatTimestamp } from '@/lib/utils';
import {
  COMMON_TIMEZONES,
  STATUS_META,
  type PublishingScheduleDoc,
  type StoryDoc,
  type StoryWorkspaceBundle,
  type YouTubeStatusResponse,
} from '@/types/studio';

function localWallClockToUtcIso(dateStr: string, timeStr: string, timezone: string): string | null {
  if (!dateStr || !timeStr) return null;
  try {
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    if (!y || !m || !d || Number.isNaN(hh) || Number.isNaN(mm)) return null;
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
    const tzWallAsUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour') % 24,
      get('minute'),
      get('second'),
    );
    const offsetMs = tzWallAsUtc - approxUtc.getTime();
    return new Date(approxUtc.getTime() - offsetMs).toISOString();
  } catch {
    const fallback = new Date(`${dateStr}T${timeStr}:00`);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }
}

function utcIsoToLocalParts(
  utcIso: string | undefined,
  timezone: string,
): { date: string; time: string } {
  const base = utcIso ? new Date(utcIso) : new Date(Date.now() + 2 * 60 * 60 * 1000);
  const safeDate = Number.isNaN(base.getTime())
    ? new Date(Date.now() + 2 * 60 * 60 * 1000)
    : base;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(safeDate);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    const hr = get('hour') === '24' ? '00' : get('hour');
    return {
      date: `${get('year')}-${get('month')}-${get('day')}`,
      time: `${hr}:${get('minute')}`,
    };
  } catch {
    return {
      date: safeDate.toISOString().slice(0, 10),
      time: safeDate.toISOString().slice(11, 16),
    };
  }
}

interface ScheduleViewProps {
  workspace: StoryWorkspaceBundle | null;
  stories: StoryDoc[];
  schedules: PublishingScheduleDoc[];
  defaultTimezone: string;
  targetChannelHandle: string;
  ytStatus: YouTubeStatusResponse | null;
  onSaveSchedule: (
    sched: Omit<PublishingScheduleDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onOpenApprovalModal: () => void;
  onOpenStory: (storyId: string) => void;
  onConnectYouTube: () => Promise<void>;
  onGoToStudio: () => void;
  onGoToEditor: () => void;
}

export function ScheduleView({
  workspace,
  stories,
  schedules,
  defaultTimezone,
  targetChannelHandle,
  ytStatus,
  onSaveSchedule,
  onOpenApprovalModal,
  onOpenStory,
  onConnectYouTube,
  onGoToStudio,
  onGoToEditor,
}: ScheduleViewProps) {
  const activeSchedule = workspace?.schedule ?? null;
  const activeStory = workspace?.story ?? null;

  const [mode, setMode] = useState<'now' | 'schedule'>('schedule');
  const [timezone, setTimezone] = useState<string>(defaultTimezone || 'UTC');
  const [dateStr, setDateStr] = useState<string>('');
  const [timeStr, setTimeStr] = useState<string>('');
  const [privacyStatus, setPrivacyStatus] = useState<'private' | 'unlisted' | 'public'>('private');
  const [confirmed, setConfirmed] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  const tzOptions = useMemo(() => {
    const set = new Set<string>(COMMON_TIMEZONES);
    if (defaultTimezone) set.add(defaultTimezone);
    if (activeSchedule?.timezone) set.add(activeSchedule.timezone);
    return Array.from(set);
  }, [defaultTimezone, activeSchedule?.timezone]);

  useEffect(() => {
    const tz = activeSchedule?.timezone || defaultTimezone || 'UTC';
    setTimezone(tz);
    setMode(activeSchedule?.mode || 'schedule');
    setPrivacyStatus(
      activeSchedule?.mode === 'schedule'
        ? 'private'
        : activeSchedule?.privacyStatus || 'private',
    );
    setConfirmed(Boolean(activeSchedule?.confirmed));
    const local = utcIsoToLocalParts(activeSchedule?.scheduledAtUtc, tz);
    setDateStr(local.date);
    setTimeStr(local.time);
  }, [activeStory?.id, activeSchedule, defaultTimezone]);

  const computedUtcIso = useMemo(() => {
    if (mode !== 'schedule') return undefined;
    return localWallClockToUtcIso(dateStr, timeStr, timezone) ?? undefined;
  }, [mode, dateStr, timeStr, timezone]);

  const isFutureValid = useMemo(() => {
    if (mode !== 'schedule') return true;
    if (!computedUtcIso) return false;
    // Require at least 2 minutes in the future for YouTube Data API scheduling
    return Date.parse(computedUtcIso) > Date.now() + 2 * 60 * 1000;
  }, [mode, computedUtcIso]);

  const storyMap = useMemo(() => {
    const map: Record<string, StoryDoc> = {};
    for (const s of stories) map[s.id] = s;
    return map;
  }, [stories]);

  const sortedSchedules = useMemo(() => {
    return [...schedules]
      .filter((sc) => storyMap[sc.storyId])
      .sort((a, b) => {
        const ta = a.scheduledAtUtc ? Date.parse(a.scheduledAtUtc) : Number.MAX_SAFE_INTEGER;
        const tb = b.scheduledAtUtc ? Date.parse(b.scheduledAtUtc) : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
  }, [schedules, storyMap]);

  const scheduledOnYouTubeCount = stories.filter((s) => s.status === 'scheduled').length;
  const readyForUploadCount = stories.filter(
    (s) => s.status === 'video_rendered' || s.status === 'video_approved',
  ).length;
  const publishedCount = stories.filter((s) => s.status === 'published').length;

  async function handleSave() {
    if (!activeStory) return;
    if (mode === 'schedule' && !isFutureValid) {
      toast.error('Scheduled publish time must be at least 2 minutes in the future.');
      return;
    }
    setSaving(true);
    try {
      await onSaveSchedule({
        mode,
        scheduledAtUtc: mode === 'schedule' ? computedUtcIso : '',
        timezone,
        privacyStatus: mode === 'schedule' ? 'private' : privacyStatus,
        confirmed,
        status: confirmed ? 'confirmed' : 'draft',
      });
      toast.success('Publishing schedule saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save schedule.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Publishing Schedule
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Plan immediate or scheduled releases to{' '}
            <span className="font-mono text-foreground">{targetChannelHandle}</span>. Scheduled
            uploads are sent to YouTube as <span className="font-medium text-foreground">Private</span>{' '}
            with an exact UTC publish timestamp.
          </p>
        </div>
        {ytStatus?.status !== 'connected' && (
          <Button variant="outline" onClick={() => void onConnectYouTube()}>
            <Link2 className="h-4 w-4" />
            Connect YouTube Channel
          </Button>
        )}
      </div>

      {/* Summary KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-muted-foreground">Scheduled on YouTube</p>
            <p className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
              {scheduledOnYouTubeCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Private with future publishAt timestamp
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-muted-foreground">Ready to Schedule</p>
            <p className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
              {readyForUploadCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Rendered or approved awaiting upload
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <p className="text-xs font-medium text-muted-foreground">Published Videos</p>
            <p className="mt-2 font-display text-2xl font-bold tabular-nums text-foreground">
              {publishedCount}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Confirmed live via YouTube Data API v3
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Active story scheduler */}
      {!workspace || !activeStory ? (
        <Card>
          <CardContent className="p-8 text-center">
            <CalendarClock className="h-8 w-8 text-muted-foreground mx-auto" />
            <h2 className="mt-3 font-display text-base font-semibold text-foreground">
              No active episode selected
            </h2>
            <p className="mt-1 text-sm text-muted-foreground max-w-md mx-auto">
              Create a new story or pick an existing episode from the top selector to configure its
              publishing schedule and privacy mode.
            </p>
            <div className="mt-5">
              <Button onClick={onGoToStudio}>
                Go to Studio
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Card className="lg:col-span-7">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Active Episode Schedule</CardTitle>
                  <CardDescription className="mt-1">
                    {activeStory.title} · {activeStory.language} · {activeStory.category}
                  </CardDescription>
                </div>
                <StatusText
                  label={STATUS_META[activeStory.status].label}
                  tone={STATUS_META[activeStory.status].tone}
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setMode('now');
                    setConfirmed(false);
                  }}
                  className={`rounded-lg border p-4 text-left transition-colors ${
                    mode === 'now'
                      ? 'border-primary bg-violet-50/60'
                      : 'border-border bg-white hover:bg-muted/40'
                  }`}
                >
                  <p className="text-sm font-semibold text-foreground">Publish Now</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Upload directly as Private, Unlisted, or Public upon approval.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('schedule');
                    setPrivacyStatus('private');
                    setConfirmed(false);
                  }}
                  className={`rounded-lg border p-4 text-left transition-colors ${
                    mode === 'schedule'
                      ? 'border-primary bg-violet-50/60'
                      : 'border-border bg-white hover:bg-muted/40'
                  }`}
                >
                  <p className="text-sm font-semibold text-foreground">Schedule for Later</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Uploaded as Private with YouTube scheduled publishAt (UTC).
                  </p>
                </button>
              </div>

              {mode === 'schedule' ? (
                <div className="space-y-4 rounded-lg border border-border bg-[#FAFAFC] p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="sched-date">Scheduled date</Label>
                      <Input
                        id="sched-date"
                        type="date"
                        value={dateStr}
                        onChange={(e) => {
                          setDateStr(e.target.value);
                          setConfirmed(false);
                        }}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="sched-time">Scheduled time</Label>
                      <Input
                        id="sched-time"
                        type="time"
                        value={timeStr}
                        onChange={(e) => {
                          setTimeStr(e.target.value);
                          setConfirmed(false);
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Display timezone</Label>
                      <Select
                        value={timezone}
                        onValueChange={(val) => {
                          setTimezone(val);
                          setConfirmed(false);
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select timezone" />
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
                    <div className="space-y-1.5">
                      <Label>YouTube upload privacy</Label>
                      <Input value="Private (required for scheduled)" readOnly className="bg-muted/50" />
                    </div>
                  </div>

                  <div className="rounded-md border border-border bg-white p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground flex items-center gap-1.5">
                        <Globe className="h-3.5 w-3.5" />
                        Local ({timezone})
                      </span>
                      <span className="font-mono font-medium text-foreground">
                        {computedUtcIso ? formatTimestamp(computedUtcIso, timezone) : 'Invalid date'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">Stored UTC (publishAt)</span>
                      <span className="font-mono text-foreground">
                        {computedUtcIso || '—'}
                      </span>
                    </div>
                  </div>

                  {!isFutureValid && (
                    <div className="flex items-start gap-2 text-xs text-red-700">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>
                        Choose a date and time at least 2 minutes in the future before saving or
                        uploading to YouTube.
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2 rounded-lg border border-border bg-[#FAFAFC] p-4">
                  <Label>Privacy setting on upload</Label>
                  <Select
                    value={privacyStatus}
                    onValueChange={(v) => setPrivacyStatus(v as 'private' | 'unlisted' | 'public')}
                  >
                    <SelectTrigger className="bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="private">Private (only you can watch)</SelectItem>
                      <SelectItem value="unlisted">Unlisted (anyone with link)</SelectItem>
                      <SelectItem value="public">Public (live immediately)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              <label className="flex items-start gap-3 text-sm cursor-pointer">
                <Checkbox
                  checked={confirmed}
                  onCheckedChange={(v) => setConfirmed(Boolean(v))}
                  disabled={mode === 'schedule' && !isFutureValid}
                  className="mt-0.5"
                />
                <span className="text-xs leading-relaxed text-muted-foreground">
                  I confirm the{' '}
                  {mode === 'schedule'
                    ? 'scheduled date, time, and timezone above'
                    : `immediate ${privacyStatus.toUpperCase()} privacy setting`}{' '}
                  for <span className="font-medium text-foreground">{activeStory.title}</span>.
                  Nothing uploads automatically until I click{' '}
                  <span className="font-mono text-foreground">UPLOAD TO YOUTUBE</span> inside the
                  Approval modal.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-border">
                <Button variant="outline" onClick={() => void handleSave()} disabled={saving}>
                  {saving ? 'Saving...' : 'Save Schedule Draft'}
                </Button>
                {workspace.finalVideo && workspace.finalVideo.status !== 'failed' ? (
                  <Button onClick={onOpenApprovalModal}>
                    <ShieldCheck className="h-4 w-4" />
                    Open Approval &amp; Upload Modal
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={onGoToEditor}>
                    Render Final Video First
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle>Pre-Upload Readiness</CardTitle>
              <CardDescription>
                Every gate must be approved manually before YouTube upload runs.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {[
                {
                  label: 'Target YouTube channel connected',
                  ok: ytStatus?.status === 'connected',
                  detail:
                    ytStatus?.status === 'connected'
                      ? `${ytStatus.channel?.handle || ytStatus.channel?.title}${
                          ytStatus.channel?.isTargetVerified ? ' (verified)' : ' (different handle)'
                        }`
                      : `Connect ${targetChannelHandle}`,
                },
                {
                  label: 'Final MP4 rendered with FFmpeg',
                  ok: Boolean(
                    workspace.finalVideo &&
                      (workspace.finalVideo.status === 'ready' ||
                        workspace.finalVideo.status === 'approved'),
                  ),
                  detail: workspace.finalVideo
                    ? `${workspace.finalVideo.durationSec.toFixed(1)}s · ${workspace.finalVideo.width}×${workspace.finalVideo.height}`
                    : 'Not rendered yet',
                },
                {
                  label: 'SEO metadata approved',
                  ok: Boolean(workspace.metadata?.approved),
                  detail: workspace.metadata?.seoTitle || 'Generate in Metadata or Approval modal',
                },
                {
                  label: '16:9 thumbnail approved',
                  ok: Boolean(workspace.thumbnail?.approved),
                  detail: workspace.thumbnail
                    ? workspace.thumbnail.originalName
                    : 'Upload inside Approval modal',
                },
                {
                  label: 'Schedule / privacy confirmed',
                  ok: confirmed && isFutureValid,
                  detail:
                    mode === 'schedule'
                      ? computedUtcIso
                        ? formatTimestamp(computedUtcIso, timezone)
                        : 'Invalid time'
                      : `Publish now (${privacyStatus})`,
                },
              ].map((gate) => (
                <div
                  key={gate.label}
                  className="flex items-start gap-3 border-b border-border/70 pb-3 last:border-b-0 last:pb-0"
                >
                  {gate.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-foreground">{gate.label}</p>
                    <p className="text-xs text-muted-foreground truncate mt-0.5">{gate.detail}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Queue table */}
      <Card>
        <CardHeader>
          <CardTitle>All Scheduled &amp; Planned Releases</CardTitle>
          <CardDescription>
            Stored in UTC inside Firestore and rendered in each episode&apos;s chosen timezone.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sortedSchedules.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">
              No publishing schedules saved yet. Save a schedule above or inside the Approval modal.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-border text-left text-xs font-medium text-muted-foreground">
                    <th className="py-2.5 pr-4">Episode</th>
                    <th className="py-2.5 px-3">Mode</th>
                    <th className="py-2.5 px-3">Scheduled Time</th>
                    <th className="py-2.5 px-3">Privacy</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {sortedSchedules.map((sc) => {
                    const st = storyMap[sc.storyId];
                    if (!st) return null;
                    const meta = STATUS_META[st.status];
                    return (
                      <tr key={sc.id} className="hover:bg-muted/30">
                        <td className="py-3 pr-4">
                          <p className="font-medium text-foreground">{st.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {st.language} · {st.category}
                          </p>
                        </td>
                        <td className="py-3 px-3 text-xs text-foreground whitespace-nowrap">
                          {sc.mode === 'schedule' ? 'Scheduled' : 'Publish Now'}
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          {sc.mode === 'schedule' && sc.scheduledAtUtc ? (
                            <div>
                              <p className="font-mono text-foreground">
                                {formatTimestamp(sc.scheduledAtUtc, sc.timezone)}
                              </p>
                              <p className="text-[11px] text-muted-foreground">{sc.timezone}</p>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">On approval</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-xs font-mono uppercase text-muted-foreground">
                          {sc.privacyStatus}
                        </td>
                        <td className="py-3 px-3">
                          <StatusText label={meta.label} tone={meta.tone} />
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap space-x-2">
                          {st.latestYoutubeUrl && (
                            <a
                              href={st.latestYoutubeUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline mr-2"
                            >
                              YouTube
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onOpenStory(st.id)}
                          >
                            Open
                          </Button>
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
    </div>
  );
}
