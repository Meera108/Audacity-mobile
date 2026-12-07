import { Mp3Encoder } from '@breezystack/lamejs';
import {
  AudioAsset,
  Clip,
  ExportOptions,
  ExportResult,
  MasterEffects,
  TimeSelection,
  Track,
} from '../types/studio';
import {
  applySpectralNoiseReduction,
  createReverbImpulse,
  measureBufferLoudness,
  normalizeAudioBuffer,
} from './dsp';

/**
 * Builds the track effects chain inside any BaseAudioContext (live or offline)
 */
export function buildTrackChain(
  ctx: BaseAudioContext,
  track: Track,
  destination: AudioNode
): { input: AudioNode; gainNode: GainNode; panner: StereoPannerNode } {
  const input = ctx.createGain();

  // High-Pass Rumble Filter
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = track.effects.highPassHz > 10 ? track.effects.highPassHz : 10;
  hpf.Q.value = 0.707;

  // 3-Band EQ
  const eqLow = ctx.createBiquadFilter();
  eqLow.type = 'lowshelf';
  eqLow.frequency.value = 110;
  eqLow.gain.value = track.effects.eqLow;

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = 'peaking';
  eqMid.frequency.value = 1000;
  eqMid.Q.value = 1.0;
  eqMid.gain.value = track.effects.eqMid;

  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = 'highshelf';
  eqHigh.frequency.value = 6500;
  eqHigh.gain.value = track.effects.eqHigh;

  // Track Compressor
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = track.effects.compThreshold;
  comp.ratio.value = track.effects.compRatio;
  comp.knee.value = 12;
  comp.attack.value = 0.006;
  comp.release.value = 0.16;

  // Dry / Wet Routing for Reverb & Delay
  const postComp = ctx.createGain();
  const dryGain = ctx.createGain();
  dryGain.gain.value = 1;

  // Reverb
  const reverbWet = ctx.createGain();
  reverbWet.gain.value = track.effects.reverbMix;
  if (track.effects.reverbMix > 0.005) {
    const convolver = ctx.createConvolver();
    convolver.buffer = createReverbImpulse(ctx, track.effects.reverbDecay);
    postComp.connect(convolver);
    convolver.connect(reverbWet);
  }

  // Delay
  const delayWet = ctx.createGain();
  delayWet.gain.value = track.effects.delayMix;
  if (track.effects.delayMix > 0.005) {
    const delayNode = ctx.createDelay(2.5);
    delayNode.delayTime.value = Math.max(0.02, Math.min(2.0, track.effects.delayTimeMs / 1000));
    const fb = ctx.createGain();
    fb.gain.value = Math.max(0, Math.min(0.88, track.effects.delayFeedback));
    postComp.connect(delayNode);
    delayNode.connect(fb);
    fb.connect(delayNode);
    delayNode.connect(delayWet);
  }

  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, track.pan));

  const gainNode = ctx.createGain();
  gainNode.gain.value = track.volume;

  input.connect(hpf);
  hpf.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);
  eqHigh.connect(comp);
  comp.connect(postComp);

  postComp.connect(dryGain);
  dryGain.connect(panner);
  reverbWet.connect(panner);
  delayWet.connect(panner);
  panner.connect(gainNode);
  gainNode.connect(destination);

  return { input, gainNode, panner };
}

/**
 * Builds Master Bus FX + Brickwall Limiter
 */
