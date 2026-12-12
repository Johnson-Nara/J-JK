import {
  ASSET_J_SHEET,
  ASSET_JK_SHEET,
  type MemeBubbleStyle,
  type MemeExpression,
  type MemePanelSpec,
  type MemePose,
  type MemePropType,
} from '@/types/studio';

export const COMIC_CANVAS_WIDTH = 1080;
export const COMIC_CANVAS_HEIGHT = 1350; // Default 4:5 portrait ratio for YouTube Community Posts

export function getComicCanvasDimensions(panelCount: number): { width: number; height: number } {
  const count = Math.max(2, Math.min(8, panelCount || 6));
  if (count === 2) {
    return { width: 1080, height: 1080 }; // 1:1 balanced stacked layout for 2-panel jokes
  }
  return { width: 1080, height: 1350 }; // 4:5 portrait YouTube Community Post
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface BodyAnchor {
  rect: Rect;
  headSwap?: {
    eraseTopPx: number;
    targetCenterXRatio: number;
    targetNeckYRatio: number;
    targetHeadWidthRatio: number;
  };
}

interface CharacterSheetMap {
  url: string;
  bgThreshold: number;
  poses: Record<MemePose, BodyAnchor>;
  faces: Record<MemeExpression, Rect>;
}

// Pixel-verified sprite coordinates on 1344x756 sheets (including walking & running head anchors)
const SHEET_SPECS: Record<'J' | 'JK', CharacterSheetMap> = {
  J: {
    url: ASSET_J_SHEET,
    bgThreshold: 38,
    poses: {
      left: { rect: { x: 68, y: 160, w: 150, h: 532 } },
      front: {
        rect: { x: 250, y: 158, w: 189, h: 536 },
        headSwap: {
          eraseTopPx: 112,
          targetCenterXRatio: 0.49,
          targetNeckYRatio: 0.228,
          targetHeadWidthRatio: 0.62,
        },
      },
      right: { rect: { x: 473, y: 160, w: 150, h: 531 } },
      walking: {
        rect: { x: 741, y: 484, w: 115, h: 226 },
        headSwap: {
          eraseTopPx: 50,
          targetCenterXRatio: 0.49,
          targetNeckYRatio: 0.238,
          targetHeadWidthRatio: 0.49,
        },
      },
      talking: {
        rect: { x: 912, y: 483, w: 123, h: 227 },
        headSwap: {
          eraseTopPx: 54,
          targetCenterXRatio: 0.65,
          targetNeckYRatio: 0.255,
          targetHeadWidthRatio: 0.5,
        },
      },
      running: {
        rect: { x: 1096, y: 491, w: 165, h: 217 },
        headSwap: {
          eraseTopPx: 52,
          targetCenterXRatio: 0.655,
          targetNeckYRatio: 0.255,
          targetHeadWidthRatio: 0.38,
        },
      },
    },
    faces: {
      smile: { x: 723, y: 147, w: 99, h: 114 },
      cry: { x: 864, y: 147, w: 110, h: 114 },
      laughing: { x: 1026, y: 146, w: 99, h: 115 },
      angry: { x: 1177, y: 147, w: 100, h: 114 },
      sad: { x: 791, y: 294, w: 100, h: 115 },
      abnormal: { x: 943, y: 291, w: 100, h: 118 },
      normal: { x: 1094, y: 294, w: 100, h: 115 },
    },
  },
  JK: {
    url: ASSET_JK_SHEET,
    bgThreshold: 38,
    poses: {
      left: { rect: { x: 70, y: 170, w: 143, h: 525 } },
      front: {
        rect: { x: 255, y: 167, w: 172, h: 531 },
        headSwap: {
          eraseTopPx: 116,
          targetCenterXRatio: 0.525,
          targetNeckYRatio: 0.23,
          targetHeadWidthRatio: 0.68,
        },
      },
      right: { rect: { x: 478, y: 170, w: 139, h: 525 } },
      walking: {
        rect: { x: 739, y: 497, w: 116, h: 212 },
        headSwap: {
          eraseTopPx: 51,
          targetCenterXRatio: 0.465,
          targetNeckYRatio: 0.255,
          targetHeadWidthRatio: 0.52,
        },
      },
      talking: {
        rect: { x: 895, y: 496, w: 175, h: 215 },
        headSwap: {
          eraseTopPx: 54,
          targetCenterXRatio: 0.555,
          targetNeckYRatio: 0.265,
          targetHeadWidthRatio: 0.53,
        },
      },
      running: {
        rect: { x: 1107, y: 502, w: 162, h: 206 },
        headSwap: {
          eraseTopPx: 54,
          targetCenterXRatio: 0.66,
          targetNeckYRatio: 0.27,
          targetHeadWidthRatio: 0.46,
        },
      },
    },
    faces: {
      smile: { x: 711, y: 153, w: 111, h: 111 },
      cry: { x: 862, y: 153, w: 116, h: 111 },
      laughing: { x: 1018, y: 152, w: 112, h: 112 },
      angry: { x: 1173, y: 154, w: 112, h: 110 },
      sad: { x: 775, y: 307, w: 135, h: 105 },
      abnormal: { x: 928, y: 307, w: 137, h: 105 },
      normal: { x: 1080, y: 308, w: 145, h: 104 },
    },
  },
};

const sheetImageCache = new Map<string, HTMLImageElement>();
const spriteCanvasCache = new Map<string, HTMLCanvasElement>();

function loadSheetImage(url: string): Promise<HTMLImageElement> {
  const cached = sheetImageCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      sheetImageCache.set(url, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error(`Could not load character sheet: ${url}`));
    img.src = url;
  });
}

