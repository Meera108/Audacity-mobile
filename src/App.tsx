import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from './firebase';
import {
  applySpectralNoiseReduction,
  captureNoiseProfile,
  computeWaveformPeaks,
  normalizeAudioBuffer,
  reverseAudioBuffer,
} from './audio/dsp';
import { studioEngine } from './audio/engine';
import { CloudProjectsModal } from './components/CloudProjectsModal';
import { EffectsDrawer } from './components/EffectsDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExportModal } from './components/ExportModal';
import { TimelineWorkspace } from './components/TimelineWorkspace';
import { TopBar } from './components/TopBar';
import { TransportDock } from './components/TransportDock';
import {
  deleteCustomPresetFromCloud,
  listCustomPresetsFromCloud,
  saveCustomPresetToCloud,
} from './storage/cloudSync';
import { loadLatestLocalProject, saveLocalProject } from './storage/localDb';
import {
  loadDefaultPresetId,
  loadLocalCustomPresets,
  loadLocalMicSettings,
  saveDefaultPresetId,
  saveLocalCustomPresets,
  saveLocalMicSettings,
} from './storage/preferences';
import {
  AudioAsset,
  Clip,
  CustomFxPreset,
  DEFAULT_MASTER_EFFECTS,
  DEFAULT_TRACK_EFFECTS,
  MasterEffects,
  MicSettings,
  StudioProject,
  TimeSelection,
  ToolMode,
  Track,
  TRACK_COLORS,
  TrackEffects,
} from './types/studio';

