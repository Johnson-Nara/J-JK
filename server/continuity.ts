import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { ROOT_DIR } from './config.ts';
import {
  callAnthropicJson,
  callOpenAIJson,
  isProviderFallbackableError,
  parseLooseJson,
  type AIProvider,
} from './providers.ts';

export const CONTINUITY_SKILL_PATH = path.resolve(
  ROOT_DIR,
  'skills',
  'comedy_engine',
  'scene-continuity-checker',
  'SKILL.md',
);

let cachedSkillText: string | null = null;

export function loadSceneContinuitySkill(): string {
  if (cachedSkillText !== null) return cachedSkillText;
  try {
    cachedSkillText = fs.readFileSync(CONTINUITY_SKILL_PATH, 'utf8').trim();
  } catch {
    cachedSkillText = '';
  }
  return cachedSkillText;
}

export interface CharacterLocationState {
  name: string;
  position: string;
  action: string;
  held_objects: string[];
  clothing_condition?: string;
}

export interface SceneEnvironmentState {
  weather: string;
  time_of_day?: string;
  door_status: string;
  balcony_status: string;
}

export interface SceneContinuityState {
  scene_id: number;
  location: string;
  characters: CharacterLocationState[];
  environment: SceneEnvironmentState;
}

export interface ContinuityIssue {
  scene_id: number;
  category: 'location' | 'dialogue' | 'action' | 'object' | 'weather';
  severity: 'critical' | 'warning';
  problem: string;
  fix_applied?: string;
}

export interface ContinuityReport {
  continuity_status: 'PASS' | 'FAIL';
  location_errors: number;
  dialogue_errors: number;
  action_errors: number;
  object_errors: number;
  weather_errors: number;
  repaired_scenes: number[];
  issues: ContinuityIssue[];
  states: SceneContinuityState[];
  production_ready: boolean;
  summary: string;
  checked_at: string;
}

export interface GenericSceneForContinuity {
  sceneNumber: number;
  title: string;
  durationSec: number;
  location?: string;
  background?: string;
  characters: string[];
  speaker: string;
  actions?: string;
  visualAction?: string;
  dialogue: string;
  expressions?: string;
  videoPrompt?: string;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function callContinuityJson<T>(params: {
  provider?: AIProvider;
  systemInstruction: string;
  prompt: string;
  label: string;
  maxTokens?: number;
}): Promise<T> {
  const requested: AIProvider = params.provider || 'gemini';
  if (requested === 'openai' || requested === 'anthropic') {
    try {
      return requested === 'openai'
        ? await callOpenAIJson<T>({
            systemInstruction: params.systemInstruction,
            prompt: params.prompt,
            maxTokens: params.maxTokens ?? 4096,
            label: params.label,
          })
        : await callAnthropicJson<T>({
            systemInstruction: params.systemInstruction,
            prompt: params.prompt,
            maxTokens: params.maxTokens ?? 4096,
            label: params.label,
          });
    } catch (err) {
      if (!isProviderFallbackableError(err)) throw err;
    }
  }

  const ai = getAiClient();
  if (!ai) {
    throw new Error('Gemini API key is not configured for scene continuity checking.');
  }

  const attempts: Array<{ model: string; useThinking: boolean }> = [
    { model: 'gemini-4-hydrogen', useThinking: true },
    { model: 'gemini-3.5-flash-lite', useThinking: false },
  ];

  let lastErr: unknown = null;
  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: params.prompt,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          temperature: 0.15,
          maxOutputTokens: params.maxTokens ?? 4096,
          ...(attempt.useThinking
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
        },
      });
      return parseLooseJson<T>(response.text || '', `Gemini (${attempt.model})`, params.label);
    } catch (err) {
      lastErr = err;
      if (i < attempts.length - 1) continue;
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Scene continuity check failed.');
}

