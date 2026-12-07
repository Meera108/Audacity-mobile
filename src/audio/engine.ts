import {
  AudioAsset,
  Clip,
  MasterEffects,
  MicSettings,
  Track,
} from '../types/studio';
import { applySpectralNoiseReduction, computeWaveformPeaks } from './dsp';
import { buildMasterChain, buildTrackChain } from './exporter';

interface ActivePlaybackNode {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Real-Time Web Audio Playback & Low-Latency Microphone Recording Engine
 */
export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterAnalyser: AnalyserNode | null = null;
  private masterChain: { input: AudioNode; gainNode: GainNode } | null = null;
  private activeSources: ActivePlaybackNode[] = [];
  private denoisedCache = new Map<string, AudioBuffer>();

  // Live recording state
  private mediaStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private micProcessor: ScriptProcessorNode | null = null;
  private micMonitorGain: GainNode | null = null;
  private recordedChunks: Float32Array[] = [];
  private recordSampleRate = 48000;
  private isRecordingFlag = false;
  private livePeaks: number[] = [];

  public getContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public async decodeFile(file: File | Blob, name: string): Promise<AudioAsset> {
    const ctx = this.getContext();
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const id = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return {
      id,
      name,
      buffer: audioBuffer,
      peaks: computeWaveformPeaks(audioBuffer, 120),
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      duration: audioBuffer.duration,
      noiseProfile: null,
    };
  }

  public stopPlayback(): void {
    for (const item of this.activeSources) {
      try {
        item.source.stop();
        item.source.disconnect();
        item.gain.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources = [];
  }

  public startPlayback(
    tracks: Track[],
    clips: Clip[],
    assets: Record<string, AudioAsset>,
    masterEffects: MasterEffects,
    playheadSec: number,
    loopEndSec?: number | null
  ): void {
    this.stopPlayback();
    const ctx = this.getContext();

    this.masterAnalyser = ctx.createAnalyser();
    this.masterAnalyser.fftSize = 1024;
    this.masterAnalyser.smoothingTimeConstant = 0.72;

    this.masterChain = buildMasterChain(ctx, masterEffects, this.masterAnalyser);
    this.masterAnalyser.connect(ctx.destination);

    const anySolo = tracks.some((t) => t.solo);
    const activeTracks = tracks.filter((t) => (anySolo ? t.solo : !t.muted));
    const startAudioTime = ctx.currentTime + 0.03;

    for (const track of activeTracks) {
      const trackClips = clips.filter((c) => c.trackId === track.id && assets[c.assetId]);
      if (trackClips.length === 0) continue;

      const chain = buildTrackChain(ctx, track, this.masterChain.input);

      for (const clip of trackClips) {
        const asset = assets[clip.assetId];
        if (!asset) continue;

        const clipEnd = clip.startTime + clip.duration;
        if (clipEnd <= playheadSec) continue;
        if (loopEndSec && clip.startTime >= loopEndSec) continue;

        let playBuffer = asset.buffer;
        if (track.effects.noiseReductionDb > 0.5) {
          const cacheKey = `${track.id}:${asset.id}:${track.effects.noiseReductionDb}:${track.effects.noiseSensitivity}`;
          const cached = this.denoisedCache.get(cacheKey);
          if (cached) {
            playBuffer = cached;
          } else {
            playBuffer = applySpectralNoiseReduction(
              ctx,
              asset.buffer,
              asset.noiseProfile ?? null,
              track.effects.noiseReductionDb,
              track.effects.noiseSensitivity
            );
            this.denoisedCache.set(cacheKey, playBuffer);
          }
        }

        const src = ctx.createBufferSource();
        src.buffer = playBuffer;

        const clipGain = ctx.createGain();
        const delta = clip.startTime - playheadSec;
        const when = delta >= 0 ? startAudioTime + delta : startAudioTime;
        const cutFromStart = delta < 0 ? -delta : 0;
        const offsetInBuffer = Math.min(playBuffer.duration, clip.offset + cutFromStart);
        let playDur = Math.min(playBuffer.duration - offsetInBuffer, clip.duration - cutFromStart);

        if (loopEndSec && clip.startTime + cutFromStart + playDur > loopEndSec) {
          playDur = Math.max(0, loopEndSec - (clip.startTime + cutFromStart));
        }
        if (playDur <= 0.005) continue;

        const baseGain = clip.gain;
        clipGain.gain.setValueAtTime(baseGain, when);

        if (clip.fadeIn > 0.01 && cutFromStart < clip.fadeIn) {
          const startLvl = (cutFromStart / clip.fadeIn) * baseGain;
          clipGain.gain.setValueAtTime(Math.max(0.0001, startLvl), when);
          clipGain.gain.linearRampToValueAtTime(
            baseGain,
            Math.min(when + playDur, when + (clip.fadeIn - cutFromStart))
          );
        }

        if (clip.fadeOut > 0.01) {
          const fadeOutStart = when + Math.max(0, playDur - clip.fadeOut);
          clipGain.gain.setValueAtTime(baseGain, fadeOutStart);
          clipGain.gain.linearRampToValueAtTime(0.0001, when + playDur);
        }

        src.connect(clipGain);
        clipGain.connect(chain.input);
        src.start(when, offsetInBuffer, playDur);
        this.activeSources.push({ source: src, gain: clipGain });
      }
    }
  }

  public clearDenoisedCache(): void {
    this.denoisedCache.clear();
  }

  /**
   * Reads real-time master output level (0..1) and peak dBFS
   */
  public getMasterMeter(): { level: number; peakDb: number } {
    if (!this.masterAnalyser) return { level: 0, peakDb: -96 };
    const data = new Float32Array(this.masterAnalyser.fftSize);
    this.masterAnalyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
    const peakDb = peak > 1e-6 ? 20 * Math.log10(peak) : -96;
    const normalized = Math.max(0, Math.min(1, (peakDb + 54) / 54));
    return { level: normalized, peakDb };
  }

  /**
   * Starts live microphone PCM capture + real-time AnalyserNode waveform stream
   */
  public async startRecording(micSettings: MicSettings): Promise<void> {
    if (this.isRecordingFlag) return;
    const ctx = this.getContext();

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: !micSettings.rawStudioMode,
        noiseSuppression: !micSettings.rawStudioMode,
        autoGainControl: !micSettings.rawStudioMode,
        channelCount: 1,
      },
    });

