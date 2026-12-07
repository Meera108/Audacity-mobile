/**
 * High-precision Audio DSP Engine
 * - Radix-2 Cooley-Tukey FFT / IFFT
 * - Spectral Noise Profile capture & STFT Overlap-Add Noise Reduction
 * - Peak Normalization, Reverse, Impulse Response generation, & Waveform Peaks
 */

export function fftRadix2(real: Float32Array, imag: Float32Array, inverse = false): void {
  const n = real.length;
  if (n <= 1) return;

  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = real[i];
      const ti = imag[i];
      real[i] = real[j];
      imag[i] = imag[j];
      real[j] = tr;
      imag[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = (sign * 2 * Math.PI) / size;
    const wStepReal = Math.cos(angleStep);
    const wStepImag = Math.sin(angleStep);

    for (let i = 0; i < n; i += size) {
      let wReal = 1;
      let wImag = 0;
      for (let k = 0; k < half; k++) {
        const idx1 = i + k;
        const idx2 = idx1 + half;

        const tReal = wReal * real[idx2] - wImag * imag[idx2];
        const tImag = wReal * imag[idx2] + wImag * real[idx2];

        real[idx2] = real[idx1] - tReal;
        imag[idx2] = imag[idx1] - tImag;
        real[idx1] += tReal;
        imag[idx1] += tImag;

        const nextWReal = wReal * wStepReal - wImag * wStepImag;
        wImag = wReal * wStepImag + wImag * wStepReal;
        wReal = nextWReal;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      real[i] /= n;
      imag[i] /= n;
    }
  }
}

const FFT_SIZE = 2048;
const HOP_SIZE = 512; // 75% overlap for smooth reconstruction

function createHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  return win;
}

const HANN_WINDOW = createHannWindow(FFT_SIZE);

/**
 * Captures a spectral noise floor profile (magnitude per FFT bin)
 * Either from an explicit [startSec, endSec] quiet selection, or automatically
 * from the quietest 15% of frames across the buffer.
 */
export function captureNoiseProfile(
  buffer: AudioBuffer,
  startSec?: number,
  endSec?: number
): Float32Array {
  const channelData = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const halfBins = FFT_SIZE / 2 + 1;

  let startSample = 0;
  let endSample = channelData.length;
  const hasExplicitRange =
    typeof startSec === 'number' &&
    typeof endSec === 'number' &&
    endSec - startSec >= 0.05;

  if (hasExplicitRange) {
    startSample = Math.max(0, Math.floor(startSec! * sampleRate));
    endSample = Math.min(channelData.length, Math.floor(endSec! * sampleRate));
  }

  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);

  interface FrameSpec {
    rms: number;
    mags: Float32Array;
  }

  const frames: FrameSpec[] = [];
  const step = hasExplicitRange ? HOP_SIZE : HOP_SIZE * 2;

  for (let pos = startSample; pos + FFT_SIZE <= endSample; pos += step) {
    let sumSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const s = channelData[pos + i];
      sumSq += s * s;
      real[i] = s * HANN_WINDOW[i];
      imag[i] = 0;
    }
    const rms = Math.sqrt(sumSq / FFT_SIZE);
    fftRadix2(real, imag, false);

    const mags = new Float32Array(halfBins);
    for (let b = 0; b < halfBins; b++) {
      mags[b] = Math.hypot(real[b], imag[b]);
    }
    frames.push({ rms, mags });
    if (frames.length > 400 && !hasExplicitRange) break;
  }

  const profile = new Float32Array(halfBins);
  if (frames.length === 0) {
    profile.fill(0.002);
    return profile;
  }

  if (hasExplicitRange) {
    // Average across user-selected noise sample
    for (const f of frames) {
      for (let b = 0; b < halfBins; b++) {
        profile[b] += f.mags[b];
      }
    }
    for (let b = 0; b < halfBins; b++) {
      profile[b] /= frames.length;
    }
  } else {
    // Auto-detect quietest 18% of frames (excluding pure digital zero frames)
    const nonZero = frames.filter((f) => f.rms > 1e-6);
    const pool = nonZero.length > 0 ? nonZero : frames;
    pool.sort((a, b) => a.rms - b.rms);
    const takeCount = Math.max(1, Math.min(pool.length, Math.ceil(pool.length * 0.18)));
    for (let i = 0; i < takeCount; i++) {
      const f = pool[i];
      for (let b = 0; b < halfBins; b++) {
        profile[b] += f.mags[b];
      }
    }
    for (let b = 0; b < halfBins; b++) {
      profile[b] /= takeCount;
    }
  }

  return profile;
}