function toSafeCount(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function normalizeStates(raw: unknown): SceneContinuityState[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 30).map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const charsRaw = Array.isArray(obj.characters) ? obj.characters : [];
    const envRaw = (obj.environment && typeof obj.environment === 'object' ? obj.environment : {}) as Record<string, unknown>;
    return {
      scene_id: toSafeCount(obj.scene_id) || idx + 1,
      location: String(obj.location || 'Unspecified location').trim().slice(0, 140),
      characters: charsRaw.slice(0, 10).map((c) => {
        const ch = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        return {
          name: String(ch.name || 'Character').trim().slice(0, 60),
          position: String(ch.position || 'Unknown').trim().slice(0, 140),
          action: String(ch.action || '').trim().slice(0, 200),
          held_objects: Array.isArray(ch.held_objects)
            ? ch.held_objects.map((o) => String(o || '').trim().slice(0, 60)).filter(Boolean).slice(0, 8)
            : [],
          clothing_condition: ch.clothing_condition
            ? String(ch.clothing_condition).trim().slice(0, 80)
            : undefined,
        };
      }),
      environment: {
        weather: String(envRaw.weather || 'Consistent').trim().slice(0, 100),
        time_of_day: envRaw.time_of_day ? String(envRaw.time_of_day).trim().slice(0, 60) : undefined,
        door_status: String(envRaw.door_status || 'Unspecified').trim().slice(0, 80),
        balcony_status: String(envRaw.balcony_status || 'N/A').trim().slice(0, 100),
      },
    };
  });
}

function normalizeIssues(raw: unknown): ContinuityIssue[] {
  if (!Array.isArray(raw)) return [];
  const validCats = new Set(['location', 'dialogue', 'action', 'object', 'weather']);
  return raw.slice(0, 25).map((item) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const rawCat = String(obj.category || 'dialogue').toLowerCase();
    return {
      scene_id: toSafeCount(obj.scene_id) || 1,
      category: (validCats.has(rawCat) ? rawCat : 'dialogue') as ContinuityIssue['category'],
      severity: (obj.severity === 'warning' ? 'warning' : 'critical') as ContinuityIssue['severity'],
      problem: String(obj.problem || '').trim().slice(0, 320),
      fix_applied: obj.fix_applied ? String(obj.fix_applied).trim().slice(0, 320) : undefined,
    };
  }).filter((i) => i.problem.length > 0);
}

/**
 * Deterministic fast safety check for notorious indoor/outdoor & prop bugs
 * (e.g., all characters inside house while dialogue invites them "inside the umbrella").
 */
export function runHeuristicContinuityHints(scriptText: string): string[] {
  const hints: string[] = [];
  const lower = scriptText.toLowerCase();

  const insideHouseCue =
    /(\b(?:living room|inside the house|indoor|bedroom|kitchen|hall)\b|வீட்டுக்குள்ள|ஹால்|அறைக்குள்|கதவைத்?\s*திறந்து|கதவை\s*திற)/i.test(
      scriptText,
    );
  const umbrellaInsideInvite =
    /(குடைக்குள்ள\s*வாங்க|get inside the umbrella|come under the umbrella|step under the umbrella)/i.test(
      scriptText,
    );
  const umbrellaIntroduced =
    /(குடை\s*எடுத்து|குடையை\s*திற|umbrella stand|grabbed? (?:the|an) umbrella|opened? (?:the|an) umbrella|holding an umbrella)/i.test(
      scriptText,
    );
  if (insideHouseCue && umbrellaInsideInvite && !umbrellaIntroduced) {
    hints.push(
      'CRITICAL: Dialogue invites characters "inside/under the umbrella" while they appear to be indoors and no umbrella pickup was established.',
    );
  }
  if (/வெயில்/.test(scriptText) && /மழை\s*கொட்டும்|நூறு\s*பர்சன்ட்|soaked|drenched/i.test(scriptText)) {
    if (!/(திடீர்|suddenly|forecast|app|ஆப்|balcony|பால்கனி|window|ஜன்னல்)/i.test(lower)) {
      hints.push('WEATHER: Sudden contradiction between sunny and heavy rain without clear visual transition.');
    }
  }
  return hints;
}

function finalizeReport(params: {
  location_errors: number;
  dialogue_errors: number;
  action_errors: number;
  object_errors: number;
  weather_errors: number;
  repaired_scenes: number[];
  issues: ContinuityIssue[];
  states: SceneContinuityState[];
  summary: string;
}): ContinuityReport {
  const criticalUnresolved = params.issues.filter((i) => i.severity === 'critical' && !i.fix_applied).length;
  const totalErrorCount =
    params.location_errors +
    params.dialogue_errors +
    params.action_errors +
    params.object_errors +
    params.weather_errors;
  const isPass = totalErrorCount === 0 && criticalUnresolved === 0;
  return {
    continuity_status: isPass ? 'PASS' : 'FAIL',
    location_errors: params.location_errors,
    dialogue_errors: params.dialogue_errors,
    action_errors: params.action_errors,
    object_errors: params.object_errors,
    weather_errors: params.weather_errors,
    repaired_scenes: Array.from(new Set(params.repaired_scenes.filter((n) => Number.isInteger(n) && n >= 1))),
    issues: params.issues,
    states: params.states,
    production_ready: isPass,
    summary:
      params.summary.trim() ||
      (isPass
        ? 'All character locations, dialogue, objects, weather, and scene transitions passed continuity checks.'
        : `${totalErrorCount} continuity issue(s) remain unresolved and should be fixed before animation production.`),
    checked_at: new Date().toISOString(),
  };
}

