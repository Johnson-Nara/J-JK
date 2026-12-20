import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type UpdateData,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ASSET_SIVA_SHEET,
  DEFAULT_TARGET_HANDLE,
  MAX_EPISODE_CLIPS,
  MAX_FLOW_CLIP_SECONDS,
  ORIGINAL_CHARACTERS,
  type CharacterDoc,
  type FinalVideoDoc,
  type MemeComicDoc,
  type MetadataDoc,
  type PublishingScheduleDoc,
  type SceneDoc,
  type SceneVideoDoc,
  type ScriptDoc,
  type StoryDoc,
  type StoryStatus,
  type StoryWorkspaceBundle,
  type ThumbnailDoc,
  type UserProfileDoc,
  type YouTubeChannelDoc,
  type YouTubeShortDoc,
  type YouTubeUploadDoc,
} from '@/types/studio';

function makeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

function clampStr(val: string | undefined, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function cleanStrList(arr: string[] | undefined, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => String(s ?? '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

// ---------- User Profile & Locked Original Characters ----------

function readLocalFlag(key: string): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeLocalFlag(key: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, '1');
    }
  } catch {
    // Ignore storage quota/private mode errors
  }
}

function profileDefaultsMigrationKey(uid: string): string {
  return `jjk_defaults_v2_tamil_aoede_${uid}`;
}

function jkVoiceMigrationKey(uid: string): string {
  return `jjk_jk_voice_v2_aoede_${uid}`;
}

function tripleCircuitBiosMigrationKey(uid: string): string {
  return `triple_circuit_bios_v5_${uid}`;
}

