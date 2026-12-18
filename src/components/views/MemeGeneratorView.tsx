import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Laugh,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Send,
  Shuffle,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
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
import {
  apiGenerateMemeComic,
  apiPublishYouTubeCommunityPost,
  type PublishCommunityPostResult,
  type ShortAIModel,
} from '@/lib/api';
import {
  deleteMemeComicDoc,
  listUserMemeComics,
  saveMemeComic,
} from '@/lib/firestore';
import {
  ASSET_J_SHEET,
  ASSET_JK_SHEET,
  ASSET_MEME_REFERENCE,
  DEFAULT_TARGET_HANDLE,
  MEME_CATEGORIES,
  type MemeBubbleStyle,
  type MemeComicDoc,
  type MemeComicStatus,
  type MemeExpression,
  type MemePanelSpec,
  type MemePose,
  type MemePropType,
  type MemeSpeaker,
  type MemeStoryLength,
  type ProviderStatusMap,
  type YouTubeStatusResponse,
} from '@/types/studio';

export interface MemeToShortSeed {
  title: string;
  category: string;
  topic: string;
  suggestedDurationSec: number;
}

interface MemeGeneratorViewProps {
  uid: string;
  targetHandle: string;
  ytStatus: YouTubeStatusResponse | null;
  providerStatus: ProviderStatusMap;
  onConnectYouTube: () => void;
  onUseForShort?: (seed: MemeToShortSeed) => void;
}

const STARTER_COMEDY_PANELS: MemePanelSpec[] = [
  {
    panelNumber: 1,
    storyBeat: 'Panel 1 – Confident Goal',
    visualAction: 'JK walks toward the store holding a tiny checklist with one item written on it, smiling smugly.',
    pastelBg: 'white',
    jPresent: true,
    jPose: 'walking',
    jExpression: 'normal',
    jkPresent: true,
    jkPose: 'talking',
    jkExpression: 'smile',
    speaker: 'JK',
    dialogue: 'Quick trip! We ONLY need one bottle of milk.',
    bubbleStyle: 'speech',
    sfxMarks: ['sparkles'],
    propType: 'tiny sticky note shopping list',
    actionCaption: '',
  },
  {
    panelNumber: 2,
    storyBeat: 'Panel 2 – Temptation & Escalation',
    visualAction: 'JK excitedly grabs snacks and a giant inflatable flamingo off a 50% OFF shelf while J stares in disbelief.',
    pastelBg: 'white',
    jPresent: true,
    jPose: 'front',
    jExpression: 'abnormal',
    jkPresent: true,
    jkPose: 'running',
    jkExpression: 'laughing',
    speaker: 'JK',
    dialogue: 'Wait—snacks and a giant flamingo are 50% OFF!',
    bubbleStyle: 'speech',
    sfxMarks: ['?!', 'sparkles'],
    propType: 'overflowing shopping cart with snacks and pool float',
    actionCaption: '',
  },
  {
    panelNumber: 3,
    storyBeat: 'Panel 3 – Checkout Shock',
    visualAction: 'Both stare in horror at a massive receipt stretching down to the floor while holding four heavy shopping bags.',
    pastelBg: 'white',
    jPresent: true,
    jPose: 'front',
    jExpression: 'cry',
    jkPresent: true,
    jkPose: 'front',
    jkExpression: 'abnormal',
    speaker: 'J',
    dialogue: 'How did ONE milk turn into $148?!',
    bubbleStyle: 'speech',
    sfxMarks: ['WHAT?!', 'sweat'],
    propType: 'giant floor-length store receipt',
    actionCaption: '',
  },
  {
    panelNumber: 4,
    storyBeat: 'Panel 4 – Complete Ending & Payoff',
    visualAction: 'Back in the kitchen surrounded by four overflowing snack bags, JK pours cereal and realizes there is zero milk inside.',
    pastelBg: 'white',
    jPresent: true,
    jPose: 'front',
    jExpression: 'angry',
    jkPresent: true,
    jkPose: 'talking',
    jkExpression: 'abnormal',
    speaker: 'J',
    dialogue: 'YOU STILL FORGOT THE MILK!!',
    bubbleStyle: 'shout',
    sfxMarks: ['HOW?!', 'anger', 'shock'],
    propType: 'cereal bowl and overflowing snack bags with no milk',
    actionCaption: '',
  },
];

const POSE_OPTIONS: Array<{ value: MemePose; label: string }> = [
  { value: 'front', label: 'Front Standing' },
  { value: 'talking', label: 'Talking Gesture' },
  { value: 'walking', label: 'Walking' },
  { value: 'running', label: 'Running' },
  { value: 'left', label: 'Left Profile' },
  { value: 'right', label: 'Right Profile' },
];

const EXPRESSION_OPTIONS: Array<{ value: MemeExpression; label: string }> = [
  { value: 'normal', label: 'Normal' },
  { value: 'smile', label: 'Smile' },
  { value: 'laughing', label: 'Laughing' },
  { value: 'angry', label: 'Angry' },
  { value: 'cry', label: 'Crying' },
  { value: 'sad', label: 'Sad' },
  { value: 'abnormal', label: 'Shocked / Goofy' },
];

const SFX_QUICK_TAGS = [
  '?',
  '??',
  '?!',
  'WHAT?!',
  'HOW?!',
  'sparkles',
  'anger',
  'scribble',
  'shock',
  'sweat',
  'motion_dust',
];

const FREE_MEME_MODELS: Array<{
  id: ShortAIModel;
  label: string;
  sublabel: string;
  statusKey: keyof ProviderStatusMap;
}> = [
  {
    id: 'gemini',
    label: 'Gemini 4 Hydrogen (Free)',
    sublabel: 'Default free model with comic story timing',
    statusKey: 'gemini',
  },
  {
    id: 'gemini-lite',
    label: 'Gemini 3.5 Flash Lite (Free)',
    sublabel: 'Fast free backup during high demand',
    statusKey: 'gemini',
  },
];

