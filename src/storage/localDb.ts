import { AudioAsset, StudioProject } from '../types/studio';
import { computeWaveformPeaks } from '../audio/dsp';

const DB_NAME = 'waveforge_studio_db';
const DB_VERSION = 1;
const PROJECT_STORE = 'projects';
const ASSET_STORE = 'assets';

interface StoredAssetRecord {
  id: string;
  name: string;
  sampleRate: number;
  channels: number;
  duration: number;
  channelArrays: ArrayBuffer[];
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PROJECT_STORE)) {
        db.createObjectStore(PROJECT_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(ASSET_STORE)) {
        db.createObjectStore(ASSET_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalProject(
  project: StudioProject,
  assets: Record<string, AudioAsset>
): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction([PROJECT_STORE, ASSET_STORE], 'readwrite');
    tx.objectStore(PROJECT_STORE).put(project);

    const usedAssetIds = new Set(project.clips.map((c) => c.assetId));
    const assetStore = tx.objectStore(ASSET_STORE);

    for (const assetId of usedAssetIds) {
      const asset = assets[assetId];
      if (!asset) continue;
      const channelArrays: ArrayBuffer[] = [];
      for (let ch = 0; ch < asset.buffer.numberOfChannels; ch++) {
        const data = asset.buffer.getChannelData(ch);
        const copy = new Float32Array(data.length);
        copy.set(data);
        channelArrays.push(copy.buffer);
      }
      const record: StoredAssetRecord = {
        id: asset.id,
        name: asset.name,
        sampleRate: asset.sampleRate,
        channels: asset.channels,
        duration: asset.duration,
        channelArrays,
      };
      assetStore.put(record);
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('Local IndexedDB save skipped:', err);
  }
}

export async function loadLatestLocalProject(
  ctx: AudioContext
): Promise<{ project: StudioProject; assets: Record<string, AudioAsset> } | null> {
  try {
    const db = await openDb();
    const projects = await new Promise<StudioProject[]>((resolve, reject) => {
      const tx = db.transaction(PROJECT_STORE, 'readonly');
      const req = tx.objectStore(PROJECT_STORE).getAll();
      req.onsuccess = () => resolve((req.result as StudioProject[]) || []);
      req.onerror = () => reject(req.error);
    });

    if (projects.length === 0) {
      db.close();
      return null;
    }

    projects.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const latest = projects[0];

    const assets: Record<string, AudioAsset> = {};
    const neededIds = Array.from(new Set(latest.clips.map((c) => c.assetId)));

    for (const assetId of neededIds) {
      const rec = await new Promise<StoredAssetRecord | undefined>((resolve) => {
        const tx = db.transaction(ASSET_STORE, 'readonly');
        const req = tx.objectStore(ASSET_STORE).get(assetId);
        req.onsuccess = () => resolve(req.result as StoredAssetRecord | undefined);
        req.onerror = () => resolve(undefined);
      });

      if (rec && rec.channelArrays?.length > 0) {
        const firstArr = new Float32Array(rec.channelArrays[0]);
        const buffer = ctx.createBuffer(
          rec.channels,
          firstArr.length,
          rec.sampleRate
        );
        for (let ch = 0; ch < rec.channels; ch++) {
          const chData = new Float32Array(rec.channelArrays[ch]);
          buffer.getChannelData(ch).set(chData);
        }
        assets[rec.id] = {
          id: rec.id,
          name: rec.name,
          buffer,
          peaks: computeWaveformPeaks(buffer, 120),
          sampleRate: rec.sampleRate,
          channels: rec.channels,
          duration: buffer.duration,
          noiseProfile: null,
        };
      }
    }

    db.close();
    return { project: latest, assets };
  } catch {
    return null;
  }
}
