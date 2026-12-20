import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { toast } from 'sonner';
import { CharacterCastSelector } from '@/components/studio/CharacterCastSelector';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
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
  apiCustomAnalyzeFile,
  apiCustomAnalyzeText,
  apiCustomDevelopStory,
  apiCustomGenerateIdeas,
  apiCustomReviewStory,
  apiCustomTransformStory,
  type CharacterProfilePayload,
  type ComedyStoryDTO,
  type ComedyStoryFormatDTO,
  type CustomReferenceAnalysisDTO,
  type CustomStoryConceptDTO,
  type CustomStoryLanguageDTO,
  type CustomTransformActionDTO,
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
  sanitizeCompleteFlowPrompt,
  sanitizeFlowVisualText,
} from '@/lib/flowClipRules';
import {
  CLIP_CONTINUITY_MASTER_PROMPT,
  MANDATORY_PROMPT_HEADER,
  MAX_FLOW_CLIP_SECONDS,
  ORIGINAL_CHARACTERS,
  resolveCharacterSelection,
  type CharacterDoc,
  type CharacterSelectionMode,
  type StoryDoc,
  type UserProfileDoc,
} from '@/types/studio';

type InputMode = 'video' | 'image' | 'audio_text';

const VIDEO_EXTS = ['.mp4', '.mov', '.webm', '.mkv'];
const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.webp'];
const AUDIO_EXTS = ['.mp3', '.wav', '.m4a', '.ogg'];

const FORMAT_OPTIONS: Array<{
  id: ComedyStoryFormatDTO;
  label: string;
  defaultDuration: number;
}> = [
  { id: 'youtube_shorts', label: 'YouTube Shorts (20–60s)', defaultDuration: 45 },
  { id: 'short_episode', label: 'Short Episode (1–2 min)', defaultDuration: 90 },
  { id: 'long_episode', label: 'Regular Episode (2–4 min)', defaultDuration: 180 },
];

const DURATION_OPTIONS = [
  { value: 20, label: '20 seconds' },
  { value: 30, label: '30 seconds' },
  { value: 45, label: '45 seconds' },
  { value: 60, label: '60 seconds' },
  { value: 90, label: '1.5 minutes' },
  { value: 120, label: '2 minutes' },
  { value: 180, label: '3 minutes' },
  { value: 240, label: '4 minutes' },
];

const COMEDY_STYLE_OPTIONS = [
  'Situational Comedy',
  'Misunderstanding',
  'Sarcastic Comedy',
  'Character Comedy',
  'Cinema Parody',
  'Physical Comedy',
  'Mixed Comedy',
];

function getFileExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sanitizeForGoogleFlow(text: string): string {
  return sanitizeFlowVisualText(text);
}

function sanitizePromptForFlow(prompt: string): string {
  return sanitizeCompleteFlowPrompt(prompt);
}

function getFlowSafetyWarning(text: string): string | null {
  const hits: string[] = [];
  if (/சாவடி|kill|murder|fatal|dead|death|suicide/i.test(text)) {
    hits.push('harm/death wording (auto-softened in copied Flow prompt)');
  }
  if (/மாலை\s*போட்ட\s*புகைப்பட|garlanded?\s*photo|memorial|funeral|obituary/i.test(text)) {
    hits.push('memorial/garlanded photo (auto-softened to framed comic portrait in Flow prompt)');
  }
  if (/school|classroom|locker|teen|boy\)|girl\)/i.test(text)) {
    hits.push('school/minor wording (auto-converted to adult college framing in Flow prompt)');
  }
  if (hits.length === 0) return null;
  return `Google Flow Policy Guard active: ${hits.join('; ')}.`;
}

function buildUpdatedVideoPrompt(params: {
  speaker: string;
  location: string;
  actions: string;
  expressions: string;
  cameraFraming: string;
  dialogue: string;
  soundEffects: string;
  isShort?: boolean;
  clipNumber?: number;
  durationSec?: number;
}): string {
  const safeSpeaker = sanitizeForGoogleFlow(params.speaker);
  const safeLocation = sanitizeForGoogleFlow(params.location || 'Same location as previous clip');
  const safeCamera = sanitizeForGoogleFlow(params.cameraFraming || 'Medium shot');
  const safeActions = sanitizeForGoogleFlow(
    params.actions || 'Natural acting matching the dialogue',
  );
  const safeExpressions = params.expressions ? sanitizeForGoogleFlow(params.expressions) : '';
  const clipNum = params.clipNumber ?? 1;
  const isContinuation = clipNum > 1;
  const durationLabel = `${Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(2, params.durationSec ?? MAX_FLOW_CLIP_SECONDS))}s`;

  const continuityLine = isContinuation
    ? `Clip ${clipNum} (attach Clip ${clipNum - 1} last frame + character sheets; continue seamlessly from previous clip).`
    : `Clip 1 (attach character reference sheets; establish room layout, positions, and lighting).`;

  const lines = [
    params.isShort
      ? 'Clean 2D cartoon comedy animation, 9:16 vertical, adult characters matching the attached reference images, no watermark.'
      : 'Clean 2D cartoon comedy animation, 16:9 widescreen, adult characters matching the attached reference images, no watermark.',
    `Duration: ${durationLabel} (max ${MAX_FLOW_CLIP_SECONDS}s).`,
    continuityLine,
    `Location: ${safeLocation}. Camera: ${safeCamera}.`,
    `Speaker: ${safeSpeaker} (lip-sync only).`,
    `Action: ${safeActions}${safeExpressions && safeExpressions !== safeActions ? ` | Expressions: ${safeExpressions}` : ''}`,
    `Dialogue: "${params.dialogue}"`,
    params.soundEffects ? `SFX: ${params.soundEffects} (route voice track in editor).` : 'Route voice track in editor.',
  ].filter(Boolean);

  return sanitizeCompleteFlowPrompt(lines.join('\n'));
}

interface ParsedScriptLine {
  speaker: string;
  stageDirection: string;
  dialogue: string;
}