    this.recordSampleRate = ctx.sampleRate;
    this.recordedChunks = [];
    this.livePeaks = [];
    this.isRecordingFlag = true;

    this.micSource = ctx.createMediaStreamSource(this.mediaStream);
    this.micAnalyser = ctx.createAnalyser();
    this.micAnalyser.fftSize = 1024;
    this.micAnalyser.smoothingTimeConstant = 0.35;

    // ScriptProcessorNode captures exact lossless Float32 PCM reliably across all mobile browsers (iOS Safari + Android Chrome)
    this.micProcessor = ctx.createScriptProcessor(2048, 1, 1);
    this.micMonitorGain = ctx.createGain();
    this.micMonitorGain.gain.value = micSettings.monitorInput ? 0.85 : 0;

    this.micProcessor.onaudioprocess = (event) => {
      if (!this.isRecordingFlag) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.recordedChunks.push(copy);

      let maxPeak = 0;
      for (let i = 0; i < input.length; i++) {
        const a = Math.abs(input[i]);
        if (a > maxPeak) maxPeak = a;
      }
      this.livePeaks.push(maxPeak);
    };

    this.micSource.connect(this.micAnalyser);
    this.micAnalyser.connect(this.micProcessor);
    this.micProcessor.connect(this.micMonitorGain);
    this.micMonitorGain.connect(ctx.destination);
  }

  public getInputMeterAndLivePeaks(): { level: number; peakDb: number; peaks: number[] } {
    if (!this.micAnalyser) {
      return { level: 0, peakDb: -96, peaks: this.livePeaks };
    }
    const data = new Float32Array(this.micAnalyser.fftSize);
    this.micAnalyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
    const peakDb = peak > 1e-6 ? 20 * Math.log10(peak) : -96;
    const level = Math.max(0, Math.min(1, (peakDb + 54) / 54));
    return { level, peakDb, peaks: this.livePeaks };
  }

  public async stopRecording(trackName: string): Promise<AudioAsset | null> {
    if (!this.isRecordingFlag) return null;
    this.isRecordingFlag = false;

    try {
      this.micProcessor?.disconnect();
      this.micMonitorGain?.disconnect();
      this.micAnalyser?.disconnect();
      this.micSource?.disconnect();
      this.mediaStream?.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }

    this.micProcessor = null;
    this.micMonitorGain = null;
    this.micAnalyser = null;
    this.micSource = null;
    this.mediaStream = null;

    const totalSamples = this.recordedChunks.reduce((acc, c) => acc + c.length, 0);
    if (totalSamples < 512) {
      this.recordedChunks = [];
      return null;
    }

    const ctx = this.getContext();
    const audioBuffer = ctx.createBuffer(1, totalSamples, this.recordSampleRate);
    const channelData = audioBuffer.getChannelData(0);
    let offset = 0;
    for (const chunk of this.recordedChunks) {
      channelData.set(chunk, offset);
      offset += chunk.length;
    }
    this.recordedChunks = [];

    const id = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return {
      id,
      name: trackName,
      buffer: audioBuffer,
      peaks: computeWaveformPeaks(audioBuffer, 120),
      sampleRate: audioBuffer.sampleRate,
      channels: 1,
      duration: audioBuffer.duration,
      noiseProfile: null,
    };
  }

  /**
   * Generates a crisp multi-track starter podcast/beat demo session using pure synthesis
   * so users can immediately test multi-track editing, EQ, reverb, noise reduction & export.
   */
  public createStarterDemoAssets(): { voiceAsset: AudioAsset; beatAsset: AudioAsset } {
    const ctx = this.getContext();
    const sr = ctx.sampleRate;
    const duration = 8.0;
    const length = Math.floor(sr * duration);

    // 1. Warm Spoken-Style / Melodic Synth Pad + Subtle Room Hum (great to test Noise Reduction!)
    const voiceBuf = ctx.createBuffer(1, length, sr);
    const vData = voiceBuf.getChannelData(0);
    const notes = [220, 277.18, 329.63, 293.66, 246.94, 220, 196, 220];
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const seg = Math.floor(t) % notes.length;
      const localT = t - Math.floor(t);
      const env = localT < 0.08 ? localT / 0.08 : Math.exp(-2.8 * (localT - 0.08));
      const freq = notes[seg];
      const tone =
        (Math.sin(2 * Math.PI * freq * t) * 0.42 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.16 +
          Math.sin(2 * Math.PI * freq * 3 * t) * 0.06) *
        env *
        0.55;
      // Subtle 60Hz hum + light room hiss so user can test Spectral Noise Reduction live
      const roomNoise =
        (Math.random() * 2 - 1) * 0.012 + Math.sin(2 * Math.PI * 60 * t) * 0.008;
      vData[i] = tone + roomNoise;
    }

    // 2. Crisp Groove Beat (Kick + Hi-hat + Bass pulse)
    const beatBuf = ctx.createBuffer(2, length, sr);
    const bL = beatBuf.getChannelData(0);
    const bR = beatBuf.getChannelData(1);
    const beatDur = 0.5; // 120 BPM
    for (let i = 0; i < length; i++) {
      const t = i / sr;
      const stepIdx = Math.floor(t / beatDur);
      const stepT = t % beatDur;

      // Kick on even beats
      let kick = 0;
      if (stepIdx % 2 === 0 && stepT < 0.18) {
        const pitch = 52 + 110 * Math.exp(-stepT * 28);
        kick = Math.sin(2 * Math.PI * pitch * stepT) * Math.exp(-stepT * 14) * 0.55;
      }

      // Snare/Clap on odd beats
      let snare = 0;
      if (stepIdx % 2 === 1 && stepT < 0.14) {
        snare = (Math.random() * 2 - 1) * Math.exp(-stepT * 22) * 0.28;
      }

      // 8th-note closed hat
      const eighthT = t % (beatDur / 2);
      const hat = eighthT < 0.05 ? (Math.random() * 2 - 1) * Math.exp(-eighthT * 65) * 0.12 : 0;

      bL[i] = kick + snare * 0.9 + hat * 0.85;
      bR[i] = kick + snare * 1.0 + hat * 1.05;
    }

    const voiceAsset: AudioAsset = {
      id: `asset_demo_lead_${Date.now()}`,
      name: 'Synth Melody + Room Hum',
      buffer: voiceBuf,
      peaks: computeWaveformPeaks(voiceBuf, 120),
      sampleRate: sr,
      channels: 1,
      duration,
      noiseProfile: null,
    };

    const beatAsset: AudioAsset = {
      id: `asset_demo_beat_${Date.now()}`,
      name: 'Studio Beat 120 BPM',
      buffer: beatBuf,
      peaks: computeWaveformPeaks(beatBuf, 120),
      sampleRate: sr,
      channels: 2,
      duration,
      noiseProfile: null,
    };

    return { voiceAsset, beatAsset };
  }
}

export const studioEngine = new StudioAudioEngine();
