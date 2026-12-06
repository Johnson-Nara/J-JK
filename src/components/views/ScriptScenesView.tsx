import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Edit3,
  Film,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox, Progress } from '@/components/ui/controls';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { StatusText } from '@/components/StatusText';
import { AudioSamplePlayer, type RenderedAudioSample } from '@/components/AudioSamplePlayer';
import { CharacterLightbox } from '@/components/CharacterLightbox';
import { NumberedBeatList, ScriptReader } from '@/components/ScriptReader';
import { apiSynthesizeVoicePreview, unlockAudioContext } from '@/lib/api';
import { findOverLimitPromptDurations, sanitizeClientFlowPrompt } from '@/lib/flowClipRules';
import { planSceneDeduplication } from '@/lib/sceneDedup';
import {
  estimateSpeechSeconds,
  extractSpokenDialogue,
  formatBytes,
  formatDurationLabel,
  formatSeconds,
} from '@/lib/utils';
import {
  AI_MODEL_OPTIONS,
  ASSET_DUO_SHEET,
  ASSET_J_SHEET,
  ASSET_JK_SHEET,
  MANDATORY_PROMPT_HEADER,
  MAX_FLOW_CLIP_SECONDS,
  type AIProvider,
  type ProviderStatusMap,
  type SceneDoc,
  type ScriptDoc,
  type StoryWorkspaceBundle,
} from '@/types/studio';

function getModelLabel(provider?: AIProvider | ''): string {
  if (!provider) return '';
  return AI_MODEL_OPTIONS.find((m) => m.id === provider)?.label || provider;
}

