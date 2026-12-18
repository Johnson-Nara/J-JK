import type { ServerCharacterProfile } from '../characters.ts';
import type {
  ComedyConcept,
  ComedyStory,
  ComedyStoryFormat,
  StoryDoctorReview,
} from '../comedyEngine.ts';
import type { ContinuityReport } from '../continuity.ts';

export type CustomInputMode = 'video' | 'image' | 'audio' | 'text';
export type CustomStoryLanguage = 'Tamil' | 'English' | 'Tamil-English';

export interface MediaMetadata {
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  ext: string;
  durationSec?: number;
  width?: number;
  height?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
}

export interface AudioExtractionResult {
  attempted: boolean;
  succeeded: boolean;
  hasAudioStream: boolean;
  extractedPath?: string;
  mimeType?: string;
  sizeBytes?: number;
  message: string;
}

export interface TranscriptionSegment {
  speaker: string;
  timestamp: string;
  text: string;
}

export interface TranscriptionResult {
  attempted: boolean;
  succeeded: boolean;
  speechDetected: boolean;
  detectedLanguage: string;
  fullText: string;
  segments: TranscriptionSegment[];
  hasBackgroundMusic?: boolean;
  speakerCountEstimate?: number;
  notes: string;
}

export interface ImageOCRResult {
  attempted: boolean;
  succeeded: boolean;
  textFound: boolean;
  detectedLanguage: string;
  extractedText: string;
  notes: string;
}

export interface VisualAnalysisResult {
  attempted: boolean;
  succeeded: boolean;
  framesAnalyzed: number;
  visualSummary: string;
  charactersVisible: string[];
  expressions: string[];
  actions: string[];
  sceneChanges: string[];
  visualComedy: string;
  notes: string;
}

export interface ReferenceSummary {
  whatIsHappening: string;
  whoIsInvolved: string[];
  characterWants: string[];
  mainConflict: string;
  whyItIsFunny: string;
  comedyDevelopment: string;
  unexpectedElement: string;
  endingPunchline: string;
  coreComedyConcept: string;
  comedyTechnique: string;
  dialogueSummary: string;
  visualActions: string[];
  importantElements: string[];
  originalityNote: string;
}

export interface CustomReferenceAnalysis {
  refId: string;
  inputMode: CustomInputMode;
  createdAt: string;
  media: MediaMetadata | null;
  audioExtraction: AudioExtractionResult;
  transcription: TranscriptionResult;
  ocr: ImageOCRResult;
  visualAnalysis: VisualAnalysisResult;
  summary: ReferenceSummary;
  warnings: string[];
}

export interface CustomStoryConcept extends ComedyConcept {
  description: string;
  characterMotivations: string;
  endingIdea: string;
}

export type CustomDialogueMode = 'inspired' | 'use_reference' | 'exact_dialogue';

export interface GenerateCustomIdeasInput {
  referenceSummary: ReferenceSummary;
  language: CustomStoryLanguage;
  format: ComedyStoryFormat;
  durationSec: number;
  comedyStyle: string;
  dialogueMode?: CustomDialogueMode;
  referenceDialogue?: string;
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: 'gemini' | 'openai' | 'anthropic';
}

export interface DevelopCustomStoryInput {
  concept: CustomStoryConcept;
  referenceSummary: ReferenceSummary;
  language: CustomStoryLanguage;
  format: ComedyStoryFormat;
  durationSec: number;
  comedyStyle: string;
  dialogueMode?: CustomDialogueMode;
  referenceDialogue?: string;
  characterProfiles?: Partial<ServerCharacterProfile>[];
  provider?: 'gemini' | 'openai' | 'anthropic';
}

export type {
  ComedyStory,
  ComedyStoryFormat,
  ContinuityReport,
  StoryDoctorReview,
};
