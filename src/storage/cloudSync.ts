import {
  User,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { encodeWav } from '../audio/exporter';
import { computeWaveformPeaks } from '../audio/dsp';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import {
  AudioAsset,
  Clip,
  CloudProjectSummary,
  CustomFxPreset,
  MasterEffects,
  SampleRateOption,
  StudioProject,
  Track,
  TrackEffects,
} from '../types/studio';

const RAW_CHUNK_BYTES = 240_000; // ~320,000 base64 chars (< 400,000 rules limit)
const MAX_CHUNKS = 60;

function sanitizeId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, i + step);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  await ensureUserProfile(cred.user);
  return cred.user;
}

export async function signOutStudio(): Promise<void> {
  await signOut(auth);
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const displayName = (user.displayName || user.email || 'Studio Creator').slice(0, 100);
    const email = (user.email || 'user@waveforge.app').slice(0, 150);

    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL) {
        payload.photoURL = user.photoURL.slice(0, 500);
      }
      await setDoc(ref, payload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        email,
        updatedAt: serverTimestamp(),
      };
      if (user.photoURL) {
        updatePayload.photoURL = user.photoURL.slice(0, 500);
      }
      await updateDoc(ref, updatePayload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function downsampleBufferIfNeeded(
  buffer: AudioBuffer,
  maxBytes: number
): Promise<AudioBuffer> {
  // Estimate 16-bit WAV size
  const estBytes = buffer.length * buffer.numberOfChannels * 2 + 44;
  if (estBytes <= maxBytes) return buffer;

  // Downsample to 22050 Hz mono for long podcast cloud storage efficiency
  const targetRate = 22050;
  const targetLength = Math.max(1, Math.floor(buffer.duration * targetRate));
  const offline = new OfflineAudioContext(1, targetLength, targetRate);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0);
  return offline.startRendering();
}