async function waitForComicFonts(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => window.setTimeout(resolve, 450)),
    ]);
  } catch {
    // Proceed with fallback system fonts if font API rejects
  }
}

// Flood-fill outer paper backdrop to transparent while keeping interior eye whites & highlights.
function extractCleanSprite(
  img: HTMLImageElement,
  rect: Rect,
  threshold: number,
  cacheKey: string,
  eraseTopPx = 0,
): HTMLCanvasElement {
  const existing = spriteCanvasCache.get(cacheKey);
  if (existing) return existing;

  const pad = 2;
  const w = Math.max(1, Math.round(rect.w + pad * 2));
  const h = Math.max(1, Math.round(rect.h + pad * 2));
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return off;

  ctx.drawImage(
    img,
    Math.max(0, rect.x - pad),
    Math.max(0, rect.y - pad),
    w,
    h,
    0,
    0,
    w,
    h,
  );

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const bgR = data[0];
  const bgG = data[1];
  const bgB = data[2];

  const isBgLike = (idx: number, thr: number) => {
    const dr = Math.abs(data[idx] - bgR);
    const dg = Math.abs(data[idx + 1] - bgG);
    const db = Math.abs(data[idx + 2] - bgB);
    return dr + dg + db <= thr && data[idx] > 210 && data[idx + 1] > 210 && data[idx + 2] > 205;
  };

  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const pushIfBg = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const p = y * w + x;
    if (visited[p]) return;
    if (isBgLike(p * 4, threshold)) {
      visited[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfBg(x, 0);
    pushIfBg(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(0, y);
    pushIfBg(w - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    data[p * 4 + 3] = 0;
    pushIfBg(x - 1, y);
    pushIfBg(x + 1, y);
    pushIfBg(x, y - 1);
    pushIfBg(x, y + 1);
  }

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const idx = p * 4;
      if (data[idx + 3] === 0) continue;
      const touchesBg =
        data[(p - 1) * 4 + 3] === 0 ||
        data[(p + 1) * 4 + 3] === 0 ||
        data[(p - w) * 4 + 3] === 0 ||
        data[(p + w) * 4 + 3] === 0;
      if (touchesBg && isBgLike(idx, threshold + 28)) {
        data[idx + 3] = 80;
      }
    }
  }

  // Strip sheet ground shadow ellipse so pure white panels stay spotless
  const shadowCutoffY = Math.max(0, h - 14);
  for (let y = shadowCutoffY; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r > 195 && g > 192 && b > 180 && Math.max(r, g, b) - Math.min(r, g, b) < 22) {
        data[idx + 3] = 0;
      }
    }
  }

  if (eraseTopPx > 0) {
    const cutY = Math.min(h, Math.round(eraseTopPx + pad));
    for (let y = 0; y < cutY; y++) {
      for (let x = 0; x < w; x++) {
        data[(y * w + x) * 4 + 3] = 0;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  spriteCanvasCache.set(cacheKey, off);
  return off;
}

function getCharacterCompositeSprite(
  char: 'J' | 'JK',
  img: HTMLImageElement,
  pose: MemePose,
  expression: MemeExpression,
): HTMLCanvasElement {
  const spec = SHEET_SPECS[char];
  const anchor = spec.poses[pose] ?? spec.poses.front;
  const shouldSwapHead = Boolean(anchor.headSwap && expression !== 'normal');
  const cacheKey = `v2:${char}:${pose}:${shouldSwapHead ? expression : 'base'}`;
  const cached = spriteCanvasCache.get(cacheKey);
  if (cached) return cached;

  const baseBody = extractCleanSprite(
    img,
    anchor.rect,
    spec.bgThreshold,
    `v2:${char}:body:${pose}:${shouldSwapHead ? 'headless' : 'full'}`,
    shouldSwapHead ? anchor.headSwap!.eraseTopPx : 0,
  );

  if (!shouldSwapHead || !anchor.headSwap) {
    spriteCanvasCache.set(cacheKey, baseBody);
    return baseBody;
  }

  const faceRect = spec.faces[expression] ?? spec.faces.normal;
  const faceCanvas = extractCleanSprite(
    img,
    faceRect,
    spec.bgThreshold,
    `v2:${char}:face:${expression}`,
  );

  const out = document.createElement('canvas');
  out.width = baseBody.width;
  out.height = baseBody.height;
  const ctx = out.getContext('2d');
  if (!ctx) return baseBody;

  ctx.drawImage(baseBody, 0, 0);

  const { targetCenterXRatio, targetNeckYRatio, targetHeadWidthRatio } = anchor.headSwap;
  const targetW = baseBody.width * targetHeadWidthRatio;
  const scale = targetW / faceCanvas.width;
  const targetH = faceCanvas.height * scale;
  const drawX = baseBody.width * targetCenterXRatio - targetW / 2;
  const drawY = baseBody.height * targetNeckYRatio - targetH * 0.94;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, out.width, drawY + targetH * 0.95);
  ctx.clip();
  ctx.drawImage(faceCanvas, drawX, drawY, targetW, targetH);
  ctx.restore();

  spriteCanvasCache.set(cacheKey, out);
  return out;
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawSpeechBubble(
  ctx: CanvasRenderingContext2D,
  text: string,
  panelBox: Rect,
  speakerX: number,
  bubbleColor: string,
  style: MemeBubbleStyle,
  uiScale: number,
): number {
  const clean = text.trim();
  if (!clean) return panelBox.y;

  const isShout = style === 'shout';
  const fontSize = Math.max(13, Math.round((isShout ? 18.5 : 16.5) * uiScale));
  const fontFamily = '"Fredoka", "Comic Neue", "Trebuchet MS", sans-serif';
  ctx.font = `700 ${fontSize}px ${fontFamily}`;

  const maxTextW = Math.min(panelBox.w - 64, Math.max(210, panelBox.w * 0.80));
  const lines = wrapTextLines(ctx, clean, maxTextW).slice(0, 3);
  if (lines.length === 0) return panelBox.y;

  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const padX = Math.round((isShout ? 30 : 22) * uiScale);
  const padY = Math.round((isShout ? 14 : 11) * uiScale);
  const lineH = fontSize + Math.max(4, Math.round(5 * uiScale));
  const bw = Math.min(panelBox.w - 36, Math.max(150 * uiScale, widest + padX * 2));
  const bh = lines.length * lineH + padY * 2;

  const minCx = panelBox.x + bw / 2 + 18;
  const maxCx = panelBox.x + panelBox.w - bw / 2 - 18;
  const cx = Math.max(minCx, Math.min(maxCx, speakerX));
  const topPad = Math.max(10, Math.round(13 * uiScale));
  const cy = panelBox.y + topPad + bh / 2;

  ctx.save();

  let bottomEdgeY = cy + bh / 2;

  if (isShout) {
    const spikes = 20;
    const rx = bw / 2 + 14 * uiScale;
    const ry = bh / 2 + 10 * uiScale;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const angle = (i * Math.PI) / spikes;
      const isOuter = i % 2 === 0;
      const spikeScale = isOuter ? 1.15 : 0.88;
      const px = cx + Math.cos(angle) * rx * spikeScale;
      const py = cy + Math.sin(angle) * ry * spikeScale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = bubbleColor;
    ctx.fill();
    ctx.lineWidth = Math.max(2, 2.8 * uiScale);
    ctx.strokeStyle = '#18181B';
    ctx.stroke();

    const tailX = Math.max(cx - bw * 0.25, Math.min(cx + bw * 0.25, speakerX));
    const tailTipY = cy + ry * 1.28;
    ctx.beginPath();
    ctx.moveTo(tailX - 9 * uiScale, cy + ry * 0.78);
    ctx.lineTo(speakerX, tailTipY);
    ctx.lineTo(tailX + 10 * uiScale, cy + ry * 0.78);
    ctx.closePath();
    ctx.fillStyle = bubbleColor;
    ctx.fill();
    ctx.stroke();
    bottomEdgeY = tailTipY;
  } else {
    const x0 = cx - bw / 2;
    const y0 = cy - bh / 2;
    const radius = Math.min(bh / 2, 24 * uiScale);

    ctx.beginPath();
    ctx.roundRect(x0, y0, bw, bh, radius);
    ctx.fillStyle = style === 'whisper' ? '#FFFFFF' : bubbleColor;
    ctx.fill();
    if (style === 'whisper') {
      ctx.lineWidth = Math.max(2, 2.4 * uiScale);
      ctx.strokeStyle = '#18181B';
      ctx.stroke();
    }

    const tailBaseX = Math.max(x0 + 22 * uiScale, Math.min(x0 + bw - 22 * uiScale, speakerX));
    const tailTipX = Math.max(panelBox.x + 28, Math.min(panelBox.x + panelBox.w - 28, speakerX));
    const tailTipY = y0 + bh + Math.round(14 * uiScale);
    ctx.beginPath();
    ctx.moveTo(tailBaseX - 7 * uiScale, y0 + bh - 2);
    ctx.lineTo(tailTipX, tailTipY);
    ctx.lineTo(tailBaseX + 8 * uiScale, y0 + bh - 2);
    ctx.closePath();
    ctx.fillStyle = style === 'whisper' ? '#FFFFFF' : bubbleColor;
    ctx.fill();
    if (style === 'whisper') {
      ctx.lineWidth = Math.max(2, 2.4 * uiScale);
      ctx.strokeStyle = '#18181B';
      ctx.stroke();
    }
    bottomEdgeY = tailTipY;
  }

  ctx.fillStyle = style === 'whisper' ? '#18181B' : '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = cy - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, cx, startY + idx * lineH);
  });

  ctx.restore();
  return bottomEdgeY;
}