interface ScriptScenesViewProps {
  workspace: StoryWorkspaceBundle | null;
  mediaUrls: Record<string, { url: string; exists: boolean }>;
  providerStatus: ProviderStatusMap;
  generatingScript: boolean;
  polishingScript: boolean;
  approvingScript?: boolean;
  generatingScenes: boolean;
  deduplicatingScenes?: boolean;
  uploadingSceneId: string | null;
  uploadProgress: number;
  onGenerateScript: (provider: AIProvider) => Promise<void>;
  onPolishScript: (
    provider: AIProvider,
    draft: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
    polishNote?: string,
  ) => Promise<void>;
  onSaveScript: (draft: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>, silent?: boolean) => Promise<void>;
  onApproveScript: (draft: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  onGenerateScenes: () => Promise<void>;
  onDeduplicateScenes: () => Promise<void>;
  onAddScene: () => Promise<void>;
  onUpdateScene: (sceneId: string, updates: Partial<SceneDoc>) => Promise<void>;
  onDeleteScene: (sceneId: string) => Promise<void>;
  onReorderScene: (sceneId: string, direction: 'up' | 'down') => Promise<void>;
  onUploadSceneVideo: (sceneId: string, file: File) => Promise<void>;
  onBatchUploadSceneVideos: (files: FileList) => Promise<void>;
  onDeleteSceneVideo: (sceneId: string) => Promise<void>;
  onToggleSceneVideoApproval: (sceneId: string, approved: boolean) => Promise<void>;
  onGoToStudio: () => void;
  onGoToVideoEditor: () => void;
}

export function ScriptScenesView({
  workspace,
  mediaUrls,
  providerStatus,
  generatingScript,
  polishingScript,
  approvingScript = false,
  generatingScenes,
  deduplicatingScenes = false,
  uploadingSceneId,
  uploadProgress,
  onGenerateScript,
  onPolishScript,
  onSaveScript,
  onApproveScript,
  onGenerateScenes,
  onDeduplicateScenes,
  onAddScene,
  onUpdateScene,
  onDeleteScene,
  onReorderScene,
  onUploadSceneVideo,
  onBatchUploadSceneVideos,
  onDeleteSceneVideo,
  onToggleSceneVideoApproval,
  onGoToStudio,
  onGoToVideoEditor,
}: ScriptScenesViewProps) {
  const [editingScript, setEditingScript] = useState(false);
  const [selectedModel, setSelectedModel] = useState<AIProvider>('gemini');
  const [polishModel, setPolishModel] = useState<AIProvider>('gemini');
  const [polishNote, setPolishNote] = useState('');
  const [scriptDraft, setScriptDraft] = useState<{
    title: string;
    hookFormula: string;
    openingHook: string;
    introduction: string;
    fullScript: string;
    comedyBeats: string;
    visualActions: string;
    endingPunchline: string;
    callToAction: string;
    endingCliffhanger: string;
    nextDestination: string;
    realFacts: string;
    scriptModel: AIProvider | '';
    polishedBy: AIProvider | '';
    estimatedDurationSec: number;
    version: number;
    status: 'draft' | 'approved';
    approvedAt: string;
  } | null>(null);
  const [autosaveState, setAutosaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [sceneDraft, setSceneDraft] = useState<Partial<SceneDoc>>({});
  const [confirmDelete, setConfirmDelete] = useState<{ type: 'scene' | 'video'; sceneId: string; title: string } | null>(null);
  const [playingSceneVoice, setPlayingSceneVoice] = useState<string | null>(null);
  const [sceneVoiceSamples, setSceneVoiceSamples] = useState<Record<string, RenderedAudioSample>>({});
  const [sceneVoiceErrors, setSceneVoiceErrors] = useState<Record<string, string>>({});
  const [refSheetModal, setRefSheetModal] = useState<'J' | 'JK' | 'DUO' | null>(null);
  const batchInputRef = useRef<HTMLInputElement | null>(null);
  const autosaveTimer = useRef<number | null>(null);
  const skipNextAutosave = useRef(true);

  useEffect(() => {
    const preferred =
      workspace?.story.scriptModel ||
      (workspace?.script?.scriptModel ? workspace.script.scriptModel : 'gemini');
    setSelectedModel(preferred);
  }, [workspace?.story.id]);

  useEffect(() => {
    skipNextAutosave.current = true;
    if (workspace?.script) {
      setScriptDraft({
        title: workspace.script.title,
        hookFormula: workspace.script.hookFormula || '',
        openingHook: workspace.script.openingHook,
        introduction: workspace.script.introduction,
        fullScript: workspace.script.fullScript,
        comedyBeats: workspace.script.comedyBeats,
        visualActions: workspace.script.visualActions,
        endingPunchline: workspace.script.endingPunchline,
        callToAction: workspace.script.callToAction,
        endingCliffhanger: workspace.script.endingCliffhanger || '',
        nextDestination: workspace.script.nextDestination || workspace.story.nextDestination || '',
        realFacts: workspace.script.realFacts || '',
        scriptModel: workspace.script.scriptModel || workspace.story.scriptModel || '',
        polishedBy: workspace.script.polishedBy || '',
        estimatedDurationSec: workspace.script.estimatedDurationSec,
        version: workspace.script.version,
        status: workspace.script.status,
        approvedAt: workspace.script.approvedAt || '',
      });
    } else {
      setScriptDraft(null);
    }
    setEditingScript(false);
    setAutosaveState('idle');
  }, [workspace?.story.id, workspace?.script?.version, workspace?.script?.status, workspace?.script?.polishedBy]);

  // Debounced autosave (>= 1.5s) only while actively editing script
  useEffect(() => {
    if (!editingScript || !scriptDraft || !workspace) return;
    if (skipNextAutosave.current) {
      skipNextAutosave.current = false;
      return;
    }
    setAutosaveState('saving');
    if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => {
      const nextDraft = {
        ...scriptDraft,
        status: 'draft' as const, // Require re-approval if script is modified
      };
      void onSaveScript(nextDraft, true).then(() => {
        setAutosaveState('saved');
      });
    }, 1600);
    return () => {
      if (autosaveTimer.current) window.clearTimeout(autosaveTimer.current);
    };
  }, [scriptDraft, editingScript]);

  if (!workspace) {
    return (
      <Card className="p-12 text-center">
        <p className="font-display text-base font-semibold text-foreground">No active story selected</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Create a new story or select an existing draft in Studio to generate and approve scripts.
        </p>
        <Button className="mt-5" onClick={onGoToStudio}>
          Go to Studio
        </Button>
      </Card>
    );
  }

  const { story, script, scenes, sceneVideos } = workspace;
  const isScriptApproved = script?.status === 'approved' && scriptDraft?.status === 'approved';
  const spokenDialogueOnly = scriptDraft ? extractSpokenDialogue(scriptDraft.fullScript) : '';
  const liveSpeechEstimate = scriptDraft
    ? estimateSpeechSeconds(spokenDialogueOnly || scriptDraft.fullScript, story.language)
    : 0;
  const pacingTolerance = story.targetDurationSec >= 90 ? 25 : 6;
  const timingOverBudget = liveSpeechEstimate > story.targetDurationSec + pacingTolerance;

  const missingScenes = scenes.filter((sc) => {
    const vid = sceneVideos[sc.id];
    if (!vid) return true;
    const entry = mediaUrls[`scenes/${vid.filename}`];
    return entry ? !entry.exists : false;
  });
  const unapprovedClips = scenes.filter((sc) => sceneVideos[sc.id] && !sceneVideos[sc.id].approved);
  const totalPlannedSec = scenes.reduce((sum, s) => sum + s.durationSec, 0);
  const uploadedCount = scenes.length - missingScenes.length;
  const readyForRender = scenes.length > 0 && missingScenes.length === 0 && unapprovedClips.length === 0;

  const handleCopyPrompt = async (scene: SceneDoc) => {
    await navigator.clipboard.writeText(scene.videoPrompt);
    setCopiedId(scene.id);
    toast.success(`Scene ${scene.sceneNumber} prompt copied.`);
    setTimeout(() => setCopiedId((curr) => (curr === scene.id ? null : curr)), 1800);
  };

  const dismissSceneVoiceSample = (sceneId: string) => {
    setSceneVoiceSamples((prev) => {
      if (prev[sceneId]?.url) URL.revokeObjectURL(prev[sceneId].url);
      const next = { ...prev };
      delete next[sceneId];
      return next;
    });
    setSceneVoiceErrors((prev) => {
      const next = { ...prev };
      delete next[sceneId];
      return next;
    });
  };

  const handlePlaySceneDialogue = async (scene: SceneDoc) => {
    if (!scene.dialogue.trim()) {
      toast.error('This scene has no spoken dialogue.');
      return;
    }
    unlockAudioContext();
    const speakerIsJK = (scene.speaker || '').toUpperCase().includes('JK') && !(scene.speaker || '').startsWith('J ');
    const chosenPreset = speakerIsJK ? story.voiceJK : story.voiceJ;
    const voiceName = chosenPreset.split(' ')[0].trim();
    setPlayingSceneVoice(scene.id);
    setSceneVoiceErrors((prev) => {
      const next = { ...prev };
      delete next[scene.id];
      return next;
    });
    try {
      const result = await apiSynthesizeVoicePreview({
        text: scene.dialogue,
        voiceName,
        style: `${story.comedyStyle} tone for ${scene.speaker || 'character'}`,
      });
      const url = URL.createObjectURL(result.blob);
      const rendered: RenderedAudioSample = {
        id: `${scene.id}-${voiceName}-${Date.now()}`,
        label: `Scene ${scene.sceneNumber} · ${scene.speaker || (speakerIsJK ? 'JK' : 'J')} (${chosenPreset})`,
        text: scene.dialogue,
        blob: result.blob,
        url,
        dataUrl: result.dataUrl,
        sourceNote: result.fallbackReason || (result.cached ? 'Cached' : undefined),
      };
      setSceneVoiceSamples((prev) => {
        if (prev[scene.id]?.url) URL.revokeObjectURL(prev[scene.id].url);
        return { ...prev, [scene.id]: rendered };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice preview failed.';
      setSceneVoiceErrors((prev) => ({ ...prev, [scene.id]: msg }));
      toast.error(msg);
    } finally {
      setPlayingSceneVoice((curr) => (curr === scene.id ? null : curr));
    }
  };

  const startEditScene = (scene: SceneDoc) => {
    setEditingSceneId(scene.id);
    setSceneDraft({
      title: scene.title,
      durationSec: Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(scene.durationSec || 6))),
      dialogue: scene.dialogue,
      actions: scene.actions,
      cameraDirection: scene.cameraDirection,
      background: scene.background,
      soundEffects: scene.soundEffects,
      videoPrompt: scene.videoPrompt,
    });
  };

  const commitEditScene = async (sceneId: string) => {
    const safeDur = Math.min(
      MAX_FLOW_CLIP_SECONDS,
      Math.max(1, Math.round(Number(sceneDraft.durationSec) || 6)),
    );
    const rawPrompt = (sceneDraft.videoPrompt || '').trim();
    const withHeader = rawPrompt.toLowerCase().includes('refer the uploaded image')
      ? rawPrompt
      : `${MANDATORY_PROMPT_HEADER}\n\n${rawPrompt}`;
    const hadOverLimit = findOverLimitPromptDurations(withHeader).length > 0;
    const sanitizedPrompt = sanitizeClientFlowPrompt(withHeader, safeDur);
    await onUpdateScene(sceneId, {
      ...sceneDraft,
      durationSec: safeDur,
      videoPrompt: sanitizedPrompt,
    });
    if (hadOverLimit) {
      toast.info(`Adjusted prompt duration wording to ${safeDur}s (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per clip).`);
    }
    setEditingSceneId(null);
    setSceneDraft({});
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground truncate">
            {story.title}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
            {story.episodeNumber ? (
              <>
                <span className="font-mono font-semibold text-foreground">Ep {story.episodeNumber}</span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            {story.location ? (
              <>
                <span className="inline-flex items-center gap-1 text-foreground font-medium">
                  <Compass className="h-3 w-3 text-violet-700" />
                  {story.location}
                </span>
                <span aria-hidden="true">·</span>
              </>
            ) : null}
            <span>{story.category}</span>
            <span aria-hidden="true">·</span>
            <span>{story.language}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Target {formatDurationLabel(story.targetDurationSec)} (Google Flow clips ≤ {MAX_FLOW_CLIP_SECONDS}s)
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">J: {story.voiceJ}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">JK: {story.voiceJK}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={() => setRefSheetModal('J')}>
            J Sheet
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRefSheetModal('JK')}>
            JK Sheet
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRefSheetModal('DUO')}>
            Duo Sheet
          </Button>
          <Button
            size="sm"
            onClick={onGoToVideoEditor}
            disabled={uploadedCount === 0}
          >
            Video Editor
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* SECTION 1: SCRIPT & STORY APPROVAL */}
      <Card>
        <CardHeader className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle>1. Script &amp; Story Approval</CardTitle>
              {scriptDraft ? (
                <StatusText
                  label={isScriptApproved ? `Approved · v${scriptDraft.version}` : `Draft · v${scriptDraft.version}`}
                  tone={isScriptApproved ? 'green' : 'amber'}
                />
              ) : (
                <StatusText label="Not Generated" tone="neutral" />
              )}
              {autosaveState === 'saving' && (
                <span className="text-xs text-muted-foreground">Autosaving...</span>
              )}
              {autosaveState === 'saved' && (
                <span className="text-xs text-emerald-700">Autosaved</span>
              )}
            </div>
            <CardDescription className="mt-1">
              Review setup, escalation, twist, punchline, and dialogue timing. Scene prompts stay
              locked until you approve the script.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Select value={selectedModel} onValueChange={(v) => setSelectedModel(v as AIProvider)}>
              <SelectTrigger className="h-9 w-[156px] text-xs" aria-label="AI script model">
                <SelectValue placeholder="Select model" />
              </SelectTrigger>
              <SelectContent>
                {AI_MODEL_OPTIONS.map((opt) => (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.label}
                    {!providerStatus[opt.id] ? ' (add key)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void onGenerateScript(selectedModel)}
              disabled={generatingScript || polishingScript}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${generatingScript ? 'animate-spin' : ''}`} />
              {scriptDraft ? 'Regenerate Script' : 'Generate Script'}
            </Button>

            {scriptDraft && (
              <>
                <Button
                  variant={editingScript ? 'solid' : 'outline'}
                  size="sm"
                  onClick={async () => {
                    if (editingScript) {
                      await onSaveScript(scriptDraft);
                      setEditingScript(false);
                    } else {
                      skipNextAutosave.current = true;
                      setEditingScript(true);
                    }
                  }}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {editingScript ? 'Done Editing' : 'Edit Script'}
                </Button>

                <Button
                  size="sm"
                  onClick={() =>
                    void onApproveScript({
                      ...scriptDraft,
                      estimatedDurationSec: Math.min(
                        360,
                        Math.max(8, Math.round(scriptDraft.estimatedDurationSec || story.targetDurationSec)),
                      ),
                      status: 'approved',
                      approvedAt: new Date().toISOString(),
                    }).then(() => setEditingScript(false))
                  }
                  disabled={generatingScript || polishingScript || approvingScript || generatingScenes}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {approvingScript
                    ? 'Approving...'
                    : isScriptApproved
                      ? 'Script Approved'
                      : 'Approve Script'}
                </Button>
              </>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-6">
          {!scriptDraft ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm font-medium text-foreground">
                Ready to write a {formatDurationLabel(story.targetDurationSec)} {story.language} script with{' '}
                {getModelLabel(selectedModel)}
              </p>
              {story.location && (
                <p className="text-xs text-muted-foreground">
                  Destination: <span className="font-medium text-foreground">{story.location}</span>
                  {story.episodeNumber ? ` · Episode ${story.episodeNumber}` : ''}
                </p>
              )}
              {story.previousEpisodeEnding && (
                <p className="text-xs text-muted-foreground max-w-xl mx-auto">
                  Continues from prior ending: &ldquo;{story.previousEpisodeEnding}&rdquo;
                </p>
              )}
              <p className="text-xs text-muted-foreground max-w-lg mx-auto">
                Idea: &ldquo;{story.idea}&rdquo;
              </p>
              <Button onClick={() => void onGenerateScript(selectedModel)} disabled={generatingScript}>
                <Wand2 className="h-4 w-4" />
                {generatingScript
                  ? `Writing with ${getModelLabel(selectedModel)}...`
                  : `Generate Script (${getModelLabel(selectedModel)})`}
              </Button>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Episode Continuity & Model Attribution */}
              {(story.location ||
                story.previousEpisodeEnding ||
                scriptDraft.scriptModel ||
                scriptDraft.polishedBy) && (
                <div className="rounded-lg border border-border bg-[#FAFAFC] px-4 py-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                      {story.episodeNumber ? (
                        <span className="font-mono font-semibold text-foreground">
                          Episode {story.episodeNumber}
                        </span>
                      ) : null}
                      {story.location ? (
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          <Compass className="h-3.5 w-3.5 text-violet-700" />
                          {story.location}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                      {scriptDraft.scriptModel && (
                        <span>
                          Written by{' '}
                          <span className="font-medium text-foreground">
                            {getModelLabel(scriptDraft.scriptModel)}
                          </span>
                        </span>
                      )}
                      {scriptDraft.polishedBy && (
                        <>
                          <span className="text-border" aria-hidden="true">|</span>
                          <span className="text-violet-700 font-medium">
                            Dialogue polished by {getModelLabel(scriptDraft.polishedBy)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  {story.previousEpisodeEnding && (
                    <p className="text-muted-foreground leading-relaxed">
                      <span className="font-medium text-foreground">Continues from previous ending: </span>
                      {story.previousEpisodeEnding}
                    </p>
                  )}
                </div>
              )}

              {/* Dialogue Timing Readout */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#F7F7FA] px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="text-muted-foreground">
                    Hook Formula:{' '}
                    <span className="font-medium text-foreground">
                      {scriptDraft.hookFormula || 'Relatable Setup + Twist'}
                    </span>
                  </span>
                  <span className="text-border" aria-hidden="true">|</span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    AI Est:{' '}
                    <span className="text-foreground">
                      {formatDurationLabel(scriptDraft.estimatedDurationSec)}
                    </span>
                  </span>
                  <span className="text-border" aria-hidden="true">|</span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    Spoken Dialogue Pacing:{' '}
                    <span className={timingOverBudget ? 'text-amber-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                      ~{formatDurationLabel(Math.round(liveSpeechEstimate))} vs{' '}
                      {formatDurationLabel(story.targetDurationSec)} target
                    </span>
                  </span>
                </div>
                {timingOverBudget && (
                  <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Trim dialogue slightly to fit {formatDurationLabel(story.targetDurationSec)} smoothly
                  </span>
                )}
              </div>

              {/* Polish Final Dialogue Bar */}
              <div className="flex flex-col md:flex-row md:items-center gap-2.5 rounded-lg border border-violet-200/80 bg-violet-50/40 px-4 py-3">
                <div className="flex items-center gap-2 shrink-0">
                  <Sparkles className="h-4 w-4 text-violet-700 shrink-0" />
                  <span className="text-xs font-semibold text-foreground whitespace-nowrap">
                    Polish final dialogue
                  </span>
                </div>
                <Select value={polishModel} onValueChange={(v) => setPolishModel(v as AIProvider)}>
                  <SelectTrigger className="h-8 w-full md:w-[170px] bg-white text-xs" aria-label="Dialogue polish model">
                    <SelectValue placeholder="Polish model" />
                  </SelectTrigger>
                  <SelectContent>
                    {AI_MODEL_OPTIONS.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id}>
                        {opt.label}
                        {opt.id === 'anthropic' ? ' · Best banter' : ''}
                        {!providerStatus[opt.id] ? ' (add key)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={polishNote}
                  onChange={(e) => setPolishNote(e.target.value)}
                  placeholder="Optional note (e.g., sharper JK deadpan, funnier ending, tighter Tamil slang)"
                  className="h-8 bg-white text-xs flex-1"
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 bg-white border-violet-300 text-violet-800 hover:bg-violet-50 shrink-0"
                  disabled={polishingScript || generatingScript}
                  onClick={() => void onPolishScript(polishModel, scriptDraft, polishNote.trim() || undefined)}
                >
                  <Sparkles className={`h-3.5 w-3.5 ${polishingScript ? 'animate-pulse' : ''}`} />
                  {polishingScript
                    ? `Polishing (${getModelLabel(polishModel)})...`
                    : `Polish with ${getModelLabel(polishModel)}`}
                </Button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <Label>Story title</Label>
                  {editingScript ? (
                    <Input
                      value={scriptDraft.title}
                      onChange={(e) => setScriptDraft({ ...scriptDraft, title: e.target.value, status: 'draft' })}
                    />
                  ) : (
                    <p className="text-sm font-semibold text-foreground">{scriptDraft.title}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>Opening hook (0–5s)</Label>
                  {editingScript ? (
                    <Input
                      value={scriptDraft.openingHook}
                      onChange={(e) =>
                        setScriptDraft({ ...scriptDraft, openingHook: e.target.value, status: 'draft' })
                      }
                    />
                  ) : (
                    <p className="text-sm leading-relaxed text-foreground">{scriptDraft.openingHook}</p>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Story introduction &amp; setup</Label>
                {editingScript ? (
                  <Textarea
                    rows={3}
                    value={scriptDraft.introduction}
                    onChange={(e) =>
                      setScriptDraft({ ...scriptDraft, introduction: e.target.value, status: 'draft' })
                    }
                  />
                ) : (
                  <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-wrap">
                    {scriptDraft.introduction}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label>Scene-by-scene script &amp; character dialogue</Label>
                {editingScript ? (
                  <Textarea
                    rows={16}
                    className="font-mono text-xs leading-relaxed"
                    value={scriptDraft.fullScript}
                    onChange={(e) =>
                      setScriptDraft({ ...scriptDraft, fullScript: e.target.value, status: 'draft' })
                    }
                  />
                ) : (
                  <ScriptReader scriptText={scriptDraft.fullScript} />
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 border-t border-border pt-5">
                <div className="space-y-2">
                  <Label>Comedy beats (setup · escalation · twist)</Label>
                  {editingScript ? (
                    <Textarea
                      rows={5}
                      value={scriptDraft.comedyBeats}
                      onChange={(e) =>
                        setScriptDraft({ ...scriptDraft, comedyBeats: e.target.value, status: 'draft' })
                      }
                    />
                  ) : (
                    <NumberedBeatList text={scriptDraft.comedyBeats} emptyLabel="No comedy beats recorded." />
                  )}
                </div>

                <div className="space-y-2">
                  <Label>Visual actions &amp; reactions</Label>
                  {editingScript ? (
                    <Textarea
                      rows={5}
                      value={scriptDraft.visualActions}
                      onChange={(e) =>
                        setScriptDraft({ ...scriptDraft, visualActions: e.target.value, status: 'draft' })
                      }
                    />
                  ) : (
                    <NumberedBeatList text={scriptDraft.visualActions} emptyLabel="No visual actions recorded." />
                  )}
                </div>
              </div>

              {(editingScript || scriptDraft.realFacts.trim().length > 0) && (
                <div className="space-y-2 border-t border-border pt-5">
                  <Label>Real verified facts included</Label>
                  {editingScript ? (
                    <Textarea
                      rows={4}
                      value={scriptDraft.realFacts}
                      placeholder="1. Fact about this place..."
                      onChange={(e) =>
                        setScriptDraft({ ...scriptDraft, realFacts: e.target.value, status: 'draft' })
                      }
                    />
                  ) : (
                    <div className="rounded-lg border border-sky-200/80 bg-sky-50/40 p-4">
                      <NumberedBeatList text={scriptDraft.realFacts} emptyLabel="No travel facts added." />
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 border-t border-border pt-5">
                <div className="space-y-1.5">
                  <Label>Ending punchline</Label>
                  {editingScript ? (
                    <Textarea
                      rows={2}
                      value={scriptDraft.endingPunchline}
                      onChange={(e) =>
                        setScriptDraft({ ...scriptDraft, endingPunchline: e.target.value, status: 'draft' })
                      }
                    />
                  ) : (
                    <p className="text-sm font-medium leading-relaxed text-foreground">
                      {scriptDraft.endingPunchline}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>Final call to action</Label>
                  {editingScript ? (
                    <Textarea
                      rows={2}
                      value={scriptDraft.callToAction}
                      onChange={(e) =>
                        setScriptDraft({ ...scriptDraft, callToAction: e.target.value, status: 'draft' })
                      }
                    />
                  ) : (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {scriptDraft.callToAction}
                    </p>
                  )}
                </div>
              </div>

              {(editingScript ||
                story.category === 'World Explorer Comedy' ||
                scriptDraft.endingCliffhanger.trim().length > 0 ||
                scriptDraft.nextDestination.trim().length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 border-t border-border pt-5">
                  <div className="lg:col-span-2 space-y-1.5">
                    <Label>Ending cliffhanger &amp; next episode bridge (carried into next story)</Label>
                    {editingScript ? (
                      <Textarea
                        rows={2}
                        value={scriptDraft.endingCliffhanger}
                        placeholder="Exact moment where J & JK end this episode so the next episode resumes here..."
                        onChange={(e) =>
                          setScriptDraft({ ...scriptDraft, endingCliffhanger: e.target.value, status: 'draft' })
                        }
                      />
                    ) : (
                      <p className="text-sm leading-relaxed text-foreground">
                        {scriptDraft.endingCliffhanger ||
                          'Will use the ending punchline to bridge into the next episode.'}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label>Next episode destination</Label>
                    {editingScript ? (
                      <Input
                        value={scriptDraft.nextDestination}
                        placeholder="e.g., India — Tamil Nadu (Madurai & Thanjavur)"
                        onChange={(e) =>
                          setScriptDraft({ ...scriptDraft, nextDestination: e.target.value, status: 'draft' })
                        }
                      />
                    ) : (
                      <p className="text-sm font-medium text-violet-800">
                        {scriptDraft.nextDestination || 'Choose when creating next episode'}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* SECTION 2: SCENE VIDEO PROMPTS & MANUAL UPLOADS */}
      <div className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold tracking-tight text-foreground">
              2. Scene Video Prompts &amp; Manual Uploads
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Each standalone scene is max {MAX_FLOW_CLIP_SECONDS}s for Google Flow so audio and
              character animation match cleanly. Copy each prompt with your original J &amp; JK sheet
              and upload the finished clip.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={batchInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-m4v,video/3gpp,.mp4,.mov,.webm,.mkv,.m4v,.3gp"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void onBatchUploadSceneVideos(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            {scenes.length > 0 && (() => {
              const dupCount = planSceneDeduplication(scenes, sceneVideos, mediaUrls).duplicateCount;
              return (
                <>
                  {dupCount > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      onClick={() => void onDeduplicateScenes()}
                      disabled={deduplicatingScenes || uploadingSceneId !== null}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deduplicatingScenes
                        ? 'Removing...'
                        : `Remove ${dupCount} Duplicate${dupCount === 1 ? '' : 's'}`}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => batchInputRef.current?.click()}
                    disabled={uploadingSceneId !== null}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Upload Multiple
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void onAddScene()}>
                    <Plus className="h-3.5 w-3.5" />
                    Add Scene
                  </Button>
                </>
              );
            })()}
            <Button
              size="sm"
              onClick={() => void onGenerateScenes()}
              disabled={!isScriptApproved || generatingScenes}
            >
              <Wand2 className="h-3.5 w-3.5" />
              {generatingScenes
                ? 'Generating Scenes...'
                : scenes.length > 0
                  ? 'Regenerate Prompts'
                  : 'Generate Scene Prompts'}
            </Button>
          </div>
        </div>

        {/* Locked Gate Message */}
        {!isScriptApproved && (
          <Card className="p-8 text-center">
            <Lock className="h-5 w-5 text-muted-foreground mx-auto" />
            <p className="mt-2 text-sm font-medium text-foreground">
              Approve the script first to unlock scene video prompts
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              This ensures dialogue timing, comedy beats, and visual actions are finalized before
              you generate scene videos.
            </p>
          </Card>
        )}

        {/* Validation Summary Strip */}
        {isScriptApproved && scenes.length > 0 && (
          <Card className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="font-mono tabular-nums font-medium text-foreground">
                {uploadedCount} / {scenes.length} clips uploaded
              </span>
              <span className="text-border" aria-hidden="true">·</span>
              <span
                className={`font-mono tabular-nums ${
                  totalPlannedSec > story.targetDurationSec + (story.targetDurationSec >= 90 ? 30 : 4)
                    ? 'text-amber-700 font-semibold'
                    : 'text-muted-foreground'
                }`}
              >
                Planned total: {formatDurationLabel(totalPlannedSec)} /{' '}
                {formatDurationLabel(story.targetDurationSec)} target (max {MAX_FLOW_CLIP_SECONDS}s per clip)
              </span>
              {scenes.some(
                (s) => s.durationSec > MAX_FLOW_CLIP_SECONDS || findOverLimitPromptDurations(s.videoPrompt).length > 0,
              ) && (
                <>
                  <span className="text-border" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Some legacy scenes exceed {MAX_FLOW_CLIP_SECONDS}s — regenerate script or prompts
                  </span>
                </>
              )}
              {missingScenes.length > 0 && (
                <>
                  <span className="text-border" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-700">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Missing scene{missingScenes.length > 1 ? 's' : ''}:{' '}
                    {missingScenes.map((s) => `#${s.sceneNumber}`).join(', ')}
                  </span>
                </>
              )}
              {missingScenes.length === 0 && unapprovedClips.length > 0 && (
                <>
                  <span className="text-border" aria-hidden="true">·</span>
                  <StatusText label="All scenes uploaded — ready to render" tone="violet" />
                </>
              )}
              {readyForRender && (
                <>
                  <span className="text-border" aria-hidden="true">·</span>
                  <StatusText label="All scenes uploaded & approved" tone="green" />
                </>
              )}
            </div>

            {uploadedCount > 0 && (
              <Button size="sm" onClick={onGoToVideoEditor}>
                <Film className="h-3.5 w-3.5" />
                Open Video Editor
              </Button>
            )}
          </Card>
        )}