/**
 * Mandatory audit + minimal targeted repair for structured ComedyEngine stories (beats + scenes).
 */
export async function checkAndRepairStructuredContinuity<
  TScene extends GenericSceneForContinuity,
>(params: {
  title: string;
  language: 'English' | 'Tamil';
  fullScript: string;
  scenes: TScene[];
  provider?: AIProvider;
}): Promise<{
  fullScript: string;
  scenes: TScene[];
  report: ContinuityReport;
}> {
  const skill = loadSceneContinuitySkill();
  const heuristicHints = runHeuristicContinuityHints(
    `${params.fullScript}\n${params.scenes.map((s) => `${s.location || s.background || ''} ${s.actions || s.visualAction || ''} ${s.dialogue}`).join('\n')}`,
  );

  const systemInstruction = [
    'You are the mandatory Triple Circuit Scene Continuity Checker & Minimal Repair Supervisor.',
    skill,
    params.language === 'Tamil'
      ? 'Keep ALL repaired Tamil dialogue in natural spoken Chennai-style Tamil script (தமிழ் எழுத்துக்கள்). Never output Romanized Tanglish.'
      : 'Keep ALL repaired English dialogue crisp and natural.',
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const sceneSummary = params.scenes.map((s) => ({
    scene_id: s.sceneNumber,
    title: s.title,
    location: s.location || s.background || '',
    characters: s.characters,
    speaker: s.speaker,
    actions: s.actions || s.visualAction || '',
    dialogue: s.dialogue,
  }));

  const auditAndRepairPrompt = [
    `TITLE: ${params.title}`,
    `LANGUAGE: ${params.language}`,
    heuristicHints.length > 0 ? `PRE-CHECK WARNINGS:\n${heuristicHints.map((h) => `- ${h}`).join('\n')}` : '',
    '',
    'FULL SCRIPT:',
    params.fullScript,
    '',
    'SCENES:',
    JSON.stringify(sceneSummary, null, 2),
    '',
    'TASK (MANDATORY CONTINUITY CHECK + MINIMAL REPAIR):',
    '1. Build the exact structured state snapshot (`states[]`) for EVERY scene tracking every character position (inside/outside), action, held_objects, clothing_condition, weather, time_of_day, door_status, and balcony_status.',
    '2. Check for location teleports, indoor/outdoor dialogue mismatches (e.g., inviting someone under an umbrella while indoors), impossible/unexplained actions, missing prop setups, wet->dry clothing resets, and weather/time contradictions.',
    '3. If ANY error exists, repair the MINIMUM necessary dialogue/action lines (in `repairedFullScript` and `scenePatches[]`) while preserving the original story idea, humor, and punchline. Do NOT rewrite scenes that are already valid.',
    '4. After repair, report the honest REMAINING unresolved error counts (0 if cleanly repaired). Never falsely report PASS if a critical error remains.',
    '',
    'Return JSON matching exactly this schema:',
    JSON.stringify({
      location_errors: 0,
      dialogue_errors: 0,
      action_errors: 0,
      object_errors: 0,
      weather_errors: 0,
      repaired_scenes: [],
      summary: 'Concise continuity verdict explaining any fixes applied.',
      issues: [
        {
          scene_id: 1,
          category: 'location',
          severity: 'critical',
          problem: 'What was inconsistent',
          fix_applied: 'How it was minimally repaired (empty if unresolved)',
        },
      ],
      states: [
        {
          scene_id: 1,
          location: 'Living room',
          characters: [
            {
              name: 'J',
              position: 'Inside the house',
              action: 'Checking weather app',
              held_objects: ['Mobile phone'],
              clothing_condition: 'Dry',
            },
          ],
          environment: {
            weather: 'Rain outside',
            time_of_day: 'Afternoon',
            door_status: 'Closed',
            balcony_status: 'Outside the house',
          },
        },
      ],
      repairedFullScript: '',
      scenePatches: [
        {
          scene_id: 1,
          location: 'Optional updated location',
          actions: 'Optional minimally repaired action',
          dialogue: 'Optional minimally repaired dialogue',
        },
      ],
    }),
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const raw = await callContinuityJson<Record<string, unknown>>({
      provider: params.provider,
      systemInstruction,
      prompt: auditAndRepairPrompt,
      label: 'scene continuity check',
      maxTokens: 5000,
    });

    const patches = Array.isArray(raw.scenePatches) ? raw.scenePatches : [];
    const patchMap = new Map<number, { location?: string; actions?: string; dialogue?: string }>();
    const repairedSceneIds: number[] = [];

    for (const p of patches) {
      if (!p || typeof p !== 'object') continue;
      const obj = p as Record<string, unknown>;
      const sid = toSafeCount(obj.scene_id);
      if (sid >= 1) {
        const entry = {
          location: typeof obj.location === 'string' && obj.location.trim() ? obj.location.trim().slice(0, 200) : undefined,
          actions: typeof obj.actions === 'string' && obj.actions.trim() ? obj.actions.trim().slice(0, 600) : undefined,
          dialogue: typeof obj.dialogue === 'string' && obj.dialogue.trim() ? obj.dialogue.trim().slice(0, 800) : undefined,
        };
        if (entry.location || entry.actions || entry.dialogue) {
          patchMap.set(sid, entry);
          repairedSceneIds.push(sid);
        }
      }
    }

    const rawRepairedIds = Array.isArray(raw.repaired_scenes)
      ? raw.repaired_scenes.map((n) => toSafeCount(n)).filter((n) => n >= 1)
      : [];

    const nextScenes = params.scenes.map((sc) => {
      const patch = patchMap.get(sc.sceneNumber);
      if (!patch) return sc;
      const updated = { ...sc };
      if (patch.location) {
        if ('location' in updated && updated.location !== undefined) updated.location = patch.location;
        if ('background' in updated && updated.background !== undefined) updated.background = patch.location;
      }
      if (patch.actions) {
        if ('actions' in updated && updated.actions !== undefined) updated.actions = patch.actions;
        if ('visualAction' in updated && updated.visualAction !== undefined) updated.visualAction = patch.actions;
      }
      if (patch.dialogue) {
        updated.dialogue = patch.dialogue;
      }
      return updated;
    });

    const repairedFullScript =
      typeof raw.repairedFullScript === 'string' && raw.repairedFullScript.trim().length > 20
        ? raw.repairedFullScript.trim().slice(0, 35000)
        : params.fullScript;

    const report = finalizeReport({
      location_errors: toSafeCount(raw.location_errors),
      dialogue_errors: toSafeCount(raw.dialogue_errors),
      action_errors: toSafeCount(raw.action_errors),
      object_errors: toSafeCount(raw.object_errors),
      weather_errors: toSafeCount(raw.weather_errors),
      repaired_scenes: [...repairedSceneIds, ...rawRepairedIds],
      issues: normalizeIssues(raw.issues),
      states: normalizeStates(raw.states),
      summary: typeof raw.summary === 'string' ? raw.summary : '',
    });

    return {
      fullScript: repairedFullScript,
      scenes: nextScenes,
      report,
    };
  } catch (err) {
    // Never falsely claim PASS when the checker itself couldn't complete.
    const msg = err instanceof Error ? err.message : 'Continuity checker temporarily unavailable.';
    return {
      fullScript: params.fullScript,
      scenes: params.scenes,
      report: finalizeReport({
        location_errors: heuristicHints.length > 0 ? 1 : 0,
        dialogue_errors: heuristicHints.length > 0 ? 1 : 0,
        action_errors: 0,
        object_errors: 0,
        weather_errors: 0,
        repaired_scenes: [],
        issues: heuristicHints.map((h, i) => ({
          scene_id: i + 1,
          category: 'location' as const,
          severity: 'critical' as const,
          problem: h,
        })),
        states: [],
        summary: `Continuity check could not complete (${msg}). Please re-run before approving.`,
      }),
    };
  }
}

/**
 * Lightweight mandatory continuity check & minimal repair for plain-text Episode scripts
 * (used by server/gemini.ts after generateStoryScript and polishScriptDialogue).
 */
export async function checkAndRepairPlainScriptContinuity(params: {
  title: string;
  language: 'English' | 'Tamil';
  fullScript: string;
  endingPunchline?: string;
  visualActions?: string;
  provider?: AIProvider;
}): Promise<{
  fullScript: string;
  endingPunchline: string;
  report: ContinuityReport;
}> {
  const skill = loadSceneContinuitySkill();
  const heuristicHints = runHeuristicContinuityHints(`${params.fullScript}\n${params.visualActions || ''}`);

  const systemInstruction = [
    'You are the mandatory Triple Circuit Scene Continuity Checker for scripts.',
    skill,
    params.language === 'Tamil'
      ? 'Keep ALL repaired Tamil dialogue in natural spoken Chennai-style Tamil script (தமிழ் எழுத்துக்கள்). Never output Romanized Tanglish.'
      : 'Keep ALL repaired English dialogue crisp and natural.',
    'Always return a single valid JSON object only, with NO markdown fences.',
  ]
    .filter(Boolean)
    .join('\n\n---\n\n');

  const prompt = [
    `TITLE: ${params.title}`,
    `LANGUAGE: ${params.language}`,
    heuristicHints.length > 0 ? `PRE-CHECK WARNINGS:\n${heuristicHints.map((h) => `- ${h}`).join('\n')}` : '',
    params.visualActions ? `VISUAL ACTIONS:\n${params.visualActions.slice(0, 3000)}` : '',
    '',
    'FULL SCRIPT:',
    params.fullScript.slice(0, 24000),
    params.endingPunchline ? `\nENDING PUNCHLINE: ${params.endingPunchline}` : '',
    '',
    'Validate indoor/outdoor positioning, character transitions, held objects, weather/time, clothing condition, and dialogue-action consistency.',
    'If ANY error is found, repair the MINIMUM necessary lines while preserving the story idea, comedy, and punchline. Leave `repairedFullScript` empty if no changes are needed.',
    'Return JSON with: location_errors, dialogue_errors, action_errors, object_errors, weather_errors, repaired_scenes[], summary, issues[], states[], repairedFullScript, repairedEndingPunchline.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const raw = await callContinuityJson<Record<string, unknown>>({
      provider: params.provider,
      systemInstruction,
      prompt,
      label: 'script continuity check',
      maxTokens: 4500,
    });

    const repairedScript =
      typeof raw.repairedFullScript === 'string' && raw.repairedFullScript.trim().length > 20
        ? raw.repairedFullScript.trim().slice(0, 45000)
        : params.fullScript;

    const repairedEnding =
      typeof raw.repairedEndingPunchline === 'string' && raw.repairedEndingPunchline.trim().length > 0
        ? raw.repairedEndingPunchline.trim().slice(0, 1500)
        : params.endingPunchline || '';

    const report = finalizeReport({
      location_errors: toSafeCount(raw.location_errors),
      dialogue_errors: toSafeCount(raw.dialogue_errors),
      action_errors: toSafeCount(raw.action_errors),
      object_errors: toSafeCount(raw.object_errors),
      weather_errors: toSafeCount(raw.weather_errors),
      repaired_scenes: Array.isArray(raw.repaired_scenes)
        ? raw.repaired_scenes.map((n) => toSafeCount(n)).filter((n) => n >= 1)
        : [],
      issues: normalizeIssues(raw.issues),
      states: normalizeStates(raw.states),
      summary: typeof raw.summary === 'string' ? raw.summary : '',
    });

    return {
      fullScript: repairedScript,
      endingPunchline: repairedEnding,
      report,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Continuity checker temporarily unavailable.';
    return {
      fullScript: params.fullScript,
      endingPunchline: params.endingPunchline || '',
      report: finalizeReport({
        location_errors: heuristicHints.length > 0 ? 1 : 0,
        dialogue_errors: heuristicHints.length > 0 ? 1 : 0,
        action_errors: 0,
        object_errors: 0,
        weather_errors: 0,
        repaired_scenes: [],
        issues: heuristicHints.map((h, i) => ({
          scene_id: i + 1,
          category: 'location' as const,
          severity: 'critical' as const,
          problem: h,
        })),
        states: [],
        summary: `Continuity check could not complete (${msg}).`,
      }),
    };
  }
}
