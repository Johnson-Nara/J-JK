import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  Copy,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserMinus,
  UserPlus,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { CharacterCastSelector } from '@/components/studio/CharacterCastSelector';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  apiComedyCheckContinuity,
  apiComedyDevelopStory,
  apiComedyGenerateIdeas,
  apiComedyGetSkills,
  apiComedyReviewStory,
  apiComedyTransformStory,
  type ComedyConceptDTO,
  type ComedySkillMetadataDTO,
  type ComedyStoryDTO,
  type ComedyStoryFormatDTO,
  type ComedyTransformActionDTO,
  type StoryDoctorReviewDTO,
} from '@/lib/api';
import {
  createStory,
  replaceStoryScenes,
  saveScript,
  saveYouTubeShort,
  updateStoryProgress,
} from '@/lib/firestore';
import {
  AI_MODEL_OPTIONS,
  COMEDY_STYLES,
  MANDATORY_PROMPT_HEADER,
  ORIGINAL_CHARACTERS,
  STORY_CATEGORIES,
  resolveCharacterSelection,
  type AIProvider,
  type CharacterDoc,
  type CharacterSelectionMode,
  type ProviderStatusMap,
  type StoryCategory,
  type StoryDoc,
  type StoryLanguage,
  type UserProfileDoc,
} from '@/types/studio';

const EXAMPLE_IDEAS = [
  'J goes to buy milk',
  'JK misunderstands a shopping list',
  'J tries to impress Senior Crush',
  'Exam preparation',
  'Cooking disaster',
];

const FORMAT_OPTIONS: Array<{
  id: ComedyStoryFormatDTO;
  label: string;
  defaultDuration: number;
  hint: string;
}> = [
  { id: 'youtube_shorts', label: 'YouTube Shorts (20–60s)', defaultDuration: 45, hint: 'Vertical 9:16 punchy story' },
  { id: 'short_episode', label: 'Short Episode (1–2 min)', defaultDuration: 90, hint: 'Compact 16:9 comedy' },
  { id: 'long_episode', label: 'Long Episode (2–4 min)', defaultDuration: 180, hint: 'Full multi-twist episode' },
  { id: 'travel_episode', label: 'Travel Episode (3–5 min)', defaultDuration: 240, hint: 'Comedy + real facts + next stop' },
];

const RUBRIC_META: Array<{ key: keyof StoryDoctorReviewDTO['rubric']; label: string; max: number }> = [
  { key: 'storyLogic', label: 'Story Logic', max: 20 },
  { key: 'comedyQuality', label: 'Comedy Quality', max: 20 },
  { key: 'characterConsistency', label: 'Character Consistency', max: 15 },
  { key: 'dialogueQuality', label: 'Dialogue Quality', max: 15 },
  { key: 'storyProgression', label: 'Story Progression', max: 10 },
  { key: 'twistAndPunchline', label: 'Twist & Punchline', max: 10 },
  { key: 'animationSuitability', label: 'Animation Suitability', max: 10 },
];

const BEAT_META: Array<{ key: keyof ComedyStoryDTO['beats']; label: string }> = [
  { key: 'hook', label: '1. Hook' },
  { key: 'setup', label: '2. Story Setup' },
  { key: 'interaction', label: '3. Character Interaction' },
  { key: 'conflict', label: '4. Main Conflict' },
  { key: 'escalation', label: '5. Comedy Escalation' },
  { key: 'twist', label: '6. Unexpected Twist' },
  { key: 'punchline', label: '7. Final Punchline' },
  { key: 'ending', label: '8. Ending' },
];

interface ComedyStoryEngineViewProps {
  uid: string;
  profile: UserProfileDoc;
  characters: CharacterDoc[];
  providerStatus: ProviderStatusMap;
  onEpisodeSaved: (story: StoryDoc) => Promise<void>;
  onShortSaved: () => void;
}