        {/* Scene Cards */}
        {isScriptApproved && scenes.length > 0 && (
          <div className="space-y-4">
            {scenes.map((scene, idx) => {
              const video = sceneVideos[scene.id];
              const mediaEntry = video ? mediaUrls[`scenes/${video.filename}`] : undefined;
              const fileExists = mediaEntry ? mediaEntry.exists : Boolean(video);
              const isUploading = uploadingSceneId === scene.id;
              const isEditing = editingSceneId === scene.id;
              const speechEst = estimateSpeechSeconds(scene.dialogue, story.language);
              const dialogueTight = speechEst > scene.durationSec + 1.5;
              const overLimitDuration = scene.durationSec > MAX_FLOW_CLIP_SECONDS;

              return (
                <Card key={scene.id}>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-3.5 bg-[#FAFAFC] rounded-t-xl">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                      <span className="font-mono text-xs font-semibold text-primary tabular-nums">
                        Scene {String(scene.sceneNumber).padStart(2, '0')}
                      </span>
                      <span className="font-display text-sm font-semibold text-foreground truncate">
                        {scene.title}
                      </span>
                      <span className="text-xs text-border" aria-hidden="true">·</span>
                      <span
                        className={`font-mono text-xs tabular-nums ${
                          overLimitDuration ? 'text-amber-700 font-semibold' : 'text-muted-foreground'
                        }`}
                      >
                        {formatSeconds(scene.startSec)} – {formatSeconds(scene.endSec)} ({scene.durationSec}s
                        {overLimitDuration ? ` > ${MAX_FLOW_CLIP_SECONDS}s max` : ''})
                      </span>
                      <span className="text-xs text-border" aria-hidden="true">·</span>
                      <span className="text-xs text-muted-foreground">
                        {scene.characters.join(', ')}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {video && fileExists ? (
                        <StatusText
                          label={video.approved ? 'Clip Approved' : 'Uploaded'}
                          tone={video.approved ? 'green' : 'violet'}
                          className="mr-2"
                        />
                      ) : (
                        <StatusText label="Awaiting Video" tone="amber" className="mr-2" />
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Move scene up"
                        disabled={idx === 0}
                        onClick={() => void onReorderScene(scene.id, 'up')}
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Move scene down"
                        disabled={idx === scenes.length - 1}
                        onClick={() => void onReorderScene(scene.id, 'down')}
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2.5"
                        onClick={() => (isEditing ? void commitEditScene(scene.id) : startEditScene(scene))}
                      >
                        {isEditing ? 'Save' : 'Edit'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-red-700"
                        aria-label="Delete scene"
                        onClick={() =>
                          setConfirmDelete({ type: 'scene', sceneId: scene.id, title: scene.title })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 p-6">
                    {/* Left: Metadata & Complete AI Video Prompt */}
                    <div className="xl:col-span-7 space-y-4">
                      {isEditing ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-2 space-y-1">
                              <Label>Scene title</Label>
                              <Input
                                value={sceneDraft.title ?? ''}
                                onChange={(e) => setSceneDraft({ ...sceneDraft, title: e.target.value })}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Clip duration (1–{MAX_FLOW_CLIP_SECONDS}s max)</Label>
                              <Input
                                type="number"
                                min={1}
                                max={MAX_FLOW_CLIP_SECONDS}
                                value={sceneDraft.durationSec ?? Math.min(MAX_FLOW_CLIP_SECONDS, scene.durationSec)}
                                onChange={(e) =>
                                  setSceneDraft({
                                    ...sceneDraft,
                                    durationSec: Math.min(
                                      MAX_FLOW_CLIP_SECONDS,
                                      Math.max(1, Number(e.target.value) || 5),
                                    ),
                                  })
                                }
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <Label>Dialogue</Label>
                            <Textarea
                              rows={2}
                              value={sceneDraft.dialogue ?? ''}
                              onChange={(e) => setSceneDraft({ ...sceneDraft, dialogue: e.target.value })}
                            />
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <Label>Character actions</Label>
                              <Textarea
                                rows={2}
                                value={sceneDraft.actions ?? ''}
                                onChange={(e) => setSceneDraft({ ...sceneDraft, actions: e.target.value })}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Camera direction</Label>
                              <Textarea
                                rows={2}
                                value={sceneDraft.cameraDirection ?? ''}
                                onChange={(e) =>
                                  setSceneDraft({ ...sceneDraft, cameraDirection: e.target.value })
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Background &amp; setting</Label>
                              <Input
                                value={sceneDraft.background ?? ''}
                                onChange={(e) => setSceneDraft({ ...sceneDraft, background: e.target.value })}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label>Sound effects</Label>
                              <Input
                                value={sceneDraft.soundEffects ?? ''}
                                onChange={(e) => setSceneDraft({ ...sceneDraft, soundEffects: e.target.value })}
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <Label>
                              Complete Google Flow prompt (mandatory header preserved · max{' '}
                              {MAX_FLOW_CLIP_SECONDS}s clip)
                            </Label>
                            <Textarea
                              rows={7}
                              className="font-mono text-xs"
                              value={sceneDraft.videoPrompt ?? ''}
                              onChange={(e) =>
                                setSceneDraft({ ...sceneDraft, videoPrompt: e.target.value })
                              }
                            />
                            {findOverLimitPromptDurations(sceneDraft.videoPrompt ?? '').length > 0 && (
                              <p className="text-[11px] text-amber-700 flex items-center gap-1 pt-0.5">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                Detected duration &gt; {MAX_FLOW_CLIP_SECONDS}s (
                                {findOverLimitPromptDurations(sceneDraft.videoPrompt ?? '').join(', ')}
                                ). Saving will automatically adjust it to ≤ {MAX_FLOW_CLIP_SECONDS}s — combine multiple clips for longer scenes.
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <Button size="sm" onClick={() => void commitEditScene(scene.id)}>
                              Save Scene Changes
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setEditingSceneId(null);
                                setSceneDraft({});
                              }}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="space-y-2 text-xs">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <span className="font-medium text-foreground">Dialogue</span>
                                {scene.voicePreset && (
                                  <span className="ml-2 font-mono text-muted-foreground">
                                    ({scene.voicePreset})
                                  </span>
                                )}
                                {dialogueTight && (
                                  <span className="ml-2 text-amber-700 font-medium">
                                    ~{speechEst}s spoken vs {scene.durationSec}s scene
                                  </span>
                                )}
                              </div>
                              {scene.dialogue && (
                                <button
                                  type="button"
                                  onClick={() => void handlePlaySceneDialogue(scene)}
                                  disabled={playingSceneVoice !== null}
                                  className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer shrink-0 disabled:opacity-50"
                                >
                                  <Volume2 className="h-3 w-3" />
                                  {playingSceneVoice === scene.id ? 'Synthesizing...' : 'Voice Preview'}
                                </button>
                              )}
                            </div>
                            <p className="text-sm text-foreground leading-relaxed">
                              {scene.dialogue || 'Visual-only beat (no dialogue).'}
                            </p>
                            <AudioSamplePlayer
                              loading={playingSceneVoice === scene.id}
                              loadingLabel={`Rendering Scene ${scene.sceneNumber} voice sample...`}
                              sample={sceneVoiceSamples[scene.id] || null}
                              error={sceneVoiceErrors[scene.id] || null}
                              fallbackText={scene.dialogue}
                              fallbackLang={story.language}
                              onRetry={() => void handlePlaySceneDialogue(scene)}
                              onDismiss={() => dismissSceneVoiceSample(scene.id)}
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-xs border-t border-border pt-3">
                            <div>
                              <span className="font-medium text-foreground">Character actions: </span>
                              <span className="text-muted-foreground">{scene.actions}</span>
                            </div>
                            <div>
                              <span className="font-medium text-foreground">Camera direction: </span>
                              <span className="text-muted-foreground">{scene.cameraDirection}</span>
                            </div>
                            <div>
                              <span className="font-medium text-foreground">Background: </span>
                              <span className="text-muted-foreground">{scene.background}</span>
                            </div>
                            <div>
                              <span className="font-medium text-foreground">Sound effects: </span>
                              <span className="text-muted-foreground">{scene.soundEffects}</span>
                            </div>
                          </div>

                          <div className="space-y-2 border-t border-border pt-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-foreground">
                                Complete AI video prompt
                              </span>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs"
                                onClick={() => void handleCopyPrompt(scene)}
                              >
                                {copiedId === scene.id ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    Copy Prompt
                                  </>
                                )}
                              </Button>
                            </div>
                            <pre className="rounded-lg border border-border bg-[#F8F8FB] p-3.5 font-mono text-[11.5px] leading-relaxed text-foreground whitespace-pre-wrap max-h-48 overflow-y-auto">
                              {scene.videoPrompt}
                            </pre>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Right: Manual Scene Video Upload & Preview */}
                    <div className="xl:col-span-5 flex flex-col justify-between gap-3">
                      {video && fileExists && mediaEntry?.url ? (
                        <div className="space-y-3">
                          <div className="aspect-video w-full overflow-hidden rounded-lg border border-border bg-black">
                            <video
                              key={mediaEntry.url}
                              src={mediaEntry.url}
                              controls
                              preload="metadata"
                              className="h-full w-full object-contain"
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span className="truncate max-w-[180px]" title={video.originalName}>
                              {video.originalName}
                            </span>
                            <span className="font-mono tabular-nums text-foreground">
                              {video.durationSec.toFixed(1)}s · {video.width}×{video.height} ·{' '}
                              {Math.round(video.fps)}fps · {formatBytes(video.sizeBytes)}
                            </span>
                          </div>
                          {!video.hasAudio && (
                            <p className="text-[11px] text-amber-700">
                              No audio track detected — FFmpeg will pad silent stereo audio automatically during merge.
                            </p>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border">
                            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                              <Checkbox
                                checked={video.approved}
                                onCheckedChange={(checked) =>
                                  void onToggleSceneVideoApproval(scene.id, Boolean(checked))
                                }
                              />
                              <span>Approved for scene #{scene.sceneNumber}</span>
                            </label>
                            <div className="flex items-center gap-1.5">
                              <label className="inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted cursor-pointer">
                                <Upload className="h-3 w-3" />
                                Replace Video
                                <input
                                  type="file"
                                  accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-m4v,video/3gpp,.mp4,.mov,.webm,.mkv,.m4v,.3gp"
                                  className="hidden"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) void onUploadSceneVideo(scene.id, file);
                                    e.target.value = '';
                                  }}
                                />
                              </label>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 px-2 text-red-700 hover:bg-red-50 hover:text-red-800"
                                onClick={() =>
                                  setConfirmDelete({
                                    type: 'video',
                                    sceneId: scene.id,
                                    title: `Scene ${scene.sceneNumber} clip`,
                                  })
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <label
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            const file = e.dataTransfer.files?.[0];
                            if (file) void onUploadSceneVideo(scene.id, file);
                          }}
                          className="aspect-video w-full rounded-lg border border-dashed border-input bg-[#FAFAFC] hover:bg-accent/40 hover:border-primary/60 transition-colors flex flex-col items-center justify-center p-6 text-center cursor-pointer"
                        >
                          <Upload className="h-6 w-6 text-primary mb-2" />
                          <p className="text-sm font-medium text-foreground">
                            {video && !fileExists
                              ? 'Local file expired — re-upload clip'
                              : `Upload Scene ${scene.sceneNumber} Video`}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Drop MP4, MOV, WebM, or MKV · Up to 250 MB · Target {scene.durationSec}s
                          </p>
                          {isUploading && (
                            <div className="w-full max-w-[220px] mt-4 space-y-1">
                              <Progress value={uploadProgress} />
                              <p className="font-mono text-[11px] tabular-nums text-primary">
                                Uploading &amp; inspecting ({uploadProgress}%)
                              </p>
                            </div>
                          )}
                          <input
                            type="file"
                            accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-m4v,video/3gpp,.mp4,.mov,.webm,.mkv,.m4v,.3gp"
                            className="hidden"
                            disabled={isUploading}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void onUploadSceneVideo(scene.id, file);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <Dialog open={Boolean(confirmDelete)} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {confirmDelete?.type === 'scene' ? 'Delete scene?' : 'Delete uploaded video?'}
            </DialogTitle>
            <DialogDescription>
              {confirmDelete?.type === 'scene'
                ? `This will remove "${confirmDelete.title}" and renumber the remaining scenes.`
                : `This will permanently remove the uploaded clip for ${confirmDelete?.title} from local storage.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                if (!confirmDelete) return;
                const target = confirmDelete;
                setConfirmDelete(null);
                if (target.type === 'scene') {
                  await onDeleteScene(target.sceneId);
                } else {
                  await onDeleteSceneVideo(target.sceneId);
                }
              }}
            >
              Confirm Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {refSheetModal && (
        <CharacterLightbox
          open={Boolean(refSheetModal)}
          onOpenChange={(o) => !o && setRefSheetModal(null)}
          title={
            refSheetModal === 'J'
              ? 'J (Boy) — Original Model Sheet'
              : refSheetModal === 'JK'
                ? 'JK (Girl) — Original Model Sheet'
                : 'J & JK — Duo Reference Sheet'
          }
          subtitle="Upload this exact reference image alongside your copied prompt to lock face, hair, and outfit consistency."
          imageUrl={
            refSheetModal === 'J'
              ? ASSET_J_SHEET
              : refSheetModal === 'JK'
                ? ASSET_JK_SHEET
                : ASSET_DUO_SHEET
          }
        />
      )}
    </div>
  );
}
