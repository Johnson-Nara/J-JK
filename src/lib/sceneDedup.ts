import type { SceneDoc, SceneVideoDoc } from '@/types/studio';

function normText(value: string | undefined): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface SceneDeduplicationPlan {
  kept: SceneDoc[];
  duplicates: SceneDoc[];
  duplicateIds: Set<string>;
  duplicateCount: number;
  hasExactAutoDuplicates: boolean;
}

/**
 * Scores how valuable a duplicate scene copy is to keep so we always preserve
 * the user's approved / uploaded / on-disk video clip.
 */
function scoreSceneCandidate(
  scene: SceneDoc,
  sceneVideos: Record<string, SceneVideoDoc>,
  mediaUrls?: Record<string, { url: string; exists: boolean }>,
): number {
  const vid = sceneVideos[scene.id];
  if (!vid) return 0;
  let score = 10;
  const media = vid.filename ? mediaUrls?.[`scenes/${vid.filename}`] : undefined;
  if (media?.exists) score += 100;
  else if (media && !media.exists) score -= 5;
  if (vid.approved) score += 30;
  if (vid.sizeBytes > 0) score += 2;
  return score;
}

/**
 * Identifies duplicate scene documents inside a story (e.g. from double-approve
 * or concurrent scene generation where two copies of Scene #1, #2, ... were written).
 *
 * Groups by:
 * 1. Exact duplicate `sceneNumber` + matching normalized title (or both share same non-empty dialogue)
 * 2. Exact duplicate normalized title + normalized dialogue + duration (even if renumbered later)
 * 3. Same `sceneNumber` when two separate concurrent AI runs wrote colliding slot numbers
 */
export function planSceneDeduplication(
  scenes: SceneDoc[],
  sceneVideos: Record<string, SceneVideoDoc>,
  mediaUrls?: Record<string, { url: string; exists: boolean }>,
  options?: { exactOnly?: boolean },
): SceneDeduplicationPlan {
  if (scenes.length <= 1) {
    return {
      kept: scenes,
      duplicates: [],
      duplicateIds: new Set(),
      duplicateCount: 0,
      hasExactAutoDuplicates: false,
    };
  }

  const exactOnly = Boolean(options?.exactOnly);
  const groups: Array<{ items: SceneDoc[]; isExact: boolean }> = [];
  const exactIndex = new Map<string, number>();
  const numberIndex = new Map<number, number>();
  const contentIndex = new Map<string, number>();

  for (const sc of scenes) {
    const titleNorm = normText(sc.title);
    const dialogueNorm = normText(sc.dialogue);
    const exactNumTitleKey = `${sc.sceneNumber}|${titleNorm}`;
    const contentKey = titleNorm
      ? `${titleNorm}|${dialogueNorm}|${Math.round(sc.durationSec || 0)}`
      : '';

    let matchedGroupIdx: number | undefined = exactIndex.get(exactNumTitleKey);
    let isExactMatch = matchedGroupIdx !== undefined;

    if (matchedGroupIdx === undefined && contentKey) {
      matchedGroupIdx = contentIndex.get(contentKey);
      if (matchedGroupIdx !== undefined) {
        isExactMatch = true;
      }
    }

    if (matchedGroupIdx === undefined && !exactOnly) {
      const byNum = numberIndex.get(sc.sceneNumber);
      if (byNum !== undefined) {
        matchedGroupIdx = byNum;
        isExactMatch = false;
      }
    }

    if (matchedGroupIdx !== undefined) {
      const grp = groups[matchedGroupIdx];
      grp.items.push(sc);
      if (isExactMatch) grp.isExact = true;
    } else {
      const nextIdx = groups.length;
      groups.push({ items: [sc], isExact: false });
      exactIndex.set(exactNumTitleKey, nextIdx);
      if (contentKey) contentIndex.set(contentKey, nextIdx);
      if (!numberIndex.has(sc.sceneNumber)) {
        numberIndex.set(sc.sceneNumber, nextIdx);
      }
    }
  }

  const kept: SceneDoc[] = [];
  const duplicates: SceneDoc[] = [];
  let hasExactAutoDuplicates = false;

  for (const grp of groups) {
    if (grp.items.length === 1) {
      kept.push(grp.items[0]);
      continue;
    }
    if (grp.isExact) hasExactAutoDuplicates = true;

    let winner = grp.items[0];
    let bestScore = scoreSceneCandidate(winner, sceneVideos, mediaUrls);
    for (let i = 1; i < grp.items.length; i++) {
      const candidate = grp.items[i];
      const s = scoreSceneCandidate(candidate, sceneVideos, mediaUrls);
      if (s > bestScore) {
        winner = candidate;
        bestScore = s;
      }
    }
    kept.push(winner);
    for (const item of grp.items) {
      if (item.id !== winner.id) {
        duplicates.push(item);
      }
    }
  }

  return {
    kept,
    duplicates,
    duplicateIds: new Set(duplicates.map((d) => d.id)),
    duplicateCount: duplicates.length,
    hasExactAutoDuplicates,
  };
}
