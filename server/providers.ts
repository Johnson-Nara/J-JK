export type AIProvider = 'gemini' | 'openai' | 'anthropic';

export interface ProviderStatus {
  gemini: boolean;
  openai: boolean;
  anthropic: boolean;
}

export function getProviderStatus(): ProviderStatus {
  return {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
    anthropic: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
  };
}

export function parseLooseJson<T>(rawText: string, providerLabel: string, taskLabel: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new Error(`${providerLabel} returned an empty ${taskLabel} response.`);
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startObj = cleaned.indexOf('{');
    const endObj = cleaned.lastIndexOf('}');
    if (startObj >= 0 && endObj > startObj) {
      try {
        return JSON.parse(cleaned.slice(startObj, endObj + 1)) as T;
      } catch {
        // Fall through
      }
    }
    const startArr = cleaned.indexOf('[');
    const endArr = cleaned.lastIndexOf(']');
    if (startArr >= 0 && endArr > startArr) {
      try {
        return JSON.parse(cleaned.slice(startArr, endArr + 1)) as T;
      } catch {
        // Fall through
      }
    }
    throw new Error(`Unable to parse ${taskLabel} JSON from ${providerLabel}. Please try again.`);
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 95_000,
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('The AI model request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function callOpenAIJson<T>(params: {
  systemInstruction: string;
  prompt: string;
  maxTokens?: number;
  label: string;
}): Promise<T> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'ChatGPT is not configured on the server. Add OPENAI_API_KEY in Settings > Secrets, or switch the selected model to Gemini.',
    );
  }

  const res = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      response_format: { type: 'json_object' },
      max_tokens: params.maxTokens ?? 4096,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.prompt },
      ],
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    let detail = `ChatGPT request failed (HTTP ${res.status}).`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) detail = `ChatGPT error: ${parsed.error.message}`;
    } catch {
      if (text) detail = `ChatGPT error (${res.status}): ${text.slice(0, 300)}`;
    }
    throw new Error(detail);
  }

  const data = JSON.parse(text) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = data.choices?.[0]?.message?.content ?? '';
  return parseLooseJson<T>(content, 'ChatGPT', params.label);
}

export async function callAnthropicJson<T>(params: {
  systemInstruction: string;
  prompt: string;
  maxTokens?: number;
  label: string;
}): Promise<T> {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'Claude is not configured on the server. Add ANTHROPIC_API_KEY in Settings > Secrets, or switch the selected model to Gemini.',
    );
  }

  const res = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-3-5-haiku-latest',
      max_tokens: params.maxTokens ?? 4096,
      system: `${params.systemInstruction}\n\nRespond with a single valid JSON object only. Do not include markdown fences or commentary outside the JSON.`,
      messages: [{ role: 'user', content: params.prompt }],
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    let detail = `Claude request failed (HTTP ${res.status}).`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) detail = `Claude error: ${parsed.error.message}`;
    } catch {
      if (text) detail = `Claude error (${res.status}): ${text.slice(0, 300)}`;
    }
    throw new Error(detail);
  }

  const data = JSON.parse(text) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const combined = (data.content || [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');

  return parseLooseJson<T>(combined, 'Claude', params.label);
}

const GEMINI_TO_OPENAI_VOICE: Record<string, string> = {
  fenrir: 'onyx',
  puck: 'echo',
  charon: 'ash',
  orus: 'fable',
  autonoe: 'nova',
  kore: 'shimmer',
  zephyr: 'sage',
  aoede: 'coral',
};

export async function callOpenAiTts(params: {
  text: string;
  voiceName: string;
  style?: string;
}): Promise<{ buffer: Buffer; mimeType: string; model: string }> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not configured.');
  }

  const mappedVoice = GEMINI_TO_OPENAI_VOICE[params.voiceName.trim().toLowerCase()] || 'alloy';
  const attempts: Array<{ model: string; body: Record<string, unknown> }> = [
    {
      model: 'gpt-4o-mini-tts',
      body: {
        model: 'gpt-4o-mini-tts',
        voice: mappedVoice,
        input: params.text,
        instructions: params.style || undefined,
        response_format: 'mp3',
      },
    },
    {
      model: 'tts-1',
      body: {
        model: 'tts-1',
        voice: ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'].includes(mappedVoice)
          ? mappedVoice
          : 'alloy',
        input: params.text,
        response_format: 'mp3',
      },
    },
  ];

  let lastErr: Error | null = null;
  for (const attempt of attempts) {
    const res = await fetchWithTimeout(
      'https://api.openai.com/v1/audio/speech',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(attempt.body),
      },
      45_000,
    );

    if (res.ok) {
      const ab = await res.arrayBuffer();
      const buffer = Buffer.from(ab);
      if (buffer.length < 32) {
        lastErr = new Error(`OpenAI TTS (${attempt.model}) returned empty audio.`);
        continue;
      }
      return { buffer, mimeType: 'audio/mpeg', model: attempt.model };
    }

    const errText = await res.text().catch(() => '');
    let detail = `OpenAI TTS (${attempt.model}) failed (HTTP ${res.status}).`;
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      if (parsed.error?.message) detail = parsed.error.message;
    } catch {
      if (errText) detail = errText.slice(0, 220);
    }
    lastErr = new Error(detail);
    // Stop immediately on quota/auth errors rather than hitting a second model
    if (res.status === 401 || res.status === 429) break;
  }

  throw lastErr || new Error('OpenAI TTS failed.');
}