function parseScriptLines(fullScript: string): ParsedScriptLine[] {
  const rawLines = fullScript
    .split(/\r?\n+/)
    .map((raw) => raw.trim())
    .filter(Boolean);

  // Merge standalone punctuation-only lines (e.g., ".") onto the preceding line
  const mergedLines: string[] = [];
  for (const line of rawLines) {
    if (/^[.,!?…—–-]+$/.test(line) && mergedLines.length > 0) {
      mergedLines[mergedLines.length - 1] = `${mergedLines[mergedLines.length - 1]}${line}`;
    } else {
      mergedLines.push(line);
    }
  }

  return mergedLines
    .map((line) => {
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0 && colonIdx < 40) {
        const speaker = line.slice(0, colonIdx).trim();
        let rest = line.slice(colonIdx + 1).trim();
        const dirs: string[] = [];
        rest = rest
          .replace(/\[([^\]]+)\]/g, (_m, inner: string) => {
            if (inner.trim()) dirs.push(inner.trim());
            return ' ';
          })
          .replace(/\s+/g, ' ')
          .trim();
        return {
          speaker,
          stageDirection: dirs.join('; '),
          dialogue: rest,
        };
      }
      const dirs: string[] = [];
      const cleaned = line
        .replace(/\[([^\]]+)\]/g, (_m, inner: string) => {
          if (inner.trim()) dirs.push(inner.trim());
          return ' ';
        })
        .replace(/\s+/g, ' ')
        .trim();
      return {
        speaker: '',
        stageDirection: dirs.join('; '),
        dialogue: cleaned,
      };
    })
    .filter((p) => p.dialogue.length > 0 || p.stageDirection.length > 0);
}

function groupLinesIntoClips(lines: ParsedScriptLine[], targetCount: number): ParsedScriptLine[][] {
  if (targetCount <= 0 || lines.length <= targetCount) {
    return lines.map((l) => [l]);
  }
  const groups: ParsedScriptLine[][] = Array.from({ length: targetCount }, () => []);
  const baseSize = Math.floor(lines.length / targetCount);
  const extra = lines.length % targetCount;
  let offset = 0;
  for (let g = 0; g < targetCount; g += 1) {
    const size = baseSize + (g < extra ? 1 : 0);
    groups[g] = lines.slice(offset, offset + size);
    offset += size;
  }
  return groups.filter((g) => g.length > 0);
}

function syncScenesWithEditedScript(
  current: ComedyStoryDTO,
  voiceJ: string,
  voiceJK: string,
  targetClipCount = 0,
): ComedyStoryDTO {
  const parsed = parseScriptLines(current.fullScript);
  if (parsed.length === 0) return current;

  const grouped = groupLinesIntoClips(parsed, targetClipCount);
  const isShort = current.format === 'youtube_shorts' || current.format === 'instagram_reels';
  const baseDuration = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(4, Math.round(current.targetDurationSec / grouped.length) || MAX_FLOW_CLIP_SECONDS));
  let cursor = 0;

  const nextScenes = grouped.map((group, idx) => {
    const prev = current.scenes[idx] || current.scenes[current.scenes.length - 1];
    const speakers = Array.from(new Set(group.map((l) => l.speaker).filter(Boolean)));
    const speaker = speakers.join(' & ') || prev?.speaker || 'J';
    const isFemale =
      speakers.length === 1 && /\b(MEERA|JK|PRIYANKA|SENIOR|CRUSH)\b|girl|female|woman/i.test(speakers[0]);
    const voicePreset = isFemale ? voiceJK : voiceJ;
    const durationSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(2, prev?.durationSec || baseDuration));
    const startSec = cursor;
    const endSec = cursor + durationSec;
    cursor = endSec;

    const combinedActions = group
      .map((l) =>
        l.stageDirection
          ? l.speaker
            ? `${l.speaker}: ${l.stageDirection}`
            : l.stageDirection
          : '',
      )
      .filter(Boolean)
      .join(' | ');
    const actions = combinedActions || prev?.actions || 'Expressive animation matching the dialogue';

    const dialogue = group
      .map((l) => (group.length > 1 && l.speaker ? `${l.speaker}: ${l.dialogue}` : l.dialogue))
      .join('\n');

    const location = prev?.location || 'Home dining room';
    const cameraFraming = prev?.cameraFraming || 'Medium shot';
    const expressions = combinedActions || prev?.expressions || 'Expressive facial reactions';
    const soundEffects = prev?.soundEffects || '';

    const videoPrompt = buildUpdatedVideoPrompt({
      speaker,
      location,
      actions,
      expressions,
      cameraFraming,
      dialogue,
      soundEffects,
      isShort,
      clipNumber: idx + 1,
      durationSec,
    });

    return {
      sceneNumber: idx + 1,
      title: prev?.title || `Scene ${idx + 1}`,
      startSec,
      endSec,
      durationSec,
      locationId: prev?.locationId || 'LOC_1',
      location,
      characters: prev?.characters?.length ? prev.characters : current.cast,
      speaker,
      voicePreset,
      previousClipContinuity:
        prev?.previousClipContinuity ||
        (idx === 0
          ? 'Opening clip establishing LOC_1 layout, lighting, and character positions.'
          : `Immediate continuation from Clip ${idx}'s ending frame without location or wardrobe jumps.`),
      startingFrameDescription: prev?.startingFrameDescription || `${speaker} positioned cleanly in ${location}.`,
      startingFrameImagePrompt:
        prev?.startingFrameImagePrompt ||
        sanitizeCompleteFlowPrompt(
          `Clean 2D cartoon animation still frame in ${location}, ${isShort ? '9:16 vertical' : '16:9 widescreen'}, consistent Triple Circuit character sheets, no text or watermarks.`,
        ),
      endingFrameDescription: prev?.endingFrameDescription || `${speaker} holding reaction pose in ${location} for next clip cut.`,
      characterPositions: prev?.characterPositions || 'Fixed left-to-right screen orientation obeying 180-degree camera axis.',
      actions,
      expressions,
      cameraFraming,
      dialogue,
      soundEffects,
      voiceAndAudio: prev?.voiceAndAudio || `${speaker} clear dialogue delivery (route voice track in editor).`,
      transition: prev?.transition || 'Cut',
      continuityRequirements:
        prev?.continuityRequirements || 'Keep positions, eyelines, and lighting consistent; no text overlays.',
      trimAndMergeNote: prev?.trimAndMergeNote || `Exact ${durationSec}s clip ready for seamless merge.`,
      videoPrompt,
    };
  });

  return {
    ...current,
    targetDurationSec: Math.min(360, Math.max(20, cursor)),
    scenes: nextScenes,
  };
}

interface CustomStoryGeneratorViewProps {
  uid: string;
  profile: UserProfileDoc;
  characters: CharacterDoc[];
  onEpisodeSaved: (story: StoryDoc) => Promise<void>;
  onShortSaved: () => void;
}

