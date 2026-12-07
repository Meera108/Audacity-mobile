export type SampleRateOption = 44100 | 48000 | 96000;

export type ExportFormat =
  | 'wav-16'
  | 'wav-24'
  | 'wav-32'
  | 'mp3-320'
  | 'mp3-192'
  | 'webm-opus';

export type ToolMode = 'select' | 'move' | 'range';

export interface TrackEffects {
  eqLow: number;          // -18 to +18 dB (100 Hz)
  eqMid: number;          // -18 to +18 dB (1000 Hz)
  eqHigh: number;         // -18 to +18 dB (6500 Hz)
  compThreshold: number;  // -50 to 0 dB
  compRatio: number;      // 1 to 20
  reverbMix: number;      // 0 to 1
  reverbDecay: number;    // 0.2 to 6.0 sec
  delayTimeMs: number;    // 20 to 1500 ms
  delayFeedback: number;  // 0 to 0.85
  delayMix: number;       // 0 to 1
  noiseReductionDb: number;  // 0 to 36 dB
  noiseSensitivity: number;  // 0.5 to 4.0
  highPassHz: number;        // 0 to 250 Hz
}

export interface MasterEffects {
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  compThreshold: number;
  compRatio: number;
  limiterEnabled: boolean;
  masterGain: number; // 0 to 2.0
}

export interface AudioAsset {
  id: string;
  name: string;
  buffer: AudioBuffer;
  peaks: number[]; // 120 normalized overview peaks for cloud preview
  sampleRate: number;
  channels: number;
  duration: number;
  noiseProfile?: Float32Array | null;
}

export interface Clip {
  id: string;
  trackId: string;
  assetId: string;
  name: string;
  startTime: number;      // Position on timeline in seconds
  offset: number;         // Start offset inside source AudioBuffer in seconds
  duration: number;       // Visible/playable clip length in seconds
  sourceDuration: number; // Total duration of underlying AudioBuffer
  gain: number;           // 0 to 3.0
  fadeIn: number;         // Seconds
  fadeOut: number;        // Seconds
}

export interface Track {
  id: string;
  name: string;
  color: string;
  order: number;
  volume: number; // 0 to 1.5
  pan: number;    // -1 to +1
  muted: boolean;
  solo: boolean;
  armed: boolean;
  effects: TrackEffects;
}

export interface StudioProject {
  id: string;
  title: string;
  sampleRate: SampleRateOption;
  bpm: number;
  tracks: Track[];
  clips: Clip[];
  masterEffects: MasterEffects;
  updatedAt: number;
}

export interface CloudProjectSummary {
  id: string;
  title: string;
  sampleRate: SampleRateOption;
  bpm: number;
  durationSec: number;
  trackCount: number;
  updatedAt: number;
}

export interface TimeSelection {
  start: number;
  end: number;
}

export interface ExportOptions {
  format: ExportFormat;
  sampleRate: SampleRateOption;
  channels: 1 | 2;
  normalize: boolean;
  rangeOnly: boolean;
}

export interface ExportResult {
  blob: Blob;
  filename: string;
  peakDb: number;
  rmsDb: number;
  durationSec: number;
  byteSize: number;
}

export interface MicSettings {
  rawStudioMode: boolean; // Disables browser AEC/AGC for clean studio mics
  countIn: boolean;       // 3-2-1 count-in before recording
  monitorInput: boolean;  // Live headphone monitor (off by default to prevent speaker feedback)
}

export interface CustomFxPreset {
  id: string;
  name: string;
  effects: TrackEffects;
  updatedAt: number;
}

export const DEFAULT_TRACK_EFFECTS: TrackEffects = {
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  compThreshold: -18,
  compRatio: 2.5,
  reverbMix: 0,
  reverbDecay: 1.4,
  delayTimeMs: 280,
  delayFeedback: 0.3,
  delayMix: 0,
  noiseReductionDb: 0,
  noiseSensitivity: 1.6,
  highPassHz: 80,
};

export const DEFAULT_MASTER_EFFECTS: MasterEffects = {
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  compThreshold: -14,
  compRatio: 2.0,
  limiterEnabled: true,
  masterGain: 1.0,
};

export const TRACK_COLORS = [
  '#2DD4BF', // Teal
  '#F59E0B', // Amber
  '#38BDF8', // Sky
  '#FB7185', // Rose
  '#A78BFA', // Violet
  '#34D399', // Emerald
];