function drawLaptopProp(
  ctx: CanvasRenderingContext2D,
  variant: 'normal' | '99' | 'stuck' | 'failed',
) {
  // Open bright cartoon laptop
  ctx.fillStyle = '#334155';
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.roundRect(-42, -32, 84, 52, 5);
  ctx.fill();
  ctx.stroke();

  // Screen interior
  ctx.fillStyle = variant === 'failed' ? '#FEF2F2' : '#F0FDF4';
  ctx.fillRect(-36, -26, 72, 40);

  if (variant === '99' || variant === 'stuck') {
    const isStuck = variant === 'stuck';
    ctx.fillStyle = '#E2E8F0';
    ctx.fillRect(-30, -3, 60, 10);
    ctx.fillStyle = isStuck ? '#F97316' : '#22C55E';
    ctx.fillRect(-30, -3, 56, 10);
    ctx.fillStyle = isStuck ? '#DC2626' : '#15803D';
    ctx.font = '800 14px "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isStuck ? '99% STUCK' : '99%', 0, -10);
  } else if (variant === 'failed') {
    ctx.fillStyle = '#DC2626';
    ctx.font = '800 12px "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FAILED!', 0, -11);
    ctx.fillStyle = '#991B1B';
    ctx.font = '800 14px "Fredoka", sans-serif';
    ctx.fillText('0%', 0, 7);
  } else {
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(-36, -26, 72, 40);
  }

  // Keyboard base
  ctx.fillStyle = '#94A3B8';
  ctx.beginPath();
  ctx.roundRect(-48, 20, 96, 10, 3);
  ctx.fill();
  ctx.stroke();
}