export function ComedyStoryEngineView({
  uid,
  profile,
  characters,
  providerStatus,
  onEpisodeSaved,
  onShortSaved,
}: ComedyStoryEngineViewProps) {
  const [skills, setSkills] = useState<ComedySkillMetadataDTO[]>([]);
  const [simpleIdea, setSimpleIdea] = useState('J goes to buy milk');
  const [language, setLanguage] = useState<StoryLanguage>(profile.defaultLanguage || 'Tamil');
  const [format, setFormat] = useState<ComedyStoryFormatDTO>('youtube_shorts');
  const [durationSec, setDurationSec] = useState<number>(45);
  const [comedyStyle, setComedyStyle] = useState<string>(COMEDY_STYLES[1] || 'Chennai Conversational Comedy');
  const [category, setCategory] = useState<StoryCategory>('General Comedy');
  const [provider, setProvider] = useState<AIProvider>('gemini');
  const [selectionMode, setSelectionMode] = useState<CharacterSelectionMode>('main');
  const [customCodes, setCustomCodes] = useState<string[]>(['J', 'JK']);

  const [concepts, setConcepts] = useState<ComedyConceptDTO[]>([]);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [story, setStory] = useState<ComedyStoryDTO | null>(null);
  const [review, setReview] = useState<StoryDoctorReviewDTO | null>(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [targetCharToAdd, setTargetCharToAdd] = useState<string>('');
  const [targetCharToRemove, setTargetCharToRemove] = useState<string>('');

  const [loadingIdeas, setLoadingIdeas] = useState(false);
  const [loadingDevelop, setLoadingDevelop] = useState(false);
  const [loadingReview, setLoadingReview] = useState(false);
  const [loadingContinuity, setLoadingContinuity] = useState(false);
  const [loadingTransform, setLoadingTransform] = useState<ComedyTransformActionDTO | null>(null);
  const [showStates, setShowStates] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'beats' | 'script' | 'scenes'>('script');

  useEffect(() => {
    void apiComedyGetSkills()
      .then((list) => setSkills(list))
      .catch(() => {});
  }, []);

  const enabledCodes = useMemo(() => {
    const enabled = characters.filter((c) => c.enabled !== false).map((c) => c.code);
    return enabled.length > 0 ? enabled : ORIGINAL_CHARACTERS.map((c) => c.code);
  }, [characters]);

  const resolvedCastCodes = useMemo(
    () => resolveCharacterSelection(selectionMode, customCodes, enabledCodes),
    [selectionMode, customCodes, enabledCodes],
  );

  const characterProfilesPayload = useMemo(
    () =>
      characters.map((c) => ({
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
    [characters],
  );

  const selectedConcept = useMemo(
    () => concepts.find((c) => c.id === selectedConceptId) || null,
    [concepts, selectedConceptId],
  );

  const availableToAdd = useMemo(() => {
    if (!story) return [];
    const currentSet = new Set(story.cast.map((c) => c.toUpperCase()));
    return characters.filter((c) => c.enabled !== false && !currentSet.has(c.code.toUpperCase()));
  }, [characters, story]);

  const availableToRemove = useMemo(() => {
    if (!story || story.cast.length <= 1) return [];
    const currentSet = new Set(story.cast.map((c) => c.toUpperCase()));
    return characters.filter((c) => currentSet.has(c.code.toUpperCase()));
  }, [characters, story]);

  function handleFormatChange(nextFormat: ComedyStoryFormatDTO) {
    setFormat(nextFormat);
    const opt = FORMAT_OPTIONS.find((o) => o.id === nextFormat);
    if (opt) setDurationSec(opt.defaultDuration);
    if (nextFormat === 'travel_episode') setCategory('World Explorer Comedy');
  }

  async function handleGenerateIdeas() {
    if (simpleIdea.trim().length < 3) {
      toast.error('Enter a simple story idea (e.g., "J goes to buy milk").');
      return;
    }
    setLoadingIdeas(true);
    setConcepts([]);
    setSelectedConceptId(null);
    setStory(null);
    setReview(null);
    try {
      const res = await apiComedyGenerateIdeas({
        simpleIdea: simpleIdea.trim(),
        language,
        format,
        targetDurationSec: durationSec,
        comedyStyle,
        category,
        selectedCharacters: resolvedCastCodes,
        characterProfiles: characterProfilesPayload,
        provider,
      });
      setConcepts(res.concepts);
      setSelectedConceptId(res.concepts[0]?.id || null);
      if (res.fallbackNotice) toast.warning(res.fallbackNotice);
      toast.success(`Generated ${res.concepts.length} distinct comedy concepts.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate story ideas.');
    } finally {
      setLoadingIdeas(false);
    }
  }

  async function runReviewAndAutoImprove(targetStory: ComedyStoryDTO) {
    setLoadingReview(true);
    try {
      const res = await apiComedyReviewStory({
        story: targetStory,
        characterProfiles: characterProfilesPayload,
        provider,
      });
      setReview(res);
      if (res.rewriteApplied && res.improvedStory) {
        setStory(res.improvedStory);
        toast.success(
          `AI Story Doctor upgraded script from ${res.initialScore ?? '?'} to ${res.totalScore}/100!`,
        );
      } else {
        toast.success(`AI Story Doctor score: ${res.totalScore}/100`);
      }
      if (res.fallbackNotice) toast.warning(res.fallbackNotice);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI Story Doctor review failed.');
    } finally {
      setLoadingReview(false);
    }
  }

  async function handleDevelopStory() {
    if (!selectedConcept) {
      toast.error('Select one of the 5 story concepts first.');
      return;
    }
    setLoadingDevelop(true);
    setReview(null);
    try {
      const developed = await apiComedyDevelopStory({
        simpleIdea: simpleIdea.trim(),
        concept: selectedConcept,
        language,
        format,
        targetDurationSec: durationSec,
        comedyStyle,
        category,
        selectedCharacters: resolvedCastCodes,
        characterProfiles: characterProfilesPayload,
        provider,
      });
      setStory(developed);
      setActiveTab('script');
      if (developed.fallbackNotice) toast.warning(developed.fallbackNotice);
      setLoadingDevelop(false);
      await runReviewAndAutoImprove(developed);
    } catch (err) {
      setLoadingDevelop(false);
      toast.error(err instanceof Error ? err.message : 'Failed to develop story.');
    }
  }

  async function handleTransform(action: ComedyTransformActionDTO, targetCharacterCode?: string) {
    if (!story) return;
    setLoadingTransform(action);
    try {
      const updated = await apiComedyTransformStory({
        story,
        action,
        targetCharacterCode,
        note: revisionNote.trim() || undefined,
        characterProfiles: characterProfilesPayload,
        provider,
      });
      setStory(updated);
      setRevisionNote('');
      if (action === 'add_character') setTargetCharToAdd('');
      if (action === 'remove_character') setTargetCharToRemove('');
      if (updated.fallbackNotice) toast.warning(updated.fallbackNotice);
      toast.success('Script updated. Re-scoring with AI Story Doctor...');
      setLoadingTransform(null);
      await runReviewAndAutoImprove(updated);
    } catch (err) {
      setLoadingTransform(null);
      toast.error(err instanceof Error ? err.message : 'Failed to transform script.');
    }
  }

  async function handleCheckContinuity() {
    if (!story) return;
    setLoadingContinuity(true);
    try {
      const res = await apiComedyCheckContinuity({ story, provider });
      setStory(res.story);
      if (res.report.continuity_status === 'PASS') {
        toast.success(
          res.report.repaired_scenes.length > 0
            ? `Continuity PASS! Repaired scene(s): ${res.report.repaired_scenes.join(', ')}.`
            : 'Scene continuity PASS — ready for animation production.',
        );
      } else {
        toast.warning('Continuity issues still need attention before approving.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Scene continuity check failed.');
    } finally {
      setLoadingContinuity(false);
    }
  }

  async function handleApproveAndSave() {
    if (!story) return;
    // Mandatory pre-approval continuity gate
    if (story.continuityReport && !story.continuityReport.production_ready) {
      toast.warning('Running mandatory Scene Continuity repair before approval...');
      setLoadingContinuity(true);
      try {
        const res = await apiComedyCheckContinuity({ story, provider });
        setStory(res.story);
        if (!res.report.production_ready) {
          toast.error('Critical continuity errors remain. Please review and repair before approving.');
          setLoadingContinuity(false);
          return;
        }
      } catch (err) {
        setLoadingContinuity(false);
        toast.error(err instanceof Error ? err.message : 'Continuity check failed before approval.');
        return;
      } finally {
        setLoadingContinuity(false);
      }
    }
    setSaving(true);
    try {
      const jChar = characters.find((c) => c.code === 'J');
      const jkChar = characters.find((c) => c.code === 'JK');
      const voiceJ =
        language === 'Tamil'
          ? profile.tamilVoiceJ || jChar?.tamilVoice || ORIGINAL_CHARACTERS[0].defaultTamilVoice
          : jChar?.englishVoice || ORIGINAL_CHARACTERS[0].defaultEnglishVoice;
      const voiceJK =
        language === 'Tamil'
          ? profile.tamilVoiceJK || jkChar?.tamilVoice || ORIGINAL_CHARACTERS[1].defaultTamilVoice
          : jkChar?.englishVoice || ORIGINAL_CHARACTERS[1].defaultEnglishVoice;

      if (story.format === 'youtube_shorts') {
        const clips = story.scenes.map((sc) => ({
          clipNumber: sc.sceneNumber,
          title: sc.title,
          startSec: sc.startSec,
          endSec: sc.endSec,
          durationSec: Math.min(10, sc.durationSec),
          speaker: sc.speaker,
          voicePreset: sc.voicePreset,
          dialogue: sc.dialogue,
          visualAction: `${sc.actions} ${sc.expressions}`.trim(),
          videoPrompt: sc.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
            ? sc.videoPrompt
            : `${MANDATORY_PROMPT_HEADER}\n\n${sc.videoPrompt}`,
        }));
        await saveYouTubeShort(uid, null, {
          title: story.title,
          topic: simpleIdea.trim(),
          vibe: story.comedyStyle,
          language: story.language,
          targetDurationSec: Math.min(60, Math.max(20, story.targetDurationSec)),
          voiceJ,
          voiceJK,
          hook: story.beats.hook,
          fullScript: story.fullScript,
          punchline: story.beats.punchline || story.endingSummary,
          clipsJson: JSON.stringify(clips),
          sourceClipsJson: '[]',
          seoTitle: story.title.slice(0, 100),
          description: `${story.beats.setup}\n\n${story.callToAction}`.trim(),
          tags: ['JandJK', 'TamilComedy', 'ComedyShorts', 'Animation'].slice(0, 10),
          hashtags: ['#JandJK', '#Shorts', language === 'Tamil' ? '#TamilComedy' : '#ComedyAnimation'],
          privacyStatus: 'public',
          publishMode: 'now',
          approved: true,
          approvedAt: new Date().toISOString(),
          status: 'script_ready',
        });
        toast.success('Approved Short saved to YouTube Shorts!');
        onShortSaved();
        return;
      }

      const created = await createStory(uid, {
        title: story.title,
        idea: `${simpleIdea.trim()}\n\n${story.beats.setup}`.trim(),
        category,
        language: story.language,
        targetAudience: 'Family & All Ages',
        targetDurationSec: Math.min(360, Math.max(20, story.targetDurationSec)),
        comedyStyle: story.comedyStyle,
        characterIds: story.cast,
        voiceJ,
        voiceJK,
        nextDestination: story.nextDestination || undefined,
        scriptModel: story.usedProvider || provider,
      });

      await saveScript(uid, created.id, {
        title: story.title,
        hookFormula: '8-Beat Comedy Engine',
        openingHook: story.beats.hook,
        introduction: `${story.beats.setup}\n\n${story.beats.interaction}`.trim(),
        fullScript: story.fullScript,
        comedyBeats: `Conflict: ${story.beats.conflict}\n\nEscalation: ${story.beats.escalation}\n\nTwist: ${story.beats.twist}`,
        visualActions: story.scenes.map((s) => `Scene ${s.sceneNumber}: ${s.actions}`).join('\n'),
        realFacts: story.realFacts || '',
        endingPunchline: story.beats.punchline,
        endingCliffhanger: story.beats.ending,
        nextDestination: story.nextDestination || '',
        callToAction: story.callToAction,
        scriptModel: story.usedProvider || provider,
        polishedBy: review?.rewriteApplied ? (review.usedProvider || provider) : '',
        estimatedDurationSec: story.targetDurationSec,
        version: 1,
        status: 'approved',
        approvedAt: new Date().toISOString(),
      });

      const savedScenes = await replaceStoryScenes(
        uid,
        created.id,
        [],
        story.scenes.map((sc) => ({
          title: sc.title,
          startSec: sc.startSec,
          endSec: sc.endSec,
          durationSec: Math.min(10, sc.durationSec),
          characters: sc.characters,
          speaker: sc.speaker,
          voicePreset: sc.voicePreset,
          dialogue: sc.dialogue,
          actions: `${sc.actions}${sc.expressions ? ` | Expressions: ${sc.expressions}` : ''}`,
          cameraDirection: sc.cameraFraming,
          background: sc.location,
          soundEffects: sc.soundEffects,
          videoPrompt: sc.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
            ? sc.videoPrompt
            : `${MANDATORY_PROMPT_HEADER}\n\n${sc.videoPrompt}`,
        })),
      );

      await updateStoryProgress(created.id, {
        status: 'script_approved',
        sceneCount: savedScenes.length,
        uploadedSceneCount: 0,
        endingSummary: (story.endingSummary || story.beats.ending || '').slice(0, 2000),
      });

      toast.success('Approved script & scenes saved to Script & Scenes!');
      await onEpisodeSaved({
        ...created,
        status: 'script_approved',
        sceneCount: savedScenes.length,
        uploadedSceneCount: 0,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save approved script.');
    } finally {
      setSaving(false);
    }
  }

  function copyText(text: string, label: string) {
    void navigator.clipboard.writeText(text).then(
      () => toast.success(`Copied ${label}.`),
      () => toast.error('Could not copy to clipboard.'),
    );
  }

  const loadedCount = skills.filter((s) => s.loaded).length;
  const totalSkills = skills.length || 7;
  const busy = loadingIdeas || loadingDevelop || loadingReview || loadingContinuity || loadingTransform !== null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <Wand2 className="h-6 w-6 text-primary" />
            J &amp; JK Comedy Story Engine
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Turn any simple everyday idea into 5 distinct concepts, a logical 8-beat comedy script, and Story Doctor + Scene Continuity verified Google Flow scenes (≤10s each).
          </p>
        </div>
        {loadedCount > 0 && (
          <div className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-1.5 shrink-0 self-start">
            {loadedCount}/{totalSkills} Agent Skills Active
          </div>
        )}
      </div>

      {/* Step 1–3: Input & Setup */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base">Step 1 — Simple Everyday Idea</CardTitle>
          <CardDescription>
            Enter a one-line premise. The engine will invent 5 completely different story conflicts, twists, and punchlines.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="comedy-simple-idea">Story Idea</Label>
            <Input
              id="comedy-simple-idea"
              value={simpleIdea}
              onChange={(e) => setSimpleIdea(e.target.value)}
              placeholder='e.g. "J goes to buy milk"'
              className="text-sm"
            />
            <div className="flex flex-wrap gap-2 pt-1">
              {EXAMPLE_IDEAS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setSimpleIdea(ex)}
                  className="text-xs px-2.5 py-1 rounded-md border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <Label>Language</Label>
              <Select value={language} onValueChange={(v) => setLanguage(v as StoryLanguage)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Tamil">Tamil (Spoken Chennai)</SelectItem>
                  <SelectItem value="English">English</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Format</Label>
              <Select value={format} onValueChange={(v) => handleFormatChange(v as ComedyStoryFormatDTO)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Target Duration (sec)</Label>
              <Input
                type="number"
                min={20}
                max={300}
                value={durationSec}
                onChange={(e) => setDurationSec(Math.min(300, Math.max(20, Number(e.target.value) || 45)))}
              />
            </div>

            <div className="space-y-1.5">
              <Label>AI Model</Label>
              <Select value={provider} onValueChange={(v) => setProvider(v as AIProvider)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AI_MODEL_OPTIONS.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label} {!providerStatus[opt.id] && opt.id !== 'gemini' ? '(Fallback: Gemini)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Comedy Style</Label>
              <Select value={comedyStyle} onValueChange={setComedyStyle}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COMEDY_STYLES.map((st) => (
                    <SelectItem key={st} value={st}>
                      {st}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Story Category</Label>
              <Select value={category} onValueChange={(v) => setCategory(v as StoryCategory)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STORY_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <CharacterCastSelector
            characters={characters}
            mode={selectionMode}
            selectedCodes={customCodes}
            onModeChange={setSelectionMode}
            onSelectedCodesChange={setCustomCodes}
          />

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button onClick={() => void handleGenerateIdeas()} disabled={busy}>
              <Sparkles className="h-4 w-4" />
              {loadingIdeas ? 'Generating 5 Concepts...' : 'Generate 5 Story Ideas'}
            </Button>
            {selectedConcept && (
              <Button variant="secondary" onClick={() => void handleDevelopStory()} disabled={busy}>
                <Wand2 className="h-4 w-4" />
                {loadingDevelop ? 'Developing 8-Beat Story...' : 'Develop Selected Story + Story Doctor'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Step 4–5: 5 Story Concepts */}
      {concepts.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-foreground">
              Step 2 — Pick 1 of 5 Distinct Comedy Concepts
            </h2>
            <Button
              size="sm"
              onClick={() => void handleDevelopStory()}
              disabled={!selectedConcept || busy}
            >
              <Wand2 className="h-4 w-4" />
              {loadingDevelop ? 'Writing Full Story...' : 'Develop Full Story'}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {concepts.map((c, idx) => {
              const active = c.id === selectedConceptId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedConceptId(c.id)}
                  className={`text-left rounded-xl border p-4 transition-all space-y-2.5 ${
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30 shadow-sm'
                      : 'border-border bg-card hover:border-primary/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                        Concept {idx + 1} · {c.angle}
                      </div>
                      <h3 className="font-semibold text-sm text-foreground mt-0.5">{c.title}</h3>
                    </div>
                    {active && <CheckCircle2 className="h-5 w-5 text-primary shrink-0" />}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">{c.storyIdea}</p>
                  <div className="space-y-1 text-xs border-t border-border/70 pt-2">
                    <div><span className="font-medium text-foreground">Conflict:</span> <span className="text-muted-foreground">{c.mainConflict}</span></div>
                    <div><span className="font-medium text-foreground">Motivations:</span> <span className="text-muted-foreground">{c.characterMotivations}</span></div>
                    <div><span className="font-medium text-foreground">Twist:</span> <span className="text-muted-foreground">{c.unexpectedTwist}</span></div>
                    <div><span className="font-medium text-foreground">Punchline:</span> <span className="text-foreground">{c.endingPunchline}</span></div>
                  </div>
                  <div className="text-[11px] text-muted-foreground pt-1">
                    Cast: {c.suggestedCast.join(', ')} · Engine: {c.comedyApproach}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 6–10: Developed Story + AI Story Doctor Score + Revisions */}
      {story && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-lg">{story.title}</CardTitle>
                    <CardDescription>
                      {story.language} · {story.scenes.length} clips · {story.targetDurationSec}s total · Cast: {story.cast.join(', ')}
                    </CardDescription>
                  </div>
                  <Button
                    onClick={() => void handleApproveAndSave()}
                    disabled={saving || busy}
                    className="shrink-0"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {saving
                      ? 'Saving...'
                      : story.format === 'youtube_shorts'
                        ? 'Approve & Save to Shorts'
                        : 'Approve & Save to Script & Scenes'}
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'beats' | 'script' | 'scenes')}>
                  <TabsList className="grid grid-cols-3 w-full">
                    <TabsTrigger value="script">Full Script</TabsTrigger>
                    <TabsTrigger value="beats">8-Beat Structure</TabsTrigger>
                    <TabsTrigger value="scenes">Scenes ({story.scenes.length})</TabsTrigger>
                  </TabsList>

                  <TabsContent value="script" className="space-y-3 pt-3">
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(story.fullScript, 'script')}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy Script
                      </Button>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed bg-muted/40 border border-border rounded-lg p-4 max-h-[540px] overflow-y-auto">
                      {story.fullScript}
                    </pre>
                    {story.realFacts && (
                      <div className="text-xs bg-sky-50 border border-sky-200 rounded-lg p-3 text-sky-950">
                        <span className="font-semibold">Real Facts Included:</span> {story.realFacts}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent value="beats" className="space-y-2.5 pt-3">
                    {BEAT_META.map((bm) => (
                      <div key={bm.key} className="rounded-lg border border-border bg-muted/25 p-3">
                        <div className="text-xs font-semibold text-primary uppercase tracking-wider">
                          {bm.label}
                        </div>
                        <p className="text-sm text-foreground mt-1 leading-relaxed">
                          {story.beats[bm.key] || '—'}
                        </p>
                      </div>
                    ))}
                  </TabsContent>

                  <TabsContent value="scenes" className="space-y-3 pt-3 max-h-[620px] overflow-y-auto pr-1">
                    {story.scenes.map((sc) => (
                      <div key={sc.sceneNumber} className="rounded-lg border border-border bg-card p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-sm text-foreground">
                            Scene {sc.sceneNumber}: {sc.title}
                          </div>
                          <span className="text-xs font-medium text-muted-foreground">
                            {sc.startSec}s–{sc.endSec}s ({sc.durationSec}s · Flow ≤10s)
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">Cast:</span> {sc.characters.join(', ')} ·{' '}
                          <span className="font-medium text-foreground">Location:</span> {sc.location} ·{' '}
                          <span className="font-medium text-foreground">Framing:</span> {sc.cameraFraming}
                        </div>
                        {sc.dialogue && (
                          <div className="text-sm bg-muted/40 rounded p-2 border border-border/60">
                            <span className="font-semibold text-primary">{sc.speaker}:</span> {sc.dialogue}
                          </div>
                        )}
                        <div className="text-xs text-muted-foreground space-y-1">
                          <div><span className="font-medium text-foreground">Action:</span> {sc.actions}</div>
                          <div><span className="font-medium text-foreground">Expressions:</span> {sc.expressions}</div>
                          <div><span className="font-medium text-foreground">SFX:</span> {sc.soundEffects} · <span className="font-medium text-foreground">Transition:</span> {sc.transition}</div>
                        </div>
                        <div className="flex justify-end pt-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => copyText(sc.videoPrompt, `Scene ${sc.sceneNumber} Flow Prompt`)}
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Copy Google Flow Prompt
                          </Button>
                        </div>
                      </div>
                    ))}
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>

            {/* Step 9: Revision Actions */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Step 3 — Refine &amp; Customize Script</CardTitle>
                <CardDescription>
                  Every edit automatically re-runs the AI Story Doctor quality check.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="revision-note">Optional Direction Note</Label>
                  <Textarea
                    id="revision-note"
                    value={revisionNote}
                    onChange={(e) => setRevisionNote(e.target.value)}
                    placeholder="e.g., Make Ram's overconfidence cause a bigger chain reaction..."
                    rows={2}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleDevelopStory()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Regenerate Story
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleTransform('improve_comedy')}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {loadingTransform === 'improve_comedy' ? 'Improving...' : 'Improve Comedy'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleTransform('rewrite_dialogue')}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    {loadingTransform === 'rewrite_dialogue' ? 'Rewriting...' : 'Rewrite Dialogue'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleTransform('change_ending')}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {loadingTransform === 'change_ending' ? 'Changing...' : 'Change Ending'}
                  </Button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border">
                  <div className="flex items-center gap-2">
                    <Select value={targetCharToAdd} onValueChange={setTargetCharToAdd}>
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue placeholder="Add character..." />
                      </SelectTrigger>
                      <SelectContent>
                        {availableToAdd.map((c) => (
                          <SelectItem key={c.code} value={c.code}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!targetCharToAdd || busy}
                      onClick={() => void handleTransform('add_character', targetCharToAdd)}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      Add
                    </Button>
                  </div>

                  <div className="flex items-center gap-2">
                    <Select value={targetCharToRemove} onValueChange={setTargetCharToRemove}>
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue placeholder="Remove character..." />
                      </SelectTrigger>
                      <SelectContent>
                        {availableToRemove.map((c) => (
                          <SelectItem key={c.code} value={c.code}>
                            {c.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!targetCharToRemove || busy}
                      onClick={() => void handleTransform('remove_character', targetCharToRemove)}
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                      Remove
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Column: AI Story Doctor Score Card */}
          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Stethoscope className="h-4 w-4 text-primary" />
                    AI Story Doctor
                  </CardTitle>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void runReviewAndAutoImprove(story)}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingReview ? 'animate-spin' : ''}`} />
                    Re-score
                  </Button>
                </div>
                <CardDescription>
                  Honest 100-point rubric. Scripts below 85/100 are automatically rewritten.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {loadingReview && (
                  <div className="text-xs text-muted-foreground py-6 text-center">
                    Scoring script logic, comedy escalation, Tamil rhythm &amp; auto-rewriting if below 85...
                  </div>
                )}

                {!loadingReview && review && (
                  <>
                    <div className="flex items-baseline justify-between rounded-lg bg-muted/50 border border-border p-4">
                      <div>
                        <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                          Overall Score
                        </div>
                        <div className="text-3xl font-bold font-display text-foreground">
                          {review.totalScore}
                          <span className="text-base font-normal text-muted-foreground">/100</span>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                          review.totalScore >= 85
                            ? 'bg-emerald-100 text-emerald-800'
                            : review.totalScore >= 70
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {review.totalScore >= 85
                          ? 'Ready to Shoot'
                          : review.totalScore >= 70
                            ? 'Solid Draft'
                            : 'Needs Work'}
                      </span>
                    </div>

                    {review.rewriteApplied && (
                      <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-emerald-900">
                        <span className="font-semibold">Auto-Rewrite Applied:</span> Score improved from{' '}
                        {review.initialScore}/100 to {review.totalScore}/100 after fixing weak spots.
                      </div>
                    )}

                    <p className="text-xs text-muted-foreground leading-relaxed">{review.summary}</p>

                    <div className="space-y-2.5">
                      {RUBRIC_META.map((item) => {
                        const val = review.rubric[item.key];
                        const pct = Math.round((val / item.max) * 100);
                        return (
                          <div key={item.key} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="text-foreground font-medium">{item.label}</span>
                              <span className="text-muted-foreground">
                                {val}/{item.max}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-muted overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  pct >= 85 ? 'bg-emerald-500' : pct >= 70 ? 'bg-amber-500' : 'bg-red-500'
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {review.strengths.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-border">
                        <div className="text-xs font-semibold text-emerald-700">Strengths</div>
                        <ul className="space-y-1 text-xs text-muted-foreground list-disc list-inside">
                          {review.strengths.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {review.weaknesses.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-border">
                        <div className="text-xs font-semibold text-amber-700 flex items-center gap-1">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Notes to Watch
                        </div>
                        <ul className="space-y-1 text-xs text-muted-foreground list-disc list-inside">
                          {review.weaknesses.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {review.meaninglessScenes.length > 0 && (
                      <div className="text-xs bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-amber-900">
                        Flagged weak/filler scene(s): {review.meaninglessScenes.join(', ')}
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            {/* Scene Continuity Engine Card */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Compass className="h-4 w-4 text-primary" />
                    Scene Continuity Engine
                  </CardTitle>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void handleCheckContinuity()}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingContinuity ? 'animate-spin' : ''}`} />
                    {loadingContinuity ? 'Checking...' : 'Check / Repair'}
                  </Button>
                </div>
                <CardDescription>
                  Tracks indoor/outdoor position, held objects, clothing, doors, and weather across scenes.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {loadingContinuity && (
                  <div className="text-xs text-muted-foreground py-4 text-center">
                    Tracking character locations, props &amp; dialogue-action continuity...
                  </div>
                )}

                {!loadingContinuity && story.continuityReport && (
                  <>
                    <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 p-3">
                      <div className="flex items-center gap-2">
                        {story.continuityReport.continuity_status === 'PASS' ? (
                          <ShieldCheck className="h-5 w-5 text-emerald-600" />
                        ) : (
                          <ShieldAlert className="h-5 w-5 text-red-600" />
                        )}
                        <div>
                          <div className="text-xs font-bold text-foreground">
                            {story.continuityReport.continuity_status}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {story.continuityReport.production_ready
                              ? 'Production ready'
                              : 'Needs continuity repair'}
                          </div>
                        </div>
                      </div>
                      {story.continuityReport.repaired_scenes.length > 0 && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">
                          Repaired: S{story.continuityReport.repaired_scenes.join(', S')}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-5 gap-1.5 text-center">
                      {[
                        { label: 'Loc', val: story.continuityReport.location_errors },
                        { label: 'Dial', val: story.continuityReport.dialogue_errors },
                        { label: 'Act', val: story.continuityReport.action_errors },
                        { label: 'Obj', val: story.continuityReport.object_errors },
                        { label: 'Wthr', val: story.continuityReport.weather_errors },
                      ].map((m) => (
                        <div
                          key={m.label}
                          className={`rounded border p-1.5 ${
                            m.val === 0
                              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                              : 'border-red-200 bg-red-50 text-red-800'
                          }`}
                        >
                          <div className="text-sm font-bold leading-none">{m.val}</div>
                          <div className="text-[10px] uppercase mt-1">{m.label}</div>
                        </div>
                      ))}
                    </div>

                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {story.continuityReport.summary}
                    </p>

                    {story.continuityReport.issues.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-border">
                        <div className="text-xs font-semibold text-foreground">Detected &amp; Fixed Issues</div>
                        {story.continuityReport.issues.map((iss, idx) => (
                          <div
                            key={idx}
                            className="text-[11px] rounded border border-border/70 bg-muted/25 p-2 space-y-0.5"
                          >
                            <div className="font-medium text-foreground">
                              Scene {iss.scene_id} · {iss.category.toUpperCase()}
                            </div>
                            <div className="text-muted-foreground">{iss.problem}</div>
                            {iss.fix_applied && (
                              <div className="text-emerald-700 font-medium">Fix: {iss.fix_applied}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {story.continuityReport.states.length > 0 && (
                      <div className="pt-2 border-t border-border">
                        <button
                          type="button"
                          onClick={() => setShowStates((prev) => !prev)}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          {showStates ? 'Hide' : 'Show'} Character Location State Tracker ({story.continuityReport.states.length} scenes)
                        </button>
                        {showStates && (
                          <div className="mt-2 space-y-2 max-h-[300px] overflow-y-auto pr-1">
                            {story.continuityReport.states.map((st) => (
                              <div key={st.scene_id} className="text-[11px] rounded border border-border p-2 space-y-1 bg-card">
                                <div className="font-semibold text-foreground">
                                  Scene {st.scene_id}: {st.location}
                                </div>
                                <div className="text-muted-foreground">
                                  Weather: {st.environment.weather} · Door: {st.environment.door_status} · Balcony: {st.environment.balcony_status}
                                </div>
                                <div className="space-y-0.5 pl-2 border-l-2 border-primary/30">
                                  {st.characters.map((ch, ci) => (
                                    <div key={ci} className="text-foreground">
                                      <span className="font-medium">{ch.name}:</span> {ch.position}
                                      {ch.clothing_condition ? ` (${ch.clothing_condition})` : ''}
                                      {ch.held_objects.length > 0 ? ` · Holding: ${ch.held_objects.join(', ')}` : ''}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {!loadingContinuity && !story.continuityReport && (
                  <p className="text-xs text-muted-foreground">
                    Click Check / Repair to validate every scene&apos;s indoor/outdoor positions, props, and dialogue.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
