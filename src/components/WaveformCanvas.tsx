import React, { useEffect, useRef } from 'react';
import { Clip } from '../types/studio';

interface WaveformCanvasProps {
  buffer: AudioBuffer;
  clip: Clip;
  color: string;
  widthPx: number;
  heightPx: number;
  selected: boolean;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  buffer,
  clip,
  color,
  widthPx,
  heightPx,
  selected,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || widthPx <= 2 || heightPx <= 2) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(widthPx);
    const h = Math.floor(heightPx);

    canvas.width = w * dpr;
    canvas.height = h * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const channelData = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const startSample = Math.max(0, Math.floor(clip.offset * sr));
    const totalSamples = Math.min(
      channelData.length - startSample,
      Math.floor(clip.duration * sr)
    );
    if (totalSamples <= 0) return;

    const midY = h / 2;
    const maxAmp = (h / 2) - 4;
    const samplesPerPx = totalSamples / w;

    // Center hairline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // Draw Peak & RMS waveform columns
    for (let x = 0; x < w; x++) {
      const s0 = startSample + Math.floor(x * samplesPerPx);
      const s1 = Math.min(
        channelData.length,
        startSample + Math.floor((x + 1) * samplesPerPx) + 1
      );

      let min = 0;
      let max = 0;
      let sumSq = 0;
      let count = 0;
      const stride = Math.max(1, Math.floor((s1 - s0) / 32));

      for (let i = s0; i < s1; i += stride) {
        const val = channelData[i];
        if (val < min) min = val;
        if (val > max) max = val;
        sumSq += val * val;
        count++;
      }

      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;

      // Apply visual clip gain + fadeIn / fadeOut envelope
      const timeInClip = (x / w) * clip.duration;
      let env = clip.gain;
      if (clip.fadeIn > 0.01 && timeInClip < clip.fadeIn) {
        env *= timeInClip / clip.fadeIn;
      }
      if (clip.fadeOut > 0.01 && timeInClip > clip.duration - clip.fadeOut) {
        env *= Math.max(0, (clip.duration - timeInClip) / clip.fadeOut);
      }

      const peakTop = midY - Math.min(1, Math.abs(max) * env) * maxAmp;
      const peakBot = midY + Math.min(1, Math.abs(min) * env) * maxAmp;
      const rmsAmp = Math.min(1, rms * env) * maxAmp;

      // Outer peak bar
      ctx.fillStyle = selected ? color : `${color}B8`;
      ctx.fillRect(x, peakTop, 1, Math.max(1.5, peakBot - peakTop));

      // Inner dense RMS core
      ctx.fillStyle = selected ? '#FFFFFFCC' : `${color}EE`;
      ctx.fillRect(x, midY - rmsAmp, 1, Math.max(1, rmsAmp * 2));
    }

    // Draw Fade-In & Fade-Out shaded curves
    if (clip.fadeIn > 0.02) {
      const fadeW = Math.min(w, (clip.fadeIn / clip.duration) * w);
      ctx.fillStyle = 'rgba(11, 14, 20, 0.52)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(fadeW, 0);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, h);
      ctx.lineTo(fadeW, 0);
      ctx.stroke();
    }

    if (clip.fadeOut > 0.02) {
      const fadeW = Math.min(w, (clip.fadeOut / clip.duration) * w);
      ctx.fillStyle = 'rgba(11, 14, 20, 0.52)';
      ctx.beginPath();
      ctx.moveTo(w - fadeW, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w - fadeW, 0);
      ctx.lineTo(w, h);
      ctx.stroke();
    }
  }, [buffer, clip.offset, clip.duration, clip.gain, clip.fadeIn, clip.fadeOut, color, widthPx, heightPx, selected]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
      className="block pointer-events-none"
    />
  );
};

interface LiveRecordCanvasProps {
  peaks: number[];
  widthPx: number;
  heightPx: number;
}

export const LiveRecordCanvas: React.FC<LiveRecordCanvasProps> = ({
  peaks,
  widthPx,
  heightPx,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || widthPx <= 2 || heightPx <= 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(widthPx);
    const h = Math.floor(heightPx);
    canvas.width = w * dpr;
    canvas.height = h * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const midY = h / 2;
    const maxAmp = h / 2 - 4;

    ctx.strokeStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    if (peaks.length === 0) return;

    ctx.fillStyle = '#EF4444';
    const step = Math.max(1, peaks.length / w);
    for (let x = 0; x < w; x++) {
      const idx = Math.min(peaks.length - 1, Math.floor(x * step));
      const amp = Math.min(1, peaks[idx]) * maxAmp;
      ctx.fillRect(x, midY - amp, 1.5, Math.max(2, amp * 2));
    }
  }, [peaks, widthPx, heightPx]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: `${widthPx}px`, height: `${heightPx}px` }}
      className="block pointer-events-none"
    />
  );
};