/**
 * Applies STFT Spectral Subtraction + Soft Wiener Gating to an AudioBuffer.
 * Produces a clean new AudioBuffer without mutating the source buffer.
 */
export function applySpectralNoiseReduction(
  ctx: BaseAudioContext,
  sourceBuffer: AudioBuffer,
  noiseProfile: Float32Array | null,
  reductionDb: number,
  sensitivity: number,
  freqSmoothing = 2
): AudioBuffer {
  if (reductionDb <= 0.1) {
    return cloneAudioBuffer(ctx, sourceBuffer);
  }

  const profile = noiseProfile ?? captureNoiseProfile(sourceBuffer);
  const numChannels = sourceBuffer.numberOfChannels;
  const length = sourceBuffer.length;
  const sampleRate = sourceBuffer.sampleRate;
  const outBuffer = ctx.createBuffer(numChannels, length, sampleRate);

  const halfBins = FFT_SIZE / 2 + 1;
  const floorGain = Math.pow(10, -reductionDb / 20);
  const thresholdMult = Math.max(0.5, sensitivity);

  // Smooth the noise profile slightly across adjacent bins
  const smoothedProfile = new Float32Array(halfBins);
  for (let b = 0; b < halfBins; b++) {
    let acc = 0;
    let count = 0;
    for (let k = -freqSmoothing; k <= freqSmoothing; k++) {
      const idx = b + k;
      if (idx >= 0 && idx < halfBins) {
        acc += profile[idx];
        count++;
      }
    }
    smoothedProfile[b] = (acc / Math.max(1, count)) * thresholdMult;
  }

  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);
  const gains = new Float32Array(halfBins);
  const prevGains = new Float32Array(halfBins).fill(1);

  for (let ch = 0; ch < numChannels; ch++) {
    const input = sourceBuffer.getChannelData(ch);
    const output = outBuffer.getChannelData(ch);
    const normAcc = new Float32Array(length + FFT_SIZE);
    const outAcc = new Float32Array(length + FFT_SIZE);

    prevGains.fill(1);

    for (let pos = 0; pos < length; pos += HOP_SIZE) {
      for (let i = 0; i < FFT_SIZE; i++) {
        const sample = pos + i < length ? input[pos + i] : 0;
        real[i] = sample * HANN_WINDOW[i];
        imag[i] = 0;
      }

      fftRadix2(real, imag, false);

      // Compute soft spectral gate gain per bin
      for (let b = 0; b < halfBins; b++) {
        const mag = Math.hypot(real[b], imag[b]);
        const noiseFloor = smoothedProfile[b] + 1e-8;
        const ratio = mag / noiseFloor;

        let targetGain = 1;
        if (ratio < 1.0) {
          targetGain = floorGain;
        } else if (ratio < 2.2) {
          // Smooth transition knee between noise floor and speech/signal
          const t = (ratio - 1.0) / 1.2;
          targetGain = floorGain + (1 - floorGain) * (t * t * (3 - 2 * t));
        }

        // Temporal smoothing to avoid musical birdie artifacts
        const smoothGain = prevGains[b] * 0.35 + targetGain * 0.65;
        prevGains[b] = smoothGain;
        gains[b] = smoothGain;
      }

      // Apply gain symmetrically to positive & negative frequencies
      real[0] *= gains[0];
      imag[0] *= gains[0];
      real[FFT_SIZE / 2] *= gains[FFT_SIZE / 2];
      imag[FFT_SIZE / 2] *= gains[FFT_SIZE / 2];

      for (let b = 1; b < FFT_SIZE / 2; b++) {
        const g = gains[b];
        real[b] *= g;
        imag[b] *= g;
        real[FFT_SIZE - b] *= g;
        imag[FFT_SIZE - b] *= g;
      }

      fftRadix2(real, imag, true);

      for (let i = 0; i < FFT_SIZE; i++) {
        const w = HANN_WINDOW[i];
        outAcc[pos + i] += real[i] * w;
        normAcc[pos + i] += w * w;
      }
    }

    for (let i = 0; i < length; i++) {
      output[i] = normAcc[i] > 1e-6 ? outAcc[i] / normAcc[i] : input[i];
    }
  }

  return outBuffer;
}