function createInitialProject(): StudioProject {
  const now = Date.now();
  return {
    id: `proj_${now}`,
    title: 'Podcast & Music Session',
    sampleRate: 48000,
    bpm: 120,
    tracks: [
      {
        id: 'track_vocal_1',
        name: 'Lead Vocal / Mic',
        color: TRACK_COLORS[0],
        order: 0,
        volume: 1.0,
        pan: 0,
        muted: false,
        solo: false,
        armed: true,
        effects: { ...DEFAULT_TRACK_EFFECTS },
      },
      {
        id: 'track_music_2',
        name: 'Music / Beat',
        color: TRACK_COLORS[1],
        order: 1,
        volume: 0.85,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        effects: { ...DEFAULT_TRACK_EFFECTS, highPassHz: 30 },
      },
    ],
    clips: [],
    masterEffects: { ...DEFAULT_MASTER_EFFECTS },
    updatedAt: now,
  };
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [project, setProject] = useState<StudioProject>(createInitialProject);
  const [assets, setAssets] = useState<Record<string, AudioAsset>>({});
  const [undoStack, setUndoStack] = useState<StudioProject[]>([]);
  const [redoStack, setRedoStack] = useState<StudioProject[]>([]);

  const [selectedTrackId, setSelectedTrackId] = useState<string | null>('track_vocal_1');
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selection, setSelection] = useState<TimeSelection | null>(null);
  const [toolMode, setToolMode] = useState<ToolMode>('select');
  const [pixelsPerSecond, setPixelsPerSecond] = useState<number>(64);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [countInRemaining, setCountInRemaining] = useState<number | null>(null);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [recordingStartSec, setRecordingStartSec] = useState(0);
  const [recordingDurationSec, setRecordingDurationSec] = useState(0);
  const [liveRecordPeaks, setLiveRecordPeaks] = useState<number[]>([]);
  const [meterLevel, setMeterLevel] = useState(0);
  const [meterPeakDb, setMeterPeakDb] = useState(-96);

  const [micSettings, setMicSettings] = useState<MicSettings>(loadLocalMicSettings);
  const [customPresets, setCustomPresets] = useState<CustomFxPreset[]>(loadLocalCustomPresets);
  const [defaultPresetId, setDefaultPresetId] = useState<string | null>(loadDefaultPresetId);

  const [effectsOpen, setEffectsOpen] = useState<boolean>(() => window.innerWidth >= 1024);
  const [exportOpen, setExportOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importTargetTrackRef = useRef<string | undefined>(undefined);
  const playbackAnchorRef = useRef<{ wallMs: number; offsetSec: number; endSec: number }>({
    wallMs: 0,
    offsetSec: 0,
    endSec: 0,
  });
  const recordStartWallRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const fxRestartTimerRef = useRef<number | null>(null);
  const localSaveTimerRef = useRef<number | null>(null);
  const hasHydratedLocalRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Auth listener + sync custom voice presets from Cloud when signed in
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        try {
          const cloudPresets = await listCustomPresetsFromCloud();
          if (cloudPresets.length > 0) {
            setCustomPresets((local) => {
              const map = new Map<string, CustomFxPreset>();
              local.forEach((p) => map.set(p.id, p));
              cloudPresets.forEach((p) => map.set(p.id, p));
              const merged = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
              saveLocalCustomPresets(merged);
              return merged;
            });
          }
        } catch {
          // ignore if offline
        }
      }
    });
    return unsub;
  }, []);

  // Restore local IndexedDB session once
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ctx = studioEngine.getContext();
      const saved = await loadLatestLocalProject(ctx);
      if (!cancelled && saved && saved.project.tracks.length > 0) {
        setProject(saved.project);
        setAssets(saved.assets);
        setSelectedTrackId(saved.project.tracks[0].id);
      }
      hasHydratedLocalRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced auto-save to IndexedDB
  useEffect(() => {
    if (!hasHydratedLocalRef.current) return;
    if (localSaveTimerRef.current) window.clearTimeout(localSaveTimerRef.current);
    localSaveTimerRef.current = window.setTimeout(() => {
      saveLocalProject(project, assets);
    }, 1500);
    return () => {
      if (localSaveTimerRef.current) window.clearTimeout(localSaveTimerRef.current);
    };
  }, [project, assets]);

  const commitProjectChange = useCallback(
    (updater: (prev: StudioProject) => StudioProject, pushHistory = true) => {
      setProject((prev) => {
        const next = updater(prev);
        const stamped = { ...next, updatedAt: Date.now() };
        if (pushHistory) {
          setUndoStack((u) => [...u.slice(-24), prev]);
          setRedoStack([]);
        }
        return stamped;
      });
    },
    []
  );

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, project]);
    setProject(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, project]);
    setProject(next);
  };

  const stopAllTransport = useCallback(() => {
    studioEngine.stopPlayback();
    setIsPlaying(false);
    setMeterLevel(0);
    setMeterPeakDb(-96);
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startPlaybackAt = useCallback(
    (fromSec: number, tracksOverride?: Track[], masterOverride?: MasterEffects) => {
      const tracksToUse = tracksOverride ?? project.tracks;
      const masterToUse = masterOverride ?? project.masterEffects;

      const maxEnd = project.clips.reduce(
        (m, c) => Math.max(m, c.startTime + c.duration),
        0
      );
      if (maxEnd <= 0.01) {
        showToast('Add or record an audio clip first.');
        return;
      }

      const rangeActive = selection && selection.end - selection.start > 0.08;
      const startAt = rangeActive && fromSec < selection!.start ? selection!.start : fromSec;
      const endAt = rangeActive ? selection!.end : maxEnd + 0.5;

      studioEngine.startPlayback(
        tracksToUse,
        project.clips,
        assets,
        masterToUse,
        startAt,
        rangeActive ? selection!.end : null
      );
      playbackAnchorRef.current = {
        wallMs: performance.now(),
        offsetSec: startAt,
        endSec: endAt,
      };
      setPlayheadSec(startAt);
      setIsPlaying(true);
    },
    [project.tracks, project.clips, project.masterEffects, assets, selection, showToast]
  );

  const handleTogglePlay = useCallback(() => {
    if (isRecording) return;
    if (isPlaying) {
      stopAllTransport();
    } else {
      startPlaybackAt(playheadSec);
    }
  }, [isRecording, isPlaying, playheadSec, startPlaybackAt, stopAllTransport]);

  // Animation loop for playback playhead + live recording waveform & meters
  useEffect(() => {
    if (!isPlaying && !isRecording) return;

    const tick = () => {
      if (isRecording) {
        const elapsed = (performance.now() - recordStartWallRef.current) / 1000;
        setRecordingDurationSec(elapsed);
        setPlayheadSec(recordingStartSec + elapsed);
        const { level, peakDb, peaks } = studioEngine.getInputMeterAndLivePeaks();
        setMeterLevel(level);
        setMeterPeakDb(peakDb);
        setLiveRecordPeaks([...peaks]);
      } else if (isPlaying) {
        const elapsed = (performance.now() - playbackAnchorRef.current.wallMs) / 1000;
        const current = playbackAnchorRef.current.offsetSec + elapsed;
        if (current >= playbackAnchorRef.current.endSec) {
          stopAllTransport();
          setPlayheadSec(selection ? selection.start : 0);
          return;
        }
        setPlayheadSec(current);
        const { level, peakDb } = studioEngine.getMasterMeter();
        setMeterLevel(level);
        setMeterPeakDb(peakDb);
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isPlaying, isRecording, recordingStartSec, selection, stopAllTransport]);

  // Recording handler (with optional 3s count-in + multi-track overdub playback)
  const beginActualRecording = useCallback(async () => {
    let armedTrack = project.tracks.find((t) => t.armed);
    if (!armedTrack) {
      armedTrack = project.tracks.find((t) => t.id === selectedTrackId) || project.tracks[0];
      if (armedTrack) {
        const targetId = armedTrack.id;
        commitProjectChange(
          (p) => ({
            ...p,
            tracks: p.tracks.map((t) => ({ ...t, armed: t.id === targetId })),
          }),
          false
        );
      }
    }
    if (!armedTrack) return;

    try {
      await studioEngine.startRecording(micSettings);
      const startAt = playheadSec;
      setRecordingStartSec(startAt);
      setRecordingDurationSec(0);
      setLiveRecordPeaks([]);
      recordStartWallRef.current = performance.now();
      setIsRecording(true);

      // Overdub: play non-armed tracks while recording if clips exist
      const hasOtherClips = project.clips.some((c) => c.trackId !== armedTrack!.id);
      if (hasOtherClips) {
        const overdubTracks = project.tracks.map((t) =>
          t.id === armedTrack!.id ? { ...t, muted: true } : t
        );
        studioEngine.startPlayback(
          overdubTracks,
          project.clips,
          assets,
          project.masterEffects,
          startAt,
          null
        );
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? `Mic access needed: ${err.message}`
          : 'Unable to access microphone.'
      );
    }
  }, [project.tracks, project.clips, project.masterEffects, assets, selectedTrackId, micSettings, playheadSec, commitProjectChange, showToast]);

  const handleToggleRecord = useCallback(async () => {
    if (isRecording) {
      studioEngine.stopPlayback();
      const armedTrack =
        project.tracks.find((t) => t.armed) ||
        project.tracks.find((t) => t.id === selectedTrackId) ||
        project.tracks[0];

      const asset = await studioEngine.stopRecording(
        armedTrack ? `${armedTrack.name} Take` : 'Recorded Take'
      );
      setIsRecording(false);
      setMeterLevel(0);
      setMeterPeakDb(-96);

      if (asset && armedTrack) {
        setAssets((prev) => ({ ...prev, [asset.id]: asset }));
        const newClip: Clip = {
          id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          trackId: armedTrack.id,
          assetId: asset.id,
          name: `Take ${project.clips.length + 1}`,
          startTime: recordingStartSec,
          offset: 0,
          duration: asset.duration,
          sourceDuration: asset.duration,
          gain: 1.0,
          fadeIn: 0.01,
          fadeOut: 0.01,
        };
        commitProjectChange((p) => ({
          ...p,
          clips: [...p.clips, newClip],
        }));
        setSelectedClipId(newClip.id);
        setSelectedTrackId(armedTrack.id);
        setPlayheadSec(recordingStartSec + asset.duration);
        showToast(`Recorded ${asset.duration.toFixed(1)}s take`);
      }
      return;
    }

    if (isPlaying) {
      stopAllTransport();
    }

    if (micSettings.countIn) {
      for (let c = 3; c >= 1; c--) {
        setCountInRemaining(c);
        await new Promise((r) => setTimeout(r, 750));
      }
      setCountInRemaining(null);
    }

    await beginActualRecording();
  }, [
    isRecording,
    isPlaying,
    micSettings.countIn,
    project.tracks,
    project.clips.length,
    selectedTrackId,
    recordingStartSec,
    stopAllTransport,
    beginActualRecording,
    commitProjectChange,
    showToast,
  ]);

  // Import local audio files
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    let targetTrackId = importTargetTrackRef.current || selectedTrackId || project.tracks[0]?.id;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const asset = await studioEngine.decodeFile(file, file.name.replace(/\.[^/.]+$/, ''));
        setAssets((prev) => ({ ...prev, [asset.id]: asset }));

        commitProjectChange((p) => {
          let tracks = p.tracks;
          let trackIdToUse = targetTrackId;

          const existingOnTrack = p.clips.filter((c) => c.trackId === trackIdToUse);
          if (!trackIdToUse || (i > 0 && existingOnTrack.length > 0)) {
            const newTrackId = `track_${Date.now()}_${i}`;
            const newTrack: Track = {
              id: newTrackId,
              name: asset.name.slice(0, 24),
              color: TRACK_COLORS[tracks.length % TRACK_COLORS.length],
              order: tracks.length,
              volume: 1.0,
              pan: 0,
              muted: false,
              solo: false,
              armed: false,
              effects: { ...DEFAULT_TRACK_EFFECTS },
            };
            tracks = [...tracks, newTrack];
            trackIdToUse = newTrackId;
          }

          const newClip: Clip = {
            id: `clip_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
            trackId: trackIdToUse!,
            assetId: asset.id,
            name: asset.name,
            startTime: existingOnTrack.length === 0 ? 0 : playheadSec,
            offset: 0,
            duration: asset.duration,
            sourceDuration: asset.duration,
            gain: 1.0,
            fadeIn: 0,
            fadeOut: 0,
          };

          setSelectedClipId(newClip.id);
          setSelectedTrackId(trackIdToUse!);
          return {
            ...p,
            tracks,
            clips: [...p.clips, newClip],
          };
        });
        showToast(`Imported ${file.name}`);
      } catch {
        showToast(`Could not decode ${file.name}`);
      }
    }
    e.target.value = '';
  };

  const handleLoadStarterMix = () => {
    stopAllTransport();
    const { voiceAsset, beatAsset } = studioEngine.createStarterDemoAssets();
    setAssets((prev) => ({
      ...prev,
      [voiceAsset.id]: voiceAsset,
      [beatAsset.id]: beatAsset,
    }));

    commitProjectChange((p) => {
      const t1 = p.tracks[0] || {
        id: 'track_vocal_1',
        name: 'Lead Vocal / Synth',
        color: TRACK_COLORS[0],
        order: 0,
        volume: 1.0,
        pan: 0,
        muted: false,
        solo: false,
        armed: true,
        effects: { ...DEFAULT_TRACK_EFFECTS },
      };
      const t2 = p.tracks[1] || {
        id: 'track_music_2',
        name: 'Studio Beat 120 BPM',
        color: TRACK_COLORS[1],
        order: 1,
        volume: 0.85,
        pan: 0,
        muted: false,
        solo: false,
        armed: false,
        effects: { ...DEFAULT_TRACK_EFFECTS, highPassHz: 30 },
      };

      const c1: Clip = {
        id: `clip_demo_1_${Date.now()}`,
        trackId: t1.id,
        assetId: voiceAsset.id,
        name: voiceAsset.name,
        startTime: 0,
        offset: 0,
        duration: voiceAsset.duration,
        sourceDuration: voiceAsset.duration,
        gain: 1.0,
        fadeIn: 0.05,
        fadeOut: 0.25,
      };
      const c2: Clip = {
        id: `clip_demo_2_${Date.now()}`,
        trackId: t2.id,
        assetId: beatAsset.id,
        name: beatAsset.name,
        startTime: 0,
        offset: 0,
        duration: beatAsset.duration,
        sourceDuration: beatAsset.duration,
        gain: 0.9,
        fadeIn: 0.02,
        fadeOut: 0.35,
      };
      setSelectedTrackId(t1.id);
      setSelectedClipId(c1.id);
      return {
        ...p,
        tracks: [t1, t2, ...p.tracks.slice(2)],
        clips: [c1, c2],
      };
    });
    setPlayheadSec(0);
    showToast('Loaded multi-track starter session (includes room hum to test Denoise)');
  };

  // Track & FX mutations with live playback refresh
  const scheduleLiveFxRestart = useCallback(
    (nextTracks: Track[], nextMaster: MasterEffects) => {
      if (!isPlaying) return;
      if (fxRestartTimerRef.current) window.clearTimeout(fxRestartTimerRef.current);
      fxRestartTimerRef.current = window.setTimeout(() => {
        const elapsed = (performance.now() - playbackAnchorRef.current.wallMs) / 1000;
        const curr = playbackAnchorRef.current.offsetSec + elapsed;
        startPlaybackAt(curr, nextTracks, nextMaster);
      }, 120);
    },
    [isPlaying, startPlaybackAt]
  );

  const handleUpdateTrack = (trackId: string, patch: Partial<Track>) => {
    let updatedTracks: Track[] = [];
    commitProjectChange((p) => {
      updatedTracks = p.tracks.map((t) => {
        if (patch.armed === true && t.id !== trackId) {
          return { ...t, armed: false };
        }
        return t.id === trackId ? { ...t, ...patch } : t;
      });
      return { ...p, tracks: updatedTracks };
    }, false);
    if (
      'volume' in patch ||
      'pan' in patch ||
      'muted' in patch ||
      'solo' in patch
    ) {
      scheduleLiveFxRestart(updatedTracks, project.masterEffects);
    }
  };

  const handleUpdateTrackEffects = (trackId: string, patch: Partial<TrackEffects>) => {
    let updatedTracks: Track[] = [];
    commitProjectChange((p) => {
      updatedTracks = p.tracks.map((t) =>
        t.id === trackId ? { ...t, effects: { ...t.effects, ...patch } } : t
      );
      return { ...p, tracks: updatedTracks };
    }, false);
    scheduleLiveFxRestart(updatedTracks, project.masterEffects);
  };

  const handleUpdateMasterEffects = (patch: Partial<MasterEffects>) => {
    let nextMaster = project.masterEffects;
    commitProjectChange((p) => {
      nextMaster = { ...p.masterEffects, ...patch };
      return { ...p, masterEffects: nextMaster };
    }, false);
    scheduleLiveFxRestart(project.tracks, nextMaster);
  };

  // Clip Editing Actions
  const handleSplitClipAtPlayhead = (clipId: string) => {
    const clip = project.clips.find((c) => c.id === clipId);
    if (!clip) return;
    if (playheadSec <= clip.startTime + 0.08 || playheadSec >= clip.startTime + clip.duration - 0.08) {
      showToast('Move the playhead inside the clip to split it.');
      return;
    }

    const leftDur = playheadSec - clip.startTime;
    const rightDur = clip.duration - leftDur;

    const leftClip: Clip = {
      ...clip,
      duration: leftDur,
      fadeOut: Math.min(clip.fadeOut, leftDur / 2),
    };
    const rightClip: Clip = {
      ...clip,
      id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      startTime: playheadSec,
      offset: clip.offset + leftDur,
      duration: rightDur,
      fadeIn: Math.min(clip.fadeIn, rightDur / 2),
    };

    commitProjectChange((p) => ({
      ...p,
      clips: p.clips.flatMap((c) => (c.id === clipId ? [leftClip, rightClip] : [c])),
    }));
    setSelectedClipId(rightClip.id);
    showToast('Clip split at playhead');
  };

  const handleTrimClipToSelection = (clipId: string) => {
    if (!selection || selection.end - selection.start < 0.1) return;
    const clip = project.clips.find((c) => c.id === clipId);
    if (!clip) return;

    const newStart = Math.max(clip.startTime, selection.start);
    const newEnd = Math.min(clip.startTime + clip.duration, selection.end);
    if (newEnd - newStart < 0.1) {
      showToast('Selection range does not overlap the selected clip.');
      return;
    }

    const deltaStart = newStart - clip.startTime;
    commitProjectChange((p) => ({
      ...p,
      clips: p.clips.map((c) =>
        c.id === clipId
          ? {
              ...c,
              startTime: newStart,
              offset: c.offset + deltaStart,
              duration: newEnd - newStart,
            }
          : c
      ),
    }));
    showToast('Trimmed clip to selected range');
  };

  const handleNormalizeClip = (clipId: string) => {
    const clip = project.clips.find((c) => c.id === clipId);
    if (!clip) return;
    const asset = assets[clip.assetId];
    if (!asset) return;

    const ctx = studioEngine.getContext();
    const normBuf = normalizeAudioBuffer(ctx, asset.buffer, -1.0);
    const newAssetId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newAsset: AudioAsset = {
      ...asset,
      id: newAssetId,
      buffer: normBuf,
      peaks: computeWaveformPeaks(normBuf, 120),
    };
    setAssets((prev) => ({ ...prev, [newAssetId]: newAsset }));
    commitProjectChange((p) => ({
      ...p,
      clips: p.clips.map((c) => (c.id === clipId ? { ...c, assetId: newAssetId } : c)),
    }));
    showToast('Normalized clip peak to -1.0 dBFS');
  };

  const handleReverseClip = (clipId: string) => {
    const clip = project.clips.find((c) => c.id === clipId);
    if (!clip) return;
    const asset = assets[clip.assetId];
    if (!asset) return;

    const ctx = studioEngine.getContext();
    const revBuf = reverseAudioBuffer(ctx, asset.buffer);
    const newAssetId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newAsset: AudioAsset = {
      ...asset,
      id: newAssetId,
      buffer: revBuf,
      peaks: computeWaveformPeaks(revBuf, 120),
    };
    setAssets((prev) => ({ ...prev, [newAssetId]: newAsset }));
    commitProjectChange((p) => ({
      ...p,
      clips: p.clips.map((c) => (c.id === clipId ? { ...c, assetId: newAssetId } : c)),
    }));
    showToast('Reversed clip audio');
  };

  const handleCaptureNoiseProfile = (assetId: string, fromSelection: boolean) => {
    const asset = assets[assetId];
    if (!asset) return;
    let startSec: number | undefined;
    let endSec: number | undefined;
    if (fromSelection && selection && selectedClipId) {
      const clip = project.clips.find((c) => c.id === selectedClipId);
      if (clip && clip.assetId === assetId) {
        startSec = Math.max(0, selection.start - clip.startTime + clip.offset);
        endSec = Math.min(asset.duration, selection.end - clip.startTime + clip.offset);
      }
    }
    const profile = captureNoiseProfile(asset.buffer, startSec, endSec);
    setAssets((prev) => ({
      ...prev,
      [assetId]: { ...asset, noiseProfile: profile },
    }));
    studioEngine.clearDenoisedCache();
  };

  const handleBakeNoiseReduction = (clipId: string, trackEffects: TrackEffects) => {
    const clip = project.clips.find((c) => c.id === clipId);
    if (!clip) return;
    const asset = assets[clip.assetId];
    if (!asset) return;

    const ctx = studioEngine.getContext();
    const cleanBuf = applySpectralNoiseReduction(
      ctx,
      asset.buffer,
      asset.noiseProfile ?? null,
      trackEffects.noiseReductionDb,
      trackEffects.noiseSensitivity
    );
    const newAssetId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newAsset: AudioAsset = {
      ...asset,
      id: newAssetId,
      buffer: cleanBuf,
      peaks: computeWaveformPeaks(cleanBuf, 120),
      noiseProfile: null,
    };

    setAssets((prev) => ({ ...prev, [newAssetId]: newAsset }));
    commitProjectChange((p) => ({
      ...p,
      clips: p.clips.map((c) => (c.id === clipId ? { ...c, assetId: newAssetId } : c)),
      tracks: p.tracks.map((t) =>
        t.id === clip.trackId
          ? { ...t, effects: { ...t.effects, noiseReductionDb: 0 } }
          : t
      ),
    }));
    studioEngine.clearDenoisedCache();
    showToast('Spectral noise reduction baked into clip waveform');
  };

  // Keyboard shortcuts (Space Play/Pause, Cmd/Ctrl+Z Undo, Delete/Backspace Clip)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipId) {
        e.preventDefault();
        commitProjectChange((p) => ({
          ...p,
          clips: p.clips.filter((c) => c.id !== selectedClipId),
        }));
        setSelectedClipId(null);
        showToast('Clip deleted');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, undoStack, redoStack, selectedClipId, commitProjectChange, showToast]);

  const activeTrack =
    project.tracks.find((t) => t.id === selectedTrackId) || project.tracks[0] || null;
  const selectedClip = project.clips.find((c) => c.id === selectedClipId) || null;
  const selectedAsset =
    (selectedClip && assets[selectedClip.assetId]) ||
    (activeTrack &&
      (() => {
        const firstClip = project.clips.find((c) => c.trackId === activeTrack.id);
        return firstClip ? assets[firstClip.assetId] : null;
      })()) ||
    null;

  return (
    <ErrorBoundary>
      <div className="h-[100dvh] flex flex-col bg-[#0B0E14] text-slate-100 overflow-hidden">
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.ogg,.m4a,.flac,.aac,.webm"
          multiple
          onChange={handleFileChange}
          className="hidden"
        />

        <TopBar
          activeSection={cloudOpen ? 'cloud' : effectsOpen ? 'effects' : 'studio'}
          onSelectSection={(sec) => {
            if (sec === 'effects') {
              setCloudOpen(false);
              setEffectsOpen((v) => !v);
            } else if (sec === 'cloud') {
              setCloudOpen(true);
            } else {
              setCloudOpen(false);
            }
          }}
          onImportClick={() => {
            importTargetTrackRef.current = selectedTrackId ?? undefined;
            fileInputRef.current?.click();
          }}
          onExportClick={() => setExportOpen(true)}
        />

        {/* Workspace Row */}
        <div className="flex-1 flex min-h-0 relative">
          <TimelineWorkspace
            tracks={project.tracks}
            clips={project.clips}
            assets={assets}
            playheadSec={playheadSec}
            pixelsPerSecond={pixelsPerSecond}
            selectedClipId={selectedClipId}
            selectedTrackId={selectedTrackId}
            selection={selection}
            toolMode={toolMode}
            isRecording={isRecording}
            recordingStartSec={recordingStartSec}
            liveRecordPeaks={liveRecordPeaks}
            recordingDurationSec={recordingDurationSec}
            onSetToolMode={setToolMode}
            onScrub={(t) => {
              setPlayheadSec(t);
              if (isPlaying) startPlaybackAt(t);
            }}
            onSetSelection={setSelection}
            onSelectClip={(clipId, trackId) => {
              setSelectedClipId(clipId);
              if (trackId) setSelectedTrackId(trackId);
            }}
            onSelectTrack={(trackId) => setSelectedTrackId(trackId)}
            onUpdateTrack={handleUpdateTrack}
            onDeleteTrack={(trackId) => {
              if (project.tracks.length <= 1) return;
              commitProjectChange((p) => ({
                ...p,
                tracks: p.tracks.filter((t) => t.id !== trackId),
                clips: p.clips.filter((c) => c.trackId !== trackId),
              }));
              if (selectedTrackId === trackId) {
                setSelectedTrackId(project.tracks.find((t) => t.id !== trackId)?.id ?? null);
              }
            }}
            onOpenTrackFx={(trackId) => {
              setSelectedTrackId(trackId);
              setEffectsOpen(true);
            }}
            onAddTrack={() => {
              const id = `track_${Date.now()}`;
              const defPreset = customPresets.find((cp) => cp.id === defaultPresetId);
              const initialFx = defPreset ? { ...defPreset.effects } : { ...DEFAULT_TRACK_EFFECTS };
              commitProjectChange((p) => ({
                ...p,
                tracks: [
                  ...p.tracks,
                  {
                    id,
                    name: `Track ${p.tracks.length + 1}`,
                    color: TRACK_COLORS[p.tracks.length % TRACK_COLORS.length],
                    order: p.tracks.length,
                    volume: 1.0,
                    pan: 0,
                    muted: false,
                    solo: false,
                    armed: false,
                    effects: initialFx,
                  },
                ],
              }));
              setSelectedTrackId(id);
            }}
            onImportAudio={(trackId) => {
              importTargetTrackRef.current = trackId;
              fileInputRef.current?.click();
            }}
            onLoadStarterMix={handleLoadStarterMix}
            onMoveClip={(clipId, newStart) => {
              commitProjectChange(
                (p) => ({
                  ...p,
                  clips: p.clips.map((c) =>
                    c.id === clipId ? { ...c, startTime: newStart } : c
                  ),
                }),
                false
              );
            }}
            onTrimClip={(clipId, newOffset, newDuration, newStartTime) => {
              commitProjectChange(
                (p) => ({
                  ...p,
                  clips: p.clips.map((c) =>
                    c.id === clipId
                      ? { ...c, offset: newOffset, duration: newDuration, startTime: newStartTime }
                      : c
                  ),
                }),
                false
              );
            }}
            onSplitClipAtPlayhead={handleSplitClipAtPlayhead}
            onDuplicateClip={(clipId) => {
              const src = project.clips.find((c) => c.id === clipId);
              if (!src) return;
              const dup: Clip = {
                ...src,
                id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                startTime: src.startTime + src.duration + 0.1,
              };
              commitProjectChange((p) => ({ ...p, clips: [...p.clips, dup] }));
              setSelectedClipId(dup.id);
            }}
            onDeleteClip={(clipId) => {
              commitProjectChange((p) => ({
                ...p,
                clips: p.clips.filter((c) => c.id !== clipId),
              }));
              if (selectedClipId === clipId) setSelectedClipId(null);
              showToast('Clip deleted');
            }}
            onUpdateClip={(clipId, patch) => {
              commitProjectChange((p) => ({
                ...p,
                clips: p.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
              }));
            }}
            onNormalizeClip={handleNormalizeClip}
            onReverseClip={handleReverseClip}
            onTrimClipToSelection={handleTrimClipToSelection}
            onZoomIn={() => setPixelsPerSecond((z) => Math.min(200, Math.round(z * 1.25)))}
            onZoomOut={() => setPixelsPerSecond((z) => Math.max(4, Math.floor(z / 1.3)))}
            onFitTimeline={(visibleWidthPx) => {
              const maxEnd = project.clips.reduce(
                (m, c) => Math.max(m, c.startTime + c.duration),
                0
              );
              if (maxEnd <= 0.1) return;
              const fitPps = Math.max(4, Math.min(180, (visibleWidthPx - 24) / maxEnd));
              setPixelsPerSecond(fitPps);
            }}
          />

          <EffectsDrawer
            open={effectsOpen}
            track={activeTrack}
            selectedClip={selectedClip}
            selectedAsset={selectedAsset}
            selection={selection}
            masterEffects={project.masterEffects}
            customPresets={customPresets}
            defaultPresetId={defaultPresetId}
            onClose={() => setEffectsOpen(false)}
            onUpdateTrack={handleUpdateTrack}
            onUpdateTrackEffects={handleUpdateTrackEffects}
            onUpdateMasterEffects={handleUpdateMasterEffects}
            onCaptureNoiseProfile={handleCaptureNoiseProfile}
            onBakeNoiseReduction={handleBakeNoiseReduction}
            onSaveCustomPreset={async (name, effects) => {
              const preset: CustomFxPreset = {
                id: `preset_${Date.now()}`,
                name,
                effects: { ...effects },
                updatedAt: Date.now(),
              };
              const next = [preset, ...customPresets];
              setCustomPresets(next);
              saveLocalCustomPresets(next);
              if (user) {
                try {
                  await saveCustomPresetToCloud(preset);
                  showToast(`Saved "${name}" to device & Cloud`);
                } catch {
                  showToast(`Saved "${name}" on this device`);
                }
              } else {
                showToast(`Saved "${name}" on this device`);
              }
            }}
            onDeleteCustomPreset={async (presetId) => {
              const next = customPresets.filter((p) => p.id !== presetId);
              setCustomPresets(next);
              saveLocalCustomPresets(next);
              if (defaultPresetId === presetId) {
                setDefaultPresetId(null);
                saveDefaultPresetId(null);
              }
              if (user) {
                deleteCustomPresetFromCloud(presetId).catch(() => {});
              }
              showToast('Preset deleted');
            }}
            onSetDefaultPreset={(presetId) => {
              setDefaultPresetId(presetId);
              saveDefaultPresetId(presetId);
              showToast(presetId ? 'Default preset set for new tracks' : 'Default preset cleared');
            }}
          />
        </div>

        <TransportDock
          isPlaying={isPlaying}
          isRecording={isRecording}
          countInRemaining={countInRemaining}
          playheadSec={playheadSec}
          meterLevel={meterLevel}
          meterPeakDb={meterPeakDb}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          micSettings={micSettings}
          onTogglePlay={handleTogglePlay}
          onStop={() => {
            if (isRecording) {
              handleToggleRecord();
            } else {
              stopAllTransport();
              setPlayheadSec(0);
            }
          }}
          onRewind={() => {
            setPlayheadSec(0);
            if (isPlaying) startPlaybackAt(0);
          }}
          onToggleRecord={handleToggleRecord}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onZoomIn={() => setPixelsPerSecond((z) => Math.min(200, Math.round(z * 1.25)))}
          onZoomOut={() => setPixelsPerSecond((z) => Math.max(20, Math.round(z / 1.25)))}
          onUpdateMicSettings={(patch) =>
            setMicSettings((prev) => {
              const next = { ...prev, ...patch };
              saveLocalMicSettings(next);
              return next;
            })
          }
          onOpenEffects={() => setEffectsOpen((v) => !v)}
          onOpenCloud={() => setCloudOpen(true)}
        />

        <ExportModal
          open={exportOpen}
          projectTitle={project.title}
          defaultSampleRate={project.sampleRate}
          tracks={project.tracks}
          clips={project.clips}
          assets={assets}
          masterEffects={project.masterEffects}
          selection={selection}
          onClose={() => setExportOpen(false)}
        />

        <CloudProjectsModal
          open={cloudOpen}
          user={user}
          project={project}
          assets={assets}
          onClose={() => setCloudOpen(false)}
          onRenameProject={(title) =>
            commitProjectChange((p) => ({ ...p, title }), false)
          }
          onLoadProject={(loadedProj, loadedAssets) => {
            stopAllTransport();
            setProject(loadedProj);
            setAssets(loadedAssets);
            setSelectedTrackId(loadedProj.tracks[0]?.id ?? null);
            setSelectedClipId(null);
            setPlayheadSec(0);
            setUndoStack([]);
            setRedoStack([]);
            showToast(`Loaded "${loadedProj.title}" from Cloud`);
          }}
          onNewProject={() => {
            stopAllTransport();
            const fresh = createInitialProject();
            const defPreset = customPresets.find((cp) => cp.id === defaultPresetId);
            if (defPreset && fresh.tracks[0]) {
              fresh.tracks[0].effects = { ...defPreset.effects };
            }
            setProject(fresh);
            setAssets({});
            setSelectedTrackId(fresh.tracks[0].id);
            setSelectedClipId(null);
            setPlayheadSec(0);
            setUndoStack([]);
            setRedoStack([]);
            showToast('Started new studio session');
          }}
        />

        {/* Quiet Non-Blocking Action Feedback Toast */}
        {toastMsg && (
          <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#182030] border border-slate-700 text-xs font-medium text-slate-100 shadow-xl pointer-events-none">
            {toastMsg}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
