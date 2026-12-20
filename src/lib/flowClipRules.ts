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
  const safeSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(2, Math.round(clipDurationSec || MAX_FLOW_CLIP_SECONDS)));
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

  const durationLine = `Clip duration: ${safeSec} seconds (Google Flow max ${MAX_FLOW_CLIP_SECONDS}s per clip).`;
  if (/clip duration:\s*\d+\s*seconds?\s*\(google flow max \d+s per (?:generated )?clip\)\.?/i.test(text)) {
    text = text.replace(
      /clip duration:\s*\d+\s*seconds?\s*\(google flow max \d+s per (?:generated )?clip\)\.?/i,
      durationLine,
    );
  } else if (text.toLowerCase().includes('clean 2d cartoon comedy')) {
    const lines = text.split('\n');
    lines.splice(Math.min(2, lines.length), 0, durationLine);
    text = lines.join('\n');
  } else {
    text = `${MANDATORY_PROMPT_HEADER}\n${durationLine}\n\n${text}`;
  }

  return sanitizeCompleteFlowPrompt(text);
}

export function sanitizeFlowVisualText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/^\s*-\s*Locked Voices:.*$/gim, '')
    .replace(/^\s*Voice consistency(?:\s*\([^)]+\))?:.*$/gim, '')
    .replace(/^\s*Voice Preset:.*$/gim, '')
    .replace(
      /\s*\(\s*(?:Fenrir|Puck|Orus|Aoede|Kore|Zephyr|Charon|Leda)(?:\s*\([^)]+\))?\s*\)/gi,
      '',
    )
    .replace(
      /\b(?:voice\s*)?\(\s*(?:Tamil|English)\s+(?:Conversational|Playful|Sarcastic|Energetic|Friendly|Warm|Deep)\s*\)/gi,
      '',
    )
    .replace(/\b(?:with\s+)?lip-sync\s*(?:&|and)\s*voice\s*preset\b/gi, 'with accurate lip-sync')
    .replace(/\s*\(\s*(?:boy|girl|male|female|teen|minor|kid)\s*\)/gi, '')
    .replace(/\bteenager-style\b/gi, 'energetic adult')
    .replace(/\bteenagers?\b/gi, 'young adults')
    .replace(/\bteens?\b/gi, 'young adults')
    .replace(/\bboys\b/gi, 'young adult men')
    .replace(/\bgirls\b/gi, 'young adult women')
    .replace(/\bboy\b/gi, 'young adult man')
    .replace(/\bgirl\b/gi, 'young adult woman')
    .replace(/\bkids?\b/gi, 'adult characters')
    .replace(/\bchild(?:ren)?\b/gi, 'adult characters')
    .replace(/\bhigh\s+school\b/gi, 'college campus')
    .replace(
      /\bschool\s+(corridor|hallway|locker|lockers|campus|uniform|classroom|gate|ground|bench|bus|bag)\b/gi,
      'college $1',
    )
    .replace(/\bclassroom\b/gi, 'college lecture hall')
    .replace(/\bschool\b/gi, 'college campus')
    .replace(/\buniform\b/gi, 'casual outfit')
    .replace(/\bbiker\s+shorts\b/gi, 'casual athletic shorts')
    .replace(/\bSenior\s+Crush\b/gi, 'Senior Friend')
    .replace(/\bsecret\s+crush\b/gi, 'college senior friend')
    .replace(/\bcrush\b/gi, 'friend')
    .replace(/Refer the Uploaded image,\s*don't change the character face\s*appearences/gi, MANDATORY_PROMPT_HEADER)
    .replace(/don't change the character face\s*(?:appearances?|appearences?)?/gi, 'match attached character reference images')
    .replace(/(?:preserve|keep)\s+exact\s+original\s+face[^.;\n]*/gi, 'match attached character reference images')
    .replace(/Strictly follow uploaded original character model sheets[^.\n]*\.?/gi, 'Match attached character reference sheets.')
    .replace(/Consistent character designs and outfits matching the provided cartoon reference sheets\.?/gi, 'Match attached reference images.')
    .replace(/No watermark,\s*smooth acting and accurate lip-sync matching the script\.?/gi, '')
    .replace(/Preserve 180-degree axis,\s*identical character design,\s*exact props\/clothing state,\s*no unwanted captions or overlays,\s*respect platform output format\.?/gi, 'Keep positions, lighting, and framing consistent; no text overlays.')
    .replace(/\bfacial\s+identity\b/gi, 'cartoon character style')
    .replace(/\bbody\s+proportions\b/gi, 'cartoon character design')
    .replace(/\buploaded\s+(?:J|John|Ram|Siva|Meera|Priyanka|Senior\s*Crush|Senior\s*Friend|Aari)?\s*model\s+sheet\b/gi, 'character reference sheet')
    .replace(/\bno\s+(?:duplicated\s+body\s+parts|distorted\s+(?:hands\s+or\s+faces|faces|hands)|face\s+changes?|costume\s+changes?|hairstyle\s+changes?|character\s+redesign|violence|blood|gore)\b[,.]?/gi, '')
    .replace(/மாலை\s*போட்ட\s*புகைப்படத்தில்/g, 'சுவரில் உள்ள காமெடி புகைப்பட சட்டகத்தில் (framed comic portrait)')
    .replace(/மாலை\s*போட்ட\s*புகைப்படம்?/g, 'காமெடி புகைப்பட சட்டகம் (comic framed portrait)')
    .replace(/சாவடிச்சிடுவ/g, 'டென்ஷன் பண்ணிடுவ')
    .replace(/சாவடி/g, 'டென்ஷன்')
    .replace(/கொல்ல/g, 'கலாய்க்க')
    .replace(/செத்து/g, 'அதிர்ச்சியாகி')
    .replace(/\b(?:garlanded?\s+photo|memorial\s+photo|funeral|obituary)\b/gi, 'dramatic framed comedy portrait')
    .replace(/\b(?:kill|murder|suicide|fatal|lethal|blood|bleeding|gore|weapon|knife|gun)\b/gi, 'dramatic comedy')
    .replace(/\b(?:dead|death|die|dying)\b/gi, 'shocked')
    .replace(/\b(?:slap|punch|beat\s+up|attack)\b/gi, 'playful comedic gesture')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();
}

export function sanitizeFlowDialogueText(dialogue: string): string {
  if (!dialogue) return '';
  return dialogue
    .replace(/சாவடிச்சிடுவ/g, 'டென்ஷன் பண்ணிடுவ')
    .replace(/சாவடிக்கிற/g, 'டென்ஷன் பண்ற')
    .replace(/சாவடி/g, 'படுத்தி எடு')
    .replace(/கொல்லாத/g, 'படுத்தாத')
    .replace(/கொன்னுடுவேன்/g, 'திட்டிடுவேன்')
    .replace(/செத்துப்\s*போ/g, 'மயங்கிப் போ')
    .replace(/\b(?:kill\s+me|kills\s+me)\b/gi, 'drives me crazy')
    .replace(/\bkill\b/gi, 'annoy')
    .replace(/\b(?:murder|suicide|fatal|die|death)\b/gi, 'drama');
}

export function sanitizeCompleteFlowPrompt(prompt: string): string {
  const lines = String(prompt || '').split('\n');
  const seen = new Set<string>();
  const cleaned = lines
    .map((line) => {
      if (
        /^\s*Dialogue:/i.test(line) ||
        /^\s*(?:J|John(?:\s*\(J\))?|Ram|Siva|Meera|Priyanka|Aari|Senior\s*(?:Crush|Friend))\s*:/i.test(line)
      ) {
        return sanitizeFlowDialogueText(line);
      }
      return sanitizeFlowVisualText(line);
    })
    .filter((line) => {
      if (!line) return true;
      const key = line.trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));
  let result = cleaned.join('\n').trim();
  if (!/\badult\b/i.test(result)) {
    result = `${MANDATORY_PROMPT_HEADER}\n${result}`;
  }
  return result;
}

