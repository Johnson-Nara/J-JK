import {
  analyzeMemeOrComicImage,
  analyzeVideoFrames,
  transcribeAudioFile,
  understandReferenceContent,
} from './analysisEngine.ts';
import {
  extractAudioFromVideo,
  normalizeAudioMime,
  normalizeImageMime,
  probeMediaFile,
  sampleVideoFrames,
} from './mediaProcessor.ts';
import type { CustomReferenceAnalysis } from './types.ts';

export async function runCustomMediaAnalysisPipeline(params: {
  refId: string;
  mode: 'video' | 'image' | 'audio';
  ext: string;
  savedPath: string;
  workDir: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  pastedNotes?: string;
}): Promise<CustomReferenceAnalysis> {
  const { refId, mode, ext, savedPath, workDir, originalFilename, mimeType, sizeBytes } = params;
  const pastedNotes = (params.pastedNotes || '').trim().slice(0, 4000);
  const warnings: string[] = [];

  if (mode === 'image') {
    const imgMime = normalizeImageMime(ext, mimeType);
    const { ocr, visual } = await analyzeMemeOrComicImage(savedPath, imgMime);
    if (!ocr.textFound) {
      warnings.push(
        'No readable text detected in this image — story ideas will be inspired by the visual context.',
      );
    }

    const summary = await understandReferenceContent({
      inputMode: 'image',
      transcriptText: '',
      ocrText: ocr.extractedText,
      visualSummary: visual.visualSummary,
      visualComedy: visual.visualComedy,
      visualActions: visual.actions,
      pastedText: pastedNotes,
    });

    return {
      refId,
      inputMode: 'image',
      createdAt: new Date().toISOString(),
      media: {
        originalFilename,
        mimeType: imgMime,
        sizeBytes,
        ext,
        hasVideo: false,
        hasAudio: false,
      },
      audioExtraction: {
        attempted: false,
        succeeded: false,
        hasAudioStream: false,
        message: 'Image upload — no audio track.',
      },
      transcription: {
        attempted: false,
        succeeded: false,
        speechDetected: false,
        detectedLanguage: ocr.detectedLanguage,
        fullText: '',
        segments: [],
        notes: 'Image upload — speech transcription not required.',
      },
      ocr,
      visualAnalysis: visual,
      summary,
      warnings,
    };
  }

  if (mode === 'audio') {
    const media = await probeMediaFile(savedPath, originalFilename, mimeType, sizeBytes, ext);
    const audioMime = normalizeAudioMime(ext, mimeType);
    const transcription = await transcribeAudioFile(savedPath, audioMime);
    if (!transcription.speechDetected) {
      warnings.push(transcription.notes);
    }

    const summary = await understandReferenceContent({
      inputMode: 'audio',
      transcriptText: transcription.fullText,
      ocrText: '',
      visualSummary: '',
      visualComedy: '',
      visualActions: [],
      pastedText: pastedNotes,
      errorHints: !transcription.succeeded ? [transcription.notes] : [],
    });

    return {
      refId,
      inputMode: 'audio',
      createdAt: new Date().toISOString(),
      media,
      audioExtraction: {
        attempted: false,
        succeeded: true,
        hasAudioStream: true,
        mimeType: audioMime,
        sizeBytes,
        message: 'Audio file uploaded directly.',
      },
      transcription,
      ocr: {
        attempted: false,
        succeeded: false,
        textFound: false,
        detectedLanguage: 'None',
        extractedText: '',
        notes: 'Audio upload — OCR not required.',
      },
      visualAnalysis: {
        attempted: false,
        succeeded: false,
        framesAnalyzed: 0,
        visualSummary: '',
        charactersVisible: [],
        expressions: [],
        actions: [],
        sceneChanges: [],
        visualComedy: '',
        notes: 'Audio upload — no video frames.',
      },
      summary,
      warnings,
    };
  }

  // Video mode
  const media = await probeMediaFile(savedPath, originalFilename, mimeType, sizeBytes, ext);
  if (!media.hasVideo) {
    throw new Error('The uploaded file does not contain a readable video stream.');
  }

  const audioExtraction = await extractAudioFromVideo(savedPath, workDir, media.hasAudio);
  if (!audioExtraction.hasAudioStream) {
    warnings.push('No audio track detected in this video. Analyzed visual frames only.');
  } else if (!audioExtraction.succeeded) {
    warnings.push(audioExtraction.message);
  }

  let transcription = {
    attempted: false,
    succeeded: false,
    speechDetected: false,
    detectedLanguage: audioExtraction.hasAudioStream ? 'Unknown' : 'No audio',
    fullText: '',
    segments: [] as Array<{ speaker: string; timestamp: string; text: string }>,
    notes: audioExtraction.hasAudioStream
      ? 'Skipped transcription because audio extraction did not succeed.'
      : 'No audio stream present in the uploaded video.',
  };

  if (audioExtraction.succeeded && audioExtraction.extractedPath) {
    transcription = await transcribeAudioFile(
      audioExtraction.extractedPath,
      audioExtraction.mimeType || 'audio/mp3',
    );
    if (!transcription.speechDetected) {
      warnings.push(transcription.notes);
    }
  }

  const frames = await sampleVideoFrames(savedPath, workDir, media.durationSec);
  const visualAnalysis = await analyzeVideoFrames(frames, transcription.fullText);
  if (!visualAnalysis.succeeded) {
    warnings.push(visualAnalysis.notes);
  }

  const videoErrorHints: string[] = [];
  if (transcription.attempted && !transcription.succeeded) videoErrorHints.push(transcription.notes);
  if (!visualAnalysis.succeeded) videoErrorHints.push(visualAnalysis.notes);
  if (audioExtraction.hasAudioStream && !audioExtraction.succeeded) videoErrorHints.push(audioExtraction.message);

  const summary = await understandReferenceContent({
    inputMode: 'video',
    transcriptText: transcription.fullText,
    ocrText: '',
    visualSummary: visualAnalysis.visualSummary,
    visualComedy: visualAnalysis.visualComedy,
    visualActions: visualAnalysis.actions,
    pastedText: pastedNotes,
    errorHints: videoErrorHints,
  });

  return {
    refId,
    inputMode: 'video',
    createdAt: new Date().toISOString(),
    media,
    audioExtraction: {
      attempted: audioExtraction.attempted,
      succeeded: audioExtraction.succeeded,
      hasAudioStream: audioExtraction.hasAudioStream,
      mimeType: audioExtraction.mimeType,
      sizeBytes: audioExtraction.sizeBytes,
      message: audioExtraction.message,
    },
    transcription,
    ocr: {
      attempted: false,
      succeeded: false,
      textFound: false,
      detectedLanguage: 'None',
      extractedText: '',
      notes: 'Video upload — speech & visual frames analyzed.',
    },
    visualAnalysis,
    summary,
    warnings,
  };
}