export async function ensureUserProfile(user: User): Promise<UserProfileDoc> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = { id: snap.id, ...(snap.data() as Omit<UserProfileDoc, 'id'>) };
      const patch: UpdateData<DocumentData> = {};
      const nextProfile: UserProfileDoc = { ...existing };

      const currentHandleLower = (existing.targetChannelHandle || '').trim().toLowerCase();
      if (
        (currentHandleLower === '@j-and-jk' ||
          currentHandleLower === '@a-verseforyou' ||
          currentHandleLower === '@johnson-nara' ||
          !currentHandleLower) &&
        !readLocalFlag(`triple_circuit_handle_v4_${user.uid}`)
      ) {
        patch.targetChannelHandle = DEFAULT_TARGET_HANDLE;
        nextProfile.targetChannelHandle = DEFAULT_TARGET_HANDLE;
        writeLocalFlag(`triple_circuit_handle_v4_${user.uid}`);
      }

      const meeraOrig = ORIGINAL_CHARACTERS.find((o) => o.code === 'MEERA');
      const migKey = profileDefaultsMigrationKey(user.uid);
      if (!readLocalFlag(migKey)) {
        if (existing.defaultLanguage === 'English') {
          patch.defaultLanguage = 'Tamil';
          nextProfile.defaultLanguage = 'Tamil';
        }
        if (!existing.tamilVoiceJK || existing.tamilVoiceJK === 'Autonoe (Tamil Expressive)') {
          const defaultFemTamil = meeraOrig?.defaultTamilVoice || 'Aoede (Tamil Playful)';
          patch.tamilVoiceJK = defaultFemTamil;
          nextProfile.tamilVoiceJK = defaultFemTamil;
        }
        writeLocalFlag(migKey);
      }

      if (Object.keys(patch).length > 0) {
        patch.updatedAt = serverTimestamp();
        await updateDoc(ref, patch).catch(() => {});
        return nextProfile;
      }
      return existing;
    }
    const payload = {
      ownerId: user.uid,
      displayName: clampStr(user.displayName || user.email || 'Creator', 120),
      email: clampStr(user.email || '', 254),
      photoURL: clampStr(user.photoURL || '', 1000),
      defaultLanguage: 'Tamil' as const,
      defaultTimezone: clampStr(detectBrowserTimezone(), 80),
      targetChannelHandle: DEFAULT_TARGET_HANDLE,
      tamilVoiceJ: ORIGINAL_CHARACTERS[0].defaultTamilVoice,
      tamilVoiceJK:
        ORIGINAL_CHARACTERS.find((o) => o.code === 'MEERA')?.defaultTamilVoice ||
        'Aoede (Tamil Playful)',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    writeLocalFlag(profileDefaultsMigrationKey(user.uid));
    return { id: user.uid, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: Partial<
    Pick<
      UserProfileDoc,
      'displayName' | 'defaultLanguage' | 'defaultTimezone' | 'targetChannelHandle' | 'tamilVoiceJ' | 'tamilVoiceJK'
    >
  >,
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.displayName !== undefined) clean.displayName = clampStr(updates.displayName, 120);
    if (updates.defaultLanguage !== undefined) clean.defaultLanguage = updates.defaultLanguage;
    if (updates.defaultTimezone !== undefined) clean.defaultTimezone = clampStr(updates.defaultTimezone, 80);
    if (updates.targetChannelHandle !== undefined) {
      const h = updates.targetChannelHandle.trim();
      clean.targetChannelHandle = clampStr(h.startsWith('@') ? h : `@${h}`, 80);
    }
    if (updates.tamilVoiceJ !== undefined) clean.tamilVoiceJ = clampStr(updates.tamilVoiceJ, 60);
    if (updates.tamilVoiceJK !== undefined) clean.tamilVoiceJK = clampStr(updates.tamilVoiceJK, 60);
    await updateDoc(doc(db, 'users', uid), clean);
    if (updates.defaultLanguage !== undefined || updates.tamilVoiceJK !== undefined) {
      writeLocalFlag(profileDefaultsMigrationKey(uid));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadOrSeedOriginalCharacters(uid: string): Promise<CharacterDoc[]> {
  const colPath = 'characters';
  try {
    const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    const existing = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<CharacterDoc, 'id'>),
    }));

    const missing = ORIGINAL_CHARACTERS.filter(
      (orig) => !existing.some((e) => e.code === orig.code && e.isLockedOriginal),
    );
    let combined: CharacterDoc[] = existing;
    if (missing.length > 0) {
      const batch = writeBatch(db);
      const seeded: CharacterDoc[] = [];
      for (const orig of missing) {
        const docId = `char_${orig.code.toLowerCase()}_${uid.slice(0, 12)}`;
        const data = {
          ownerId: uid,
          code: orig.code,
          name: clampStr(orig.name, 80),
          category: orig.category,
          role: clampStr(orig.role, 120),
          relationship: clampStr(orig.relationship, 300),
          personality: clampStr(orig.personality, 500),
          comedyStyle: clampStr(orig.comedyStyle, 500),
          catchphrase: clampStr(orig.catchphrase, 160),
          referenceImageUrl: clampStr(orig.sheetUrl, 500),
          poseSheetUrl: clampStr(orig.poseSheetUrl || orig.sheetUrl, 500),
          visualTraits: clampStr(orig.visualTraits, 1200),
          englishVoice: clampStr(orig.defaultEnglishVoice, 60),
          tamilVoice: clampStr(orig.defaultTamilVoice, 60),
          enabled: true,
          isLockedOriginal: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(doc(db, colPath, docId), data);
        seeded.push({ id: docId, ...data });
      }
      await batch.commit();
      writeLocalFlag(jkVoiceMigrationKey(uid));
      combined = [...existing, ...seeded];
    }

    // Disable legacy JK character in Firestore (cannot delete isLockedOriginal docs per rules)
    const jkChar = combined.find((c) => c.code === 'JK');
    if (jkChar && jkChar.enabled !== false) {
      await updateDoc(doc(db, colPath, jkChar.id), {
        enabled: false,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }

    // Sync updated Triple Circuit cast bios + sheets when stale or once per v5 migration
    const hasSyncedV5 = readLocalFlag(tripleCircuitBiosMigrationKey(uid));
    let anySynced = false;
    for (const code of ['J', 'RAM', 'SIVA', 'MEERA', 'PRIYANKA', 'SENIOR_CRUSH'] as const) {
      const orig = ORIGINAL_CHARACTERS.find((o) => o.code === code);
      const charDoc = combined.find((c) => c.code === code);
      if (!orig || !charDoc) continue;
      const staleBio =
        (code === 'SIVA' &&
          (charDoc.referenceImageUrl !== ASSET_SIVA_SHEET ||
            !charDoc.relationship?.includes('Meera') ||
            !charDoc.role?.includes('Engineer'))) ||
        (code === 'J' &&
          (!charDoc.name?.includes('John') || !charDoc.role?.includes('Engineer'))) ||
        (code === 'RAM' && !charDoc.role?.includes('Engineer')) ||
        (code === 'SENIOR_CRUSH' && charDoc.comedyStyle?.includes('JK')) ||
        !hasSyncedV5;
      if (staleBio) {
        const charPatch = {
          name: clampStr(orig.name, 80),
          role: clampStr(orig.role, 120),
          relationship: clampStr(orig.relationship, 300),
          personality: clampStr(orig.personality, 500),
          comedyStyle: clampStr(orig.comedyStyle, 500),
          catchphrase: clampStr(orig.catchphrase, 160),
          referenceImageUrl: clampStr(orig.sheetUrl, 500),
          poseSheetUrl: clampStr(orig.poseSheetUrl || orig.sheetUrl, 500),
          visualTraits: clampStr(orig.visualTraits, 1200),
        };
        await updateDoc(doc(db, colPath, charDoc.id), {
          ...charPatch,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        combined = combined.map((c) => (c.id === charDoc.id ? { ...c, ...charPatch } : c));
        anySynced = true;
      }
    }
    if (anySynced && !hasSyncedV5) {
      writeLocalFlag(tripleCircuitBiosMigrationKey(uid));
    }

    const orderMap = new Map(ORIGINAL_CHARACTERS.map((c, idx) => [c.code, idx]));
    return combined
      .filter((c) => c.code !== 'JK')
      .map((c) => {
        const canonical = ORIGINAL_CHARACTERS.find((o) => o.code === c.code);
        if (!canonical) return c;
        return {
          ...c,
          category: c.category || canonical.category,
          relationship: c.relationship || canonical.relationship,
          personality: c.personality || canonical.personality,
          comedyStyle: c.comedyStyle || canonical.comedyStyle,
          catchphrase: c.catchphrase || canonical.catchphrase,
          poseSheetUrl: c.poseSheetUrl || canonical.poseSheetUrl || c.referenceImageUrl,
          enabled: c.enabled ?? true,
        };
      })
      .sort((a, b) => {
        const oa = orderMap.get(a.code as (typeof ORIGINAL_CHARACTERS)[number]['code']) ?? 99;
        const ob = orderMap.get(b.code as (typeof ORIGINAL_CHARACTERS)[number]['code']) ?? 99;
        return oa - ob;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

export async function updateCharacterVoice(
  characterId: string,
  voices: { englishVoice?: string; tamilVoice?: string },
): Promise<void> {
  const path = `characters/${characterId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (voices.englishVoice) clean.englishVoice = clampStr(voices.englishVoice, 60);
    if (voices.tamilVoice) clean.tamilVoice = clampStr(voices.tamilVoice, 60);
    await updateDoc(doc(db, 'characters', characterId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCharacterDetails(
  characterId: string,
  updates: Partial<
    Pick<
      CharacterDoc,
      | 'name'
      | 'category'
      | 'role'
      | 'relationship'
      | 'personality'
      | 'comedyStyle'
      | 'catchphrase'
      | 'referenceImageUrl'
      | 'poseSheetUrl'
      | 'visualTraits'
      | 'englishVoice'
      | 'tamilVoice'
      | 'enabled'
    >
  >,
): Promise<void> {
  const path = `characters/${characterId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) clean.name = clampStr(updates.name.trim(), 80);
    if (updates.category !== undefined) clean.category = updates.category;
    if (updates.role !== undefined) clean.role = clampStr(updates.role.trim(), 120);
    if (updates.relationship !== undefined) clean.relationship = clampStr(updates.relationship.trim(), 300);
    if (updates.personality !== undefined) clean.personality = clampStr(updates.personality.trim(), 500);
    if (updates.comedyStyle !== undefined) clean.comedyStyle = clampStr(updates.comedyStyle.trim(), 500);
    if (updates.catchphrase !== undefined) clean.catchphrase = clampStr(updates.catchphrase.trim(), 160);
    if (updates.referenceImageUrl !== undefined) {
      clean.referenceImageUrl = clampStr(updates.referenceImageUrl.trim(), 500);
    }
    if (updates.poseSheetUrl !== undefined) {
      clean.poseSheetUrl = clampStr(updates.poseSheetUrl.trim(), 500);
    }
    if (updates.visualTraits !== undefined) {
      clean.visualTraits = clampStr(updates.visualTraits.trim(), 1200);
    }
    if (updates.englishVoice !== undefined) clean.englishVoice = clampStr(updates.englishVoice.trim(), 60);
    if (updates.tamilVoice !== undefined) clean.tamilVoice = clampStr(updates.tamilVoice.trim(), 60);
    if (updates.enabled !== undefined) clean.enabled = Boolean(updates.enabled);
    await updateDoc(doc(db, 'characters', characterId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- YouTube Channel Record ----------

export async function saveYouTubeChannelRecord(
  uid: string,
  channel: {
    channelId: string;
    title: string;
    handle: string;
    thumbnailUrl?: string;
    expectedHandle: string;
    isTargetVerified: boolean;
    status: 'connected' | 'disconnected' | 'revoked';
  },
): Promise<void> {
  const docId = `yt_${uid}`;
  const path = `youtube_channels/${docId}`;
  const ref = doc(db, 'youtube_channels', docId);
  try {
    const snap = await getDoc(ref);
    const fields = {
      channelId: clampStr(channel.channelId, 128),
      title: clampStr(channel.title, 160),
      handle: clampStr(channel.handle, 100),
      thumbnailUrl: clampStr(channel.thumbnailUrl || '', 1000),
      expectedHandle: clampStr(channel.expectedHandle || DEFAULT_TARGET_HANDLE, 100),
      isTargetVerified: Boolean(channel.isTargetVerified),
      status: channel.status,
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, fields);
    } else {
      await setDoc(ref, {
        ownerId: uid,
        ...fields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getYouTubeChannelRecord(uid: string): Promise<YouTubeChannelDoc | null> {
  const docId = `yt_${uid}`;
  const path = `youtube_channels/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'youtube_channels', docId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<YouTubeChannelDoc, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ---------- Stories ----------

export async function listUserStories(uid: string): Promise<StoryDoc[]> {
  const colPath = 'stories';
  try {
    const q = query(collection(db, colPath), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoryDoc, 'id'>),
    }));
    // Sort newest first in memory (avoids composite index dependency)
    return rows.sort((a, b) => {
      const ta = toMillis(a.updatedAt ?? a.createdAt);
      const tb = toMillis(b.updatedAt ?? b.createdAt);
      return tb - ta;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }
}

function toMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') return Date.parse(val) || 0;
  if (typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function createStory(
  uid: string,
  input: {
    title: string;
    idea: string;
    category: StoryDoc['category'];
    language: StoryDoc['language'];
    targetAudience: string;
    targetDurationSec: number;
    comedyStyle: string;
    characterIds: string[];
    voiceJ: string;
    voiceJK: string;
    episodeNumber?: number;
    location?: string;
    previousStoryId?: string;
    previousEpisodeEnding?: string;
    nextDestination?: string;
    scriptModel?: StoryDoc['scriptModel'];
  },
): Promise<StoryDoc> {
  const id = makeId('story');
  const path = `stories/${id}`;
  try {
    const data: Record<string, unknown> = {
      ownerId: uid,
      title: clampStr(input.title.trim(), 140),
      idea: clampStr(input.idea.trim(), 3000),
      category: input.category,
      language: input.language,
      targetAudience: clampStr(input.targetAudience.trim() || 'Family & All Ages', 120),
      targetDurationSec: Math.min(360, Math.max(10, Math.round(input.targetDurationSec))),
      comedyStyle: clampStr(input.comedyStyle.trim() || 'Relatable Everyday Banter', 160),
      characterIds: cleanStrList(input.characterIds, 10, 64),
      voiceJ: clampStr(input.voiceJ, 60),
      voiceJK: clampStr(input.voiceJK, 60),
      status: 'draft' as StoryStatus,
      sceneCount: 0,
      uploadedSceneCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.episodeNumber !== undefined && input.episodeNumber >= 1) {
      data.episodeNumber = Math.min(9999, Math.max(1, Math.round(input.episodeNumber)));
    }
    if (input.location !== undefined) {
      data.location = clampStr(input.location.trim(), 160);
    }
    if (input.previousStoryId) {
      data.previousStoryId = clampStr(input.previousStoryId.trim(), 128);
    }
    if (input.previousEpisodeEnding !== undefined) {
      data.previousEpisodeEnding = clampStr(input.previousEpisodeEnding.trim(), 2000);
    }
    if (input.nextDestination !== undefined) {
      data.nextDestination = clampStr(input.nextDestination.trim(), 160);
    }
    if (input.scriptModel) {
      data.scriptModel = input.scriptModel;
    }
    await setDoc(doc(db, 'stories', id), data);
    return {
      id,
      ...(data as unknown as Omit<StoryDoc, 'id'>),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStoryBrief(
  storyId: string,
  updates: Partial<
    Pick<
      StoryDoc,
      | 'title'
      | 'idea'
      | 'category'
      | 'language'
      | 'targetAudience'
      | 'targetDurationSec'
      | 'comedyStyle'
      | 'characterIds'
      | 'voiceJ'
      | 'voiceJK'
      | 'episodeNumber'
      | 'location'
      | 'previousStoryId'
      | 'previousEpisodeEnding'
      | 'nextDestination'
      | 'scriptModel'
    >
  >,
): Promise<void> {
  const path = `stories/${storyId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) clean.title = clampStr(updates.title.trim(), 140);
    if (updates.idea !== undefined) clean.idea = clampStr(updates.idea.trim(), 3000);
    if (updates.category !== undefined) clean.category = updates.category;
    if (updates.language !== undefined) clean.language = updates.language;
    if (updates.targetAudience !== undefined) clean.targetAudience = clampStr(updates.targetAudience, 120);
    if (updates.targetDurationSec !== undefined) {
      clean.targetDurationSec = Math.min(360, Math.max(10, Math.round(updates.targetDurationSec)));
    }
    if (updates.comedyStyle !== undefined) clean.comedyStyle = clampStr(updates.comedyStyle, 160);
    if (updates.characterIds !== undefined) clean.characterIds = cleanStrList(updates.characterIds, 10, 64);
    if (updates.voiceJ !== undefined) clean.voiceJ = clampStr(updates.voiceJ, 60);
    if (updates.voiceJK !== undefined) clean.voiceJK = clampStr(updates.voiceJK, 60);
    if (updates.episodeNumber !== undefined) {
      clean.episodeNumber = Math.min(9999, Math.max(1, Math.round(updates.episodeNumber)));
    }
    if (updates.location !== undefined) clean.location = clampStr(updates.location, 160);
    if (updates.previousStoryId !== undefined) clean.previousStoryId = clampStr(updates.previousStoryId, 128);
    if (updates.previousEpisodeEnding !== undefined) {
      clean.previousEpisodeEnding = clampStr(updates.previousEpisodeEnding, 2000);
    }
    if (updates.nextDestination !== undefined) clean.nextDestination = clampStr(updates.nextDestination, 160);
    if (updates.scriptModel !== undefined) clean.scriptModel = updates.scriptModel;
    await updateDoc(doc(db, 'stories', storyId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateStoryProgress(
  storyId: string,
  updates: {
    status?: StoryStatus;
    sceneCount?: number;
    uploadedSceneCount?: number;
    latestYoutubeUrl?: string;
    scheduledAtUtc?: string;
    endingSummary?: string;
    nextDestination?: string;
    scriptModel?: StoryDoc['scriptModel'];
  },
): Promise<void> {
  const path = `stories/${storyId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.status !== undefined) clean.status = updates.status;
    if (updates.sceneCount !== undefined) clean.sceneCount = Math.max(0, Math.min(60, updates.sceneCount));
    if (updates.uploadedSceneCount !== undefined) {
      clean.uploadedSceneCount = Math.max(0, Math.min(60, updates.uploadedSceneCount));
    }
    if (updates.latestYoutubeUrl !== undefined) clean.latestYoutubeUrl = clampStr(updates.latestYoutubeUrl, 500);
    if (updates.scheduledAtUtc !== undefined) clean.scheduledAtUtc = clampStr(updates.scheduledAtUtc, 64);
    if (updates.endingSummary !== undefined) clean.endingSummary = clampStr(updates.endingSummary, 2000);
    if (updates.nextDestination !== undefined) clean.nextDestination = clampStr(updates.nextDestination, 160);
    if (updates.scriptModel !== undefined) clean.scriptModel = updates.scriptModel;
    await updateDoc(doc(db, 'stories', storyId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStoryDraft(storyId: string, uid?: string): Promise<void> {
  const path = `stories/${storyId}`;
  try {
    if (uid) {
      const childCollections = [
        'scripts',
        'scenes',
        'scene_videos',
        'final_videos',
        'metadata',
        'thumbnails',
        'publishing_schedule',
      ] as const;
      await Promise.allSettled(
        childCollections.map(async (colName) => {
          const snap = await getDocs(
            query(
              collection(db, colName),
              where('ownerId', '==', uid),
              where('storyId', '==', storyId),
              limit(60),
            ),
          );
          await Promise.allSettled(
            snap.docs
              .filter((d) => !(colName === 'publishing_schedule' && d.data()?.status === 'uploaded'))
              .map((d) => deleteDoc(d.ref)),
          );
        }),
      );
    }
    await deleteDoc(doc(db, 'stories', storyId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Full Story Workspace Loader ----------

async function findOwnedStoryDoc(
  colName: string,
  uid: string,
  storyId: string,
) {
  const q = query(
    collection(db, colName),
    where('ownerId', '==', uid),
    where('storyId', '==', storyId),
    limit(1),
  );
  const snap = await getDocs(q);
  return snap.docs[0] ?? null;
}

export async function loadStoryWorkspace(uid: string, story: StoryDoc): Promise<StoryWorkspaceBundle> {
  const [scriptDoc, scenesSnap, sceneVideosSnap, finalDoc, metaDoc, thumbDoc, schedDoc, uploadsSnap] =
    await Promise.all([
      findOwnedStoryDoc('scripts', uid, story.id).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'scripts'),
      ),
      getDocs(
        query(collection(db, 'scenes'), where('ownerId', '==', uid), where('storyId', '==', story.id), limit(100)),
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'scenes')),
      getDocs(
        query(collection(db, 'scene_videos'), where('ownerId', '==', uid), where('storyId', '==', story.id), limit(100)),
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'scene_videos')),
      findOwnedStoryDoc('final_videos', uid, story.id).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'final_videos'),
      ),
      findOwnedStoryDoc('metadata', uid, story.id).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'metadata'),
      ),
      findOwnedStoryDoc('thumbnails', uid, story.id).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'thumbnails'),
      ),
      findOwnedStoryDoc('publishing_schedule', uid, story.id).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, 'publishing_schedule'),
      ),
      getDocs(
        query(collection(db, 'youtube_uploads'), where('ownerId', '==', uid), where('storyId', '==', story.id), limit(20)),
      ).catch((e) => handleFirestoreError(e, OperationType.LIST, 'youtube_uploads')),
    ]);

  const seenSceneIds = new Set<string>();
  const scenes = scenesSnap.docs
    .filter((d) => {
      if (seenSceneIds.has(d.id)) return false;
      seenSceneIds.add(d.id);
      return true;
    })
    .map((d) => ({ id: d.id, ...(d.data() as Omit<SceneDoc, 'id'>) }))
    .sort((a, b) => a.orderIndex - b.orderIndex || a.sceneNumber - b.sceneNumber || toMillis(a.createdAt) - toMillis(b.createdAt));

  const sceneVideos: Record<string, SceneVideoDoc> = {};
  for (const d of sceneVideosSnap.docs) {
    const rec = { id: d.id, ...(d.data() as Omit<SceneVideoDoc, 'id'>) };
    sceneVideos[rec.sceneId] = rec;
  }

  const uploads = uploadsSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<YouTubeUploadDoc, 'id'>) }))
    .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));

  return {
    story,
    script: scriptDoc ? { id: scriptDoc.id, ...(scriptDoc.data() as Omit<ScriptDoc, 'id'>) } : null,
    scenes,
    sceneVideos,
    finalVideo: finalDoc ? { id: finalDoc.id, ...(finalDoc.data() as Omit<FinalVideoDoc, 'id'>) } : null,
    metadata: metaDoc ? { id: metaDoc.id, ...(metaDoc.data() as Omit<MetadataDoc, 'id'>) } : null,
    thumbnail: thumbDoc ? { id: thumbDoc.id, ...(thumbDoc.data() as Omit<ThumbnailDoc, 'id'>) } : null,
    schedule: schedDoc
      ? { id: schedDoc.id, ...(schedDoc.data() as Omit<PublishingScheduleDoc, 'id'>) }
      : null,
    uploads,
  };
}

// ---------- Scripts ----------

export async function saveScript(
  uid: string,
  storyId: string,
  payload: Omit<ScriptDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
): Promise<ScriptDoc> {
  const docId = `script_${storyId}`;
  const path = `scripts/${docId}`;
  const ref = doc(db, 'scripts', docId);
  try {
    const existingDoc = await findOwnedStoryDoc('scripts', uid, storyId);
    const fields = {
      title: clampStr(payload.title || 'Untitled Script', 160),
      hookFormula: clampStr(payload.hookFormula || '', 120),
      openingHook: clampStr(payload.openingHook, 1000),
      introduction: clampStr(payload.introduction, 2000),
      fullScript: clampStr(payload.fullScript, 45000),
      comedyBeats: clampStr(payload.comedyBeats, 8000),
      visualActions: clampStr(payload.visualActions, 8000),
      endingPunchline: clampStr(payload.endingPunchline, 1500),
      callToAction: clampStr(payload.callToAction, 1000),
      endingCliffhanger: clampStr(payload.endingCliffhanger || '', 1500),
      nextDestination: clampStr(payload.nextDestination || '', 160),
      realFacts: clampStr(payload.realFacts || '', 6000),
      scriptModel: clampStr(payload.scriptModel || '', 40) as ScriptDoc['scriptModel'],
      polishedBy: clampStr(payload.polishedBy || '', 40) as ScriptDoc['polishedBy'],
      estimatedDurationSec: Math.min(600, Math.max(0, Number(payload.estimatedDurationSec) || 270)),
      version: Math.min(999, Math.max(1, Math.round(payload.version || 1))),
      status: payload.status,
      approvedAt: clampStr(payload.approvedAt || '', 64),
      updatedAt: serverTimestamp(),
    };
    if (existingDoc) {
      await updateDoc(existingDoc.ref, fields);
      return { id: existingDoc.id, ownerId: uid, storyId, ...fields };
    }
    await setDoc(ref, { ownerId: uid, storyId, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, storyId, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- Scenes ----------

export async function replaceStoryScenes(
  uid: string,
  storyId: string,
  existingSceneIds: string[],
  nextScenes: Array<
    Omit<SceneDoc, 'id' | 'ownerId' | 'storyId' | 'orderIndex' | 'sceneNumber' | 'status' | 'createdAt' | 'updatedAt'>
  >,
): Promise<SceneDoc[]> {
  try {
    // Always query Firestore directly for ALL existing scene docs of this story
    // so stale client state or concurrent runs can never leave duplicate scenes behind.
    const liveSnap = await getDocs(
      query(collection(db, 'scenes'), where('ownerId', '==', uid), where('storyId', '==', storyId), limit(200)),
    );
    const idsToDelete = new Set<string>(existingSceneIds);
    for (const d of liveSnap.docs) {
      idsToDelete.add(d.id);
    }

    const batch = writeBatch(db);
    for (const oldId of idsToDelete) {
      batch.delete(doc(db, 'scenes', oldId));
    }
    let cursor = 0;
    const created: SceneDoc[] = [];
    nextScenes.slice(0, MAX_EPISODE_CLIPS).forEach((sc, idx) => {
      const id = makeId('scene');
      const dur = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(Number(sc.durationSec) || MAX_FLOW_CLIP_SECONDS)));
      const startSec = cursor;
      const endSec = cursor + dur;
      cursor = endSec;
      const data = {
        ownerId: uid,
        storyId,
        orderIndex: idx,
        sceneNumber: idx + 1,
        title: clampStr(sc.title || `Scene ${idx + 1}`, 140),
        startSec,
        endSec,
        durationSec: dur,
        characters: cleanStrList(sc.characters, 10, 64),
        dialogue: clampStr(sc.dialogue, 2500),
        speaker: clampStr(sc.speaker || '', 80),
        voicePreset: clampStr(sc.voicePreset || '', 80),
        actions: clampStr(sc.actions, 2500),
        cameraDirection: clampStr(sc.cameraDirection, 800),
        background: clampStr(sc.background, 1000),
        soundEffects: clampStr(sc.soundEffects, 800),
        videoPrompt: clampStr(sc.videoPrompt, 6000),
        status: 'pending_upload' as const,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      batch.set(doc(db, 'scenes', id), data);
      created.push({ id, ...data });
    });
    await batch.commit();
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'scenes');
  }
}

export async function deleteScenesBatch(sceneIds: string[]): Promise<void> {
  if (sceneIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const id of sceneIds) {
      batch.delete(doc(db, 'scenes', id));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'scenes');
  }
}

export async function addSingleScene(
  uid: string,
  storyId: string,
  scene: Omit<SceneDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
): Promise<SceneDoc> {
  const id = makeId('scene');
  const path = `scenes/${id}`;
  try {
    const data = {
      ownerId: uid,
      storyId,
      orderIndex: scene.orderIndex,
      sceneNumber: scene.sceneNumber,
      title: clampStr(scene.title || `Scene ${scene.sceneNumber}`, 140),
      startSec: Math.max(0, scene.startSec),
      endSec: Math.max(1, scene.endSec),
      durationSec: Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(scene.durationSec))),
      characters: cleanStrList(scene.characters, 10, 64),
      dialogue: clampStr(scene.dialogue, 2500),
      speaker: clampStr(scene.speaker || '', 80),
      voicePreset: clampStr(scene.voicePreset || '', 80),
      actions: clampStr(scene.actions, 2500),
      cameraDirection: clampStr(scene.cameraDirection, 800),
      background: clampStr(scene.background, 1000),
      soundEffects: clampStr(scene.soundEffects, 800),
      videoPrompt: clampStr(scene.videoPrompt, 6000),
      status: scene.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'scenes', id), data);
    return { id, ...data };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSceneFields(
  sceneId: string,
  updates: Partial<
    Pick<
      SceneDoc,
      | 'title'
      | 'startSec'
      | 'endSec'
      | 'durationSec'
      | 'characters'
      | 'dialogue'
      | 'speaker'
      | 'voicePreset'
      | 'actions'
      | 'cameraDirection'
      | 'background'
      | 'soundEffects'
      | 'videoPrompt'
    >
  >,
): Promise<void> {
  const path = `scenes/${sceneId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) clean.title = clampStr(updates.title || 'Scene', 140);
    if (updates.startSec !== undefined) clean.startSec = Math.max(0, updates.startSec);
    if (updates.endSec !== undefined) clean.endSec = Math.max(0, updates.endSec);
    if (updates.durationSec !== undefined) {
      clean.durationSec = Math.min(MAX_FLOW_CLIP_SECONDS, Math.max(1, Math.round(updates.durationSec)));
    }
    if (updates.characters !== undefined) clean.characters = cleanStrList(updates.characters, 10, 64);
    if (updates.dialogue !== undefined) clean.dialogue = clampStr(updates.dialogue, 2500);
    if (updates.speaker !== undefined) clean.speaker = clampStr(updates.speaker, 80);
    if (updates.voicePreset !== undefined) clean.voicePreset = clampStr(updates.voicePreset, 80);
    if (updates.actions !== undefined) clean.actions = clampStr(updates.actions, 2500);
    if (updates.cameraDirection !== undefined) clean.cameraDirection = clampStr(updates.cameraDirection, 800);
    if (updates.background !== undefined) clean.background = clampStr(updates.background, 1000);
    if (updates.soundEffects !== undefined) clean.soundEffects = clampStr(updates.soundEffects, 800);
    if (updates.videoPrompt !== undefined) clean.videoPrompt = clampStr(updates.videoPrompt, 6000);
    await updateDoc(doc(db, 'scenes', sceneId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateSceneStatus(
  sceneId: string,
  status: SceneDoc['status'],
): Promise<void> {
  const path = `scenes/${sceneId}`;
  try {
    await updateDoc(doc(db, 'scenes', sceneId), { status, updatedAt: serverTimestamp() });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistSceneOrder(ordered: SceneDoc[]): Promise<void> {
  try {
    const batch = writeBatch(db);
    let cursor = 0;
    ordered.forEach((sc, idx) => {
      const startSec = cursor;
      const endSec = cursor + sc.durationSec;
      cursor = endSec;
      batch.update(doc(db, 'scenes', sc.id), {
        orderIndex: idx,
        sceneNumber: idx + 1,
        startSec,
        endSec,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'scenes');
  }
}

export async function deleteSceneDoc(sceneId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'scenes', sceneId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `scenes/${sceneId}`);
  }
}

// ---------- Scene Videos ----------

export async function saveSceneVideo(
  uid: string,
  storyId: string,
  sceneId: string,
  payload: Omit<SceneVideoDoc, 'id' | 'ownerId' | 'storyId' | 'sceneId' | 'createdAt' | 'updatedAt'>,
): Promise<SceneVideoDoc> {
  const docId = `sv_${sceneId}`;
  const path = `scene_videos/${docId}`;
  const ref = doc(db, 'scene_videos', docId);
  try {
    const existingSnap = await getDocs(
      query(
        collection(db, 'scene_videos'),
        where('ownerId', '==', uid),
        where('sceneId', '==', sceneId),
        limit(1),
      ),
    );
    const existingDoc = existingSnap.docs[0] ?? null;
    const fields = {
      filename: clampStr(payload.filename, 260),
      originalName: clampStr(payload.originalName, 260),
      mimeType: clampStr(payload.mimeType, 100),
      sizeBytes: Math.max(0, Math.round(payload.sizeBytes)),
      durationSec: Math.max(0, Number(payload.durationSec) || 0),
      width: Math.max(0, Math.round(payload.width)),
      height: Math.max(0, Math.round(payload.height)),
      fps: Math.max(0, Number(payload.fps) || 30),
      hasAudio: Boolean(payload.hasAudio),
      trimStartSec: Math.max(0, Number(payload.trimStartSec) || 0),
      trimEndSec: Math.max(0, Number(payload.trimEndSec) || Number(payload.durationSec) || 0),
      volume: Math.min(2, Math.max(0, Number.isFinite(payload.volume) ? payload.volume : 1)),
      approved: Boolean(payload.approved),
      updatedAt: serverTimestamp(),
    };
    if (existingDoc) {
      await updateDoc(existingDoc.ref, fields);
      return { id: existingDoc.id, ownerId: uid, storyId, sceneId, ...fields };
    }
    await setDoc(ref, { ownerId: uid, storyId, sceneId, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, storyId, sceneId, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateSceneVideoControls(
  sceneId: string,
  updates: { trimStartSec?: number; trimEndSec?: number; volume?: number; approved?: boolean },
): Promise<void> {
  const docId = `sv_${sceneId}`;
  const path = `scene_videos/${docId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.trimStartSec !== undefined) clean.trimStartSec = Math.max(0, updates.trimStartSec);
    if (updates.trimEndSec !== undefined) clean.trimEndSec = Math.max(0, updates.trimEndSec);
    if (updates.volume !== undefined) clean.volume = Math.min(2, Math.max(0, updates.volume));
    if (updates.approved !== undefined) clean.approved = Boolean(updates.approved);
    await updateDoc(doc(db, 'scene_videos', docId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function approveSceneVideosBatch(
  items: Array<{ sceneId: string; videoDocId?: string }>,
): Promise<void> {
  if (items.length === 0) return;
  const CHUNK_SIZE = 200; // 2 writes per item -> max 400 writes per batch (<500 Firestore limit)
  try {
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const slice = items.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of slice) {
        const videoDocId = item.videoDocId || `sv_${item.sceneId}`;
        batch.update(doc(db, 'scene_videos', videoDocId), {
          approved: true,
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'scenes', item.sceneId), {
          status: 'approved',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'scene_videos/batch_approve');
  }
}

export async function deleteSceneVideoDoc(sceneId: string): Promise<void> {
  const docId = `sv_${sceneId}`;
  try {
    await deleteDoc(doc(db, 'scene_videos', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `scene_videos/${docId}`);
  }
}

// ---------- Final Videos ----------

export async function saveFinalVideo(
  uid: string,
  storyId: string,
  payload: Omit<FinalVideoDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
): Promise<FinalVideoDoc> {
  const docId = `final_${storyId}`;
  const path = `final_videos/${docId}`;
  const ref = doc(db, 'final_videos', docId);
  try {
    const existingDoc = await findOwnedStoryDoc('final_videos', uid, storyId);
    const fields = {
      filename: clampStr(payload.filename, 260),
      durationSec: Math.min(600, Math.max(0, Number(payload.durationSec) || 0)),
      width: Math.min(7680, Math.max(0, Math.round(payload.width))),
      height: Math.min(4320, Math.max(0, Math.round(payload.height))),
      fps: Math.min(120, Math.max(0, Number(payload.fps) || 30)),
      sizeBytes: Math.min(2147483648, Math.max(0, Math.round(payload.sizeBytes))),
      resolutionPreset: payload.resolutionPreset,
      transition: payload.transition,
      bgmFilename: clampStr(payload.bgmFilename || '', 260),
      bgmOriginalName: clampStr(payload.bgmOriginalName || '', 260),
      bgmVolume: Math.min(2, Math.max(0, Number(payload.bgmVolume) || 0)),
      sfxFilename: clampStr(payload.sfxFilename || '', 260),
      sfxOriginalName: clampStr(payload.sfxOriginalName || '', 260),
      sfxVolume: Math.min(2, Math.max(0, Number(payload.sfxVolume) || 0)),
      normalizeAudio: Boolean(payload.normalizeAudio),
      status: payload.status,
      approved: Boolean(payload.approved),
      approvedAt: clampStr(payload.approvedAt || '', 64),
      errorMessage: clampStr(payload.errorMessage || '', 2000),
      updatedAt: serverTimestamp(),
    };
    if (existingDoc) {
      await updateDoc(existingDoc.ref, fields);
      return { id: existingDoc.id, ownerId: uid, storyId, ...fields };
    }
    await setDoc(ref, { ownerId: uid, storyId, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, storyId, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function approveFinalVideoDoc(storyId: string): Promise<string> {
  const docId = `final_${storyId}`;
  const approvedAt = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'final_videos', docId), {
      status: 'approved',
      approved: true,
      approvedAt,
      updatedAt: serverTimestamp(),
    });
    return approvedAt;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `final_videos/${docId}`);
  }
}

// ---------- Metadata ----------

export async function saveMetadata(
  uid: string,
  storyId: string,
  payload: Omit<MetadataDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
): Promise<MetadataDoc> {
  const docId = `meta_${storyId}`;
  const path = `metadata/${docId}`;
  const ref = doc(db, 'metadata', docId);
  try {
    const existingDoc = await findOwnedStoryDoc('metadata', uid, storyId);
    const fields = {
      seoTitle: clampStr(payload.seoTitle, 100),
      description: clampStr(payload.description, 5000),
      storySummary: clampStr(payload.storySummary, 1500),
      lessonOrTakeaway: clampStr(payload.lessonOrTakeaway, 1000),
      scriptureReference: clampStr(payload.scriptureReference || '', 300),
      callToAction: clampStr(payload.callToAction, 600),
      tags: cleanStrList(payload.tags, 35, 80),
      keywords: cleanStrList(payload.keywords, 25, 80),
      longTailKeywords: cleanStrList(payload.longTailKeywords, 20, 120),
      hashtags: cleanStrList(payload.hashtags, 15, 60),
      thumbnailPrompt: clampStr(payload.thumbnailPrompt, 3000),
      thumbnailTextIdea: clampStr(payload.thumbnailTextIdea || '', 120),
      searchIntent: clampStr(payload.searchIntent, 800),
      promiseAlignment: clampStr(payload.promiseAlignment, 800),
      approved: Boolean(payload.approved),
      updatedAt: serverTimestamp(),
    };
    if (existingDoc) {
      await updateDoc(existingDoc.ref, fields);
      return { id: existingDoc.id, ownerId: uid, storyId, ...fields };
    }
    await setDoc(ref, { ownerId: uid, storyId, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, storyId, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------- Thumbnails ----------

export async function saveThumbnail(
  uid: string,
  storyId: string,
  payload: Omit<ThumbnailDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
): Promise<ThumbnailDoc> {
  const docId = `thumb_${storyId}`;
  const path = `thumbnails/${docId}`;
  const ref = doc(db, 'thumbnails', docId);
  try {
    const existingDoc = await findOwnedStoryDoc('thumbnails', uid, storyId);
    const fields = {
      filename: clampStr(payload.filename, 260),
      originalName: clampStr(payload.originalName, 260),
      mimeType: clampStr(payload.mimeType, 80),
      sizeBytes: Math.max(0, Math.round(payload.sizeBytes)),
      width: Math.max(0, Math.round(payload.width || 0)),
      height: Math.max(0, Math.round(payload.height || 0)),
      prompt: clampStr(payload.prompt || '', 3000),
      source: payload.source,
      approved: Boolean(payload.approved),
      updatedAt: serverTimestamp(),
    };
    if (existingDoc) {
      await updateDoc(existingDoc.ref, fields);
      return { id: existingDoc.id, ownerId: uid, storyId, ...fields };
    }
    await setDoc(ref, { ownerId: uid, storyId, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, storyId, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateThumbnailApproval(storyId: string, approved: boolean, prompt?: string): Promise<void> {
  const docId = `thumb_${storyId}`;
  try {
    const clean: UpdateData<DocumentData> = { approved, updatedAt: serverTimestamp() };
    if (prompt !== undefined) clean.prompt = clampStr(prompt, 3000);
    await updateDoc(doc(db, 'thumbnails', docId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `thumbnails/${docId}`);
  }
}

// ---------- Publishing Schedule ----------

export async function savePublishingSchedule(
  uid: string,
  storyId: string,
  payload: Omit<PublishingScheduleDoc, 'id' | 'ownerId' | 'storyId' | 'createdAt' | 'updatedAt'>,
): Promise<PublishingScheduleDoc> {
  const docId = `sched_${storyId}`;
  const path = `publishing_schedule/${docId}`;
  const ref = doc(db, 'publishing_schedule', docId);
  try {
    const existingDoc = await findOwnedStoryDoc('publishing_schedule', uid, storyId);
    const fields = {
      mode: payload.mode,
      scheduledAtUtc: clampStr(payload.scheduledAtUtc || '', 64),
      timezone: clampStr(payload.timezone || 'UTC', 80),
      privacyStatus: payload.privacyStatus,
      confirmed: Boolean(payload.confirmed),
      status: payload.status,
      updatedAt: serverTimestamp(),
    };
    if (existingDoc) {
      await updateDoc(existingDoc.ref, fields);
      return { id: existingDoc.id, ownerId: uid, storyId, ...fields };
    }
    await setDoc(ref, { ownerId: uid, storyId, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, storyId, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listUserSchedules(uid: string): Promise<PublishingScheduleDoc[]> {
  try {
    const q = query(collection(db, 'publishing_schedule'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PublishingScheduleDoc, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'publishing_schedule');
  }
}

// ---------- YouTube Uploads ----------

export async function createYouTubeUploadRecord(
  uid: string,
  payload: Omit<YouTubeUploadDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<YouTubeUploadDoc> {
  const id = makeId('ytup');
  const path = `youtube_uploads/${id}`;
  try {
    const data = {
      ownerId: uid,
      storyId: payload.storyId,
      idempotencyKey: clampStr(payload.idempotencyKey, 128),
      channelId: clampStr(payload.channelId, 128),
      channelHandle: clampStr(payload.channelHandle, 100),
      youtubeVideoId: clampStr(payload.youtubeVideoId || '', 64),
      youtubeUrl: clampStr(payload.youtubeUrl || '', 300),
      uploadStatus: payload.uploadStatus,
      processingStatus: clampStr(payload.processingStatus || 'pending', 64),
      privacyStatus: payload.privacyStatus,
      scheduledPublishAtUtc: clampStr(payload.scheduledPublishAtUtc || '', 64),
      thumbnailUploaded: Boolean(payload.thumbnailUploaded),
      errorMessage: clampStr(payload.errorMessage || '', 2000),
      retryCount: Math.min(50, Math.max(0, Math.round(payload.retryCount || 0))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'youtube_uploads', id), data);
    return { id, ...data, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateYouTubeUploadRecord(
  uploadId: string,
  updates: Partial<
    Pick<
      YouTubeUploadDoc,
      | 'youtubeVideoId'
      | 'youtubeUrl'
      | 'uploadStatus'
      | 'processingStatus'
      | 'privacyStatus'
      | 'scheduledPublishAtUtc'
      | 'thumbnailUploaded'
      | 'errorMessage'
      | 'retryCount'
    >
  >,
): Promise<void> {
  const path = `youtube_uploads/${uploadId}`;
  try {
    const clean: UpdateData<DocumentData> = { updatedAt: serverTimestamp() };
    if (updates.youtubeVideoId !== undefined) clean.youtubeVideoId = clampStr(updates.youtubeVideoId, 64);
    if (updates.youtubeUrl !== undefined) clean.youtubeUrl = clampStr(updates.youtubeUrl, 300);
    if (updates.uploadStatus !== undefined) clean.uploadStatus = updates.uploadStatus;
    if (updates.processingStatus !== undefined) clean.processingStatus = clampStr(updates.processingStatus, 64);
    if (updates.privacyStatus !== undefined) clean.privacyStatus = updates.privacyStatus;
    if (updates.scheduledPublishAtUtc !== undefined) {
      clean.scheduledPublishAtUtc = clampStr(updates.scheduledPublishAtUtc, 64);
    }
    if (updates.thumbnailUploaded !== undefined) clean.thumbnailUploaded = Boolean(updates.thumbnailUploaded);
    if (updates.errorMessage !== undefined) clean.errorMessage = clampStr(updates.errorMessage, 2000);
    if (updates.retryCount !== undefined) clean.retryCount = Math.min(50, Math.max(0, updates.retryCount));
    await updateDoc(doc(db, 'youtube_uploads', uploadId), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function listUserUploads(uid: string): Promise<YouTubeUploadDoc[]> {
  try {
    const q = query(collection(db, 'youtube_uploads'), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<YouTubeUploadDoc, 'id'>) }))
      .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'youtube_uploads');
  }
}

export async function listUserMetadata(uid: string): Promise<Record<string, MetadataDoc>> {
  try {
    const q = query(collection(db, 'metadata'), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    const map: Record<string, MetadataDoc> = {};
    for (const d of snap.docs) {
      const m = { id: d.id, ...(d.data() as Omit<MetadataDoc, 'id'>) };
      map[m.storyId] = m;
    }
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'metadata');
  }
}

export async function listUserFinalVideos(uid: string): Promise<Record<string, FinalVideoDoc>> {
  try {
    const q = query(collection(db, 'final_videos'), where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    const map: Record<string, FinalVideoDoc> = {};
    for (const d of snap.docs) {
      const v = { id: d.id, ...(d.data() as Omit<FinalVideoDoc, 'id'>) };
      map[v.storyId] = v;
    }
    return map;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'final_videos');
  }
}

// ---------- Standalone YouTube Shorts ----------

export async function listUserShorts(uid: string): Promise<YouTubeShortDoc[]> {
  try {
    const q = query(collection(db, 'youtube_shorts'), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<YouTubeShortDoc, 'id'>) }))
      .sort((a, b) => toMillis(b.updatedAt ?? b.createdAt) - toMillis(a.updatedAt ?? a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'youtube_shorts');
  }
}

export async function saveYouTubeShort(
  uid: string,
  shortId: string | null,
  payload: Omit<YouTubeShortDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<YouTubeShortDoc> {
  const docId = shortId && /^[a-zA-Z0-9_-]{1,128}$/.test(shortId) ? shortId : makeId('short');
  const path = `youtube_shorts/${docId}`;
  const ref = doc(db, 'youtube_shorts', docId);
  try {
    const fields = {
      title: clampStr(payload.title || 'Triple Circuit Quick Short', 140),
      topic: clampStr(payload.topic || '', 300),
      vibe: clampStr(payload.vibe || '', 80),
      language: payload.language === 'English' ? ('English' as const) : ('Tamil' as const),
      targetDurationSec: Math.min(60, Math.max(20, Math.round(Number(payload.targetDurationSec) || 20))),
      voiceJ: clampStr(payload.voiceJ || ORIGINAL_CHARACTERS[0].defaultTamilVoice, 100),
      voiceJK: clampStr(
        payload.voiceJK ||
          ORIGINAL_CHARACTERS.find((o) => o.code === 'MEERA')?.defaultTamilVoice ||
          'Aoede (Tamil Playful)',
        100,
      ),
      hook: clampStr(payload.hook || '', 500),
      fullScript: clampStr(payload.fullScript || '', 5000),
      punchline: clampStr(payload.punchline || '', 500),
      clipsJson: clampStr(payload.clipsJson || '[]', 48000),
      sourceClipsJson: clampStr(payload.sourceClipsJson || '[]', 12000),
      renderFilename: clampStr(payload.renderFilename || '', 260),
      renderDurationSec: Math.min(180, Math.max(0, Number(payload.renderDurationSec) || 0)),
      renderWidth: Math.min(4320, Math.max(0, Math.round(Number(payload.renderWidth) || 0))),
      renderHeight: Math.min(7680, Math.max(0, Math.round(Number(payload.renderHeight) || 0))),
      renderFps: Math.min(120, Math.max(0, Number(payload.renderFps) || 0)),
      renderSizeBytes: Math.min(536870912, Math.max(0, Math.round(Number(payload.renderSizeBytes) || 0))),
      seoTitle: clampStr(payload.seoTitle || '', 100),
      description: clampStr(payload.description || '', 5000),
      tags: (payload.tags || []).slice(0, 30).map((t) => clampStr(String(t), 80)).filter(Boolean),
      hashtags: (payload.hashtags || []).slice(0, 20).map((h) => clampStr(String(h), 60)).filter(Boolean),
      privacyStatus: payload.privacyStatus || 'public',
      publishMode: payload.publishMode || 'now',
      scheduledAtUtc: clampStr(payload.scheduledAtUtc || '', 64),
      approved: Boolean(payload.approved),
      approvedAt: clampStr(payload.approvedAt || '', 64),
      status: payload.status || 'draft',
      youtubeVideoId: clampStr(payload.youtubeVideoId || '', 40),
      youtubeUrl: clampStr(payload.youtubeUrl || '', 200),
      errorMessage: clampStr(payload.errorMessage || '', 2000),
      updatedAt: serverTimestamp(),
    };
    const existing = shortId ? await getDoc(ref) : null;
    if (existing && existing.exists()) {
      await updateDoc(ref, fields);
      return { id: docId, ownerId: uid, ...fields };
    }
    await setDoc(ref, { ownerId: uid, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteYouTubeShortDoc(shortId: string): Promise<void> {
  const path = `youtube_shorts/${shortId}`;
  try {
    await deleteDoc(doc(db, 'youtube_shorts', shortId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- J & JK 6-Panel Funny Meme Comics ----------

export async function listUserMemeComics(uid: string): Promise<MemeComicDoc[]> {
  try {
    const q = query(collection(db, 'meme_comics'), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<MemeComicDoc, 'id'>) }))
      .sort((a, b) => toMillis(b.updatedAt ?? b.createdAt) - toMillis(a.updatedAt ?? a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'meme_comics');
  }
}

export async function saveMemeComic(
  uid: string,
  comicId: string | null,
  payload: Omit<MemeComicDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<MemeComicDoc> {
  const docId = comicId && /^[a-zA-Z0-9_-]{1,128}$/.test(comicId) ? comicId : makeId('meme');
  const path = `meme_comics/${docId}`;
  const ref = doc(db, 'meme_comics', docId);
  try {
    const fields = {
      title: clampStr(payload.title || 'Triple Circuit Funny Comic', 120),
      topic: clampStr(payload.topic || '', 280),
      category: clampStr(payload.category || 'Everyday Relatable', 80),
      punchlineSummary: clampStr(payload.punchlineSummary || '', 260),
      panelsJson: clampStr(payload.panelsJson || '[]', 32000),
      communityCaption: clampStr(payload.communityCaption || '', 500),
      hashtags: cleanStrList(payload.hashtags, 15, 50),
      masterImagePrompt: clampStr(payload.masterImagePrompt || '', 8000),
      status:
        payload.status === 'ready' || payload.status === 'posted'
          ? payload.status
          : ('draft' as const),
      updatedAt: serverTimestamp(),
    };
    const existing = comicId ? await getDoc(ref) : null;
    if (existing && existing.exists()) {
      await updateDoc(ref, fields);
      return { id: docId, ownerId: uid, ...fields };
    }
    await setDoc(ref, { ownerId: uid, ...fields, createdAt: serverTimestamp() });
    return { id: docId, ownerId: uid, ...fields };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteMemeComicDoc(comicId: string): Promise<void> {
  const path = `meme_comics/${comicId}`;
  try {
    await deleteDoc(doc(db, 'meme_comics', comicId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