function drawComicProp(
  ctx: CanvasRenderingContext2D,
  prop: MemePropType,
  x: number,
  y: number,
  scale = 1,
) {
  if (prop === 'none') return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (prop) {
    case 'laptop':
      drawLaptopProp(ctx, 'normal');
      break;
    case 'laptop_99':
      drawLaptopProp(ctx, '99');
      break;
    case 'laptop_stuck':
      drawLaptopProp(ctx, 'stuck');
      break;
    case 'laptop_failed':
      drawLaptopProp(ctx, 'failed');
      break;
    case 'router_plug': {
      // Colorful Wi-Fi router + antennas + kicked disconnected power cord
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 3;
      // Antennas
      ctx.beginPath();
      ctx.moveTo(-18, -8);
      ctx.lineTo(-24, -30);
      ctx.moveTo(18, -8);
      ctx.lineTo(24, -30);
      ctx.stroke();
      // Router body
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.roundRect(-28, -8, 56, 20, 5);
      ctx.fill();
      ctx.stroke();
      // Red disconnected LEDs
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(-14, 2, 3, 0, Math.PI * 2);
      ctx.arc(-2, 2, 3, 0, Math.PI * 2);
      ctx.fill();
      // Disconnected power cable + prongs dangling right
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(28, 4);
      ctx.quadraticCurveTo(44, 10, 40, 26);
      ctx.stroke();
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(34, 24, 12, 10);
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(37, 34);
      ctx.lineTo(37, 40);
      ctx.moveTo(43, 34);
      ctx.lineTo(43, 40);
      ctx.stroke();
      // Small Wi-Fi OFF warning badge above router
      ctx.fillStyle = '#FEF2F2';
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, -34, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-7, -41);
      ctx.lineTo(7, -27);
      ctx.moveTo(7, -41);
      ctx.lineTo(-7, -27);
      ctx.stroke();
      break;
    }
    case 'phone': {
      ctx.fillStyle = '#1E293B';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-14, -23, 28, 46, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#BAE6FD';
      ctx.fillRect(-10, -17, 20, 32);
      break;
    }
    case 'wifi_off':
    case 'wifi_on': {
      const isOn = prop === 'wifi_on';
      ctx.fillStyle = isOn ? '#DCFCE7' : '#F3F4F6';
      ctx.strokeStyle = isOn ? '#16A34A' : '#4B5563';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(0, 0, 23, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = isOn ? '#16A34A' : '#4B5563';
      ctx.lineWidth = 3.2;
      for (const r of [15, 9]) {
        ctx.beginPath();
        ctx.arc(0, 8, r, -Math.PI * 0.78, -Math.PI * 0.22);
        ctx.stroke();
      }
      ctx.fillStyle = isOn ? '#16A34A' : '#4B5563';
      ctx.beginPath();
      ctx.arc(0, 10, 2.8, 0, Math.PI * 2);
      ctx.fill();
      if (!isOn) {
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(-14, -14);
        ctx.lineTo(14, 14);
        ctx.stroke();
      }
      break;
    }
    case 'coffee': {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-14, -10, 26, 26, [2, 2, 7, 7]);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(13, 2, 6, -Math.PI / 2, Math.PI / 2);
      ctx.stroke();
      ctx.fillStyle = '#78350F';
      ctx.fillRect(-11, -8, 20, 5);
      ctx.strokeStyle = '#9CA3AF';
      ctx.lineWidth = 2;
      for (const sx of [-5, 3]) {
        ctx.beginPath();
        ctx.moveTo(sx, -15);
        ctx.quadraticCurveTo(sx + 4, -21, sx, -27);
        ctx.stroke();
      }
      break;
    }
    case 'snack': {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(0, 10, 26, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F59E0B';
      for (const ox of [-9, 7]) {
        ctx.beginPath();
        ctx.moveTo(ox, -10);
        ctx.lineTo(ox - 10, 7);
        ctx.lineTo(ox + 10, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'alarm': {
      ctx.fillStyle = '#EF4444';
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 2, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(0, 2, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(0, -6);
      ctx.moveTo(0, 2);
      ctx.lineTo(6, 5);
      ctx.stroke();
      break;
    }
    case 'bill': {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.rect(-15, -20, 30, 38);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#DC2626';
      ctx.font = '800 13px "Fredoka", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('$$$', 0, -2);
      ctx.strokeStyle = '#9CA3AF';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-9, 6);
      ctx.lineTo(9, 6);
      ctx.moveTo(-9, 12);
      ctx.lineTo(6, 12);
      ctx.stroke();
      break;
    }
    case 'remote': {
      ctx.fillStyle = '#374151';
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-10, -22, 20, 44, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(0, -14, 3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'controller': {
      ctx.fillStyle = '#4F46E5';
      ctx.strokeStyle = '#1E1B4B';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-22, -11, 44, 22, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FACC15';
      ctx.beginPath();
      ctx.arc(11, 0, 3.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'headphones': {
      ctx.strokeStyle = '#18181B';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 2, 16, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = '#EC4899';
      ctx.fillRect(-20, 0, 8, 15);
      ctx.fillRect(12, 0, 8, 15);
      break;
    }
  }
  ctx.restore();
}

function drawMotionAndDust(
  ctx: CanvasRenderingContext2D,
  runnerX: number,
  floorY: number,
  scale = 1,
) {
  ctx.save();
  ctx.translate(runnerX, floorY);
  ctx.scale(scale, scale);
  ctx.strokeStyle = '#18181B';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  for (const dy of [-116, -86, -58]) {
    ctx.beginPath();
    ctx.moveTo(-88, dy);
    ctx.lineTo(-44, dy);
    ctx.stroke();
  }
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#18181B';
  ctx.lineWidth = 2.2;
  for (const [dx, dy, r] of [
    [-54, -9, 11],
    [-39, -15, 14],
    [-26, -7, 9],
  ]) {
    ctx.beginPath();
    ctx.arc(dx, dy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawSfxMark(
  ctx: CanvasRenderingContext2D,
  mark: string,
  x: number,
  y: number,
  idx: number,
  scale = 1,
) {
  const clean = mark.trim();
  if (!clean) return;
  const lower = clean.toLowerCase();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate((idx % 2 === 0 ? -1 : 1) * 0.14);

  if (lower === 'scribble') {
    ctx.strokeStyle = '#09090B';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let t = 0; t < 40; t++) {
      const a = t * 0.85;
      const r = 3 + t * 0.42;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r * 0.8;
      if (t === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  } else if (lower === 'anger') {
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 2);
      ctx.beginPath();
      ctx.moveTo(3, 3);
      ctx.quadraticCurveTo(6, 8, 11, 8);
      ctx.stroke();
      ctx.restore();
    }
  } else if (lower === 'sweat') {
    ctx.fillStyle = '#60A5FA';
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.quadraticCurveTo(8, 2, 0, 10);
    ctx.quadraticCurveTo(-8, 2, 0, -10);
    ctx.fill();
    ctx.stroke();
  } else if (lower === 'sparkles') {
    ctx.fillStyle = '#F59E0B';
    ctx.strokeStyle = '#18181B';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? 13 : 4.5;
      const a = (i * Math.PI) / 4;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (lower === 'shock') {
    ctx.strokeStyle = '#09090B';
    ctx.lineWidth = 2.8;
    for (const [dx, dy] of [
      [-11, -8],
      [0, -15],
      [11, -8],
    ]) {
      ctx.beginPath();
      ctx.moveTo(dx * 0.45, dy * 0.45);
      ctx.lineTo(dx * 1.45, dy * 1.45);
      ctx.stroke();
    }
  } else {
    ctx.font = '400 28px "Bangers", "Comic Neue", Impact, sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText(clean.toUpperCase().slice(0, 10), 0, 0);
    ctx.fillStyle = '#09090B';
    ctx.fillText(clean.toUpperCase().slice(0, 10), 0, 0);
  }
  ctx.restore();
}

function getRowColumnPattern(count: number): number[] {
  switch (count) {
    case 2:
      return [1, 1];
    case 3:
      return [2, 1];
    case 4:
      return [2, 2];
    case 5:
      return [2, 2, 1];
    case 6:
      return [2, 2, 2];
    case 7:
      return [2, 2, 2, 1];
    case 8:
      return [2, 2, 2, 2];
    default:
      return [2, 2, 2];
  }
}

function buildAdaptivePanelBoxes(count: number, canvasW: number, canvasH: number): Rect[] {
  const margin = 36;
  const gap = 20;
  const usableW = canvasW - margin * 2;
  const usableH = canvasH - margin * 2;
  const rows = getRowColumnPattern(count);
  const rowCount = rows.length;
  const baseRowH = Math.floor((usableH - gap * (rowCount - 1)) / rowCount);

  const boxes: Rect[] = [];
  let cursorY = margin;

  rows.forEach((cols, rIdx) => {
    const rowH = rIdx === rowCount - 1 ? margin + usableH - cursorY : baseRowH;
    const baseColW = Math.floor((usableW - gap * (cols - 1)) / cols);
    let cursorX = margin;

    for (let c = 0; c < cols; c++) {
      const colW = c === cols - 1 ? margin + usableW - cursorX : baseColW;
      boxes.push({ x: cursorX, y: cursorY, w: colW, h: rowH });
      cursorX += colW + gap;
    }
    cursorY += rowH + gap;
  });

  return boxes;
}

export async function renderMemeComicToCanvas(
  canvas: HTMLCanvasElement,
  panels: MemePanelSpec[],
): Promise<string> {
  const count = Math.max(2, Math.min(8, panels.length || 6));
  const { width: canvasW, height: canvasH } = getComicCanvasDimensions(count);
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const [imgJ, imgJK] = await Promise.all([
    loadSheetImage(SHEET_SPECS.J.url),
    loadSheetImage(SHEET_SPECS.JK.url),
    waitForComicFonts(),
  ]);

  // PURE WHITE (#FFFFFF) page background — zero titles, zero watermarks, zero logos
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const panelBoxes = buildAdaptivePanelBoxes(count, canvasW, canvasH);
  const activePanels = panels.slice(0, count);

  for (let i = 0; i < Math.min(panelBoxes.length, activePanels.length); i++) {
    const p = activePanels[i];
    const box = panelBoxes[i];
    const uiScale = Math.min(1, Math.max(0.72, Math.min(box.w / 494, box.h / 412)));
    const isWidePanel = box.w >= 760;

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();

    // STRICT WHITE BACKGROUND (#FFFFFF) with generous breathing space
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(box.x, box.y, box.w, box.h);

    // Generous bottom white margin so characters never sit against the bottom border
    const bottomSpace = Math.max(24, Math.round(box.h * 0.105));
    const floorY = box.y + box.h - bottomSpace;
    const bothPresent = p.jPresent && p.jkPresent;

    // Speech bubble at top zone — compute bubble bottom first so characters & SFX stay cleanly below it
    let bubbleBottomY = box.y + Math.round(14 * uiScale);
    const hasProp = p.propType !== 'none';

    // Medium-shot character horizontal anchors with generous empty white space on edges & between figures
    let jAnchorX = box.x + box.w * (isWidePanel ? 0.34 : 0.27);
    let jkAnchorX = box.x + box.w * (isWidePanel ? 0.66 : 0.73);

    if (!bothPresent) {
      const soloX = hasProp ? (isWidePanel ? 0.38 : 0.33) : 0.5;
      jAnchorX = box.x + box.w * soloX;
      jkAnchorX = box.x + box.w * soloX;
    } else if (p.jPose === 'running') {
      jkAnchorX = box.x + box.w * (isWidePanel ? 0.32 : 0.24);
      jAnchorX = box.x + box.w * (isWidePanel ? 0.68 : 0.75);
    }

    if (p.speaker !== 'NONE' && p.dialogue.trim()) {
      const speakerX =
        p.speaker === 'J' && p.jPresent
          ? jAnchorX
          : p.speaker === 'JK' && p.jkPresent
            ? jkAnchorX
            : box.x + box.w * 0.5;
      const bubbleColor =
        p.speaker === 'J' ? '#1E3A5F' : p.speaker === 'JK' ? '#6D2C6E' : '#2D2640';
      bubbleBottomY = drawSpeechBubble(
        ctx,
        p.dialogue,
        box,
        speakerX,
        bubbleColor,
        p.bubbleStyle,
        uiScale,
      );
    }

    // Medium-shot sizing: characters occupy ~35-70% visual presence with clean air above, below & around
    const heightRatio = bothPresent ? 0.43 : hasProp ? 0.44 : 0.46;
    const availableCharH = Math.max(96, floorY - (bubbleBottomY + Math.round(22 * uiScale)));
    const targetCharHeight = Math.min(box.h * heightRatio, availableCharH * 0.88);
    const maxCharWidth = bothPresent
      ? box.w * (isWidePanel ? 0.18 : 0.24)
      : box.w * (isWidePanel ? 0.22 : 0.32);

    // Motion lines & comic dust clouds behind running characters
    if (p.sfxMarks.some((m) => m.toLowerCase() === 'motion_dust') || p.jPose === 'running') {
      if (p.jPresent && p.jPose === 'running') {
        drawMotionAndDust(ctx, jAnchorX, floorY, uiScale * 0.9);
      } else if (p.jkPresent && p.jkPose === 'running') {
        drawMotionAndDust(ctx, jkAnchorX, floorY, uiScale * 0.9);
      }
    }

    const drawChar = (
      char: 'J' | 'JK',
      img: HTMLImageElement,
      pose: MemePose,
      exp: MemeExpression,
      cx: number,
    ) => {
      const sprite = getCharacterCompositeSprite(char, img, pose, exp);
      const scale = Math.min(targetCharHeight / sprite.height, maxCharWidth / sprite.width);
      const drawW = sprite.width * scale;
      const drawH = sprite.height * scale;
      ctx.drawImage(sprite, cx - drawW / 2, floorY - drawH, drawW, drawH);
      return { cx, topY: floorY - drawH, w: drawW };
    };

    const jDrawn = p.jPresent ? drawChar('J', imgJ, p.jPose, p.jExpression, jAnchorX) : null;
    const jkDrawn = p.jkPresent ? drawChar('JK', imgJK, p.jkPose, p.jkExpression, jkAnchorX) : null;

    // Essential props placed cleanly with clear white separation from characters & bubbles
    if (p.propType !== 'none') {
      const propScale = uiScale * (isWidePanel ? 1.0 : 0.88);
      let propX = box.x + box.w * 0.5;
      let propY = floorY - Math.round(48 * uiScale);
      if (!bothPresent) {
        propX = box.x + box.w * (isWidePanel ? 0.63 : 0.72);
        propY = floorY - Math.round(58 * uiScale);
      } else if (p.propType === 'wifi_on' || p.propType === 'wifi_off') {
        propX = box.x + box.w * 0.5;
        propY = Math.max(bubbleBottomY + 34 * uiScale, floorY - targetCharHeight * 0.62);
      } else if (p.propType === 'router_plug') {
        propX = box.x + box.w * 0.5;
        propY = floorY - Math.round(30 * uiScale);
      }
      drawComicProp(ctx, p.propType, propX, propY, propScale);
    }

    // Standalone comic SFX marks kept cleanly inside white space below bubble & beside heads
    const visibleMarks = (Array.isArray(p.sfxMarks) ? p.sfxMarks : [])
      .filter((m) => m.toLowerCase() !== 'motion_dust')
      .slice(0, 3);
    visibleMarks.forEach((mark, mIdx) => {
      const anchorTarget =
        p.speaker === 'J' && jDrawn
          ? jDrawn
          : p.speaker === 'JK' && jkDrawn
            ? jkDrawn
            : mIdx % 2 === 0
              ? jDrawn || jkDrawn
              : jkDrawn || jDrawn;
      const baseX = anchorTarget ? anchorTarget.cx : box.x + box.w * 0.5;
      const spreadX = Math.round(62 * uiScale);
      const offsetX = mIdx === 0 ? -spreadX : mIdx === 1 ? spreadX : 0;
      const sfxX = Math.max(box.x + 34, Math.min(box.x + box.w - 34, baseX + offsetX));
      const rawSfxY = (anchorTarget ? anchorTarget.topY : box.y + box.h * 0.42) + (mIdx === 2 ? -10 : 12);
      const sfxY = Math.max(bubbleBottomY + Math.round(18 * uiScale), rawSfxY);
      drawSfxMark(ctx, mark, sfxX, sfxY, mIdx, uiScale * 0.92);
    });

    ctx.restore();

    // Clean, bold black comic panel border
    ctx.strokeStyle = '#09090B';
    ctx.lineWidth = 5;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
  }

  return canvas.toDataURL('image/png');
}
