import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, Image as ImageIcon, ShieldCheck, Upload, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/controls';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatusText } from '@/components/StatusText';
import { buildMetadataChecklist } from '@/components/views/ApprovalModal';
import { formatBytes } from '@/lib/utils';
import type { MetadataDoc, StoryWorkspaceBundle } from '@/types/studio';

interface MetadataViewProps {
  workspace: StoryWorkspaceBundle | null;
  targetChannelHandle: string;
  mediaUrls: Record<string, { url: string; exists: boolean }>;
  generatingMetadata: boolean;
  uploadingThumbnail: boolean;
  onGenerateMetadata: () => Promise<void>;
  onSaveMetadata: (
    draft: Omit<MetadataDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
    silent?: boolean,
  ) => Promise<void>;
  onUploadThumbnail: (file: File, prompt?: string) => Promise<void>;
  onSetThumbnailApproval: (approved: boolean, prompt?: string) => Promise<void>;
  onGoToStudio: () => void;
  onGoToSchedule: () => void;
}

export function MetadataView({
  workspace,
  targetChannelHandle,
  mediaUrls,
  generatingMetadata,
  uploadingThumbnail,
  onGenerateMetadata,
  onSaveMetadata,
  onUploadThumbnail,
  onSetThumbnailApproval,
  onGoToStudio,
  onGoToSchedule,
}: MetadataViewProps) {
  const [draft, setDraft] = useState({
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
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [saveLabel, setSaveLabel] = useState<'idle' | 'saving' | 'saved'>('idle');
  const skipAutosave = useRef(true);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    skipAutosave.current = true;
    const m = workspace?.metadata;
    if (m) {
      setDraft({
        seoTitle: m.seoTitle,
        description: m.description,
        storySummary: m.storySummary,
        lessonOrTakeaway: m.lessonOrTakeaway,
        scriptureReference: m.scriptureReference || '',
        callToAction: m.callToAction,
        tagsText: m.tags.join(', '),
        keywordsText: m.keywords.join(', '),
        longTailText: m.longTailKeywords.join(', '),
        hashtagsText: m.hashtags.join(' '),
        thumbnailPrompt: m.thumbnailPrompt,
        thumbnailTextIdea: m.thumbnailTextIdea || '',
        searchIntent: m.searchIntent,
        promiseAlignment: m.promiseAlignment,
        approved: m.approved,
      });
    } else if (workspace) {
      setDraft({
        seoTitle: workspace.story.title,
        description: '',
        storySummary: workspace.story.idea,
        lessonOrTakeaway: '',
        scriptureReference: '',
        callToAction: `Subscribe to ${targetChannelHandle} for more Triple Circuit stories!`,
        tagsText: '',
        keywordsText: '',
        longTailText: '',
        hashtagsText: '#TripleCircuit #Animation',
        thumbnailPrompt: '',
        thumbnailTextIdea: '',
        searchIntent: '',
        promiseAlignment: '',
        approved: false,
      });
    }
    setSaveLabel('idle');
  }, [workspace?.story.id, workspace?.metadata?.seoTitle, workspace?.metadata?.approved]);

  const toPayload = (approvedOverride?: boolean) => ({
    seoTitle: draft.seoTitle.trim().slice(0, 100),
    description: draft.description.trim().slice(0, 5000),
    storySummary: draft.storySummary.trim().slice(0, 1500),
    lessonOrTakeaway: draft.lessonOrTakeaway.trim().slice(0, 1000),
    scriptureReference: draft.scriptureReference.trim().slice(0, 300),
    callToAction: draft.callToAction.trim().slice(0, 600),
    tags: draft.tagsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30),
    keywords: draft.keywordsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20),
    longTailKeywords: draft.longTailText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 15),
    hashtags: draft.hashtagsText
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => (s.startsWith('#') ? s : `#${s}`))
      .slice(0, 12),
    thumbnailPrompt: draft.thumbnailPrompt.trim().slice(0, 3000),
    thumbnailTextIdea: draft.thumbnailTextIdea.trim().slice(0, 120),
    searchIntent: draft.searchIntent.trim().slice(0, 800),
    promiseAlignment: draft.promiseAlignment.trim().slice(0, 800),
    approved: approvedOverride !== undefined ? approvedOverride : draft.approved,
  });

  useEffect(() => {
    if (!workspace?.metadata) return;
    if (skipAutosave.current) {
      skipAutosave.current = false;
      return;
    }
    setSaveLabel('saving');
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void onSaveMetadata(toPayload(), true).then(() => setSaveLabel('saved'));
    }, 1800);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [draft]);

  const checklist = useMemo(
    () => buildMetadataChecklist(toPayload(), workspace?.story.category || 'General Comedy'),
    [draft, workspace?.story.category],
  );

  if (!workspace) {
    return (
      <Card className="p-12 text-center">
        <p className="font-display text-base font-semibold text-foreground">No active story selected</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Select a story from Studio to generate and inspect YouTube SEO metadata and thumbnails.
        </p>
        <Button className="mt-5" onClick={onGoToStudio}>
          Go to Studio
        </Button>
      </Card>
    );
  }

  const { story, metadata, thumbnail } = workspace;
  const thumbMedia = thumbnail?.filename ? mediaUrls[`thumbnails/${thumbnail.filename}`] : undefined;

  const copyText = (key: string, value: string, label: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedKey(key);
    toast.success(`${label} copied.`);
    setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 1500);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            YouTube SEO Metadata &amp; Packaging
          </h1>
          <p className="mt-1 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2">
            <span className="font-medium text-foreground">{story.title}</span>
            <span aria-hidden="true">·</span>
            <span>{story.category}</span>
            <span aria-hidden="true">·</span>
            <span>{story.language}</span>
            <span aria-hidden="true">·</span>
            <span>Unified title + thumbnail promise lint (manual approval required)</span>
            {saveLabel === 'saving' && (
              <>
                <span aria-hidden="true">·</span>
                <span>Autosaving...</span>
              </>
            )}
            {saveLabel === 'saved' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700">Autosaved</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onGenerateMetadata()}
            disabled={generatingMetadata}
          >
            <Wand2 className={`h-3.5 w-3.5 ${generatingMetadata ? 'animate-spin' : ''}`} />
            {generatingMetadata
              ? 'Generating SEO...'
              : metadata
                ? 'Regenerate Metadata'
                : 'Generate SEO Metadata'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void onSaveMetadata(toPayload(false))}
          >
            Save Draft
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              await onSaveMetadata(toPayload(true));
              onGoToSchedule();
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Approve Metadata
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <Card className="xl:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle>Title, Description &amp; Keyword Clusters</CardTitle>
              <CardDescription>
                Tailored to {story.category} in {story.language} for {targetChannelHandle}. Never
                publishes automatically after generation.
              </CardDescription>
            </div>
            <StatusText
              label={metadata?.approved ? 'Approved' : metadata ? 'Draft' : 'Empty'}
              tone={metadata?.approved ? 'green' : metadata ? 'amber' : 'neutral'}
            />
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <Label>SEO Title</Label>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {draft.seoTitle.length}/100
                  </span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                    onClick={() => copyText('title', draft.seoTitle, 'Title')}
                  >
                    {copiedKey === 'title' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </button>
                </div>
              </div>
              <Input
                maxLength={100}
                value={draft.seoTitle}
                onChange={(e) => setDraft({ ...draft, seoTitle: e.target.value, approved: false })}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <Label>YouTube Description</Label>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                  onClick={() => copyText('desc', draft.description, 'Description')}
                >
                  {copiedKey === 'desc' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  Copy
                </button>
              </div>
              <Textarea
                rows={7}
                maxLength={5000}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value, approved: false })}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Story summary</Label>
                <Textarea
                  rows={3}
                  value={draft.storySummary}
                  onChange={(e) => setDraft({ ...draft, storySummary: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>
                  {story.category === 'Bible Stories' ? 'Bible lesson' : 'Lesson or takeaway'}
                </Label>
                <Textarea
                  rows={3}
                  value={draft.lessonOrTakeaway}
                  onChange={(e) => setDraft({ ...draft, lessonOrTakeaway: e.target.value })}
                />
              </div>
            </div>

            {story.category === 'Bible Stories' && (
              <div className="space-y-1.5">
                <Label>Scripture references</Label>
                <Input
                  placeholder="e.g., 1 Samuel 17:45–47"
                  value={draft.scriptureReference}
                  onChange={(e) => setDraft({ ...draft, scriptureReference: e.target.value })}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Call to action</Label>
              <Input
                value={draft.callToAction}
                onChange={(e) => setDraft({ ...draft, callToAction: e.target.value })}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <Label>Tags (comma-separated)</Label>
                  <button
                    type="button"
                    className="text-primary hover:underline cursor-pointer"
                    onClick={() => copyText('tags', draft.tagsText, 'Tags')}
                  >
                    {copiedKey === 'tags' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <Textarea
                  rows={3}
                  value={draft.tagsText}
                  onChange={(e) => setDraft({ ...draft, tagsText: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Core clustered keywords</Label>
                <Textarea
                  rows={3}
                  value={draft.keywordsText}
                  onChange={(e) => setDraft({ ...draft, keywordsText: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Long-tail search keywords</Label>
                <Textarea
                  rows={2}
                  value={draft.longTailText}
                  onChange={(e) => setDraft({ ...draft, longTailText: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Hashtags</Label>
                <Textarea
                  rows={2}
                  value={draft.hashtagsText}
                  onChange={(e) => setDraft({ ...draft, hashtagsText: e.target.value })}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="xl:col-span-5 space-y-6">
          {/* Packaging & Search Intent Card */}
          <Card>
            <CardHeader>
              <CardTitle>Packaging &amp; Search-Intent Analysis</CardTitle>
              <CardDescription>
                Original packaging workflow inspired by human-in-the-loop YouTube creator practices.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <p className="font-medium text-foreground mb-1">Search / browse intent</p>
                <p className="text-muted-foreground leading-relaxed">
                  {draft.searchIntent || 'Generate SEO metadata to analyze target viewer intent.'}
                </p>
              </div>
              <div className="border-t border-border pt-3">
                <p className="font-medium text-foreground mb-1">
                  Title + Thumbnail promise alignment
                </p>
                <p className="text-muted-foreground leading-relaxed">
                  {draft.promiseAlignment ||
                    'Verify your title and thumbnail deliver one cohesive promise without repeating identical text.'}
                </p>
              </div>
              <div className="border-t border-border pt-3 space-y-1.5">
                <p className="font-medium text-foreground mb-1">
                  Metadata quality checklist ({checklist.filter((c) => c.pass).length}/{checklist.length})
                </p>
                {checklist.map((c) => (
                  <div key={c.label} className="flex items-center gap-2">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 shrink-0 ${
                        c.pass ? 'text-emerald-700' : 'text-amber-600'
                      }`}
                    />
                    <span className={c.pass ? 'text-foreground' : 'text-muted-foreground'}>
                      {c.label}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Thumbnail Upload & Prompt Card */}
          <Card>
            <CardHeader>
              <CardTitle>Thumbnail Studio (16:9)</CardTitle>
              <CardDescription>
                Upload a custom 1280×720 thumbnail or copy the character-locked thumbnail prompt.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {thumbnail && thumbMedia?.exists && thumbMedia.url ? (
                <div className="space-y-2.5">
                  <div className="aspect-video w-full overflow-hidden rounded-lg border border-border bg-muted">
                    <img
                      src={thumbMedia.url}
                      alt="Thumbnail preview"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="truncate">{thumbnail.originalName}</span>
                    <span className="font-mono tabular-nums">{formatBytes(thumbnail.sizeBytes)}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                      <Checkbox
                        checked={thumbnail.approved}
                        onCheckedChange={(v) =>
                          void onSetThumbnailApproval(Boolean(v), draft.thumbnailPrompt)
                        }
                      />
                      <span>Thumbnail approved</span>
                    </label>
                    <label className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer">
                      <Upload className="h-3 w-3" />
                      Replace
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void onUploadThumbnail(f, draft.thumbnailPrompt);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <label className="aspect-video w-full rounded-lg border border-dashed border-input bg-[#FAFAFC] hover:bg-accent/40 flex flex-col items-center justify-center p-5 text-center cursor-pointer">
                  <ImageIcon className="h-6 w-6 text-primary mb-2" />
                  <p className="text-xs font-medium text-foreground">
                    {uploadingThumbnail ? 'Uploading...' : 'Upload 16:9 Thumbnail (PNG/JPG/WebP)'}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">Max 2 MB for YouTube</p>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void onUploadThumbnail(f, draft.thumbnailPrompt);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <Label>Thumbnail prompt</Label>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                    onClick={() => copyText('tp', draft.thumbnailPrompt, 'Thumbnail prompt')}
                  >
                    {copiedKey === 'tp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </button>
                </div>
                <Textarea
                  rows={4}
                  className="font-mono text-xs"
                  value={draft.thumbnailPrompt}
                  onChange={(e) => setDraft({ ...draft, thumbnailPrompt: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <Label>Overlay text idea (2–4 words)</Label>
                <Input
                  placeholder="e.g., WHO TOOK IT?"
                  value={draft.thumbnailTextIdea}
                  onChange={(e) => setDraft({ ...draft, thumbnailTextIdea: e.target.value })}
                />
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
