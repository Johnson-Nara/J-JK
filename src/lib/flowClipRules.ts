import { MANDATORY_PROMPT_HEADER, MAX_FLOW_CLIP_SECONDS } from '@/types/studio';

/**
 * Finds explicit clip/generation duration requests inside a prompt that exceed
 * Google Flow's hard 10-second maximum per generated clip.
 */
export function findOverLimitPromptDurations(promptText: string): string[] {
  const text = String(promptText || '');
  if (!text.trim()) return [];
  const matches: string[] = [];

  const pushUnique = (snippet: string) => {
    const clean = snippet.trim();
    if (clean && !matches.includes(clean)) matches.push(clean);
  };

  for (const m of text.matchAll(
    /\b\d+(?:\.\d+)?\s*(?:-|\s)?(?:minutes?|mins?)\s+(?:clip|video|shot|scene|generation|animation|take|segment)\b/gi,
  )) {
    pushUnique(m[0]);
  }

  for (const m of text.matchAll(
    /\b(?:clip\s+duration|video\s+duration|shot\s+duration|scene\s+duration|generation\s+duration|duration|length|runtime)\s*(?::|=|of|is)?\s*(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:seconds?|secs?|s)\b/gi,
  )) {
    if (Number(m[1]) > MAX_FLOW_CLIP_SECONDS) pushUnique(m[0]);
  }

  for (const m of text.matchAll(
    /\b(\d+(?:\.\d+)?)\s*(?:-|\s)?(?:seconds?|secs?|s)\s+(?:clip|video|shot|scene|generation|animation|take|segment|loop|long|duration|runtime)\b/gi,
  )) {
    if (Number(m[1]) > MAX_FLOW_CLIP_SECONDS) pushUnique(m[0]);
  }

  for (const m of text.matchAll(/\b(\d+(?:\.\d+)?)\s*-\s*(?:second|sec)\b/gi)) {
    if (Number(m[1]) > MAX_FLOW_CLIP_SECONDS) pushUnique(m[0]);
  }

  for (const m of text.matchAll(
    /\b(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/gi,
  )) {
    if (Number(m[1]) > MAX_FLOW_CLIP_SECONDS || Number(m[2]) > MAX_FLOW_CLIP_SECONDS) {
      pushUnique(m[0]);
    }
  }

  for (const m of text.matchAll(
    /\b(?:max(?:imum)?|up to|approximately|approx\.?|generate(?:\s+for)?|lasting|lasts|runs?(?:\s+for)?|total(?:\s+of)?|span(?:ning)?|over)\s+(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)\b/gi,
  )) {
    if (Number(m[1]) > MAX_FLOW_CLIP_SECONDS) pushUnique(m[0]);
  }

  return matches;
}

/**
 * Rewrites any explicit >10s generation duration instruction inside a prompt
 * to match the scene clip's valid <=10s Google Flow duration.
 */
export function sanitizeClientFlowPrompt(rawPrompt: string, clipDurationSec: number): string {
  const safeSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(clipDurationSec || 8)));
  let text = String(rawPrompt || '').trim();
  if (!text) {
    return `${MANDATORY_PROMPT_HEADER}\nClip duration: ${safeSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per generated clip).`;
  }

  text = text.replace(
    /\b\d+(?:\.\d+)?\s*(?:-|\s)?(?:minutes?|mins?)\s+(clip|video|shot|scene|generation|animation|take|segment)\b/gi,
    `${safeSec}-second $1`,
  );

  text = text.replace(
    /\b(clip\s+duration|video\s+duration|shot\s+duration|scene\s+duration|generation\s+duration|duration|length|runtime)(\s*(?::|=|of|is)?\s*)(\d+(?:\.\d+)?)(\s*(?:-|\s)?)(seconds?|secs?|s)\b/gi,
    (match, label: string, sep: string, numStr: string, gap: string, unit: string) => {
      if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
      const outUnit = /^s$/i.test(unit) ? 's' : safeSec === 1 ? 'second' : 'seconds';
      return `${label}${sep}${safeSec}${/^s$/i.test(unit) ? '' : gap || ' '}${outUnit}`;
    },
  );

  text = text.replace(
    /\b(\d+(?:\.\d+)?)\s*(?:-|\s)?(seconds?|secs?|s)\s+(clip|video|shot|scene|generation|animation|take|segment|loop|long|duration|runtime)\b/gi,
    (match, numStr: string, _unit: string, noun: string) => {
      if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
      return `${safeSec}-second ${noun}`;
    },
  );

  text = text.replace(/\b(\d+(?:\.\d+)?)\s*-\s*(second|sec)\b/gi, (match, numStr: string, unit: string) => {
    if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
    return `${safeSec}-${unit.toLowerCase()}`;
  });

  text = text.replace(
    /\b(\d+(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d+(?:\.\d+)?)\s*(seconds?|secs?|s)\b/gi,
    (match, startStr: string, endStr: string, unit: string) => {
      if (Number(startStr) <= MAX_FLOW_CLIP_SECONDS && Number(endStr) <= MAX_FLOW_CLIP_SECONDS) {
        return match;
      }
      const outUnit = /^s$/i.test(unit) ? 's' : 'seconds';
      return `${safeSec}${outUnit === 's' ? '' : ' '}${outUnit}`;
    },
  );

  text = text.replace(
    /\b(max(?:imum)?|up to|approximately|approx\.?|generate(?:\s+for)?|lasting|lasts|runs?(?:\s+for)?|total(?:\s+of)?|span(?:ning)?|over)\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s)\b/gi,
    (match, prefix: string, numStr: string, unit: string) => {
      if (Number(numStr) <= MAX_FLOW_CLIP_SECONDS) return match;
      const outUnit = /^s$/i.test(unit) ? 's' : safeSec === 1 ? 'second' : 'seconds';
      return `${prefix} ${safeSec}${outUnit === 's' ? '' : ' '}${outUnit}`;
    },
  );

  const durationLine = `Clip duration: ${safeSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per generated clip).`;
  if (/clip duration:\s*\d+\s*seconds?\s*\(google flow max 10s per generated clip\)\.?/i.test(text)) {
    text = text.replace(
      /clip duration:\s*\d+\s*seconds?\s*\(google flow max 10s per generated clip\)\.?/i,
      durationLine,
    );
  } else if (text.toLowerCase().includes('refer the uploaded image')) {
    const lines = text.split('\n');
    lines.splice(Math.min(4, lines.length), 0, durationLine);
    text = lines.join('\n');
  } else {
    text = `${MANDATORY_PROMPT_HEADER}\n${durationLine}\n\n${text}`;
  }

  return text;
}