function normalizePanelsStrictWhite(list: MemePanelSpec[]): MemePanelSpec[] {
  return list.slice(0, 8).map((p, idx) => ({
    ...p,
    panelNumber: idx + 1,
    pastelBg: 'white',
    actionCaption: '',
  }));
}

function safeParsePanels(raw: string | undefined): MemePanelSpec[] {
  if (!raw) return STARTER_COMEDY_PANELS;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length >= 2 && parsed.length <= 8) {
      return normalizePanelsStrictWhite(parsed as MemePanelSpec[]);
    }
  } catch {
    // fallback below
  }
  return STARTER_COMEDY_PANELS;
}

function describeSquareGrid(count: number): string {
  switch (count) {
    case 2:
      return '2 balanced horizontal panels stacked (1 col x 2 rows) inside a 1:1 SQUARE (1080x1080)';
    case 3:
      return '3 balanced panels (2 top + 1 wide bottom) inside a 1:1 SQUARE (1080x1080)';
    case 4:
      return '4 equal panels (2x2 grid) inside a 1:1 SQUARE (1080x1080)';
    case 5:
      return '5 balanced panels (2x2 top + 1 wide bottom) inside a 1:1 SQUARE (1080x1080)';
    case 7:
      return '7 compact panels inside a 1:1 SQUARE (1080x1080) with clean outer white margin';
    case 8:
      return '8 compact panels (2x4 or 4x2 grid) inside a 1:1 SQUARE (1080x1080) with clean outer white margin';
    case 6:
    default:
      return '6 balanced panels (2x3 or 3x2 grid) inside a 1:1 SQUARE (1080x1080) with clean outer white margin';
  }
}

function buildSquareComicPromptFromPanels(panels: MemePanelSpec[]): string {
  const count = panels.length;
  const panelLines = panels
    .map((p) => {
      const chars = [
        p.jPresent ? `J (${p.jPose} pose, ${p.jExpression} expression)` : null,
        p.jkPresent ? `JK (${p.jkPose} pose, ${p.jkExpression} expression)` : null,
      ]
        .filter(Boolean)
        .join(' & ');
      const sceneAction = p.visualAction?.trim()
        ? ` | Visual scene to draw (do NOT write as caption): ${p.visualAction.trim()}`
        : '';
      const line =
        p.speaker === 'NONE' || !p.dialogue.trim()
          ? 'No speech bubble (pure visual reaction)'
          : `${p.speaker} speech bubble (${p.bubbleStyle}): "${p.dialogue.trim()}"`;
      const sfx = p.sfxMarks.length > 0 ? ` | Black SFX marks: ${p.sfxMarks.join(', ')}` : '';
      const prop = p.propType && p.propType !== 'none' ? ` | Prop: ${p.propType.replace(/_/g, ' ')}` : '';
      return `Panel ${p.panelNumber} [PURE WHITE #FFFFFF, MEDIUM SHOT, GENEROUS WHITE SPACE]: ${chars}${sceneAction}. ${line}${prop}${sfx}`;
    })
    .join('\n');

  return [
    'IMAGE TYPE: Multi-panel 2D cartoon comic strip for YouTube Community Posts.',
    `ASPECT RATIO & COMPOSITION (STRICT): 1:1 SQUARE (1080x1080) — ${describeSquareGrid(count)}, bold black panel borders, outer white safe padding so zero panels get cropped in YouTube's square post frame.`,
    'WHITE SPACE & FRAMING (STRICT):',
    '- PURE WHITE BACKGROUND (#FFFFFF) in ALL panels. No pastel colors, gradients, textures, patterns, or scene backgrounds.',
    '- Prefer medium shots and keep characters sized cleanly at 35–70% of each panel depending on the scene.',
    '- Keep generous empty white space above, below, and around characters, with clear separation between characters, props, and speech bubbles.',
    'CHARACTER REFERENCES (STRICTLY LOCKED — NEVER REDESIGN):',
    '- J (Original Male Character): Messy dark brown hair, light trimmed beard/stubble, orange long-sleeve crewneck sweatshirt with a small black palm tree emblem on chest, blue knee-length shorts, and dark slide sandals with a red stripe.',
    '- JK (Original Female Character): Long wavy dark brown hair, dark sunglasses resting on top of her head, open peach/coral zip-up hoodie over a black t-shirt, black biker shorts, and pastel mint-green Crocs clogs.',
    'Maintain identical faces, hairstyles, skin tones, proportions, clothing, and colors from the uploaded J and JK character reference sheets. No extra characters.',
    '',
    'TYPOGRAPHY & NO-CAPTION RULES:',
    `- Rounded plum (#6D2C6E) and navy (#1E3A5F) speech bubbles with bold rounded white English comic lettering; final Panel ${count} uses a large jagged comic explosion speech bubble.`,
    '- Standalone black comic SFX lettering/marks only (?, ??, ?!, WHAT?!, HOW?!, scribble, anger, sweat, sparkles, motion dust). Speech bubbles must NEVER cover character faces.',
    '- STRICTLY NO comic title, NO subtitle, NO panel titles, NO scene-description captions, NO green micro-captions, NO explanatory text above/below panels, NO watermarks, NO logos.',
    '',
    panelLines,
  ].join('\n');
}

