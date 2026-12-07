import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  FlipHorizontal2,
  FolderOpen,
  Mic,
  Plus,
  Scissors,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AudioAsset,
  Clip,
  TimeSelection,
  ToolMode,
  Track,
} from '../types/studio';
import { LiveRecordCanvas, WaveformCanvas } from './WaveformCanvas';

interface TimelineWorkspaceProps {
  tracks: Track[];
  clips: Clip[];
  assets: Record<string, AudioAsset>;
  playheadSec: number;
  pixelsPerSecond: number;
  selectedClipId: string | null;
  selectedTrackId: string | null;
  selection: TimeSelection | null;
  toolMode: ToolMode;
  isRecording: boolean;
  recordingStartSec: number;
  liveRecordPeaks: number[];
  recordingDurationSec: number;
  onSetToolMode: (mode: ToolMode) => void;
  onScrub: (timeSec: number) => void;
  onSetSelection: (sel: TimeSelection | null) => void;
  onSelectClip: (clipId: string | null, trackId?: string) => void;
  onSelectTrack: (trackId: string) => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onDeleteTrack: (trackId: string) => void;
  onOpenTrackFx: (trackId: string) => void;
  onAddTrack: () => void;
  onImportAudio: (trackId?: string) => void;
  onLoadStarterMix: () => void;
  onMoveClip: (clipId: string, newStartTime: number) => void;
  onTrimClip: (clipId: string, newOffset: number, newDuration: number, newStartTime: number) => void;
  onSplitClipAtPlayhead: (clipId: string) => void;
  onDuplicateClip: (clipId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, patch: Partial<Clip>) => void;
  onNormalizeClip: (clipId: string) => void;
  onReverseClip: (clipId: string) => void;
  onTrimClipToSelection: (clipId: string) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitTimeline: (visibleWidthPx: number) => void;
}