export async function saveProjectToCloud(
  project: StudioProject,
  assets: Record<string, AudioAsset>,
  onStatus?: (msg: string) => void
): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to save projects to Cloud Storage.');
  }

  await ensureUserProfile(user);

  const projectId = sanitizeId(project.id);
  const projectPath = `projects/${projectId}`;
  const projectRef = doc(db, 'projects', projectId);

  const durationSec = project.clips.reduce(
    (max, c) => Math.max(max, c.startTime + c.duration),
    0
  );

  const sanitizedMaster: MasterEffects = {
    eqLow: Math.max(-24, Math.min(24, project.masterEffects.eqLow)),
    eqMid: Math.max(-24, Math.min(24, project.masterEffects.eqMid)),
    eqHigh: Math.max(-24, Math.min(24, project.masterEffects.eqHigh)),
    compThreshold: Math.max(-60, Math.min(0, project.masterEffects.compThreshold)),
    compRatio: Math.max(1, Math.min(20, project.masterEffects.compRatio)),
    limiterEnabled: Boolean(project.masterEffects.limiterEnabled),
    masterGain: Math.max(0, Math.min(2, project.masterEffects.masterGain)),
  };

  onStatus?.('Saving project metadata...');
  try {
    const existingSnap = await getDoc(projectRef);
    if (!existingSnap.exists()) {
      await setDoc(projectRef, {
        id: projectId,
        ownerId: user.uid,
        title: (project.title || 'Untitled Session').slice(0, 120),
        sampleRate: project.sampleRate,
        bpm: Math.max(30, Math.min(300, project.bpm)),
        durationSec: Math.max(0, Math.min(7200, durationSec)),
        trackCount: Math.min(32, project.tracks.length),
        masterEffects: sanitizedMaster,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(projectRef, {
        title: (project.title || 'Untitled Session').slice(0, 120),
        sampleRate: project.sampleRate,
        bpm: Math.max(30, Math.min(300, project.bpm)),
        durationSec: Math.max(0, Math.min(7200, durationSec)),
        trackCount: Math.min(32, project.tracks.length),
        masterEffects: sanitizedMaster,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, projectPath);
  }

  // Sync tracks
  onStatus?.('Syncing tracks & FX chains...');
  const tracksPath = `projects/${projectId}/tracks`;
  try {
    const existingTracksSnap = await getDocs(
      query(collection(db, tracksPath), where('ownerId', '==', user.uid), limit(64))
    );
    const existingTrackMap = new Map(existingTracksSnap.docs.map((d) => [d.id, d]));
    const currentTrackIds = new Set(project.tracks.map((t) => sanitizeId(t.id)));

    const batch = writeBatch(db);
    for (const [oldId, oldDoc] of existingTrackMap) {
      if (!currentTrackIds.has(oldId)) {
        batch.delete(oldDoc.ref);
      }
    }

    for (let idx = 0; idx < project.tracks.length; idx++) {
      const t = project.tracks[idx];
      const trackId = sanitizeId(t.id);
      const tRef = doc(db, tracksPath, trackId);
      const fx: TrackEffects = {
        eqLow: Math.max(-24, Math.min(24, t.effects.eqLow)),
        eqMid: Math.max(-24, Math.min(24, t.effects.eqMid)),
        eqHigh: Math.max(-24, Math.min(24, t.effects.eqHigh)),
        compThreshold: Math.max(-60, Math.min(0, t.effects.compThreshold)),
        compRatio: Math.max(1, Math.min(20, t.effects.compRatio)),
        reverbMix: Math.max(0, Math.min(1, t.effects.reverbMix)),
        reverbDecay: Math.max(0.1, Math.min(8, t.effects.reverbDecay)),
        delayTimeMs: Math.max(10, Math.min(2000, t.effects.delayTimeMs)),
        delayFeedback: Math.max(0, Math.min(0.9, t.effects.delayFeedback)),
        delayMix: Math.max(0, Math.min(1, t.effects.delayMix)),
        noiseReductionDb: Math.max(0, Math.min(36, t.effects.noiseReductionDb)),
        noiseSensitivity: Math.max(0.5, Math.min(4, t.effects.noiseSensitivity)),
        highPassHz: Math.max(0, Math.min(300, t.effects.highPassHz)),
      };

      if (existingTrackMap.has(trackId)) {
        batch.update(tRef, {
          name: (t.name || 'Track').slice(0, 80),
          color: t.color.slice(0, 32),
          order: idx,
          volume: Math.max(0, Math.min(2, t.volume)),
          pan: Math.max(-1, Math.min(1, t.pan)),
          muted: Boolean(t.muted),
          solo: Boolean(t.solo),
          effects: fx,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(tRef, {
          id: trackId,
          projectId,
          ownerId: user.uid,
          name: (t.name || 'Track').slice(0, 80),
          color: t.color.slice(0, 32),
          order: idx,
          volume: Math.max(0, Math.min(2, t.volume)),
          pan: Math.max(-1, Math.min(1, t.pan)),
          muted: Boolean(t.muted),
          solo: Boolean(t.solo),
          effects: fx,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, tracksPath);
  }

  // Upload unique audio chunks first (only if chunk 0 doesn't already exist)
  const usedAssets = Array.from(new Set(project.clips.map((c) => c.assetId)))
    .map((id) => assets[id])
    .filter((a): a is AudioAsset => Boolean(a));

  const assetChunkCounts = new Map<string, number>();
  const chunksPath = `projects/${projectId}/chunks`;

  for (let aIdx = 0; aIdx < usedAssets.length; aIdx++) {
    const asset = usedAssets[aIdx];
    const safeAssetId = sanitizeId(asset.id);
    onStatus?.(`Uploading audio ${aIdx + 1}/${usedAssets.length}: ${asset.name}...`);

    const firstChunkId = `${safeAssetId}_0`;
    try {
      const checkSnap = await getDoc(doc(db, chunksPath, firstChunkId));
      const maxPayloadBytes = RAW_CHUNK_BYTES * MAX_CHUNKS;
      const packedBuffer = await downsampleBufferIfNeeded(asset.buffer, maxPayloadBytes);
      const wavBlob = encodeWav(packedBuffer, 16);
      const bytes = new Uint8Array(await wavBlob.arrayBuffer());
      const chunkCount = Math.min(MAX_CHUNKS, Math.max(1, Math.ceil(bytes.length / RAW_CHUNK_BYTES)));
      assetChunkCounts.set(asset.id, chunkCount);

      if (!checkSnap.exists()) {
        for (let i = 0; i < chunkCount; i++) {
          const slice = bytes.subarray(i * RAW_CHUNK_BYTES, (i + 1) * RAW_CHUNK_BYTES);
          const b64 = uint8ToBase64(slice);
          const chunkId = `${safeAssetId}_${i}`;
          await setDoc(doc(db, chunksPath, chunkId), {
            projectId,
            ownerId: user.uid,
            assetId: safeAssetId,
            chunkIndex: i,
            data: b64,
            createdAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, chunksPath);
    }
  }

  // Sync clips
  onStatus?.('Syncing timeline clips...');
  const clipsPath = `projects/${projectId}/clips`;
  try {
    const existingClipsSnap = await getDocs(
      query(collection(db, clipsPath), where('ownerId', '==', user.uid), limit(150))
    );
    const existingClipMap = new Map(existingClipsSnap.docs.map((d) => [d.id, d]));
    const currentClipIds = new Set(project.clips.map((c) => sanitizeId(c.id)));

    const batch = writeBatch(db);
    for (const [oldId, oldDoc] of existingClipMap) {
      if (!currentClipIds.has(oldId)) {
        batch.delete(oldDoc.ref);
      }
    }

    for (const c of project.clips) {
      const asset = assets[c.assetId];
      if (!asset) continue;
      const clipId = sanitizeId(c.id);
      const trackId = sanitizeId(c.trackId);
      const assetId = sanitizeId(c.assetId);
      const cRef = doc(db, clipsPath, clipId);
      const peaks = (asset.peaks.length > 0 ? asset.peaks : computeWaveformPeaks(asset.buffer, 100)).slice(0, 120);
      const chunkCount = assetChunkCounts.get(c.assetId) ?? 1;

      if (existingClipMap.has(clipId)) {
        batch.update(cRef, {
          trackId,
          name: (c.name || 'Clip').slice(0, 100),
          startTime: Math.max(0, c.startTime),
          offset: Math.max(0, c.offset),
          duration: Math.max(0.01, c.duration),
          sourceDuration: Math.max(0.01, c.sourceDuration),
          gain: Math.max(0, Math.min(4, c.gain)),
          fadeIn: Math.max(0, c.fadeIn),
          fadeOut: Math.max(0, c.fadeOut),
          assetId,
          chunkCount,
          mimeType: 'audio/wav',
          peaks,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(cRef, {
          id: clipId,
          projectId,
          trackId,
          ownerId: user.uid,
          name: (c.name || 'Clip').slice(0, 100),
          startTime: Math.max(0, c.startTime),
          offset: Math.max(0, c.offset),
          duration: Math.max(0.01, c.duration),
          sourceDuration: Math.max(0.01, c.sourceDuration),
          gain: Math.max(0, Math.min(4, c.gain)),
          fadeIn: Math.max(0, c.fadeIn),
          fadeOut: Math.max(0, c.fadeOut),
          sampleRate: asset.sampleRate,
          channels: Math.min(2, Math.max(1, asset.channels)),
          assetId,
          chunkCount,
          mimeType: 'audio/wav',
          peaks,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, clipsPath);
  }
}

export async function listCloudProjects(): Promise<CloudProjectSummary[]> {
  const user = auth.currentUser;
  if (!user) return [];
  const path = 'projects';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', user.uid),
      orderBy('updatedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now();
      return {
        id: d.id,
        title: String(data.title || 'Untitled'),
        sampleRate: (data.sampleRate as SampleRateOption) || 48000,
        bpm: Number(data.bpm || 120),
        durationSec: Number(data.durationSec || 0),
        trackCount: Number(data.trackCount || 0),
        updatedAt: ts,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadCloudProject(
  projectId: string,
  audioCtx: AudioContext,
  onStatus?: (msg: string) => void
): Promise<{ project: StudioProject; assets: Record<string, AudioAsset> }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required to load cloud projects.');

  const safeId = sanitizeId(projectId);
  const projectPath = `projects/${safeId}`;
  let projectData: Record<string, unknown>;

  onStatus?.('Downloading project session...');
  try {
    const pSnap = await getDoc(doc(db, 'projects', safeId));
    if (!pSnap.exists()) throw new Error('Cloud project not found.');
    projectData = pSnap.data();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, projectPath);
  }

  const tracksPath = `projects/${safeId}/tracks`;
  let tracks: Track[] = [];
  try {
    const tSnap = await getDocs(
      query(collection(db, tracksPath), where('ownerId', '==', user.uid), limit(64))
    );
    tracks = tSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: String(data.id),
          name: String(data.name),
          color: String(data.color || '#2DD4BF'),
          order: Number(data.order || 0),
          volume: Number(data.volume ?? 1),
          pan: Number(data.pan ?? 0),
          muted: Boolean(data.muted),
          solo: Boolean(data.solo),
          armed: false,
          effects: data.effects as TrackEffects,
        };
      })
      .sort((a, b) => a.order - b.order);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, tracksPath);
  }

  const clipsPath = `projects/${safeId}/clips`;
  let clips: Clip[] = [];
  const assetMeta = new Map<string, { name: string; peaks: number[] }>();
  try {
    const cSnap = await getDocs(
      query(collection(db, clipsPath), where('ownerId', '==', user.uid), limit(150))
    );
    clips = cSnap.docs.map((d) => {
      const data = d.data();
      const assetId = String(data.assetId);
      assetMeta.set(assetId, {
        name: String(data.name || 'Audio Clip'),
        peaks: Array.isArray(data.peaks) ? (data.peaks as number[]) : [],
      });
      return {
        id: String(data.id),
        trackId: String(data.trackId),
        assetId,
        name: String(data.name || 'Audio Clip'),
        startTime: Number(data.startTime || 0),
        offset: Number(data.offset || 0),
        duration: Number(data.duration || 1),
        sourceDuration: Number(data.sourceDuration || 1),
        gain: Number(data.gain ?? 1),
        fadeIn: Number(data.fadeIn ?? 0),
        fadeOut: Number(data.fadeOut ?? 0),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, clipsPath);
  }

  // Download & reconstruct audio chunks
  onStatus?.('Reconstructing cloud audio tracks...');
  const chunksPath = `projects/${safeId}/chunks`;
  const assets: Record<string, AudioAsset> = {};
  try {
    const chSnap = await getDocs(
      query(collection(db, chunksPath), where('ownerId', '==', user.uid), limit(400))
    );
    const grouped = new Map<string, { index: number; data: string }[]>();
    for (const d of chSnap.docs) {
      const data = d.data();
      const assetId = String(data.assetId);
      const list = grouped.get(assetId) ?? [];
      list.push({ index: Number(data.chunkIndex), data: String(data.data) });
      grouped.set(assetId, list);
    }

    for (const [assetId, parts] of grouped) {
      parts.sort((a, b) => a.index - b.index);
      const byteArrays = parts.map((p) => base64ToUint8(p.data));
      const totalLen = byteArrays.reduce((sum, arr) => sum + arr.length, 0);
      const merged = new Uint8Array(totalLen);
      let off = 0;
      for (const arr of byteArrays) {
        merged.set(arr, off);
        off += arr.length;
      }
      const decoded = await audioCtx.decodeAudioData(merged.buffer.slice(0));
      const meta = assetMeta.get(assetId);
      assets[assetId] = {
        id: assetId,
        name: meta?.name || 'Cloud Audio',
        buffer: decoded,
        peaks: meta?.peaks?.length ? meta.peaks : computeWaveformPeaks(decoded, 120),
        sampleRate: decoded.sampleRate,
        channels: decoded.numberOfChannels,
        duration: decoded.duration,
        noiseProfile: null,
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, chunksPath);
  }

  const project: StudioProject = {
    id: safeId,
    title: String(projectData.title || 'Cloud Session'),
    sampleRate: (projectData.sampleRate as SampleRateOption) || 48000,
    bpm: Number(projectData.bpm || 120),
    tracks,
    clips,
    masterEffects: projectData.masterEffects as MasterEffects,
    updatedAt: Date.now(),
  };

  return { project, assets };
}

export async function deleteCloudProject(projectId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const safeId = sanitizeId(projectId);

  const subPaths = ['chunks', 'clips', 'tracks'];
  for (const sub of subPaths) {
    const subPath = `projects/${safeId}/${sub}`;
    try {
      const snap = await getDocs(
        query(collection(db, subPath), where('ownerId', '==', user.uid), limit(400))
      );
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      if (!snap.empty) await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, subPath);
    }
  }

  const projectPath = `projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'projects', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, projectPath);
  }
}

function sanitizeTrackEffects(fx: TrackEffects): TrackEffects {
  return {
    eqLow: Math.max(-24, Math.min(24, fx.eqLow)),
    eqMid: Math.max(-24, Math.min(24, fx.eqMid)),
    eqHigh: Math.max(-24, Math.min(24, fx.eqHigh)),
    compThreshold: Math.max(-60, Math.min(0, fx.compThreshold)),
    compRatio: Math.max(1, Math.min(20, fx.compRatio)),
    reverbMix: Math.max(0, Math.min(1, fx.reverbMix)),
    reverbDecay: Math.max(0.1, Math.min(8, fx.reverbDecay)),
    delayTimeMs: Math.max(10, Math.min(2000, fx.delayTimeMs)),
    delayFeedback: Math.max(0, Math.min(0.9, fx.delayFeedback)),
    delayMix: Math.max(0, Math.min(1, fx.delayMix)),
    noiseReductionDb: Math.max(0, Math.min(36, fx.noiseReductionDb)),
    noiseSensitivity: Math.max(0.5, Math.min(4, fx.noiseSensitivity)),
    highPassHz: Math.max(0, Math.min(300, fx.highPassHz)),
  };
}

export async function saveCustomPresetToCloud(preset: CustomFxPreset): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  await ensureUserProfile(user);

  const safeId = sanitizeId(preset.id);
  const path = `users/${user.uid}/presets/${safeId}`;
  const ref = doc(db, `users/${user.uid}/presets`, safeId);
  const cleanName = (preset.name || 'Custom Voice').trim().slice(0, 60) || 'Custom Voice';
  const cleanFx = sanitizeTrackEffects(preset.effects);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: safeId,
        ownerId: user.uid,
        name: cleanName,
        effects: cleanFx,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: cleanName,
        effects: cleanFx,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listCustomPresetsFromCloud(): Promise<CustomFxPreset[]> {
  const user = auth.currentUser;
  if (!user) return [];
  const path = `users/${user.uid}/presets`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', user.uid),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now();
      return {
        id: String(data.id),
        name: String(data.name || 'Custom Voice'),
        effects: data.effects as TrackEffects,
        updatedAt: ts,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteCustomPresetFromCloud(presetId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const safeId = sanitizeId(presetId);
  const path = `users/${user.uid}/presets/${safeId}`;
  try {
    await deleteDoc(doc(db, `users/${user.uid}/presets`, safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