export function cloneAudioBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const copy = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    copy.getChannelData(ch).set(source.getChannelData(ch));
  }
  return copy;
}

export function normalizeAudioBuffer(
  ctx: BaseAudioContext,
  source: AudioBuffer,
  targetPeakDb = -1.0
): AudioBuffer {
  const out = cloneAudioBuffer(ctx, source);
  let maxPeak = 0;
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const data = out.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > maxPeak) maxPeak = a;
    }
  }
  if (maxPeak < 1e-6) return out;
  const targetLinear = Math.pow(10, targetPeakDb / 20);
  const gain = targetLinear / maxPeak;
  for (let ch = 0; ch < out.numberOfChannels; ch++) {
    const data = out.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      data[i] *= gain;
    }
  }
  return out;
}

export function reverseAudioBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0, j = src.length - 1; i < src.length; i++, j--) {
      dst[i] = src[j];
    }
  }
  return out;
}

/**
 * Generates an algorithmic stereo studio reverb Impulse Response
 */
export function createReverbImpulse(
  ctx: BaseAudioContext,
  decaySec: number,
  durationSec?: number
): AudioBuffer {
  const length = Math.max(1024, Math.floor(ctx.sampleRate * (durationSec ?? Math.min(decaySec * 1.4, 6))));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / ctx.sampleRate;
      const envelope = Math.exp(-3.5 * (t / Math.max(0.15, decaySec)));
      data[i] = (Math.random() * 2 - 1) * envelope;
    }
  }
  return impulse;
}

/**
 * Computes compact normalized peak values (0..1) for waveform thumbnails & cloud metadata
 */
export function computeWaveformPeaks(buffer: AudioBuffer, binCount = 120): number[] {
  const data = buffer.getChannelData(0);
  const len = data.length;
  if (len === 0) return [];
  const step = Math.max(1, Math.floor(len / binCount));
  const peaks: number[] = [];
  for (let i = 0; i < binCount; i++) {
    const start = i * step;
    if (start >= len) break;
    const end = Math.min(len, start + step);
    let maxVal = 0;
    const stride = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += stride) {
      const v = Math.abs(data[j]);
      if (v > maxVal) maxVal = v;
    }
    peaks.push(Math.round(maxVal * 1000) / 1000);
  }
  return peaks;
}

/**
 * Measures Peak dBFS and RMS dBFS of a rendered AudioBuffer
 */
export function measureBufferLoudness(buffer: AudioBuffer): { peakDb: number; rmsDb: number } {
  let maxPeak = 0;
  let sumSq = 0;
  let totalSamples = 0;

  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      const absV = Math.abs(v);
      if (absV > maxPeak) maxPeak = absV;
      sumSq += v * v;
    }
    totalSamples += data.length;
  }

  const rms = totalSamples > 0 ? Math.sqrt(sumSq / totalSamples) : 0;
  const peakDb = maxPeak > 1e-7 ? 20 * Math.log10(maxPeak) : -96;
  const rmsDb = rms > 1e-7 ? 20 * Math.log10(rms) : -96;
  return {
    peakDb: Math.round(peakDb * 10) / 10,
    rmsDb: Math.round(rmsDb * 10) / 10,
  };
}