export const TimelineWorkspace: React.FC<TimelineWorkspaceProps> = ({
  tracks,
  clips,
  assets,
  playheadSec,
  pixelsPerSecond,
  selectedClipId,
  selectedTrackId,
  selection,
  toolMode,
  isRecording,
  recordingStartSec,
  liveRecordPeaks,
  recordingDurationSec,
  onSetToolMode,
  onScrub,
  onSetSelection,
  onSelectClip,
  onSelectTrack,
  onUpdateTrack,
  onDeleteTrack,
  onOpenTrackFx,
  onAddTrack,
  onImportAudio,
  onLoadStarterMix,
  onMoveClip,
  onTrimClip,
  onSplitClipAtPlayhead,
  onDuplicateClip,
  onDeleteClip,
  onUpdateClip,
  onNormalizeClip,
  onReverseClip,
  onTrimClipToSelection,
  onZoomIn,
  onZoomOut,
  onFitTimeline,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [dragState, setDragState] = useState<{
    type: 'move' | 'trim-start' | 'trim-end' | 'ruler' | 'range';
    clipId?: string;
    startX: number;
    origStartTime: number;
    origOffset: number;
    origDuration: number;
    sourceDuration: number;
    anchorTime: number;
  } | null>(null);

  const maxClipEnd = clips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0);
  const timelineDuration = Math.max(
    30,
    Math.ceil(Math.max(maxClipEnd, playheadSec, recordingStartSec + recordingDurationSec) + 12)
  );
  const timelineWidthPx = timelineDuration * pixelsPerSecond;

  const selectedClip = clips.find((c) => c.id === selectedClipId) || null;

  const timeFromClientX = (clientX: number): number => {
    const el = scrollContainerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(0, x / pixelsPerSecond);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dt = dx / pixelsPerSecond;

    if (dragState.type === 'ruler') {
      onScrub(timeFromClientX(e.clientX));
    } else if (dragState.type === 'range') {
      const current = timeFromClientX(e.clientX);
      onSetSelection({
        start: Math.min(dragState.anchorTime, current),
        end: Math.max(dragState.anchorTime, current),
      });
    } else if (dragState.type === 'move' && dragState.clipId) {
      const newStart = Math.max(0, Math.round((dragState.origStartTime + dt) * 100) / 100);
      onMoveClip(dragState.clipId, newStart);
    } else if (dragState.type === 'trim-start' && dragState.clipId) {
      const maxShift = dragState.origDuration - 0.15;
      const minShift = -Math.min(dragState.origOffset, dragState.origStartTime);
      const clampedDt = Math.max(minShift, Math.min(maxShift, dt));
      onTrimClip(
        dragState.clipId,
        dragState.origOffset + clampedDt,
        dragState.origDuration - clampedDt,
        dragState.origStartTime + clampedDt
      );
    } else if (dragState.type === 'trim-end' && dragState.clipId) {
      const maxDur = dragState.sourceDuration - dragState.origOffset;
      const newDur = Math.max(0.15, Math.min(maxDur, dragState.origDuration + dt));
      onTrimClip(dragState.clipId, dragState.origOffset, newDur, dragState.origStartTime);
    }
  };

  const handlePointerUp = () => {
    setDragState(null);
  };

  const tickInterval = pixelsPerSecond >= 90 ? 1 : pixelsPerSecond >= 45 ? 2 : 5;
  const ticks: number[] = [];
  for (let s = 0; s <= timelineDuration; s += tickInterval) {
    ticks.push(s);
  }

  const formatTick = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div
      className="flex-1 flex flex-col min-h-0 select-none"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* Interactive Tool & Clip Editing Bar */}
      <div className="bg-[#111620] border-b border-slate-800/80 px-3 md:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
        {/* Tool Modes */}
        <div className="flex items-center gap-1 p-1 bg-[#0B0E14] rounded-xl border border-slate-800">
          <button
            type="button"
            onClick={() => onSetToolMode('select')}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'select'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Select
          </button>
          <button
            type="button"
            onClick={() => onSetToolMode('move')}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'move'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Move Clip
          </button>
          <button
            type="button"
            onClick={() => onSetToolMode('range')}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              toolMode === 'range'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Range
          </button>
        </div>

        {/* Track / Import Actions */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {selection && (
            <button
              type="button"
              onClick={() => onSetSelection(null)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear Range ({(selection.end - selection.start).toFixed(1)}s)
            </button>
          )}
          <button
            type="button"
            onClick={onAddTrack}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-teal-400" />
            <span>Add Track</span>
          </button>
          <button
            type="button"
            onClick={() => onImportAudio(selectedTrackId ?? undefined)}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-teal-400" />
            <span>Import</span>
          </button>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onZoomOut}
              aria-label="Zoom out timeline"
              className="min-h-[36px] min-w-[36px] rounded-lg bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onZoomIn}
              aria-label="Zoom in timeline"
              className="min-h-[36px] min-w-[36px] rounded-lg bg-[#1A2130] hover:bg-[#222B3E] text-slate-200 flex items-center justify-center cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            {maxClipEnd > 0 && (
              <button
                type="button"
                onClick={() => {
                  const w = scrollContainerRef.current?.clientWidth || 300;
                  onFitTimeline(w);
                }}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#1A2130] hover:bg-[#222B3E] text-teal-300 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                Fit All
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Contextual Clip Editor Strip (visible when a clip is selected) */}
      {selectedClip && (
        <div className="bg-[#151C28] border-b border-slate-800 px-3 md:px-5 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="text-xs font-semibold text-teal-300 truncate max-w-[110px] shrink-0">
            {selectedClip.name}
          </span>
          <button
            type="button"
            onClick={() => onDeleteClip(selectedClip.id)}
            aria-label="Delete clip"
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
          <button
            type="button"
            onClick={() => onSplitClipAtPlayhead(selectedClip.id)}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-100 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Scissors className="w-3.5 h-3.5 text-amber-400" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onClick={() => onMoveClip(selectedClip.id, Math.max(0, selectedClip.startTime - 0.1))}
            aria-label="Nudge clip left"
            className="min-h-[36px] min-w-[36px] px-2 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>0.1s</span>
          </button>
          <button
            type="button"
            onClick={() => onMoveClip(selectedClip.id, selectedClip.startTime + 0.1)}
            aria-label="Nudge clip right"
            className="min-h-[36px] min-w-[36px] px-2 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>0.1s</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          {selection && selection.end - selection.start > 0.1 && (
            <button
              type="button"
              onClick={() => onTrimClipToSelection(selectedClip.id)}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Trim to Range
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onUpdateClip(selectedClip.id, {
                fadeIn: selectedClip.fadeIn > 0.1 ? 0 : Math.min(1.0, selectedClip.duration / 3),
              })
            }
            className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
              selectedClip.fadeIn > 0.1
                ? 'bg-teal-500/20 text-teal-300'
                : 'bg-slate-800/90 text-slate-200 hover:bg-slate-700'
            }`}
          >
            Fade In
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateClip(selectedClip.id, {
                fadeOut: selectedClip.fadeOut > 0.1 ? 0 : Math.min(1.0, selectedClip.duration / 3),
              })
            }
            className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
              selectedClip.fadeOut > 0.1
                ? 'bg-teal-500/20 text-teal-300'
                : 'bg-slate-800/90 text-slate-200 hover:bg-slate-700'
            }`}
          >
            Fade Out
          </button>
          <button
            type="button"
            onClick={() => onNormalizeClip(selectedClip.id)}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 text-teal-400" />
            <span>Normalize</span>
          </button>
          <button
            type="button"
            onClick={() => onReverseClip(selectedClip.id)}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
            <span>Reverse</span>
          </button>
          <button
            type="button"
            onClick={() => onDuplicateClip(selectedClip.id)}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Duplicate</span>
          </button>
          <div className="flex items-center gap-1.5 px-2 shrink-0">
            <span className="text-[11px] text-slate-400">Gain</span>
            <input
              type="range"
              min={0.1}
              max={2.5}
              step={0.05}
              value={selectedClip.gain}
              onChange={(e) =>
                onUpdateClip(selectedClip.id, { gain: parseFloat(e.target.value) })
              }
              className="w-16 studio-slider"
            />
          </div>
        </div>
      )}

      {/* Main Multi-Track Grid */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Track Headers Column */}
        <div className="w-[144px] sm:w-[210px] lg:w-[248px] shrink-0 bg-[#10141D] border-r border-slate-800/90 flex flex-col overflow-y-auto no-scrollbar">
          {/* Spacer aligned with Time Ruler */}
          <div className="h-8 border-b border-slate-800 px-3 flex items-center justify-between text-[11px] font-medium text-slate-400 shrink-0">
            <span>Tracks ({tracks.length})</span>
          </div>

          {tracks.map((track) => {
            const isSelectedTrack = track.id === selectedTrackId;
            const hasActiveFx =
              track.effects.noiseReductionDb > 0 ||
              track.effects.reverbMix > 0 ||
              track.effects.delayMix > 0 ||
              track.effects.eqLow !== 0 ||
              track.effects.eqMid !== 0 ||
              track.effects.eqHigh !== 0;

            return (
              <div
                key={track.id}
                onClick={() => onSelectTrack(track.id)}
                className={`h-[112px] sm:h-[120px] border-b border-slate-800/80 p-2.5 flex flex-col justify-between transition-colors cursor-pointer shrink-0 ${
                  isSelectedTrack ? 'bg-[#171E2C]' : 'bg-[#10141D] hover:bg-[#141925]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: track.color }}
                    />
                    <input
                      type="text"
                      value={track.name}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => onUpdateTrack(track.id, { name: e.target.value })}
                      className="bg-transparent text-xs sm:text-sm font-medium text-slate-100 truncate w-full focus:outline-none focus:bg-slate-800/80 rounded px-1"
                    />
                  </div>
                  {tracks.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteTrack(track.id);
                      }}
                      aria-label={`Delete ${track.name}`}
                      className="p-1 text-slate-500 hover:text-rose-400 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Arm / Mute / Solo / FX */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { armed: !track.armed });
                    }}
                    title="Arm Track for Recording"
                    className={`min-h-[32px] min-w-[30px] sm:min-w-[34px] px-1.5 rounded-md text-[11px] font-semibold flex items-center justify-center transition-colors cursor-pointer ${
                      track.armed
                        ? 'bg-rose-500 text-white'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Mic className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { muted: !track.muted });
                    }}
                    title="Mute Track"
                    className={`min-h-[32px] min-w-[28px] sm:min-w-[32px] rounded-md text-[11px] font-semibold flex items-center justify-center transition-colors cursor-pointer ${
                      track.muted
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateTrack(track.id, { solo: !track.solo });
                    }}
                    title="Solo Track"
                    className={`min-h-[32px] min-w-[28px] sm:min-w-[32px] rounded-md text-[11px] font-semibold flex items-center justify-center transition-colors cursor-pointer ${
                      track.solo
                        ? 'bg-teal-400 text-slate-950'
                        : 'bg-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenTrackFx(track.id);
                    }}
                    title="Noise Reduction & Effects"
                    className={`min-h-[32px] px-2 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                      hasActiveFx
                        ? 'bg-teal-500/20 text-teal-300 border border-teal-500/30'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    <Sliders className="w-3 h-3" />
                    <span className="hidden sm:inline">FX</span>
                  </button>
                </div>

                {/* Volume & Pan */}
                <div className="flex items-center gap-2">
                  {track.muted ? (
                    <VolumeX className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.02}
                    value={track.volume}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      onUpdateTrack(track.id, { volume: parseFloat(e.target.value) })
                    }
                    className="w-full studio-slider"
                    aria-label={`${track.name} volume`}
                  />
                  <span className="hidden sm:inline font-mono-num text-[10px] text-slate-400 w-8 text-right shrink-0">
                    {Math.round(track.volume * 100)}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Right Scrollable Waveform Timeline */}
        <div
          ref={scrollContainerRef}
          className="flex-1 overflow-x-auto overflow-y-auto touch-pan-x touch-pan-y relative bg-[#0B0E14]"
        >
          <div style={{ width: `${timelineWidthPx}px` }} className="relative min-h-full">
            {/* Time Ruler */}
            <div
              onPointerDown={(e) => {
                const t = timeFromClientX(e.clientX);
                if (toolMode === 'range') {
                  onSetSelection({ start: t, end: t });
                  setDragState({
                    type: 'range',
                    startX: e.clientX,
                    origStartTime: 0,
                    origOffset: 0,
                    origDuration: 0,
                    sourceDuration: 0,
                    anchorTime: t,
                  });
                } else {
                  onScrub(t);
                  setDragState({
                    type: 'ruler',
                    startX: e.clientX,
                    origStartTime: 0,
                    origOffset: 0,
                    origDuration: 0,
                    sourceDuration: 0,
                    anchorTime: t,
                  });
                }
              }}
              className="sticky top-0 z-20 h-8 bg-[#121722] border-b border-slate-800 relative cursor-ew-resize touch-none"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * pixelsPerSecond}px` }}
                  className="absolute top-0 bottom-0 border-l border-slate-800/90 pl-1.5 flex items-center"
                >
                  <span className="font-mono-num text-[10px] text-slate-400">
                    {formatTick(sec)}
                  </span>
                </div>
              ))}
            </div>

            {/* Time Selection Overlay */}
            {selection && selection.end - selection.start > 0.02 && (
              <div
                style={{
                  left: `${selection.start * pixelsPerSecond}px`,
                  width: `${(selection.end - selection.start) * pixelsPerSecond}px`,
                }}
                className="absolute top-8 bottom-0 bg-amber-400/10 border-x border-amber-400/50 pointer-events-none z-10"
              />
            )}

            {/* Track Lanes */}
            {tracks.map((track) => {
              const trackClips = clips.filter((c) => c.trackId === track.id);
              const laneHeight = window.innerWidth < 640 ? 112 : 120;

              return (
                <div
                  key={track.id}
                  onPointerDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    onSelectTrack(track.id);
                    const t = timeFromClientX(e.clientX);
                    if (toolMode === 'range') {
                      onSetSelection({ start: t, end: t });
                      setDragState({
                        type: 'range',
                        startX: e.clientX,
                        origStartTime: 0,
                        origOffset: 0,
                        origDuration: 0,
                        sourceDuration: 0,
                        anchorTime: t,
                      });
                    } else {
                      onSelectClip(null, track.id);
                      onScrub(t);
                    }
                  }}
                  className={`h-[112px] sm:h-[120px] border-b border-slate-800/70 relative ${
                    track.muted ? 'opacity-50' : ''
                  }`}
                >
                  {/* Subtle vertical grid lines */}
                  {ticks.map((sec) => (
                    <div
                      key={sec}
                      style={{ left: `${sec * pixelsPerSecond}px` }}
                      className="absolute top-0 bottom-0 border-l border-slate-800/35 pointer-events-none"
                    />
                  ))}

                  {/* Clips */}
                  {trackClips.map((clip) => {
                    const asset = assets[clip.assetId];
                    const leftPx = clip.startTime * pixelsPerSecond;
                    const widthPx = Math.max(24, clip.duration * pixelsPerSecond);
                    const isSelected = clip.id === selectedClipId;

                    return (
                      <div
                        key={clip.id}
                        style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelectClip(clip.id, track.id);
                          const t = timeFromClientX(e.clientX);

                          if (toolMode === 'range') {
                            onSetSelection({ start: t, end: t });
                            setDragState({
                              type: 'range',
                              startX: e.clientX,
                              origStartTime: 0,
                              origOffset: 0,
                              origDuration: 0,
                              sourceDuration: 0,
                              anchorTime: t,
                            });
                            return;
                          }

                          if (toolMode === 'move') {
                            setDragState({
                              type: 'move',
                              clipId: clip.id,
                              startX: e.clientX,
                              origStartTime: clip.startTime,
                              origOffset: clip.offset,
                              origDuration: clip.duration,
                              sourceDuration: clip.sourceDuration,
                              anchorTime: t,
                            });
                          }
                        }}
                        className={`absolute top-2 bottom-2 rounded-xl overflow-hidden transition-shadow ${
                          toolMode === 'move' || toolMode === 'range'
                            ? 'touch-none'
                            : 'touch-pan-x touch-pan-y'
                        } ${
                          isSelected
                            ? 'ring-2 ring-white bg-[#1B2434] shadow-lg shadow-black/40 z-10'
                            : 'ring-1 ring-slate-700/80 bg-[#151C28]/95 hover:ring-slate-500'
                        }`}
                      >
                        {/* Clip Header Strip */}
                        <div
                          className="h-5 px-2 flex items-center justify-between text-[10px] font-medium text-slate-950 truncate"
                          style={{ backgroundColor: track.color }}
                        >
                          <span className="truncate font-semibold">{clip.name}</span>
                          <div className="flex items-center gap-1 shrink-0 ml-1">
                            <span className="font-mono-num opacity-80">
                              {clip.duration.toFixed(1)}s
                            </span>
                            {isSelected && widthPx >= 64 && (
                              <button
                                type="button"
                                onPointerDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteClip(clip.id);
                                }}
                                aria-label={`Delete ${clip.name}`}
                                title="Delete clip"
                                className="w-4 h-4 rounded bg-slate-950/20 hover:bg-rose-600 hover:text-white flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Waveform Body */}
                        <div className="relative h-[calc(100%-20px)]">
                          {asset ? (
                            <WaveformCanvas
                              buffer={asset.buffer}
                              clip={clip}
                              color={track.color}
                              widthPx={widthPx}
                              heightPx={laneHeight - 36}
                              selected={isSelected}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-500">
                              Loading audio...
                            </div>
                          )}
                        </div>

                        {/* Trim Start Handle */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            onSelectClip(clip.id, track.id);
                            setDragState({
                              type: 'trim-start',
                              clipId: clip.id,
                              startX: e.clientX,
                              origStartTime: clip.startTime,
                              origOffset: clip.offset,
                              origDuration: clip.duration,
                              sourceDuration: clip.sourceDuration,
                              anchorTime: 0,
                            });
                          }}
                          className="absolute left-0 top-5 bottom-0 w-4 cursor-ew-resize touch-none hover:bg-white/20 flex items-center justify-center"
                          title="Drag to trim start"
                        >
                          <div className="w-0.5 h-4 bg-white/60 rounded-full" />
                        </div>

                        {/* Trim End Handle */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            onSelectClip(clip.id, track.id);
                            setDragState({
                              type: 'trim-end',
                              clipId: clip.id,
                              startX: e.clientX,
                              origStartTime: clip.startTime,
                              origOffset: clip.offset,
                              origDuration: clip.duration,
                              sourceDuration: clip.sourceDuration,
                              anchorTime: 0,
                            });
                          }}
                          className="absolute right-0 top-5 bottom-0 w-4 cursor-ew-resize touch-none hover:bg-white/20 flex items-center justify-center"
                          title="Drag to trim end"
                        >
                          <div className="w-0.5 h-4 bg-white/60 rounded-full" />
                        </div>
                      </div>
                    );
                  })}

                  {/* Live Recording Clip Preview */}
                  {isRecording && track.armed && (
                    <div
                      style={{
                        left: `${recordingStartSec * pixelsPerSecond}px`,
                        width: `${Math.max(18, recordingDurationSec * pixelsPerSecond)}px`,
                      }}
                      className="absolute top-2 bottom-2 rounded-xl overflow-hidden bg-rose-950/70 ring-2 ring-rose-500 z-10"
                    >
                      <div className="h-5 px-2 bg-rose-500 text-white text-[10px] font-semibold flex items-center justify-between">
                        <span>Recording...</span>
                        <span className="font-mono-num">{recordingDurationSec.toFixed(1)}s</span>
                      </div>
                      <LiveRecordCanvas
                        peaks={liveRecordPeaks}
                        widthPx={Math.max(18, recordingDurationSec * pixelsPerSecond)}
                        heightPx={laneHeight - 36}
                      />
                    </div>
                  )}
                </div>
              );
            })}

            {/* Playhead Needle */}
            <div
              style={{ left: `${playheadSec * pixelsPerSecond}px` }}
              className="absolute top-0 bottom-0 w-0.5 bg-teal-400 pointer-events-none z-20"
            >
              <div className="w-3 h-3 -ml-[5px] bg-teal-400 rotate-45 rounded-[2px]" />
            </div>
          </div>
        </div>
      </div>

      {/* Empty Session Quick-Start Strip (only when no clips exist yet) */}
      {clips.length === 0 && !isRecording && (
        <div className="bg-[#111620] border-t border-slate-800/80 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-white">
              Ready to record or mix
            </p>
            <p className="text-xs text-slate-400">
              Tap Record in the dock below, import an audio track, or load a multi-track starter session.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onLoadStarterMix}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-teal-400/15 hover:bg-teal-400/25 text-teal-300 border border-teal-400/30 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Load Starter Session</span>
            </button>
            <button
              type="button"
              onClick={() => onImportAudio(selectedTrackId ?? undefined)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Browse File</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