function fitFileToSquare1080(file: File): Promise<{
  rawDataUrl: string;
  squareDataUrl: string;
  squareBlob: Blob;
  rawBlob: Blob;
  width: number;
  height: number;
  wasAlreadySquare: boolean;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read uploaded image file.'));
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        reject(new Error('Uploaded image file is empty.'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const w = img.naturalWidth || 1080;
        const h = img.naturalHeight || 1080;
        const wasAlreadySquare = Math.abs(w - h) <= Math.max(4, Math.min(w, h) * 0.02);

        const canvas = document.createElement('canvas');
        canvas.width = 1080;
        canvas.height = 1080;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable for 1:1 square fit.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, 1080, 1080);

        const pad = wasAlreadySquare ? 0 : 24;
        const maxSide = 1080 - pad * 2;
        const scale = Math.min(maxSide / w, maxSide / h);
        const drawW = Math.round(w * scale);
        const drawH = Math.round(h * scale);
        const dx = Math.round((1080 - drawW) / 2);
        const dy = Math.round((1080 - drawH) / 2);
        ctx.drawImage(img, dx, dy, drawW, drawH);

        const squareDataUrl = canvas.toDataURL('image/png');
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Could not encode 1:1 square PNG.'));
              return;
            }
            resolve({
              rawDataUrl,
              squareDataUrl,
              squareBlob: blob,
              rawBlob: file,
              width: w,
              height: h,
              wasAlreadySquare,
            });
          },
          'image/png',
        );
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function MemeGeneratorView({
  uid,
  targetHandle,
  ytStatus,
  providerStatus,
  onConnectYouTube,
  onUseForShort,
}: MemeGeneratorViewProps) {
  const [savedComics, setSavedComics] = useState<MemeComicDoc[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [activeComicId, setActiveComicId] = useState<string | null>(null);

  // Prompt generator options (free resources only — prompt only, no image generated)
  const [category, setCategory] = useState<string>(MEME_CATEGORIES[0]);
  const [topic, setTopic] = useState('');
  const [leadCharacter, setLeadCharacter] = useState<'auto' | 'J' | 'JK'>('auto');
  const [storyLength, setStoryLength] = useState<MemeStoryLength>('auto');
  const [selectedModel, setSelectedModel] = useState<ShortAIModel>('gemini');

  // Storyboard / Prompt state
  const [title, setTitle] = useState("The 'Just One Item' Grocery Trap");
  const [punchlineSummary, setPunchlineSummary] = useState(
    'They go in for one bottle of milk, spend $148 on sale snacks, and still forget the milk.',
  );
  const [panels, setPanels] = useState<MemePanelSpec[]>(STARTER_COMEDY_PANELS);
  const [activePanelIdx, setActivePanelIdx] = useState(0);
  const [showPanelEditor, setShowPanelEditor] = useState(false);
  const [communityCaption, setCommunityCaption] = useState(
    'Going to the store for "just one item" always ends like this 😅🛒🥛 #TripleCircuit',
  );
  const [hashtagsText, setHashtagsText] = useState('#TripleCircuit #FunnyComic #RelatableMeme #Comics');
  const [comicStatus, setComicStatus] = useState<MemeComicStatus>('ready');

  // User-uploaded external comic image (1:1 square)
  const [uploadedInfo, setUploadedInfo] = useState<{
    filename: string;
    rawDataUrl: string;
    squareDataUrl: string;
    squareBlob: Blob;
    rawBlob: Blob;
    width: number;
    height: number;
    wasAlreadySquare: boolean;
  } | null>(null);
  const [autoPadSquare, setAutoPadSquare] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  // Action & YouTube Share states
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sharingToYouTube, setSharingToYouTube] = useState(false);
  const [shareResult, setShareResult] = useState<PublishCommunityPostResult | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastModelNote, setLastModelNote] = useState<string | null>(null);

  const channelHandle = targetHandle || DEFAULT_TARGET_HANDLE;

  // Always live-synchronized 1:1 square prompt reflecting all edits & panel count
  const liveSquarePrompt = useMemo(() => buildSquareComicPromptFromPanels(panels), [panels]);
  const fullCommunityPost = `${communityCaption.trim()}\n\n${hashtagsText.trim()}`.trim();

  const activePreviewUrl = uploadedInfo
    ? autoPadSquare
      ? uploadedInfo.squareDataUrl
      : uploadedInfo.rawDataUrl
    : '';
  const activeUploadBlob = uploadedInfo
    ? autoPadSquare
      ? uploadedInfo.squareBlob
      : uploadedInfo.rawBlob
    : null;

  const refreshSaved = useCallback(async () => {
    setLoadingList(true);
    try {
      const rows = await listUserMemeComics(uid);
      setSavedComics(rows);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load saved prompts.');
    } finally {
      setLoadingList(false);
    }
  }, [uid]);

  useEffect(() => {
    void refreshSaved();
  }, [refreshSaved]);

  const loadComicIntoEditor = (doc: MemeComicDoc) => {
    setActiveComicId(doc.id);
    setTitle(doc.title);
    setCategory(doc.category);
    setTopic(doc.topic || '');
    setPunchlineSummary(doc.punchlineSummary || '');
    setPanels(safeParsePanels(doc.panelsJson));
    setCommunityCaption(doc.communityCaption || '');
    setHashtagsText((doc.hashtags || []).join(' '));
    setComicStatus(doc.status);
    setActivePanelIdx(0);
    setLastModelNote(null);
    setShareResult(null);
  };

  const handleNewBlank = () => {
    setActiveComicId(null);
    setCategory(MEME_CATEGORIES[0]);
    setTitle("The 'Just One Item' Grocery Trap");
    setTopic('');
    setPunchlineSummary(
      'They go in for one bottle of milk, spend $148 on sale snacks, and still forget the milk.',
    );
    setPanels(STARTER_COMEDY_PANELS);
    setCommunityCaption(
      'Going to the store for "just one item" always ends like this 😅🛒🥛 #TripleCircuit',
    );
    setHashtagsText('#TripleCircuit #FunnyComic #RelatableMeme #Comics');
    setComicStatus('ready');
    setActivePanelIdx(0);
    setLastModelNote(null);
    setShareResult(null);
  };

  const handleGeneratePrompt = async (options?: { forceRandom?: boolean }) => {
    if (!providerStatus.gemini) {
      toast.error('Free Gemini API key is not configured on the server.');
      return;
    }
    const useRandom = Boolean(options?.forceRandom);
    const requestCategory = useRandom ? 'Random Comedy (Surprise Me)' : category;
    const requestTopic = useRandom ? undefined : topic.trim() || undefined;
    if (useRandom) {
      setCategory('Random Comedy (Surprise Me)');
      setTopic('');
    }

    setGenerating(true);
    setShareResult(null);
    try {
      const recentTitles = savedComics.slice(0, 12).map((c) => c.title).filter(Boolean);
      const res = await apiGenerateMemeComic({
        category: requestCategory,
        topic: requestTopic,
        leadCharacter,
        storyLength,
        channelHandle,
        provider: selectedModel,
        recentTitles,
      });
      const nextPanels = normalizePanelsStrictWhite(res.panels);
      const nextPrompt = buildSquareComicPromptFromPanels(nextPanels);

      setActiveComicId(null);
      setTitle(res.title);
      if (requestCategory !== 'Random Comedy (Surprise Me)') {
        setCategory(res.category || requestCategory);
      }
      setPunchlineSummary(res.punchlineSummary);
      setPanels(nextPanels);
      setCommunityCaption(res.communityCaption);
      setHashtagsText(res.hashtags.join(' '));
      setComicStatus('ready');
      setActivePanelIdx(0);

      if (res.fallbackNotice) {
        setLastModelNote(`${res.fallbackNotice} (${res.category})`);
        toast.info(res.fallbackNotice);
      } else {
        setLastModelNote(
          `Created ${nextPanels.length}-panel "${res.category}" comic prompt with complete ending using ${res.generatedByLabel}`,
        );
        toast.success(
          `New ${nextPanels.length}-panel "${res.category}" story ready! Copy & generate your image.`,
        );
      }

      const saved = await saveMemeComic(uid, null, {
        title: res.title,
        topic: res.topic,
        category: res.category || requestCategory,
        punchlineSummary: res.punchlineSummary,
        panelsJson: JSON.stringify(nextPanels),
        communityCaption: res.communityCaption,
        hashtags: res.hashtags,
        masterImagePrompt: nextPrompt,
        status: 'ready',
      });
      setActiveComicId(saved.id);
      await refreshSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate comic prompt.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveComic = async (nextStatus?: MemeComicStatus) => {
    setSaving(true);
    try {
      const tags = hashtagsText
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith('#') ? t : `#${t}`));
      const saved = await saveMemeComic(uid, activeComicId, {
        title: title.trim() || 'Triple Circuit Funny Comic',
        topic: topic.trim(),
        category,
        punchlineSummary: punchlineSummary.trim(),
        panelsJson: JSON.stringify(panels),
        communityCaption: communityCaption.trim(),
        hashtags: tags,
        masterImagePrompt: liveSquarePrompt,
        status: nextStatus || comicStatus,
      });
      setActiveComicId(saved.id);
      if (nextStatus) setComicStatus(nextStatus);
      await refreshSaved();
      toast.success('Prompt saved to your Triple Circuit series library.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save prompt.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteComic = async (id: string) => {
    try {
      await deleteMemeComicDoc(id);
      if (activeComicId === id) {
        handleNewBlank();
      }
      await refreshSaved();
      toast.success('Saved prompt removed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete saved prompt.');
    }
  };

  const updatePanel = (idx: number, patch: Partial<MemePanelSpec>) => {
    setPanels((prev) =>
      prev.map((panel, i) =>
        i === idx ? { ...panel, ...patch, pastelBg: 'white', actionCaption: '' } : panel,
      ),
    );
  };

  const togglePanelSfx = (idx: number, mark: string) => {
    setPanels((prev) =>
      prev.map((panel, i) => {
        if (i !== idx) return panel;
        const exists = panel.sfxMarks.includes(mark);
        const nextMarks = exists
          ? panel.sfxMarks.filter((m) => m !== mark)
          : [...panel.sfxMarks, mark].slice(0, 4);
        return { ...panel, sfxMarks: nextMarks };
      }),
    );
  };

  const handleAddPanel = () => {
    if (panels.length >= 8) return;
    const nextNum = panels.length + 1;
    const newPanel: MemePanelSpec = {
      panelNumber: nextNum,
      storyBeat: `Panel ${nextNum} – Story Beat`,
      pastelBg: 'white',
      jPresent: true,
      jPose: 'front',
      jExpression: 'normal',
      jkPresent: true,
      jkPose: 'front',
      jkExpression: 'normal',
      speaker: 'JK',
      dialogue: '',
      bubbleStyle: 'speech',
      sfxMarks: [],
      propType: 'none',
      actionCaption: '',
    };
    setPanels((prev) => [...prev, newPanel]);
    setActivePanelIdx(nextNum - 1);
  };

  const handleRemovePanel = () => {
    if (panels.length <= 2) return;
    setPanels((prev) =>
      prev
        .filter((_, idx) => idx !== activePanelIdx)
        .map((p, idx) => ({ ...p, panelNumber: idx + 1 })),
    );
    setActivePanelIdx((prev) => Math.max(0, prev >= panels.length - 1 ? panels.length - 2 : prev));
  };

  const handleCopyText = async (id: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      toast.success(`${label} copied.`);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      toast.error('Clipboard copy blocked by browser.');
    }
  };

  const handleImageFile = async (file: File | undefined) => {
    if (!file) return;
    setShareResult(null);
    try {
      const processed = await fitFileToSquare1080(file);
      setUploadedInfo({
        filename: file.name || 'jjk-comic-square.png',
        ...processed,
      });
      setAutoPadSquare(true);
      if (processed.wasAlreadySquare) {
        toast.success(`Uploaded 1:1 square image (${processed.width}×${processed.height}). Ready to Share!`);
      } else {
        toast.success(
          `Uploaded (${processed.width}×${processed.height}) — padded onto a 1:1 square (1080×1080) white frame so YouTube won't crop it.`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load image.');
    }
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleImageFile(file);
  };

  const handleDownloadSquareImage = () => {
    if (!activePreviewUrl) return;
    const link = document.createElement('a');
    const slug = (title || 'jjk-comic')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    link.download = `${slug || 'jjk-comic'}-1x1-square.png`;
    link.href = activePreviewUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success('Downloaded 1:1 square (1080×1080) PNG!');
  };

  const handleShareToYouTube = async () => {
    if (!activeUploadBlob || !uploadedInfo) {
      toast.error('Upload your generated 1:1 square comic image first.');
      return;
    }
    if (ytStatus?.status !== 'connected') {
      toast.info('Connect your YouTube channel first to share.');
      onConnectYouTube();
      return;
    }

    setSharingToYouTube(true);
    setShareResult(null);
    try {
      const postName = autoPadSquare ? 'jjk-comic-1x1.png' : uploadedInfo.filename;
      const result = await apiPublishYouTubeCommunityPost(
        activeUploadBlob,
        postName,
        fullCommunityPost || title,
      );
      setShareResult(result);

      if (result.published) {
        await handleSaveComic('posted');
        toast.success(`Posted to ${result.channelHandle} YouTube Posts tab!`);
      } else {
        // Copy post caption automatically so user can paste immediately if pilot restriction applies
        try {
          await navigator.clipboard.writeText(fullCommunityPost);
          setCopiedId('caption');
        } catch {
          // ignore clipboard denial
        }
        toast.info(result.fallbackReason || 'Open YouTube Posts tab to complete sharing.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to share to YouTube.');
    } finally {
      setSharingToYouTube(false);
    }
  };

  const currentPanel = panels[activePanelIdx] ?? panels[0];
  const ytConnected = ytStatus?.status === 'connected';
  const fallbackChannelPostsUrl =
    shareResult?.channelUrl ||
    (ytStatus?.channel?.handle?.startsWith('@')
      ? `https://www.youtube.com/${ytStatus.channel.handle}/posts`
      : ytStatus?.channel?.channelId
        ? `https://www.youtube.com/channel/${ytStatus.channel.channelId}/posts`
        : `https://www.youtube.com/${channelHandle.startsWith('@') ? channelHandle : `@${channelHandle}`}/posts`);

  return (
    <div className="space-y-6">
      {/* Header + Locked Character References */}
      <Card>
        <CardContent className="pt-5 pb-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Laugh className="h-5 w-5 text-violet-700" />
                <h1 className="font-display text-xl font-semibold tracking-tight text-foreground">
                  Triple Circuit – Funny Meme Prompt &amp; YouTube Share
                </h1>
              </div>
              <p className="text-sm text-muted-foreground max-w-2xl">
                1) Generate a copy-ready <strong>1:1 Square (1080×1080)</strong> comic prompt · 2) Generate your image with your favorite tool &amp; upload it here · 3) Share to your {channelHandle} YouTube channel.
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
                <img
                  src={ASSET_J_SHEET}
                  alt="Original J character reference"
                  className="h-10 w-16 rounded object-cover border border-border bg-white"
                />
                <img
                  src={ASSET_JK_SHEET}
                  alt="Original JK character reference"
                  className="h-10 w-16 rounded object-cover border border-border bg-white"
                />
                <img
                  src={ASSET_MEME_REFERENCE}
                  alt="Wi-Fi comic style reference"
                  className="h-10 w-9 rounded object-cover border border-border bg-white"
                />
                <div className="text-[11px] leading-tight text-muted-foreground pl-1 pr-1">
                  <div className="font-medium text-foreground">1:1 Square</div>
                  <div>J · JK · Prompt Only</div>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={handleNewBlank}>
                <Plus className="h-4 w-4" />
                Reset
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main 2-column Workspace: Left = Prompt Builder | Right = Upload 1:1 Image + Share to YouTube */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Generate 1:1 Square Comic Prompt & Copy */}
        <div className="xl:col-span-6 space-y-5">
          {/* Step 1: Story & Prompt Generator */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                1. Generate 1:1 Square Comic Prompt (Prompt Only)
              </CardTitle>
              <CardDescription>
                Writes a funny 2–8 panel story &amp; copyable 1:1 square image prompt using free Gemini models — no image is auto-generated.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Comedy Category</Label>
                  <Select value={category} onValueChange={setCategory}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MEME_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {cat}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Story Length (Panels)</Label>
                  <Select
                    value={storyLength}
                    onValueChange={(v) => setStoryLength(v as MemeStoryLength)}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto (Story Decides 2–8)</SelectItem>
                      <SelectItem value="short">Short Joke (2–3 Panels)</SelectItem>
                      <SelectItem value="medium">Normal Story (4–6 Panels)</SelectItem>
                      <SelectItem value="long">Multi-Twist (7–8 Panels)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Who Starts?</Label>
                  <Select
                    value={leadCharacter}
                    onValueChange={(v) => setLeadCharacter(v as 'auto' | 'J' | 'JK')}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto (Best for Joke)</SelectItem>
                      <SelectItem value="JK">JK Starts</SelectItem>
                      <SelectItem value="J">J Starts</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Free AI Model</Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {FREE_MEME_MODELS.map((m) => {
                    const selected = selectedModel === m.id;
                    const configured = providerStatus[m.statusKey];
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedModel(m.id)}
                        disabled={!configured}
                        className={`text-left rounded-lg border px-3 py-2 transition-colors ${
                          selected
                            ? 'border-violet-600 bg-violet-50/70'
                            : 'border-border bg-background hover:bg-muted/50'
                        } ${!configured ? 'opacity-50 cursor-not-allowed' : ''}`}
                      >
                        <div className="text-xs font-semibold text-foreground">{m.label}</div>
                        <div className="text-[11px] text-muted-foreground">{m.sublabel}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="meme-topic" className="text-xs">
                  Topic or Joke Idea (Leave empty for a completely random comedy story!)
                </Label>
                <Input
                  id="meme-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Cooking without a recipe, Monday diet vs burger, umbrella in wind, packing too much..."
                  className="text-sm"
                />
              </div>

              {lastModelNote && (
                <p className="text-xs text-muted-foreground bg-muted/50 rounded-md px-3 py-2 border border-border">
                  {lastModelNote}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <Button
                  onClick={() => void handleGeneratePrompt()}
                  disabled={generating}
                  className="bg-violet-700 hover:bg-violet-800 text-white"
                >
                  {generating ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Writing 1:1 Square Story...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      Generate Comic Prompt
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleGeneratePrompt({ forceRandom: true })}
                  disabled={generating}
                >
                  <Shuffle className="h-4 w-4" />
                  Surprise Story (Random)
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void handleSaveComic()}
                  disabled={saving}
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Saving...' : 'Save Prompt'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Step 2: Copy-Ready 1:1 Square AI Image Prompt + Editable Storyboard */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    2. Copy 1:1 Square Comic Prompt ({panels.length} Panels)
                  </CardTitle>
                  <CardDescription>
                    Paste into your image generator alongside your Triple Circuit character reference images.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onUseForShort && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        const panelDigest = panels
                          .map((p) => {
                            const act = p.visualAction ? ` (${p.visualAction})` : '';
                            const line =
                              p.speaker !== 'NONE' && p.dialogue.trim()
                                ? `${p.speaker}: "${p.dialogue.trim()}"`
                                : 'visual reaction';
                            return `P${p.panelNumber}: ${line}${act}`;
                          })
                          .join(' | ');
                        const topicBrief = [
                          `Adapt this Triple Circuit funny comic ("${title}") into a tight YouTube Short with natural dialogue and a complete punchline ending:`,
                          panelDigest,
                          punchlineSummary ? `Ending payoff: ${punchlineSummary}` : '',
                        ]
                          .filter(Boolean)
                          .join(' ')
                          .slice(0, 1450);
                        const suggestedDurationSec = Math.min(
                          60,
                          Math.max(20, Math.ceil((panels.length * 8) / 10) * 10),
                        );
                        onUseForShort({
                          title,
                          category,
                          topic: topicBrief,
                          suggestedDurationSec,
                        });
                      }}
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      Create Short Script
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() =>
                      void handleCopyText('prompt', liveSquarePrompt, '1:1 Square comic prompt')
                    }
                    className="bg-violet-700 hover:bg-violet-800 text-white"
                  >
                    {copiedId === 'prompt' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    Copy Full Prompt
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-semibold text-foreground">{title}</div>
                  {punchlineSummary && (
                    <div className="text-muted-foreground">
                      <span className="font-medium text-foreground/80">Complete Ending: </span>
                      {punchlineSummary}
                    </div>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 font-medium text-violet-700 shrink-0">
                  <Square className="h-3.5 w-3.5" />
                  1:1 Square (1080×1080)
                </span>
              </div>

              <Textarea
                readOnly
                value={liveSquarePrompt}
                rows={12}
                className="text-xs font-mono leading-relaxed bg-muted/30"
              />

              {/* Toggleable Fine-Tune Panel Story Editor */}
              <div className="border-t border-border pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    Want to tweak dialogue, poses, or panel count ({panels.length} panels)?
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowPanelEditor((v) => !v)}
                    className="h-7 text-xs"
                  >
                    {showPanelEditor ? 'Hide Panel Editor' : 'Customize Panels'}
                  </Button>
                </div>

                {showPanelEditor && (
                  <div className="space-y-4 pt-1">
                    <div className="space-y-1.5">
                      <Label htmlFor="comic-title" className="text-xs">
                        Library Title (Not Drawn on Comic)
                      </Label>
                      <Input
                        id="comic-title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="h-8 text-xs font-medium"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {panels.map((p, idx) => (
                        <button
                          key={p.panelNumber}
                          type="button"
                          onClick={() => setActivePanelIdx(idx)}
                          className={`min-w-[44px] flex-1 rounded-md border py-1.5 text-center text-xs font-semibold transition-colors tabular-nums ${
                            activePanelIdx === idx
                              ? 'border-violet-700 bg-violet-700 text-white'
                              : 'border-border bg-background text-foreground hover:bg-muted'
                          }`}
                        >
                          P{idx + 1}
                        </button>
                      ))}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleAddPanel}
                        disabled={panels.length >= 8}
                        title="Add panel (max 8)"
                        className="h-8 px-2 text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleRemovePanel}
                        disabled={panels.length <= 2}
                        title="Remove active panel (min 2)"
                        className="h-8 px-2 text-xs"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </Button>
                    </div>

                    {currentPanel && (
                      <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                          <span className="text-xs font-semibold text-foreground">
                            {currentPanel.storyBeat}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            Pure White (#FFFFFF)
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1.5">
                            <Label className="text-xs">Speaker</Label>
                            <Select
                              value={currentPanel.speaker}
                              onValueChange={(v) =>
                                updatePanel(activePanelIdx, { speaker: v as MemeSpeaker })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="JK">JK Speaks (Plum Bubble)</SelectItem>
                                <SelectItem value="J">J Speaks (Navy Bubble)</SelectItem>
                                <SelectItem value="BOTH">Both / Group Bubble</SelectItem>
                                <SelectItem value="NONE">Visual Reaction Only</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs">Bubble Style</Label>
                            <Select
                              value={currentPanel.bubbleStyle}
                              onValueChange={(v) =>
                                updatePanel(activePanelIdx, { bubbleStyle: v as MemeBubbleStyle })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="speech">Clean Comic Oval</SelectItem>
                                <SelectItem value="shout">Punchline Starburst</SelectItem>
                                <SelectItem value="whisper">Outlined Whisper</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        {currentPanel.speaker !== 'NONE' && (
                          <div className="space-y-1.5">
                            <Label className="text-xs">Speech Bubble Dialogue</Label>
                            <Input
                              value={currentPanel.dialogue}
                              onChange={(e) =>
                                updatePanel(activePanelIdx, { dialogue: e.target.value })
                              }
                              maxLength={110}
                              className="h-8 text-xs"
                            />
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <Label className="text-xs">
                            Visual Scene Action (Drawn only — never printed as caption)
                          </Label>
                          <Input
                            value={currentPanel.visualAction || ''}
                            onChange={(e) =>
                              updatePanel(activePanelIdx, { visualAction: e.target.value })
                            }
                            placeholder="Describe what J & JK are physically doing in this panel..."
                            maxLength={150}
                            className="h-8 text-xs"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="rounded-md border border-border bg-white p-2.5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold">J (Boy)</span>
                              <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={currentPanel.jPresent}
                                  onChange={(e) =>
                                    updatePanel(activePanelIdx, { jPresent: e.target.checked })
                                  }
                                />
                                Show
                              </label>
                            </div>
                            <Select
                              value={currentPanel.jPose}
                              disabled={!currentPanel.jPresent}
                              onValueChange={(v) =>
                                updatePanel(activePanelIdx, { jPose: v as MemePose })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {POSE_OPTIONS.map((po) => (
                                  <SelectItem key={po.value} value={po.value}>
                                    Pose: {po.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Select
                              value={currentPanel.jExpression}
                              disabled={!currentPanel.jPresent}
                              onValueChange={(v) =>
                                updatePanel(activePanelIdx, { jExpression: v as MemeExpression })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {EXPRESSION_OPTIONS.map((ex) => (
                                  <SelectItem key={ex.value} value={ex.value}>
                                    Face: {ex.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="rounded-md border border-border bg-white p-2.5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold">JK (Girl)</span>
                              <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={currentPanel.jkPresent}
                                  onChange={(e) =>
                                    updatePanel(activePanelIdx, { jkPresent: e.target.checked })
                                  }
                                />
                                Show
                              </label>
                            </div>
                            <Select
                              value={currentPanel.jkPose}
                              disabled={!currentPanel.jkPresent}
                              onValueChange={(v) =>
                                updatePanel(activePanelIdx, { jkPose: v as MemePose })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {POSE_OPTIONS.map((po) => (
                                  <SelectItem key={po.value} value={po.value}>
                                    Pose: {po.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Select
                              value={currentPanel.jkExpression}
                              disabled={!currentPanel.jkPresent}
                              onValueChange={(v) =>
                                updatePanel(activePanelIdx, { jkExpression: v as MemeExpression })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {EXPRESSION_OPTIONS.map((ex) => (
                                  <SelectItem key={ex.value} value={ex.value}>
                                    Face: {ex.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">Panel Prop (or &quot;none&quot;)</Label>
                          <Input
                            value={currentPanel.propType || 'none'}
                            onChange={(e) =>
                              updatePanel(activePanelIdx, { propType: e.target.value as MemePropType })
                            }
                            placeholder="e.g. overflowing shopping cart, burnt frying pan, none"
                            maxLength={60}
                            className="h-8 text-xs"
                          />
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">SFX Marks (Max 4)</Label>
                          <div className="flex flex-wrap gap-1.5">
                            {SFX_QUICK_TAGS.map((mark) => {
                              const active = currentPanel.sfxMarks.includes(mark);
                              return (
                                <button
                                  key={mark}
                                  type="button"
                                  onClick={() => togglePanelSfx(activePanelIdx, mark)}
                                  className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                                    active
                                      ? 'border-violet-700 bg-violet-700 text-white'
                                      : 'border-border bg-white text-foreground hover:bg-muted'
                                  }`}
                                >
                                  {mark}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Saved Prompt Library */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Saved Comic Prompts ({savedComics.length})</CardTitle>
              <CardDescription>
                Prompt history for your {channelHandle} comic series.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {loadingList ? (
                <p className="text-xs text-muted-foreground py-3">Loading saved prompts...</p>
              ) : savedComics.length === 0 ? (
                <p className="text-xs text-muted-foreground py-3">
                  No saved prompts yet. Click Generate Comic Prompt above to save your first one.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {savedComics.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                        activeComicId === item.id
                          ? 'border-violet-600 bg-violet-50/60'
                          : 'border-border bg-background'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => loadComicIntoEditor(item)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="font-semibold text-foreground truncate">{item.title}</div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {item.category} · {item.status}
                        </div>
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleDeleteComic(item.id)}
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-red-600 shrink-0"
                        aria-label={`Delete ${item.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* RIGHT COLUMN: Upload Generated 1:1 Square Image + Share to YouTube */}
        <div className="xl:col-span-6 space-y-5">
          {/* Step 3: Upload User's Generated 1:1 Square Image */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    3. Upload Your Comic Image (1:1 Square)
                  </CardTitle>
                  <CardDescription>
                    Upload the comic image you generated from the prompt. Non-square images can be auto-fitted into 1:1 (1080×1080) white borders so YouTube won&apos;t clip them.
                  </CardDescription>
                </div>
                {uploadedInfo && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" onClick={handleDownloadSquareImage}>
                      <Download className="h-3.5 w-3.5" />
                      Save 1:1
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setUploadedInfo(null);
                        setShareResult(null);
                      }}
                      className="text-muted-foreground"
                    >
                      Clear
                    </Button>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {!uploadedInfo ? (
                <label
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleDrop}
                  className={`mx-auto flex w-full max-w-[480px] aspect-square flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
                    dragActive
                      ? 'border-violet-700 bg-violet-50/70'
                      : 'border-border bg-white hover:border-violet-500 hover:bg-muted/20'
                  }`}
                >
                  <div className="flex h-14 w-14 items-center justify-center rounded-full bg-violet-100 text-violet-700 mb-3">
                    <Upload className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-semibold text-foreground">
                    Upload Generated Comic Image
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                    Drop your PNG, JPG, or WebP here or click to browse. Previewed in YouTube&apos;s exact 1:1 Square post frame.
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-violet-700 px-3.5 py-2 text-xs font-medium text-white">
                    <ImagePlus className="h-3.5 w-3.5" />
                    Choose Comic Image
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void handleImageFile(f);
                    }}
                  />
                </label>
              ) : (
                <div className="space-y-3">
                  <div className="relative mx-auto w-full max-w-[480px] aspect-square rounded-lg border border-border bg-white overflow-hidden">
                    <img
                      src={activePreviewUrl}
                      alt={`${title} uploaded 1:1 comic`}
                      className="w-full h-full object-contain"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">
                      Source: {uploadedInfo.width}×{uploadedInfo.height}px
                      {uploadedInfo.wasAlreadySquare
                        ? ' (1:1 Square)'
                        : autoPadSquare
                          ? ' → Auto-fitted to 1080×1080 Square'
                          : ' (Original framing)'}
                    </span>
                    <div className="flex items-center gap-3">
                      {!uploadedInfo.wasAlreadySquare && (
                        <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                          <input
                            type="checkbox"
                            checked={autoPadSquare}
                            onChange={(e) => setAutoPadSquare(e.target.checked)}
                          />
                          Pad to 1:1 Square (No Crop)
                        </label>
                      )}
                      <label className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted cursor-pointer">
                        <ImagePlus className="h-3.5 w-3.5" />
                        Replace
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleImageFile(f);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Step 4: Caption + Share Button -> Post on YouTube Channel */}
          <Card>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    4. Share to YouTube Channel ({channelHandle})
                  </CardTitle>
                  <CardDescription>
                    Add your post caption &amp; hashtags, then click Share to post on your YouTube channel&apos;s Posts tab.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void handleCopyText('caption', fullCommunityPost, 'Post caption & hashtags')
                  }
                >
                  {copiedId === 'caption' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copy Caption
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs">YouTube Post Caption</Label>
                <Textarea
                  value={communityCaption}
                  onChange={(e) => setCommunityCaption(e.target.value)}
                  rows={2}
                  maxLength={500}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Hashtags</Label>
                <Input
                  value={hashtagsText}
                  onChange={(e) => setHashtagsText(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              {/* Channel Connection Bar + Share Button */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {ytConnected && ytStatus?.channel?.thumbnailUrl && (
                    <img
                      src={ytStatus.channel.thumbnailUrl}
                      alt={ytStatus.channel.title}
                      className="h-8 w-8 rounded-full border border-border object-cover shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">
                      {ytConnected
                        ? `${ytStatus?.channel?.title || 'YouTube'} (${ytStatus?.channel?.handle || channelHandle})`
                        : `YouTube Not Connected (${channelHandle})`}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {ytConnected
                        ? uploadedInfo
                          ? 'Image & caption ready to publish to your Posts tab.'
                          : 'Upload your comic image above to enable sharing.'
                        : 'Connect your YouTube channel to enable direct sharing.'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!ytConnected ? (
                    <Button size="sm" variant="outline" onClick={onConnectYouTube}>
                      Connect YouTube
                    </Button>
                  ) : (
                    <Button
                      onClick={() => void handleShareToYouTube()}
                      disabled={!uploadedInfo || sharingToYouTube}
                      className="bg-violet-700 hover:bg-violet-800 text-white"
                    >
                      {sharingToYouTube ? (
                        <>
                          <RefreshCw className="h-4 w-4 animate-spin" />
                          Sharing to YouTube...
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          Share to YouTube
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {shareResult && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    shareResult.published
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                      : 'border-amber-300 bg-amber-50/70 text-amber-950'
                  }`}
                >
                  {shareResult.published ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">
                        Posted directly to {shareResult.channelHandle} YouTube Posts tab!
                      </span>
                      {shareResult.postUrl && (
                        <a
                          href={shareResult.postUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold underline"
                        >
                          View Post
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <>
                      <p className="leading-relaxed">{shareResult.fallbackReason}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        {shareResult.requiresReconnect && (
                          <Button size="sm" variant="outline" onClick={onConnectYouTube} className="h-7 text-xs bg-white">
                            Reconnect YouTube Permissions
                          </Button>
                        )}
                        <a
                          href={fallbackChannelPostsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90"
                        >
                          Open YouTube Posts Tab
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleDownloadSquareImage}
                          className="h-7 text-xs bg-white"
                        >
                          <Download className="h-3 w-3" />
                          Download 1:1 PNG
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
