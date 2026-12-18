import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserMinus,
  UserPlus,
  Wand2,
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
  apiComedyReviewStory,
  apiComedyTransformStory,
  type ComedyConceptDTO,
  type ComedyStoryDTO,
  type ComedyStoryFormatDTO,
  type ComedyTransformActionDTO,
  type StoryDoctorReviewDTO,
  type VideoAspectRatioDTO,
} from '@/lib/api';
import {
  createStory,
  replaceStoryScenes,
  saveScript,
  saveYouTubeShort,
  updateStoryProgress,
} from '@/lib/firestore';
import { sanitizeCompleteFlowPrompt } from '@/lib/flowClipRules';
import {
  AI_MODEL_OPTIONS,
  COMEDY_STYLES,
  MANDATORY_PROMPT_HEADER,
  MAX_FLOW_CLIP_SECONDS,
  ORIGINAL_CHARACTERS,
  STORY_CATEGORIES,
  TRIPLE_CIRCUIT_CONTENT_TYPES,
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
  'Production bug deployed right before Friday evening',
  'Split bill confusion over filter coffee & biryani',
  'Job interview salary negotiation gone hilariously wrong',
  'Senior Crush visits the IT office bay unexpectedly',
  'College semester exam overnight group study disaster',
];

const FORMAT_OPTIONS: Array<{
  id: ComedyStoryFormatDTO;
  label: string;
  defaultDuration: number;
  aspect: VideoAspectRatioDTO;
  hint: string;
}> = [
  { id: 'youtube_shorts', label: 'YouTube Shorts (20–60s)', defaultDuration: 45, aspect: '9:16', hint: 'Vertical 9:16 · 1080p HD' },
  { id: 'instagram_reels', label: 'Instagram Reels (20–60s)', defaultDuration: 35, aspect: '9:16', hint: 'Vertical 9:16 · Snappy Reel' },
  { id: 'short_episode', label: 'YouTube Short Video (1–2 min)', defaultDuration: 90, aspect: '16:9', hint: 'Widescreen 16:9 comedy' },
  { id: 'long_episode', label: 'YouTube Long Video (2–4 min)', defaultDuration: 150, aspect: '16:9', hint: 'Full multi-twist comedy story' },
  { id: 'travel_episode', label: 'Travel Comedy Story (2.5–5 min)', defaultDuration: 200, aspect: '16:9', hint: 'Comedy + travel + real facts' },
  { id: 'custom_video', label: 'Custom Duration', defaultDuration: 60, aspect: '9:16', hint: 'Custom 15–300s · 9:16 or 16:9' },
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

function buildMasterPackMarkdown(story: ComedyStoryDTO): string {
  const lines: string[] = [
    `# TRIPLE CIRCUIT MASTER PRODUCTION PACK — ${story.title}`,
    '',
    `A. Content Category: ${story.contentCategories.join(', ')}`,
    `B. Video Format & Target Duration: ${story.format} · ${story.aspectRatio} · ${story.targetDurationSec}s (${story.language})`,
    `C. Story Concept Summary: ${story.conceptSummary}`,
    `D. Story Outline: ${story.storyOutline}`,
    '',
    'E. Character Selection & Roles:',
    ...story.characterRoles.map((r) => `- ${r.name} (${r.code}): ${r.roleInStory} | Voice: ${r.voicePreset}`),
    '',
    'F. Full Script:',
    story.fullScript,
    '',
    'G. Scene-by-Scene Breakdown (8 Beats):',
    ...BEAT_META.map((b) => `- ${b.label}: ${story.beats[b.key] || '—'}`),
    '',
    `H. Ending Summary: ${story.endingSummary || story.beats.ending}`,
    `Call To Action: ${story.callToAction}`,
    '',
    'I. Environment Reference Details & J. Environment Image Prompts:',
    ...story.environmentReferences.flatMap((env) => [
      `[${env.locationId}] ${env.name}`,
      env.completeDescription,
      `Environment Image Prompt: ${env.environmentImagePrompt}`,
      '',
    ]),
    'K. Starting Frame Image Prompts & L. 17-Field Google Flow Video Prompts:',
    ...story.scenes.flatMap((sc) => [
      `--- CLIP ${sc.sceneNumber}: ${sc.title} (${sc.startSec}s–${sc.endSec}s · ${sc.durationSec}s · ${sc.locationId}) ---`,
      `K. Starting Frame Image Prompt:\n${sc.startingFrameImagePrompt}`,
      `L. Google Flow Video Prompt:\n${sc.videoPrompt}`,
      '',
    ]),
    'M. Clip Merging Guide:',
    story.clipMergingGuide,
    '',
    `N. YouTube SEO Title: ${story.youtubeSeo.seoTitle}`,
    `O. YouTube Description:\n${story.youtubeSeo.description}`,
    `P. Keywords & Hashtags: ${story.youtubeSeo.keywords.join(', ')} | ${story.youtubeSeo.hashtags.join(' ')}`,
    `Q. Thumbnail Image Prompt:\n${story.youtubeSeo.thumbnailImagePrompt}`,
  ];
  return lines.join('\n');
}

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
  onEpisodeSaved,
  onShortSaved,
}: ComedyStoryEngineViewProps) {
  const [simpleIdea, setSimpleIdea] = useState('Production bug deployed right before Friday evening');
  const [language, setLanguage] = useState<StoryLanguage>(profile.defaultLanguage || 'Tamil');
  const [format, setFormat] = useState<ComedyStoryFormatDTO>('youtube_shorts');
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatioDTO>('9:16');
  const [durationSec, setDurationSec] = useState<number>(45);
  const [comedyStyle, setComedyStyle] = useState<string>(COMEDY_STYLES[1] || 'Chennai Conversational Comedy');
  const [category, setCategory] = useState<StoryCategory>('General Comedy');
  const [autoSelectCategory, setAutoSelectCategory] = useState<boolean>(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([
    'IT Employee Comedy',
    'Friendship Comedy',
  ]);
  const [showAllCategories, setShowAllCategories] = useState<boolean>(false);
  const [provider, setProvider] = useState<AIProvider>('gemini');
  const [selectionMode, setSelectionMode] = useState<CharacterSelectionMode>('main');
  const [customCodes, setCustomCodes] = useState<string[]>(['J', 'RAM', 'SIVA']);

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
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [showStates, setShowStates] = useState(false);
  const [expandedPromptClip, setExpandedPromptClip] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'script' | 'environments' | 'scenes' | 'seo'>('script');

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

  const coreCategories = useMemo(
    () => TRIPLE_CIRCUIT_CONTENT_TYPES.filter((c) => c.group === 'core'),
    [],
  );
  const additionalCategories = useMemo(
    () => TRIPLE_CIRCUIT_CONTENT_TYPES.filter((c) => c.group === 'additional'),
    [],
  );

  const activeCategorySubtopics = useMemo(() => {
    if (autoSelectCategory) return 'AI will automatically pick the strongest Triple Circuit comedy categories for your topic.';
    const matched = TRIPLE_CIRCUIT_CONTENT_TYPES.filter((c) => selectedCategories.includes(c.label));
    if (matched.length === 0) return 'Select one or more comedy categories or enable Auto-Select.';
    return matched.map((m) => `${m.label}: ${m.subtopics.slice(0, 4).join(', ')}`).join(' · ');
  }, [autoSelectCategory, selectedCategories]);

  function toggleCategory(label: string) {
    setAutoSelectCategory(false);
    setSelectedCategories((prev) => {
      if (prev.includes(label)) {
        return prev.length > 1 ? prev.filter((x) => x !== label) : prev;
      }
      return [...prev, label];
    });
  }

  function handleFormatChange(nextFormat: ComedyStoryFormatDTO) {
    setFormat(nextFormat);
    const opt = FORMAT_OPTIONS.find((o) => o.id === nextFormat);
    if (opt) {
      setDurationSec(opt.defaultDuration);
      setAspectRatio(opt.aspect);
    }
    if (nextFormat === 'travel_episode') {
      setCategory('General Comedy');
      setAutoSelectCategory(false);
      setSelectedCategories(['Travel Comedy', 'Friendship Comedy']);
    }
  }

  async function handleGenerateIdeas() {
    if (simpleIdea.trim().length < 3) {
      toast.error('Enter a story idea first.');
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
        aspectRatio,
        targetDurationSec: durationSec,
        comedyStyle,
        category,
        contentCategories: autoSelectCategory ? undefined : selectedCategories,
        autoSelectCategory,
        selectedCharacters: resolvedCastCodes,
        characterProfiles: characterProfilesPayload,
        provider,
      });
      setConcepts(res.concepts);
      setSelectedConceptId(res.concepts[0]?.id || null);
      if (res.fallbackNotice) toast.warning(res.fallbackNotice);
      toast.success(`Generated ${res.concepts.length} distinct Triple Circuit concepts.`);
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
        aspectRatio,
        targetDurationSec: durationSec,
        comedyStyle,
        category,
        contentCategories: autoSelectCategory ? undefined : selectedCategories,
        autoSelectCategory,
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
      const meeraChar = characters.find((c) => c.code === 'MEERA');
      const origMeera = ORIGINAL_CHARACTERS.find((c) => c.code === 'MEERA');
      const voiceJ =
        language === 'Tamil'
          ? profile.tamilVoiceJ || jChar?.tamilVoice || ORIGINAL_CHARACTERS[0].defaultTamilVoice
          : jChar?.englishVoice || ORIGINAL_CHARACTERS[0].defaultEnglishVoice;
      const voiceJK =
        language === 'Tamil'
          ? profile.tamilVoiceJK ||
            meeraChar?.tamilVoice ||
            origMeera?.defaultTamilVoice ||
            'Aoede (Tamil Playful)'
          : meeraChar?.englishVoice || origMeera?.defaultEnglishVoice || 'Aoede';

      const saveAsShort =
        story.format === 'youtube_shorts' ||
        story.format === 'instagram_reels' ||
        (story.format === 'custom_video' && story.aspectRatio === '9:16' && story.targetDurationSec <= 60);

      if (saveAsShort) {
        let clips = story.scenes.map((sc) => ({
          clipNumber: sc.sceneNumber,
          title: sc.title,
          startSec: sc.startSec,
          endSec: sc.endSec,
          durationSec: Math.min(MAX_FLOW_CLIP_SECONDS, sc.durationSec),
          speaker: sc.speaker,
          voicePreset: sc.voicePreset,
          dialogue: sc.dialogue,
          visualAction: `${sc.actions} ${sc.expressions}`.trim(),
          videoPrompt: sanitizeCompleteFlowPrompt(
            sc.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
              ? sc.videoPrompt
              : `${MANDATORY_PROMPT_HEADER}\n\n${sc.videoPrompt}`,
          ).slice(0, 5200),
        }));
        let serializedClips = JSON.stringify(clips);
        if (serializedClips.length > 45000) {
          clips = clips.map((c) => ({ ...c, videoPrompt: c.videoPrompt.slice(0, 3200) }));
          serializedClips = JSON.stringify(clips);
        }
        await saveYouTubeShort(uid, null, {
          title: story.title,
          topic: simpleIdea.trim(),
          vibe: story.comedyStyle,
          language: story.language,
          targetDurationSec: Math.min(60, Math.max(20, story.targetDurationSec)),
          voiceJ,
          voiceJK,
          hook: story.beats.hook,
          fullScript: story.fullScript.slice(0, 4800),
          punchline: story.beats.punchline || story.endingSummary,
          clipsJson: serializedClips,
          sourceClipsJson: '[]',
          seoTitle: (story.youtubeSeo?.seoTitle || story.title).slice(0, 100),
          description: (story.youtubeSeo?.description || `${story.beats.setup}\n\n${story.callToAction}`).trim().slice(0, 4800),
          tags: (story.youtubeSeo?.keywords?.length ? story.youtubeSeo.keywords : ['TripleCircuit', 'TamilComedy', 'ComedyShorts', 'Animation']).slice(0, 15),
          hashtags: (story.youtubeSeo?.hashtags?.length ? story.youtubeSeo.hashtags : ['#TripleCircuit', '#Shorts', language === 'Tamil' ? '#TamilComedy' : '#ComedyAnimation']).slice(0, 10),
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
        scriptModel: story.usedProvider || provider,
      });

      await saveScript(uid, created.id, {
        title: story.title,
        hookFormula: '8-Beat Master Story Engine',
        openingHook: story.beats.hook,
        introduction: `${story.beats.setup}\n\n${story.beats.interaction}`.trim(),
        fullScript: story.fullScript,
        comedyBeats: `Conflict: ${story.beats.conflict}\n\nEscalation: ${story.beats.escalation}\n\nTwist: ${story.beats.twist}`,
        visualActions: story.scenes.map((s) => `Scene ${s.sceneNumber}: ${s.actions}`).join('\n'),
        realFacts: story.realFacts || '',
        endingPunchline: story.beats.punchline,
        endingCliffhanger: '',
        nextDestination: '',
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
          durationSec: Math.min(MAX_FLOW_CLIP_SECONDS, sc.durationSec),
          characters: sc.characters,
          speaker: sc.speaker,
          voicePreset: sc.voicePreset,
          dialogue: sc.dialogue,
          actions: `${sc.actions}${sc.expressions ? ` | Expressions: ${sc.expressions}` : ''}`,
          cameraDirection: sc.cameraFraming,
          background: `${sc.locationId ? `[${sc.locationId}] ` : ''}${sc.location}`,
          soundEffects: sc.soundEffects,
          videoPrompt: (sc.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
            ? sc.videoPrompt
            : `${MANDATORY_PROMPT_HEADER}\n\n${sc.videoPrompt}`
          ).slice(0, 5900),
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
    const out = /prompt/i.test(label) ? sanitizeCompleteFlowPrompt(text) : text;
    void navigator.clipboard.writeText(out).then(
      () => toast.success(`Copied ${label}.`),
      () => toast.error('Could not copy to clipboard.'),
    );
  }

  const busy = loadingIdeas || loadingDevelop || loadingReview || loadingContinuity || loadingTransform !== null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
          <Wand2 className="h-6 w-6 text-primary" />
          Triple Circuit Story Engine
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Generate Tamil or English animated stories with locked environments, starting-frame image prompts, 17-field Google Flow clips (≤{MAX_FLOW_CLIP_SECONDS}s), and YouTube SEO.
        </p>
      </div>

      {/* Step 1: Input & Setup */}
      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="text-base">Step 1 — Story Idea, Categories &amp; Format</CardTitle>
          <CardDescription>
            Enter a simple situation, pick one or more content categories, and choose your cast and target video format.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="comedy-simple-idea">Story Idea or Custom Premise</Label>
            <Input
              id="comedy-simple-idea"
              value={simpleIdea}
              onChange={(e) => setSimpleIdea(e.target.value)}
              placeholder='e.g. "Production bug deployed right before Friday evening"'
              className="text-sm"
            />
            <div className="flex flex-wrap gap-2 pt-1">
              {EXAMPLE_IDEAS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setSimpleIdea(ex)}
                  className="text-xs px-2.5 py-1 rounded-md border border-border bg-muted/40 hover:bg-muted text-foreground transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label>Language</Label>
              <Select value={language} onValueChange={(v) => setLanguage(v as StoryLanguage)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Tamil">Tamil (Spoken Chennai Style)</SelectItem>
                  <SelectItem value="English">English</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Video Format</Label>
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
              <Label>Aspect Ratio &amp; Length</Label>
              <div className="flex items-center gap-2">
                <Select
                  value={aspectRatio}
                  onValueChange={(v) => setAspectRatio(v as VideoAspectRatioDTO)}
                  disabled={format !== 'custom_video'}
                >
                  <SelectTrigger className="w-[120px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="9:16">9:16 Vertical</SelectItem>
                    <SelectItem value="16:9">16:9 Wide</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  min={15}
                  max={300}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Math.min(300, Math.max(15, Number(e.target.value) || 45)))}
                  aria-label="Target video length in seconds"
                  className="tabular-nums"
                />
                <span className="text-xs text-muted-foreground shrink-0">sec</span>
              </div>
            </div>
          </div>

          {/* Content Category Multi-Select */}
          <div className="space-y-2.5 pt-1 border-t border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Content Categories (Multi-Select)</Label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAutoSelectCategory((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    autoSelectCategory
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-muted/40 text-foreground hover:bg-muted'
                  }`}
                >
                  Auto-Select Best Fit
                </button>
                <button
                  type="button"
                  onClick={() => setShowAllCategories((prev) => !prev)}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {showAllCategories ? 'Show Core 6' : `+${additionalCategories.length} More Types`}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(showAllCategories ? TRIPLE_CIRCUIT_CONTENT_TYPES : coreCategories).map((ct) => {
                const active = !autoSelectCategory && selectedCategories.includes(ct.label);
                return (
                  <button
                    key={ct.id}
                    type="button"
                    onClick={() => toggleCategory(ct.label)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted/40'
                    }`}
                  >
                    {ct.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {activeCategorySubtopics}
            </p>
          </div>

          <CharacterCastSelector
            characters={characters}
            mode={selectionMode}
            selectedCodes={customCodes}
            onModeChange={setSelectionMode}
            onSelectedCodesChange={setCustomCodes}
          />

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowMoreOptions((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            >
              {showMoreOptions ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              {showMoreOptions ? 'Hide extra options' : 'More options (comedy style, archive category, AI model)'}
            </button>
            {showMoreOptions && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-3 pt-3 border-t border-border">
                <div className="space-y-1.5">
                  <Label>Comedy style</Label>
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
                  <Label>Saved Episode Category</Label>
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

                <div className="space-y-1.5">
                  <Label>AI Model</Label>
                  <Select value={provider} onValueChange={(v) => setProvider(v as AIProvider)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {AI_MODEL_OPTIONS.map((opt) => (
                        <SelectItem key={opt.id} value={opt.id}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button onClick={() => void handleGenerateIdeas()} disabled={busy}>
              <Sparkles className="h-4 w-4" />
              {loadingIdeas ? 'Generating 5 Concepts...' : 'Generate 5 Story Ideas'}
            </Button>
            {selectedConcept && (
              <Button variant="secondary" onClick={() => void handleDevelopStory()} disabled={busy}>
                <Wand2 className="h-4 w-4" />
                {loadingDevelop ? 'Building Full A–Q Pack...' : 'Develop Full Story + 17-Field Prompts'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Step 2: 5 Story Concepts */}
      {concepts.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-foreground">
              Step 2 — Pick 1 of 5 Distinct Comedy Concepts
            </h2>
            <Button
              size="sm"
              onClick={() => void handleDevelopStory()}
              disabled={!selectedConcept || busy}
            >
              <Wand2 className="h-4 w-4" />
              {loadingDevelop ? 'Writing Full Story...' : 'Develop Selected Concept'}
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
                  className={`text-left rounded-xl border p-4 transition-all space-y-2.5 cursor-pointer ${
                    active
                      ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                      : 'border-border bg-card hover:border-primary/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary">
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
                  <div className="text-xs text-muted-foreground pt-1">
                    {c.suggestedCast.join(', ')} · {c.comedyApproach}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 3: Developed A–Q Master Pack + Story Doctor + Validation */}
      {story && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 space-y-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-lg">{story.title}</CardTitle>
                    <CardDescription className="mt-1 tabular-nums">
                      {story.contentCategories.join(', ')} · {story.language} · {story.aspectRatio} ·{' '}
                      {story.scenes.length} clips · {story.targetDurationSec}s total · Cast: {story.cast.join(', ')}
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => copyText(buildMasterPackMarkdown(story), 'full A–Q Master Pack')}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy A–Q Pack
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void handleApproveAndSave()}
                      disabled={saving || busy}
                    >
                      <ShieldCheck className="h-4 w-4" />
                      {saving
                        ? 'Saving...'
                        : story.format === 'youtube_shorts' || story.format === 'instagram_reels'
                          ? 'Approve & Save to Shorts'
                          : 'Approve & Save Episode'}
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <Tabs
                  value={activeTab}
                  onValueChange={(v) => setActiveTab(v as 'script' | 'environments' | 'scenes' | 'seo')}
                >
                  <TabsList className="grid grid-cols-2 sm:grid-cols-4 w-full">
                    <TabsTrigger value="script">Script &amp; Story (A–H)</TabsTrigger>
                    <TabsTrigger value="environments">Environments (I–J)</TabsTrigger>
                    <TabsTrigger value="scenes">Clips &amp; Prompts ({story.scenes.length})</TabsTrigger>
                    <TabsTrigger value="seo">Merge &amp; SEO (M–Q)</TabsTrigger>
                  </TabsList>

                  {/* A–H: Concept, Outline, Roles, Full Script, 8-Beat Structure */}
                  <TabsContent value="script" className="space-y-4 pt-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="rounded-lg border border-border p-3 space-y-1">
                        <div className="font-semibold text-foreground">C. Concept Summary</div>
                        <p className="text-muted-foreground leading-relaxed">{story.conceptSummary || '—'}</p>
                      </div>
                      <div className="rounded-lg border border-border p-3 space-y-1">
                        <div className="font-semibold text-foreground">D. Story Outline</div>
                        <p className="text-muted-foreground leading-relaxed">{story.storyOutline || '—'}</p>
                      </div>
                    </div>

                    {story.characterRoles.length > 0 && (
                      <div className="rounded-lg border border-border p-3 space-y-1.5 text-xs">
                        <div className="font-semibold text-foreground">E. Selected Characters &amp; Voice Lock</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {story.characterRoles.map((r) => (
                            <div key={r.code} className="text-muted-foreground">
                              <span className="font-medium text-foreground">{r.name}:</span> {r.roleInStory} ·{' '}
                              <span className="font-mono text-[11px]">{r.voicePreset}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">F. Full Script</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => copyText(story.fullScript, 'script')}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy Script
                      </Button>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed bg-muted/40 border border-border rounded-lg p-4 max-h-[420px] overflow-y-auto">
                      {story.fullScript}
                    </pre>

                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-foreground">G–H. 8-Beat Story Arc &amp; Ending</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {BEAT_META.map((bm) => (
                          <div key={bm.key} className="rounded-lg border border-border bg-muted/20 p-3">
                            <div className="text-xs font-semibold text-primary">{bm.label}</div>
                            <p className="text-xs text-foreground mt-1 leading-relaxed">
                              {story.beats[bm.key] || '—'}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {story.realFacts && (
                      <div className="text-xs bg-sky-50 border border-sky-200 rounded-lg p-3 text-sky-950">
                        <span className="font-semibold">Verified Travel Facts:</span> {story.realFacts}
                      </div>
                    )}
                  </TabsContent>

                  {/* I–J: Locked Environment References */}
                  <TabsContent value="environments" className="space-y-3 pt-3">
                    <p className="text-xs text-muted-foreground">
                      Every Location ID below is locked and repeated verbatim in every Google Flow clip prompt shot in that room. Generate empty background plates first if needed.
                    </p>
                    {story.environmentReferences.map((env) => (
                      <div key={env.locationId} className="rounded-lg border border-border bg-card p-4 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-semibold text-sm text-foreground flex items-center gap-2">
                            <Layers className="h-4 w-4 text-primary" />
                            <span>{env.locationId} · {env.name}</span>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              copyText(env.environmentImagePrompt, `${env.locationId} Environment Image Prompt`)
                            }
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            Copy Env Image Prompt
                          </Button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-muted-foreground">
                          <div><span className="font-medium text-foreground">Room &amp; Size:</span> {env.roomTypeAndDimensions}</div>
                          <div><span className="font-medium text-foreground">Walls/Floor/Ceiling:</span> {env.wallFloorCeiling}</div>
                          <div><span className="font-medium text-foreground">Furniture:</span> {env.furnitureAndLayout}</div>
                          <div><span className="font-medium text-foreground">Doors/Windows:</span> {env.doorsWindowsCurtains}</div>
                          <div><span className="font-medium text-foreground">Decor &amp; Props:</span> {env.decorAndProps}</div>
                          <div><span className="font-medium text-foreground">Lights &amp; Weather:</span> {env.lightsAndAtmosphere} ({env.timeOfDayAndWeather})</div>
                          <div><span className="font-medium text-foreground">180° Axis:</span> {env.cameraOrientation}</div>
                          <div><span className="font-medium text-foreground">Color Palette:</span> {env.colorPalette}</div>
                        </div>
                        <div className="rounded-md bg-muted/40 border border-border p-2.5 font-mono text-[11px] text-foreground whitespace-pre-wrap">
                          {env.environmentImagePrompt}
                        </div>
                      </div>
                    ))}
                  </TabsContent>

                  {/* K–L: Starting Frame Image Prompts & 17-Field Flow Prompts */}
                  <TabsContent value="scenes" className="space-y-3 pt-3 max-h-[680px] overflow-y-auto pr-1">
                    {story.scenes.map((sc) => {
                      const isExpanded = expandedPromptClip === sc.sceneNumber;
                      return (
                        <div key={sc.sceneNumber} className="rounded-lg border border-border bg-card p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-semibold text-sm text-foreground">
                              Clip {sc.sceneNumber}: {sc.title}
                            </div>
                            <span className="text-xs font-mono tabular-nums text-muted-foreground">
                              {sc.locationId} · {sc.startSec}s–{sc.endSec}s ({sc.durationSec}s / ≤{MAX_FLOW_CLIP_SECONDS}s)
                            </span>
                          </div>
                          <div className="text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">Cast:</span> {sc.characters.join(', ')} ·{' '}
                            <span className="font-medium text-foreground">Speaker:</span> {sc.speaker} ({sc.voicePreset}) ·{' '}
                            <span className="font-medium text-foreground">Framing:</span> {sc.cameraFraming}
                          </div>
                          {sc.dialogue && (
                            <div className="text-sm bg-muted/40 rounded p-2 border border-border/60">
                              <span className="font-semibold text-primary">{sc.speaker}:</span> {sc.dialogue}
                            </div>
                          )}
                          <div className="text-xs text-muted-foreground space-y-1">
                            <div><span className="font-medium text-foreground">Continuity:</span> {sc.previousClipContinuity}</div>
                            <div><span className="font-medium text-foreground">Positions:</span> {sc.characterPositions}</div>
                            <div><span className="font-medium text-foreground">Action:</span> {sc.actions}</div>
                            <div><span className="font-medium text-foreground">Expressions:</span> {sc.expressions}</div>
                            <div><span className="font-medium text-foreground">Audio:</span> {sc.voiceAndAudio} · <span className="font-medium text-foreground">Trim Note:</span> {sc.trimAndMergeNote}</div>
                          </div>

                          {sc.sceneNumber > 1 && (
                            <p className="text-[11px] text-violet-900 bg-violet-50/70 border border-violet-200/70 rounded px-2.5 py-1.5">
                              In Google Flow, attach <span className="font-semibold">Clip {sc.sceneNumber - 1}&apos;s last frame</span> + character sheets as reference images; voice track stays in your editor.
                            </p>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setExpandedPromptClip(isExpanded ? null : sc.sceneNumber)}
                              className="text-xs font-medium text-primary hover:underline cursor-pointer"
                            >
                              {isExpanded ? 'Hide full 17-field & frame prompts' : 'Preview starting frame & 17-field Flow prompt'}
                            </button>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  copyText(
                                    sanitizeCompleteFlowPrompt(sc.startingFrameImagePrompt),
                                    `Clip ${sc.sceneNumber} Starting Frame Image Prompt`,
                                  )
                                }
                              >
                                <ImageIcon className="h-3.5 w-3.5" />
                                Copy Start Frame Prompt
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  copyText(
                                    sanitizeCompleteFlowPrompt(sc.videoPrompt),
                                    `Clip ${sc.sceneNumber} 17-Field Flow Prompt`,
                                  )
                                }
                              >
                                <Copy className="h-3.5 w-3.5" />
                                Copy 17-Field Flow Prompt
                              </Button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="space-y-2 pt-2 border-t border-border text-[11px] font-mono">
                              <div>
                                <div className="font-semibold text-foreground mb-1">K. Starting Frame Image Prompt:</div>
                                <pre className="whitespace-pre-wrap rounded bg-muted/40 p-2.5 border border-border text-foreground/90">
                                  {sanitizeCompleteFlowPrompt(sc.startingFrameImagePrompt)}
                                </pre>
                              </div>
                              <div>
                                <div className="font-semibold text-foreground mb-1">L. 17-Field Google Flow Video Prompt:</div>
                                <pre className="whitespace-pre-wrap rounded bg-muted/40 p-2.5 border border-border text-foreground/90 max-h-72 overflow-y-auto">
                                  {sanitizeCompleteFlowPrompt(sc.videoPrompt)}
                                </pre>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </TabsContent>

                  {/* M–Q: Merging Guide & YouTube SEO Package */}
                  <TabsContent value="seo" className="space-y-4 pt-3 text-xs">
                    <div className="rounded-lg border border-border p-3.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground text-sm">M. Clip Merging &amp; Audio Guide</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => copyText(story.clipMergingGuide, 'Clip Merging Guide')}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy Guide
                        </Button>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-xs text-muted-foreground leading-relaxed">
                        {story.clipMergingGuide}
                      </pre>
                    </div>

                    <div className="rounded-lg border border-border p-3.5 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground text-sm flex items-center gap-1.5">
                          <Search className="h-4 w-4 text-primary" />
                          N–P. YouTube SEO Package
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-foreground">N. Title</span>
                          <Button size="sm" variant="ghost" onClick={() => copyText(story.youtubeSeo.seoTitle, 'SEO Title')}>
                            <Copy className="h-3 w-3" /> Copy
                          </Button>
                        </div>
                        <div className="rounded bg-muted/40 border border-border p-2.5 text-sm font-medium text-foreground">
                          {story.youtubeSeo.seoTitle}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-foreground">O. Description</span>
                          <Button size="sm" variant="ghost" onClick={() => copyText(story.youtubeSeo.description, 'Description')}>
                            <Copy className="h-3 w-3" /> Copy
                          </Button>
                        </div>
                        <pre className="whitespace-pre-wrap font-sans rounded bg-muted/40 border border-border p-2.5 text-muted-foreground">
                          {story.youtubeSeo.description}
                        </pre>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-foreground">P. Keywords</span>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => copyText(story.youtubeSeo.keywords.join(', '), 'Keywords')}
                            >
                              <Copy className="h-3 w-3" /> Copy
                            </Button>
                          </div>
                          <div className="rounded bg-muted/40 border border-border p-2 text-muted-foreground">
                            {story.youtubeSeo.keywords.join(', ')}
                          </div>
                        </div>
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-foreground">P. Hashtags</span>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => copyText(story.youtubeSeo.hashtags.join(' '), 'Hashtags')}
                            >
                              <Copy className="h-3 w-3" /> Copy
                            </Button>
                          </div>
                          <div className="rounded bg-muted/40 border border-border p-2 text-primary font-medium">
                            {story.youtubeSeo.hashtags.join(' ')}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-foreground">Q. Thumbnail Image Prompt</span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => copyText(story.youtubeSeo.thumbnailImagePrompt, 'Thumbnail Prompt')}
                          >
                            <ImageIcon className="h-3.5 w-3.5" />
                            Copy Thumbnail Prompt
                          </Button>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] rounded bg-muted/40 border border-border p-2.5 text-foreground/90">
                          {story.youtubeSeo.thumbnailImagePrompt}
                        </pre>
                      </div>
                    </div>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>

            {/* Step 3 Refinement Actions */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Step 3 — Refine &amp; Customize Script</CardTitle>
                <CardDescription>
                  Every edit rebuilds all 17-field Google Flow prompts and re-runs AI Story Doctor.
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

          {/* Right Column: Section 20 Validation + AI Story Doctor + Continuity Engine */}
          <div className="space-y-4">
            {/* Final Validation Checklist */}
            {story.validationReport && (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base flex items-center gap-2">
                      {story.validationReport.passed ? (
                        <ShieldCheck className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 text-amber-600" />
                      )}
                      Production Validation
                    </CardTitle>
                    <span
                      className={`text-xs font-semibold ${
                        story.validationReport.passed ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {story.validationReport.passed ? 'All Checks Passed' : 'Needs Review'}
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  {story.validationReport.checks.map((chk) => (
                    <div key={chk.id} className="flex items-start gap-2">
                      {chk.passed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-medium text-foreground">{chk.label}</div>
                        <div className="text-muted-foreground">{chk.detail}</div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* AI Story Doctor Score Card */}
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
                        <div className="text-xs text-muted-foreground font-medium">
                          Overall Score
                        </div>
                        <div className="text-3xl font-bold font-display text-foreground tabular-nums">
                          {review.totalScore}
                          <span className="text-base font-normal text-muted-foreground">/100</span>
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          review.totalScore >= 85
                            ? 'text-emerald-700'
                            : review.totalScore >= 70
                              ? 'text-amber-700'
                              : 'text-red-700'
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
                            <div className="flex justify-between text-xs tabular-nums">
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
                        Flagged weak/filler clip(s): {review.meaninglessScenes.join(', ')}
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
                  Tracks indoor/outdoor position, held objects, clothing, doors, and weather across clips.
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
                        <span className="text-[11px] font-medium text-emerald-800">
                          Repaired: C{story.continuityReport.repaired_scenes.join(', C')}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-center tabular-nums">
                      {[
                        { label: 'Location', val: story.continuityReport.location_errors },
                        { label: 'Dialogue', val: story.continuityReport.dialogue_errors },
                        { label: 'Actions', val: story.continuityReport.action_errors },
                        { label: 'Objects', val: story.continuityReport.object_errors },
                        { label: 'Weather', val: story.continuityReport.weather_errors },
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
                          <div className="text-[10px] mt-1">{m.label}</div>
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
                              Clip {iss.scene_id} · {iss.category}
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
                          className="text-xs font-medium text-primary hover:underline cursor-pointer"
                        >
                          {showStates ? 'Hide' : 'Show'} Character Location State Tracker ({story.continuityReport.states.length} clips)
                        </button>
                        {showStates && (
                          <div className="mt-2 space-y-2 max-h-[300px] overflow-y-auto pr-1">
                            {story.continuityReport.states.map((st) => (
                              <div key={st.scene_id} className="text-[11px] rounded border border-border p-2 space-y-1 bg-card">
                                <div className="font-semibold text-foreground">
                                  Clip {st.scene_id}: {st.location}
                                </div>
                                <div className="text-muted-foreground">
                                  Weather: {st.environment.weather} · Door: {st.environment.door_status} · Balcony: {st.environment.balcony_status}
                                </div>
                                <div className="space-y-0.5 pl-2">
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
                    Click Check / Repair to validate every clip&apos;s indoor/outdoor positions, props, and dialogue.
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