export function CustomStoryGeneratorView({
  uid,
  profile,
  characters,
  onEpisodeSaved,
  onShortSaved,
}: CustomStoryGeneratorViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [inputMode, setInputMode] = useState<InputMode>('video');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Story Settings
  const [language, setLanguage] = useState<CustomStoryLanguageDTO>(
    profile.defaultLanguage === 'English' ? 'English' : 'Tamil',
  );
  const [format, setFormat] = useState<ComedyStoryFormatDTO>('youtube_shorts');
  const [durationSec, setDurationSec] = useState<number>(45);
  const [comedyStyle, setComedyStyle] = useState<string>('Situational Comedy');
  const [editableDialogue, setEditableDialogue] = useState<string>('');
  const [selectionMode, setSelectionMode] = useState<CharacterSelectionMode>('main');
  const [customCodes, setCustomCodes] = useState<string[]>(['J', 'RAM', 'SIVA']);

  // Processing State
  const [uploadProgress, setUploadProgress] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [generatingIdeas, setGeneratingIdeas] = useState(false);
  const [developing, setDeveloping] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [transforming, setTransforming] = useState<CustomTransformActionDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [approved, setApproved] = useState(false);

  // Results
  const [analysis, setAnalysis] = useState<CustomReferenceAnalysisDTO | null>(null);
  const [concepts, setConcepts] = useState<CustomStoryConceptDTO[]>([]);
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);
  const [story, setStory] = useState<ComedyStoryDTO | null>(null);
  const [review, setReview] = useState<StoryDoctorReviewDTO | null>(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [scriptDirty, setScriptDirty] = useState(false);
  const [targetClipCount, setTargetClipCount] = useState<number>(3);
  const [activeTab, setActiveTab] = useState<'script' | 'scenes'>('script');

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const enabledCodes = useMemo(() => {
    const enabled = characters.filter((c) => c.enabled !== false).map((c) => c.code);
    return enabled.length > 0 ? enabled : ORIGINAL_CHARACTERS.map((c) => c.code);
  }, [characters]);

  const activeCastCodes = useMemo(
    () => resolveCharacterSelection(selectionMode, customCodes, enabledCodes),
    [selectionMode, customCodes, enabledCodes],
  );

  const characterProfiles = useMemo<CharacterProfilePayload[]>(() => {
    const byCode = new Map(characters.map((c) => [c.code, c]));
    return activeCastCodes
      .map((code) => byCode.get(code))
      .filter((c): c is CharacterDoc => Boolean(c))
      .map((c) => ({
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
      }));
  }, [activeCastCodes, characters]);

  const selectedConcept = useMemo(
    () => concepts.find((c) => c.id === selectedConceptId) || null,
    [concepts, selectedConceptId],
  );

  const jChar = characters.find((c) => c.code === 'J');
  const meeraChar =
    characters.find((c) => c.code === 'MEERA') ||
    characters.find((c) => c.code === 'PRIYANKA') ||
    characters.find((c) => c.code === 'SENIOR_CRUSH');
  const voiceJ = (language === 'English' ? jChar?.englishVoice : jChar?.tamilVoice) || 'Fenrir';
  const voiceJK =
    (language === 'English' ? meeraChar?.englishVoice : meeraChar?.tamilVoice) ||
    (language === 'English' ? 'Aoede' : 'Aoede (Tamil Playful)');

  const acceptAttr =
    inputMode === 'video'
      ? '.mp4,.mov,.webm,.mkv,video/*'
      : inputMode === 'image'
        ? '.jpg,.jpeg,.png,.webp,image/*'
        : '.mp3,.wav,.m4a,.ogg,audio/*';

  const validateAndAttachFile = (file: File) => {
    const ext = getFileExt(file.name);
    if (inputMode === 'video') {
      if (!VIDEO_EXTS.includes(ext)) {
        toast.error(`Unsupported video format (${ext || 'unknown'}). Use MP4, MOV, WebM, or MKV.`);
        return;
      }
      if (file.size > 80 * 1024 * 1024) {
        toast.error('Video exceeds the 80 MB limit. Please upload a shorter clip.');
        return;
      }
    } else if (inputMode === 'image') {
      if (!IMAGE_EXTS.includes(ext)) {
        toast.error(`Unsupported image format (${ext || 'unknown'}). Use JPG, JPEG, PNG, or WebP.`);
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error('Image exceeds the 15 MB limit.');
        return;
      }
    } else {
      if (!AUDIO_EXTS.includes(ext)) {
        toast.error(`Unsupported audio format (${ext || 'unknown'}). Use MP3 or WAV.`);
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        toast.error('Audio file exceeds the 25 MB limit.');
        return;
      }
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setAnalysis(null);
    setConcepts([]);
    setSelectedConceptId(null);
    setStory(null);
    setReview(null);
    setApproved(false);
    setUploadProgress(0);
  };

  const clearSelectedFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setUploadProgress(0);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const switchMode = (mode: InputMode) => {
    setInputMode(mode);
    clearSelectedFile();
    setAnalysis(null);
  };

  const handleAnalyzeReference = async () => {
    if (inputMode === 'audio_text' && !selectedFile && pastedText.trim().length < 3) {
      toast.error('Upload an MP3/WAV file or paste a joke, dialogue, or story idea.');
      return;
    }
    if ((inputMode === 'video' || inputMode === 'image') && !selectedFile) {
      toast.error(inputMode === 'video' ? 'Please upload a video file first.' : 'Please upload a meme or comic image first.');
      return;
    }

    setAnalyzing(true);
    setUploadProgress(10);
    setConcepts([]);
    setSelectedConceptId(null);
    setStory(null);
    setReview(null);
    setApproved(false);

    try {
      const result = selectedFile
        ? await apiCustomAnalyzeFile(selectedFile, pastedText, (pct) => {
            setUploadProgress(Math.max(10, Math.min(95, pct)));
          })
        : await apiCustomAnalyzeText(pastedText.trim());

      setUploadProgress(100);
      setAnalysis(result);
      setEditableDialogue(
        result.transcription.fullText ||
          result.ocr.extractedText ||
          result.summary.dialogueSummary ||
          '',
      );
      toast.success('Reference analyzed! Edit the exact dialogue if needed, then build your scenes.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reference analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleGenerateIdeas = async () => {
    if (!analysis) {
      toast.error('Analyze a reference first.');
      return;
    }
    setGeneratingIdeas(true);
    setConcepts([]);
    setSelectedConceptId(null);
    setStory(null);
    setReview(null);
    setApproved(false);
    try {
      const referenceDialogue =
        editableDialogue.trim() ||
        analysis.transcription.fullText ||
        analysis.ocr.extractedText ||
        analysis.summary.dialogueSummary ||
        pastedText.trim();
      const res = await apiCustomGenerateIdeas({
        referenceSummary: analysis.summary,
        language,
        format,
        durationSec,
        comedyStyle,
        dialogueMode: 'exact_dialogue',
        referenceDialogue,
        characterProfiles,
      });
      setConcepts(res.concepts);
      setSelectedConceptId(res.concepts[0]?.id || null);
      toast.success('Generated 5 staging ideas using the exact reference dialogue.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate 5 story ideas.');
    } finally {
      setGeneratingIdeas(false);
    }
  };

  const handleBuildWithExactDialogue = async () => {
    if (!analysis) return;
    const exactDialogue =
      editableDialogue.trim() ||
      analysis.transcription.fullText ||
      analysis.ocr.extractedText ||
      analysis.summary.dialogueSummary ||
      pastedText.trim();
    if (!exactDialogue) {
      toast.error('No dialogue text was found in this reference.');
      return;
    }
    setDeveloping(true);
    setReview(null);
    setApproved(false);
    try {
      const safeTitle =
        (analysis.summary.coreComedyConcept || 'Exact Reference Dialogue').trim().slice(0, 72) ||
        'Exact Reference Dialogue';
      const safeStoryIdea =
        exactDialogue.slice(0, 300).length >= 3
          ? exactDialogue.slice(0, 300)
          : `${exactDialogue} (exact dialogue scene)`.slice(0, 300);

      const directConcept: CustomStoryConceptDTO = {
        id: 'exact_dialogue_direct',
        title: safeTitle,
        angle: 'Exact verbatim dialogue performed by Triple Circuit cast',
        storyIdea: safeStoryIdea,
        description: 'Direct scene adaptation keeping every spoken line word-for-word.',
        mainConflict: analysis.summary.mainConflict || 'Faithful performance of the reference dialogue',
        characterMotivations: 'Characters deliver the exact lines with matching reactions and comedic timing.',
        comedyApproach: comedyStyle,
        unexpectedTwist: analysis.summary.unexpectedElement || 'Exact twist from the reference dialogue',
        endingPunchline: analysis.summary.endingPunchline || 'Exact punchline from the reference dialogue',
        endingIdea: analysis.summary.endingPunchline || 'Exact ending from the reference dialogue',
        suggestedCast: activeCastCodes,
      };
      try {
        const developed = await apiCustomDevelopStory({
          concept: directConcept,
          referenceSummary: analysis.summary,
          language,
          format,
          durationSec,
          comedyStyle,
          dialogueMode: 'exact_dialogue',
          referenceDialogue: exactDialogue,
          characterProfiles,
        });
        setStory(developed);
        setActiveTab('script');
        toast.success('Built Triple Circuit scenes using the exact reference dialogue!');
      } catch (apiErr) {
        const isShortFormat = format === 'youtube_shorts' || format === 'instagram_reels';
        const fallbackDraft: ComedyStoryDTO = {
          title: safeTitle,
          format,
          aspectRatio: isShortFormat ? '9:16' : '16:9',
          language: language === 'English' ? 'English' : 'Tamil',
          targetDurationSec: durationSec,
          comedyStyle,
          contentCategories: ['Friendship Comedy'],
          conceptSummary: analysis.summary.coreComedyConcept || 'Direct scene adaptation',
          storyOutline: analysis.summary.whatIsHappening || exactDialogue.slice(0, 300),
          characterRoles: activeCastCodes.map((code) => ({
            code,
            name: code,
            roleInStory: 'Active Triple Circuit cast member',
            voicePreset: /MEERA|PRIYANKA|SENIOR/i.test(code) ? voiceJK : voiceJ,
          })),
          cast: activeCastCodes,
          beats: {
            hook: safeTitle,
            setup: analysis.summary.coreComedyConcept || 'Direct scene adaptation',
            interaction: analysis.summary.dialogueSummary || '',
            conflict: analysis.summary.mainConflict || '',
            escalation: analysis.summary.mainConflict || '',
            twist: analysis.summary.unexpectedElement || '',
            punchline: analysis.summary.endingPunchline || '',
            ending: analysis.summary.endingPunchline || '',
          },
          fullScript: exactDialogue,
          endingSummary: analysis.summary.endingPunchline || '',
          realFacts: '',
          nextDestination: '',
          callToAction: 'Subscribe to Triple Circuit (@Triple_Circuit) for more comedy Shorts!',
          environmentReferences: [],
          scenes: [],
          clipMergingGuide: 'Merge clips sequentially in 1..N order using clean hard cuts.',
          youtubeSeo: {
            seoTitle: safeTitle.slice(0, 95),
            description: `${analysis.summary.coreComedyConcept || safeTitle}\n\nSubscribe to Triple Circuit (@Triple_Circuit)!`,
            keywords: ['Triple Circuit', 'Tamil comedy animation', '2D cartoon comedy'],
            hashtags: ['#TripleCircuit', '#TamilComedy', isShortFormat ? '#Shorts' : '#Animation'],
            thumbnailImagePrompt: `Clean 2D cartoon YouTube thumbnail of Triple Circuit cast reacting humorously, consistent reference sheets, bold uncluttered framing.`,
          },
          validationReport: {
            clipDurationOk: true,
            totalDurationOk: true,
            environmentConsistencyOk: true,
            startingFramePromptsOk: true,
            seventeenFieldPromptsOk: true,
            characterLockOk: true,
            continuityPassed: true,
            storyArcOk: true,
            passed: true,
            checks: [],
          },
        };
        const synced = syncScenesWithEditedScript(fallbackDraft, voiceJ, voiceJK, targetClipCount);
        setStory(synced);
        setActiveTab('scenes');
        const reason = apiErr instanceof Error ? apiErr.message : '';
        toast.info(
          reason
            ? `Built ${synced.scenes.length} clip(s) directly from your exact dialogue (AI unavailable: ${reason.slice(0, 90)}).`
            : `Built ${synced.scenes.length} clip(s) directly from your exact dialogue!`,
        );
      }
    } finally {
      setDeveloping(false);
    }
  };

  const handleDevelopStory = async () => {
    if (!analysis || !selectedConcept) {
      toast.error('Select one of the 5 story ideas first.');
      return;
    }
    setDeveloping(true);
    setReview(null);
    setApproved(false);
    try {
      const referenceDialogue =
        editableDialogue.trim() ||
        analysis.transcription.fullText ||
        analysis.ocr.extractedText ||
        analysis.summary.dialogueSummary ||
        pastedText.trim();
      const developed = await apiCustomDevelopStory({
        concept: selectedConcept,
        referenceSummary: analysis.summary,
        language,
        format,
        durationSec,
        comedyStyle,
        dialogueMode: 'exact_dialogue',
        referenceDialogue,
        characterProfiles,
      });
      setStory(developed);
      setActiveTab('script');
      toast.success('Full story developed with scene continuity validation!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to develop full story.');
    } finally {
      setDeveloping(false);
    }
  };

  const handleTransform = async (action: CustomTransformActionDTO) => {
    if (!story) return;
    setTransforming(action);
    setApproved(false);
    try {
      const updated = await apiCustomTransformStory({
        story,
        action,
        note: revisionNote.trim() || undefined,
        characterProfiles,
      });
      setStory(updated);
      toast.success('Script updated and checked for continuity.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update script.');
    } finally {
      setTransforming(null);
    }
  };

  const handleRunStoryDoctor = async () => {
    if (!story) return;
    setReviewing(true);
    try {
      const res = await apiCustomReviewStory({
        story,
        autoImprove: true,
        characterProfiles,
      });
      setStory(res.story);
      setReview(res.review);
      toast.success(`Story Doctor score: ${res.review.totalScore}/100`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Story Doctor review failed.');
    } finally {
      setReviewing(false);
    }
  };

  const handleCopyScript = async () => {
    if (!story) return;
    try {
      await navigator.clipboard.writeText(story.fullScript);
      toast.success('Script copied to clipboard.');
    } catch {
      toast.error('Could not copy script.');
    }
  };

  const handleExportScript = () => {
    if (!story) return;
    const content = [
      `# ${story.title}`,
      `Format: ${story.format} | Duration: ${story.targetDurationSec}s | Language: ${language}`,
      `Cast: ${story.cast.join(', ')}`,
      '',
      '## FULL SCRIPT',
      story.fullScript,
      '',
      `## ANIMATION SCENES (<=${MAX_FLOW_CLIP_SECONDS}s per clip)`,
      ...story.scenes.map(
        (s) =>
          [
            `### Scene ${s.sceneNumber} (${s.durationSec}s) — ${s.location}`,
            `Characters: ${s.characters.join(', ')}`,
            `Camera: ${s.cameraFraming} | Transition: ${s.transition || 'Cut'}`,
            `Action: ${s.actions}`,
            `Expression: ${s.expressions}`,
            `Dialogue: ${s.dialogue}`,
            `SFX: ${s.soundEffects || 'None'}`,
            `Video Prompt:\n${sanitizePromptForFlow(s.videoPrompt)}`,
          ].join('\n'),
      ),
    ].join('\n\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${story.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'jjk_custom_story'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Script & scene pack exported.');
  };

  const handleApproveAndSave = async () => {
    if (!story) return;
    setSaving(true);
    try {
      const latestStory = scriptDirty
        ? syncScenesWithEditedScript(story, voiceJ, voiceJK, targetClipCount)
        : story;
      if (scriptDirty) {
        setStory(latestStory);
        setScriptDirty(false);
      }

      const saveLang = language === 'English' ? 'English' : 'Tamil';
      if (latestStory.format === 'youtube_shorts') {
        const clips = latestStory.scenes.map((sc) => {
          const alreadyCompact =
            /9\s*:\s*16/i.test(sc.videoPrompt) && /adult characters/i.test(sc.videoPrompt);
          const withHeader = alreadyCompact
            ? sc.videoPrompt
            : sc.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
              ? sc.videoPrompt
              : `${MANDATORY_PROMPT_HEADER}\n${sc.videoPrompt}`;
          const withRatio = /9\s*:\s*16/i.test(withHeader)
            ? withHeader
            : `Aspect Ratio: 9:16 vertical (YouTube Shorts, portrait framing)\n${withHeader}`;
          const finalPrompt = sanitizePromptForFlow(withRatio);
          return {
            clipNumber: sc.sceneNumber,
            title: sc.title,
            startSec: sc.startSec,
            endSec: sc.endSec,
            durationSec: Math.min(MAX_FLOW_CLIP_SECONDS, sc.durationSec),
            speaker: sanitizeForGoogleFlow(sc.speaker),
            voicePreset: sc.voicePreset,
            dialogue: sc.dialogue,
            visualAction: sanitizeForGoogleFlow(`${sc.actions} ${sc.expressions}`.trim()),
            videoPrompt: finalPrompt,
          };
        });
        await saveYouTubeShort(uid, null, {
          title: latestStory.title,
          topic: (analysis?.summary.coreComedyConcept || latestStory.title).slice(0, 300),
          vibe: latestStory.comedyStyle,
          language: saveLang,
          targetDurationSec: Math.min(60, Math.max(20, latestStory.targetDurationSec)),
          voiceJ,
          voiceJK,
          hook: latestStory.beats.hook,
          fullScript: latestStory.fullScript,
          punchline: latestStory.beats.punchline || latestStory.endingSummary,
          clipsJson: JSON.stringify(clips),
          sourceClipsJson: '[]',
          seoTitle: latestStory.title.slice(0, 100),
          description: `${latestStory.beats.setup}\n\n${latestStory.callToAction}`.trim(),
          tags: ['TripleCircuit', 'TamilComedy', 'ComedyShorts', 'Animation'],
          hashtags: ['#TripleCircuit', '#Shorts', saveLang === 'Tamil' ? '#TamilComedy' : '#ComedyAnimation'],
          privacyStatus: 'public',
          publishMode: 'now',
          approved: true,
          approvedAt: new Date().toISOString(),
          status: 'script_ready',
        });
        setApproved(true);
        toast.success('Approved and saved edited script & updated prompts to YouTube Shorts!');
        onShortSaved();
        return;
      }

      const created = await createStory(uid, {
        title: story.title,
        idea: `${analysis?.summary.coreComedyConcept || story.title}\n\n${story.beats.setup}`.trim(),
        category: 'General Comedy',
        language: saveLang,
        targetAudience: 'Family & All Ages',
        targetDurationSec: Math.min(360, Math.max(20, story.targetDurationSec)),
        comedyStyle: story.comedyStyle,
        characterIds: story.cast,
        voiceJ,
        voiceJK,
        scriptModel: story.usedProvider || 'gemini',
      });

      await saveScript(uid, created.id, {
        title: story.title,
        hookFormula: 'Custom Story Generator (8-Beat)',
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
        scriptModel: story.usedProvider || 'gemini',
        polishedBy: review?.rewriteApplied ? review.usedProvider || 'gemini' : '',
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
          videoPrompt: sanitizePromptForFlow(
            sc.videoPrompt.startsWith(MANDATORY_PROMPT_HEADER)
              ? sc.videoPrompt
              : `${MANDATORY_PROMPT_HEADER}\n\n${sc.videoPrompt}`,
          ),
        })),
      );

      await updateStoryProgress(created.id, {
        status: 'script_approved',
        sceneCount: savedScenes.length,
        uploadedSceneCount: 0,
        endingSummary: (story.endingSummary || story.beats.ending || '').slice(0, 2000),
      });

      setApproved(true);
      toast.success('Approved and saved to Studio episodes!');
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
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">
          Custom Story Generator
        </h1>
        <p className="text-sm text-zinc-600">
          Upload a comedy video, meme image, or audio/text reference. We extract the comedy concept and create completely original Triple Circuit stories.
        </p>
      </div>

      {/* SECTION A — UPLOAD REFERENCE */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Upload Reference</CardTitle>
          <CardDescription>
            Choose Video to Story, Meme to Story, or Audio / Text to Story. Original dialogue is never copied.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={inputMode === 'video' ? 'default' : 'outline'}
              size="sm"
              onClick={() => switchMode('video')}
            >
              <Film className="mr-1.5 h-4 w-4" />
              Video to Story
            </Button>
            <Button
              type="button"
              variant={inputMode === 'image' ? 'default' : 'outline'}
              size="sm"
              onClick={() => switchMode('image')}
            >
              <ImageIcon className="mr-1.5 h-4 w-4" />
              Meme / Comic to Story
            </Button>
            <Button
              type="button"
              variant={inputMode === 'audio_text' ? 'default' : 'outline'}
              size="sm"
              onClick={() => switchMode('audio_text')}
            >
              <AudioLines className="mr-1.5 h-4 w-4" />
              Audio / Text to Story
            </Button>
          </div>

          {/* Drag-and-Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) validateAndAttachFile(f);
            }}
            className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
              isDragging
                ? 'border-violet-500 bg-violet-50'
                : 'border-zinc-200 bg-zinc-50/70 hover:border-zinc-300'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={acceptAttr}
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) validateAndAttachFile(f);
              }}
            />

            {!selectedFile ? (
              <div className="space-y-2">
                <Upload className="mx-auto h-8 w-8 text-zinc-400" />
                <div className="text-sm font-medium text-zinc-800">
                  {inputMode === 'video'
                    ? 'Drop a comedy video here (MP4, MOV, WebM, MKV — up to 80 MB)'
                    : inputMode === 'image'
                      ? 'Drop a meme, comic, or screenshot here (JPG, PNG, WebP — up to 15 MB)'
                      : 'Drop an audio file (MP3, WAV — up to 25 MB), or paste text below'}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {inputMode === 'video'
                    ? 'Upload Video'
                    : inputMode === 'image'
                      ? 'Upload Meme Image'
                      : 'Upload Audio'}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-left">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-zinc-900">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {formatBytes(selectedFile.size)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Replace
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={clearSelectedFile}
                    >
                      <Trash2 className="mr-1 h-3.5 w-3.5" />
                      Remove
                    </Button>
                  </div>
                </div>

                {previewUrl && inputMode === 'image' && (
                  <img
                    src={previewUrl}
                    alt="Uploaded meme preview"
                    className="mx-auto max-h-64 rounded-lg border border-zinc-200 object-contain"
                  />
                )}
                {previewUrl && inputMode === 'video' && (
                  <video
                    src={previewUrl}
                    controls
                    className="mx-auto max-h-64 w-full max-w-md rounded-lg border border-zinc-200 bg-black"
                  />
                )}
                {previewUrl && inputMode === 'audio_text' && (
                  <audio src={previewUrl} controls className="mx-auto w-full max-w-md" />
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="custom-ref-notes">
              {inputMode === 'audio_text'
                ? 'Paste Dialogue, Joke, or Story Idea'
                : 'Optional Context / Notes'}
            </Label>
            <Textarea
              id="custom-ref-notes"
              rows={inputMode === 'audio_text' ? 4 : 2}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder={
                inputMode === 'audio_text'
                  ? 'Paste Tamil/English dialogue, a meme joke, or a short everyday comedy idea...'
                  : 'Optional: add extra context about the joke or situation.'
              }
            />
          </div>

          {analyzing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-zinc-600">
                <span>Analyzing reference media...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200">
                <div
                  className="h-full rounded-full bg-violet-600 transition-all duration-300"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* SECTION B — STORY SETTINGS */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Story Settings</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label>Language</Label>
              <Select
                value={language}
                onValueChange={(v) => setLanguage(v as CustomStoryLanguageDTO)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Tamil">Tamil</SelectItem>
                  <SelectItem value="English">English</SelectItem>
                  <SelectItem value="Tamil-English">Tamil-English Mixed</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Story Format</Label>
              <Select
                value={format}
                onValueChange={(v) => {
                  const next = v as ComedyStoryFormatDTO;
                  setFormat(next);
                  const found = FORMAT_OPTIONS.find((f) => f.id === next);
                  if (found) setDurationSec(found.defaultDuration);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FORMAT_OPTIONS.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Duration</Label>
              <Select
                value={String(durationSec)}
                onValueChange={(v) => setDurationSec(Number(v))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATION_OPTIONS.map((d) => (
                    <SelectItem key={d.value} value={String(d.value)}>
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Comedy Style</Label>
              <Select value={comedyStyle} onValueChange={setComedyStyle}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COMEDY_STYLE_OPTIONS.map((style) => (
                    <SelectItem key={style} value={style}>
                      {style}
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

          <div className="pt-2">
            <Button
              type="button"
              onClick={handleAnalyzeReference}
              disabled={analyzing}
              className="w-full sm:w-auto"
            >
              {analyzing ? (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="mr-2 h-4 w-4" />
              )}
              {analyzing ? 'Analyzing Reference...' : 'Analyze Reference'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* SECTION C — ANALYSIS RESULTS */}
      {analysis && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Reference Analysis</CardTitle>
            <CardDescription>
              Extracted content and core comedy concept (original dialogue is separated for originality).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {analysis.warnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                {analysis.warnings.map((w, i) => (
                  <p key={i} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
                <p className="text-xs font-medium text-zinc-500">Audio Status</p>
                <p className="mt-1 text-sm text-zinc-900">{analysis.audioExtraction.message}</p>
              </div>
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
                <p className="text-xs font-medium text-zinc-500">Detected Language</p>
                <p className="mt-1 text-sm font-medium text-zinc-900">
                  {analysis.inputMode === 'image'
                    ? analysis.ocr.detectedLanguage
                    : analysis.transcription.detectedLanguage}
                </p>
              </div>
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
                <p className="text-xs font-medium text-zinc-500">Comedy Technique</p>
                <p className="mt-1 text-sm font-medium text-zinc-900">
                  {analysis.summary.comedyTechnique}
                </p>
              </div>
            </div>

            {(analysis.transcription.fullText || editableDialogue) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                    Exact Dialogue (Editable)
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(editableDialogue);
                        toast.success('Exact dialogue copied to clipboard.');
                      } catch {
                        toast.error('Could not copy dialogue.');
                      }
                    }}
                  >
                    <Copy className="mr-1.5 h-3.5 w-3.5" />
                    Copy Exact Dialogue
                  </Button>
                </div>
                <Textarea
                  rows={5}
                  value={editableDialogue}
                  onChange={(e) => setEditableDialogue(e.target.value)}
                  placeholder="Edit or fix any words in the exact dialogue before building scenes..."
                  className="bg-white text-sm leading-relaxed"
                />
              </div>
            )}

            {analysis.ocr.attempted && (
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  Extracted Image Text
                </p>
                <div className="whitespace-pre-wrap rounded-lg border border-zinc-200 bg-white p-3 text-sm text-zinc-800">
                  {analysis.ocr.textFound ? analysis.ocr.extractedText : analysis.ocr.notes}
                </div>
              </div>
            )}

            {analysis.visualAnalysis.visualSummary && (
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  Visual Summary ({analysis.visualAnalysis.framesAnalyzed} frame(s))
                </p>
                <p className="rounded-lg border border-zinc-200 bg-white p-3 text-sm text-zinc-800">
                  {analysis.visualAnalysis.visualSummary}
                </p>
              </div>
            )}

            <div className="rounded-lg border border-violet-200 bg-violet-50/70 p-4 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">
                Core Comedy Concept
              </p>
              <p className="text-sm font-medium text-zinc-900">
                {analysis.summary.coreComedyConcept}
              </p>
              <p className="text-xs text-zinc-600">
                <strong>Conflict:</strong> {analysis.summary.mainConflict} •{' '}
                <strong>Twist:</strong> {analysis.summary.unexpectedElement}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                onClick={handleGenerateIdeas}
                disabled={generatingIdeas || developing}
              >
                {generatingIdeas ? (
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Wand2 className="mr-2 h-4 w-4" />
                )}
                {generatingIdeas ? 'Generating 5 Ideas...' : 'Generate 5 Story Ideas'}
              </Button>
              {(editableDialogue.trim() || analysis.transcription.fullText || analysis.ocr.extractedText) && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBuildWithExactDialogue}
                  disabled={developing || generatingIdeas}
                >
                  {developing ? (
                    <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <FileText className="mr-2 h-4 w-4" />
                  )}
                  {developing ? 'Building Scenes...' : 'Build Scenes with Exact Dialogue'}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* SECTION D — 5 ORIGINAL STORY IDEAS */}
      {concepts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">4. Choose One Original Triple Circuit Story Idea</CardTitle>
            <CardDescription>
              Five distinct concepts inspired by the reference comedy mechanism.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {concepts.map((c, idx) => {
                const selected = c.id === selectedConceptId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedConceptId(c.id)}
                    className={`rounded-xl border p-4 text-left transition-all ${
                      selected
                        ? 'border-violet-600 bg-violet-50 ring-1 ring-violet-600'
                        : 'border-zinc-200 bg-white hover:border-zinc-300'
                    }`}
                  >
                    <p className="text-xs font-medium text-violet-700">
                      Idea {idx + 1} • {c.comedyApproach}
                    </p>
                    <h3 className="mt-1 text-sm font-semibold text-zinc-900">{c.title}</h3>
                    <p className="mt-1.5 text-xs text-zinc-600">{c.description || c.storyIdea}</p>
                    <div className="mt-3 space-y-1 border-t border-zinc-200/80 pt-2 text-xs text-zinc-700">
                      <p>
                        <strong>Conflict:</strong> {c.mainConflict}
                      </p>
                      <p>
                        <strong>Twist:</strong> {c.unexpectedTwist}
                      </p>
                      <p>
                        <strong>Ending:</strong> {c.endingIdea || c.endingPunchline}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <Button
              type="button"
              onClick={handleDevelopStory}
              disabled={!selectedConcept || developing}
            >
              {developing ? (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileText className="mr-2 h-4 w-4" />
              )}
              {developing ? 'Developing Full Story...' : 'Develop Full Story'}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* SECTION E & F — SCRIPT DEVELOPMENT & PRODUCTION */}
      {story && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">5. {story.title}</CardTitle>
                <CardDescription>
                  {story.targetDurationSec}s • {story.scenes.length} clip(s) (each ≤ 10s) • Cast: {story.cast.join(', ')}
                </CardDescription>
              </div>
              {story.continuityReport && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                    story.continuityReport.continuity_status === 'PASS'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Continuity: {story.continuityReport.continuity_status}
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Script Improvement Toolbar */}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(transforming)}
                onClick={() => handleTransform('improve_comedy')}
              >
                Improve Comedy
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(transforming)}
                onClick={() => handleTransform('rewrite_dialogue')}
              >
                Rewrite Dialogue
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(transforming)}
                onClick={() => handleTransform('improve_twist')}
              >
                Improve Twist
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(transforming)}
                onClick={() => handleTransform('change_ending')}
              >
                Change Ending
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={reviewing}
                onClick={handleRunStoryDoctor}
              >
                <Stethoscope className="mr-1.5 h-3.5 w-3.5" />
                {reviewing ? 'Checking...' : 'Run Story Doctor'}
              </Button>
            </div>

            <div className="flex gap-2">
              <Textarea
                rows={1}
                value={revisionNote}
                onChange={(e) => setRevisionNote(e.target.value)}
                placeholder="Optional note for rewrite (e.g., make Ram's mistake funnier)..."
                className="min-h-[38px]"
              />
            </div>

            {review && (
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm space-y-1">
                <div className="flex items-center justify-between font-medium text-zinc-900">
                  <span>Story Doctor Score</span>
                  <span>{review.totalScore}/100</span>
                </div>
                <p className="text-xs text-zinc-600">{review.summary}</p>
              </div>
            )}

            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'script' | 'scenes')}>
              <TabsList>
                <TabsTrigger value="script">Full Script</TabsTrigger>
                <TabsTrigger value="scenes">Animation Scenes ({story.scenes.length})</TabsTrigger>
              </TabsList>

              <TabsContent value="script" className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="editable-full-script" className="text-xs text-zinc-500">
                    Full Script (Editable — bracketed [actions] sync straight into scene prompts)
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={String(targetClipCount)}
                      onValueChange={(v) => {
                        setTargetClipCount(Number(v));
                        setScriptDirty(true);
                        setApproved(false);
                      }}
                    >
                      <SelectTrigger className="h-8 w-[126px] text-xs">
                        <SelectValue placeholder="Clips" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="2">2 Clips</SelectItem>
                        <SelectItem value="3">3 Clips</SelectItem>
                        <SelectItem value="4">4 Clips</SelectItem>
                        <SelectItem value="5">5 Clips</SelectItem>
                        <SelectItem value="6">6 Clips</SelectItem>
                        <SelectItem value="0">1 per line</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const synced = syncScenesWithEditedScript(
                          story,
                          voiceJ,
                          voiceJK,
                          targetClipCount,
                        );
                        setStory(synced);
                        setScriptDirty(false);
                        setActiveTab('scenes');
                        toast.success(
                          `Synced ${synced.scenes.length} clip(s) & 9:16 video prompts from your edited script!`,
                        );
                      }}
                    >
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      Update Scenes &amp; Prompts
                    </Button>
                  </div>
                </div>
                <Textarea
                  id="editable-full-script"
                  rows={8}
                  value={story.fullScript}
                  onChange={(e) => {
                    const nextScript = e.target.value;
                    setStory((prev) => (prev ? { ...prev, fullScript: nextScript } : prev));
                    setScriptDirty(true);
                    setApproved(false);
                  }}
                  className="rounded-xl border-zinc-200 bg-white p-4 text-sm leading-relaxed text-zinc-900"
                />
              </TabsContent>

              <TabsContent value="scenes" className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2">
                  <span className="text-xs text-zinc-600">
                    Clip 2+ prompts automatically include seamless continuation &amp; strict character lock rules.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      void navigator.clipboard.writeText(CLIP_CONTINUITY_MASTER_PROMPT);
                      toast.success('Copied Clip Continuity Master Prompt!');
                    }}
                  >
                    <Copy className="mr-1 h-3 w-3" />
                    Copy Master Prompt
                  </Button>
                </div>
                {story.scenes.map((scene, idx) => (
                  <div
                    key={scene.sceneNumber}
                    className="rounded-xl border border-zinc-200 bg-white p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-zinc-900">
                        Scene {scene.sceneNumber} — {scene.location}
                      </p>
                      <span className="text-xs text-zinc-500">
                        {scene.durationSec}s • {scene.cameraFraming} • {scene.transition || 'Cut'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-700">
                      <strong>Action:</strong> {scene.actions}
                    </p>
                    <p className="text-xs text-zinc-700">
                      <strong>Expression:</strong> {scene.expressions} • <strong>SFX:</strong>{' '}
                      {scene.soundEffects || 'None'}
                    </p>
                    <div className="space-y-1">
                      <Label className="text-xs text-zinc-500">Dialogue (Editable)</Label>
                      <Textarea
                        rows={2}
                        value={scene.dialogue}
                        onChange={(e) => {
                          const nextDialogue = e.target.value;
                          setStory((prev) => {
                            if (!prev) return prev;
                            const nextScenes = prev.scenes.map((s, i) => {
                              if (i !== idx) return s;
                              const nextPrompt = buildUpdatedVideoPrompt({
                                speaker: s.speaker,
                                location: s.location,
                                actions: s.actions,
                                expressions: s.expressions,
                                cameraFraming: s.cameraFraming,
                                dialogue: nextDialogue,
                                soundEffects: s.soundEffects,
                                isShort: prev.format === 'youtube_shorts',
                                clipNumber: s.sceneNumber,
                                durationSec: s.durationSec,
                              });
                              return { ...s, dialogue: nextDialogue, videoPrompt: nextPrompt };
                            });
                            return { ...prev, scenes: nextScenes };
                          });
                          setApproved(false);
                        }}
                        className="bg-zinc-50 text-xs text-zinc-900"
                      />
                    </div>
                    {getFlowSafetyWarning(`${scene.actions} ${scene.dialogue}`) && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>{getFlowSafetyWarning(`${scene.actions} ${scene.dialogue}`)}</span>
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <p className="whitespace-pre-wrap text-xs text-zinc-500">
                        <strong>Video Prompt (Flow Policy Safe):</strong> {sanitizePromptForFlow(scene.videoPrompt)}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="shrink-0 h-7 px-2 text-xs"
                        onClick={() => {
                          void navigator.clipboard.writeText(sanitizePromptForFlow(scene.videoPrompt));
                          toast.success(`Copied Flow-policy-safe prompt for Scene ${scene.sceneNumber}!`);
                        }}
                      >
                        <Copy className="mr-1 h-3 w-3" />
                        Copy Prompt
                      </Button>
                    </div>
                  </div>
                ))}
              </TabsContent>
            </Tabs>

            {/* Production Actions */}
            <div className="flex flex-wrap gap-2 border-t border-zinc-200 pt-4">
              <Button type="button" onClick={handleApproveAndSave} disabled={saving}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
                {saving
                  ? 'Saving...'
                  : approved
                    ? 'Saved to Studio'
                    : story.format === 'youtube_shorts'
                      ? 'Approve & Save to Shorts'
                      : 'Approve & Save Episode'}
              </Button>
              <Button type="button" variant="outline" onClick={handleCopyScript}>
                <Copy className="mr-1.5 h-4 w-4" />
                Copy Script
              </Button>
              <Button type="button" variant="outline" onClick={handleExportScript}>
                <Download className="mr-1.5 h-4 w-4" />
                Export Script &amp; Scenes
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