export function buildMasterChain(
  ctx: BaseAudioContext,
  master: MasterEffects,
  destination: AudioNode
): { input: AudioNode; gainNode: GainNode } {
  const input = ctx.createGain();

  const eqLow = ctx.createBiquadFilter();
  eqLow.type = 'lowshelf';
  eqLow.frequency.value = 90;
  eqLow.gain.value = master.eqLow;

  const eqMid = ctx.createBiquadFilter();
  eqMid.type = 'peaking';
  eqMid.frequency.value = 1200;
  eqMid.Q.value = 0.9;
  eqMid.gain.value = master.eqMid;

  const eqHigh = ctx.createBiquadFilter();
  eqHigh.type = 'highshelf';
  eqHigh.frequency.value = 7500;
  eqHigh.gain.value = master.eqHigh;

  const busComp = ctx.createDynamicsCompressor();
  busComp.threshold.value = master.compThreshold;
  busComp.ratio.value = master.compRatio;
  busComp.knee.value = 10;
  busComp.attack.value = 0.01;
  busComp.release.value = 0.2;

  const gainNode = ctx.createGain();
  gainNode.gain.value = master.masterGain;

  input.connect(eqLow);
  eqLow.connect(eqMid);
  eqMid.connect(eqHigh);
  eqHigh.connect(busComp);
  busComp.connect(gainNode);

  if (master.limiterEnabled) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -0.8;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.08;
    gainNode.connect(limiter);
    limiter.connect(destination);
  } else {
    gainNode.connect(destination);
  }

  return { input, gainNode };
}

/**
 * Encodes an AudioBuffer to WAV (16-bit PCM, 24-bit PCM, or 32-bit IEEE Float)
 */
