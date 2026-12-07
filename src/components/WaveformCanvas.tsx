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

const MAX_TILE_PX = 1600;

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  buffer,
  clip,
  color,
  widthPx,
  heightPx,
  selected,
}) => {
  const totalW = Math.max(1, Math.floor(widthPx));
  const totalH = Math.max(1, Math.floor(heightPx));
  const tileCount = Math.max(1, Math.ceil(totalW / MAX_TILE_PX));

  const tiles: { index: number; startPx: number; tileW: number }[] = [];
  for (let i = 0; i < tileCount; i++) {
    const startPx = i * MAX_TILE_PX;
    const tileW = Math.min(MAX_TILE_PX, totalW - startPx);
    if (tileW > 0) {
      tiles.push({ index: i, startPx, tileW });
    }
  }

  return (
    <div
      style={{ width: `${totalW}px`, height: `${totalH}px` }}
      className="flex pointer-events-none"
    >
      {tiles.map((t) => (
        <WaveformTile
          key={t.index}
          buffer={buffer}
          clip={clip}
          color={color}
          totalWidthPx={totalW}
          tileStartPx={t.startPx}
          tileWidthPx={t.tileW}
          heightPx={totalH}
          selected={selected}
        />
      ))}
    </div>
  );
};

interface WaveformTileProps {
  buffer: AudioBuffer;
  clip: Clip;
  color: string;
  totalWidthPx: number;
  tileStartPx: number;
  tileWidthPx: number;
  heightPx: number;
  selected: boolean;
}

const WaveformTile: React.FC<WaveformTileProps> = ({
  buffer,
  clip,
  color,
  totalWidthPx,
  tileStartPx,
  tileWidthPx,
  heightPx,
  selected,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || tileWidthPx <= 1 || heightPx <= 2) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = tileWidthPx;
    const h = heightPx;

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
    const maxAmp = h / 2 - 4;
    const samplesPerPx = totalSamples / totalWidthPx;

    // Center hairline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // Draw Peak & RMS waveform columns for this tile slice
    for (let localX = 0; localX < w; localX++) {
      const globalX = tileStartPx + localX;
      const s0 = startSample + Math.floor(globalX * samplesPerPx);
      const s1 = Math.min(
        channelData.length,
        startSample + Math.floor((globalX + 1) * samplesPerPx) + 1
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

      const timeInClip = (globalX / totalWidthPx) * clip.duration;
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

      ctx.fillStyle = selected ? color : `${color}B8`;
      ctx.fillRect(localX, peakTop, 1, Math.max(1.5, peakBot - peakTop));

      ctx.fillStyle = selected ? '#FFFFFFCC' : `${color}EE`;
      ctx.fillRect(localX, midY - rmsAmp, 1, Math.max(1, rmsAmp * 2));
    }

    // Draw Fade-In & Fade-Out shaded curves mapped to tile coordinates
    if (clip.fadeIn > 0.02) {
      const fadeW = Math.min(totalWidthPx, (clip.fadeIn / clip.duration) * totalWidthPx);
      if (tileStartPx < fadeW) {
        ctx.save();
        ctx.translate(-tileStartPx, 0);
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
        ctx.restore();
      }
    }

    if (clip.fadeOut > 0.02) {
      const fadeW = Math.min(totalWidthPx, (clip.fadeOut / clip.duration) * totalWidthPx);
      const fadeStart = totalWidthPx - fadeW;
      if (tileStartPx + w > fadeStart) {
        ctx.save();
        ctx.translate(-tileStartPx, 0);
        ctx.fillStyle = 'rgba(11, 14, 20, 0.52)';
        ctx.beginPath();
        ctx.moveTo(fadeStart, 0);
        ctx.lineTo(totalWidthPx, 0);
        ctx.lineTo(totalWidthPx, h);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(fadeStart, 0);
        ctx.lineTo(totalWidthPx, h);
        ctx.stroke();
        ctx.restore();
      }
    }
  }, [
    buffer,
    clip.offset,
    clip.duration,
    clip.gain,
    clip.fadeIn,
    clip.fadeOut,
    color,
    totalWidthPx,
    tileStartPx,
    tileWidthPx,
    heightPx,
    selected,
  ]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: `${tileWidthPx}px`, height: `${heightPx}px` }}
      className="block shrink-0 pointer-events-none"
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