export function encodeWav(buffer: AudioBuffer, bitDepth: 16 | 24 | 32): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const headerSize = 44;

  const arrayBuffer = new ArrayBuffer(headerSize + dataSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true); // 3 = IEEE float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const s = Math.max(-1, Math.min(1, channels[ch][i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
      }
    }
  } else if (bitDepth === 24) {
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const s = Math.max(-1, Math.min(1, channels[ch][i]));
        const intVal = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
        view.setUint8(offset, intVal & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, (intVal >> 16) & 0xff);
        offset += 3;
      }
    }
  } else {
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        view.setFloat32(offset, channels[ch][i], true);
        offset += 4;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Encodes an AudioBuffer to MP3 using @breezystack/lamejs
 */
async function encodeMp3(
  buffer: AudioBuffer,
  kbps: 192 | 320,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const encoder = new Mp3Encoder(numChannels, sampleRate, kbps);

  const floatToInt16 = (arr: Float32Array): Int16Array => {
    const out = new Int16Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const s = Math.max(-1, Math.min(1, arr[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  };

  const left = floatToInt16(buffer.getChannelData(0));
  const right = numChannels === 2 ? floatToInt16(buffer.getChannelData(1)) : undefined;

  const mp3Parts: Uint8Array[] = [];
  const blockSize = 1152;
  const total = left.length;

  for (let i = 0; i < total; i += blockSize * 16) {
    const end = Math.min(total, i + blockSize * 16);
    for (let j = i; j < end; j += blockSize) {
      const lChunk = left.subarray(j, j + blockSize);
      const rChunk = right ? right.subarray(j, j + blockSize) : undefined;
      const mp3buf = encoder.encodeBuffer(lChunk, rChunk);
      if (mp3buf.length > 0) {
        mp3Parts.push(new Uint8Array(mp3buf));
      }
    }
    onProgress?.(60 + Math.round((end / total) * 38));
    // Yield to UI thread so mobile browser stays responsive
    await new Promise((r) => setTimeout(r, 0));
  }

  const endBuf = encoder.flush();
  if (endBuf.length > 0) {
    mp3Parts.push(new Uint8Array(endBuf));
  }

  const blobParts: BlobPart[] = mp3Parts.map((part) => {
    const copy = new Uint8Array(part.byteLength);
    copy.set(part);
    return copy.buffer;
  });

  return new Blob(blobParts, { type: 'audio/mpeg' });
}

/**
 * Encodes an AudioBuffer to WebM/Opus via Offline-decoded stream capture
 */
async function encodeWebmOpus(buffer: AudioBuffer, onProgress?: (pct: number) => void): Promise<Blob> {
  const ctx = new AudioContext({ sampleRate: buffer.sampleRate });
  const dest = ctx.createMediaStreamDestination();
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(dest);

  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm';
  const recorder = new MediaRecorder(dest.stream, { mimeType, audioBitsPerSecond: 192000 });
  const chunks: Blob[] = [];

  return new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => {
      ctx.close().catch(() => {});
      reject(new Error('WebM Opus encoding failed on this browser'));
    };
    recorder.onstop = () => {
      ctx.close().catch(() => {});
      onProgress?.(100);
      resolve(new Blob(chunks, { type: mimeType }));
    };

    const startTime = Date.now();
    const totalMs = buffer.duration * 1000;
    const interval = setInterval(() => {
      const elapsed = Date.now() - startTime;
      onProgress?.(60 + Math.min(38, Math.round((elapsed / Math.max(1, totalMs)) * 38)));
    }, 120);

    src.onended = () => {
      clearInterval(interval);
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
    };

    recorder.start(200);
    src.start(0);
  });
}

/**
 * High-Fidelity Multi-Track Offline Renderer & Exporter
 */
export async function renderAndExportProject(
  projectTitle: string,
  tracks: Track[],
  clips: Clip[],
  assets: Record<string, AudioAsset>,
  masterEffects: MasterEffects,
  options: ExportOptions,
  selection: TimeSelection | null,
  onProgress?: (pct: number, stage: string) => void
): Promise<ExportResult> {
  onProgress?.(5, 'Analyzing multi-track timeline...');

  const anySolo = tracks.some((t) => t.solo);
  const activeTracks = tracks.filter((t) => (anySolo ? t.solo : !t.muted));
  const activeTrackIds = new Set(activeTracks.map((t) => t.id));
  const activeClips = clips.filter((c) => activeTrackIds.has(c.trackId) && assets[c.assetId]);

  if (activeClips.length === 0) {
    throw new Error('No audible clips found to export. Add or unmute at least one track with audio.');
  }

  let renderStart = 0;
  let renderEnd = 0;
  for (const c of activeClips) {
    renderEnd = Math.max(renderEnd, c.startTime + c.duration);
  }

  if (options.rangeOnly && selection && selection.end - selection.start > 0.05) {
    renderStart = Math.max(0, selection.start);
    renderEnd = Math.max(renderStart + 0.1, selection.end);
  }

  // Add slight reverb/delay tail allowance (up to 1.5s if reverb/delay enabled)
  const hasTailFx = activeTracks.some(
    (t) => t.effects.reverbMix > 0.02 || t.effects.delayMix > 0.02
  );
  const tailSec = hasTailFx && !options.rangeOnly ? 1.2 : 0.05;
  const totalDuration = Math.max(0.25, renderEnd - renderStart + tailSec);

  const sampleRate = options.sampleRate;
  const totalFrames = Math.ceil(totalDuration * sampleRate);

  onProgress?.(15, `Rendering at ${(sampleRate / 1000).toFixed(1)} kHz (${options.channels === 2 ? 'Stereo' : 'Mono'})...`);

  const offline = new OfflineAudioContext(options.channels, totalFrames, sampleRate);
  const master = buildMasterChain(offline, masterEffects, offline.destination);

  // Pre-compute denoised buffers per (assetId + trackId) if noise reduction > 0
  const denoisedCache = new Map<string, AudioBuffer>();

  for (const track of activeTracks) {
    const trackClips = activeClips.filter((c) => c.trackId === track.id);
    if (trackClips.length === 0) continue;

    const chain = buildTrackChain(offline, track, master.input);

    for (const clip of trackClips) {
      const asset = assets[clip.assetId];
      if (!asset) continue;

      const clipEnd = clip.startTime + clip.duration;
      if (clipEnd <= renderStart || clip.startTime >= renderEnd) continue;

      let playBuffer = asset.buffer;
      if (track.effects.noiseReductionDb > 0.5) {
        const cacheKey = `${track.id}:${asset.id}:${track.effects.noiseReductionDb}:${track.effects.noiseSensitivity}`;
        const cached = denoisedCache.get(cacheKey);
        if (cached) {
          playBuffer = cached;
        } else {
          playBuffer = applySpectralNoiseReduction(
            offline,
            asset.buffer,
            asset.noiseProfile ?? null,
            track.effects.noiseReductionDb,
            track.effects.noiseSensitivity
          );
          denoisedCache.set(cacheKey, playBuffer);
        }
      }

      const src = offline.createBufferSource();
      src.buffer = playBuffer;

      const clipGain = offline.createGain();
      const relStart = clip.startTime - renderStart;
      const when = Math.max(0, relStart);
      const cutFromStart = relStart < 0 ? -relStart : 0;
      const offsetInBuffer = Math.min(playBuffer.duration, clip.offset + cutFromStart);
      const playDuration = Math.min(
        playBuffer.duration - offsetInBuffer,
        clip.duration - cutFromStart,
        renderEnd - Math.max(renderStart, clip.startTime)
      );

      if (playDuration <= 0.005) continue;

      // Envelope for clip gain + fadeIn / fadeOut
      const baseGain = clip.gain;
      clipGain.gain.setValueAtTime(baseGain, when);

      if (clip.fadeIn > 0.01 && cutFromStart < clip.fadeIn) {
        const fadeStart = when;
        const fadeEnd = when + (clip.fadeIn - cutFromStart);
        const startLevel = (cutFromStart / clip.fadeIn) * baseGain;
        clipGain.gain.setValueAtTime(Math.max(0.0001, startLevel), fadeStart);
        clipGain.gain.linearRampToValueAtTime(baseGain, Math.min(when + playDuration, fadeEnd));
      }

      if (clip.fadeOut > 0.01) {
        const fadeOutStart = when + Math.max(0, playDuration - clip.fadeOut);
        clipGain.gain.setValueAtTime(baseGain, fadeOutStart);
        clipGain.gain.linearRampToValueAtTime(0.0001, when + playDuration);
      }

      src.connect(clipGain);
      clipGain.connect(chain.input);
      src.start(when, offsetInBuffer, playDuration);
    }
  }

  onProgress?.(40, 'Processing studio effects & master bus...');
  let rendered = await offline.startRendering();

  if (options.normalize) {
    onProgress?.(55, 'Normalizing master peak to -1.0 dBFS...');
    rendered = normalizeAudioBuffer(offline, rendered, -1.0);
  }

  const { peakDb, rmsDb } = measureBufferLoudness(rendered);
  const safeName = (projectTitle || 'waveforge-mix')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '') || 'waveforge-mix';

  onProgress?.(60, `Encoding ${options.format.toUpperCase()} file...`);

  let blob: Blob;
  let ext = 'wav';

  switch (options.format) {
    case 'wav-16':
      blob = encodeWav(rendered, 16);
      ext = 'wav';
      break;
    case 'wav-24':
      blob = encodeWav(rendered, 24);
      ext = 'wav';
      break;
    case 'wav-32':
      blob = encodeWav(rendered, 32);
      ext = 'wav';
      break;
    case 'mp3-192':
      blob = await encodeMp3(rendered, 192, (p) => onProgress?.(p, 'Encoding MP3 (192 kbps)...'));
      ext = 'mp3';
      break;
    case 'mp3-320':
      blob = await encodeMp3(rendered, 320, (p) => onProgress?.(p, 'Encoding MP3 (320 kbps)...'));
      ext = 'mp3';
      break;
    case 'webm-opus':
      blob = await encodeWebmOpus(rendered, (p) => onProgress?.(p, 'Encoding Opus/WebM...'));
      ext = 'webm';
      break;
    default:
      blob = encodeWav(rendered, 24);
      ext = 'wav';
  }

  onProgress?.(100, 'Master render ready');

  return {
    blob,
    filename: `${safeName}-${sampleRate / 1000}k.${ext}`,
    peakDb,
    rmsDb,
    durationSec: rendered.duration,
    byteSize: blob.size,
  };
}
