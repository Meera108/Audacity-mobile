import React, { useState } from 'react';
import {
  Cloud,
  Mic,
  Pause,
  Play,
  Redo2,
  Settings2,
  SkipBack,
  Sliders,
  Square,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { MicSettings } from '../types/studio';

interface TransportDockProps {
  isPlaying: boolean;
  isRecording: boolean;
  countInRemaining: number | null;
  playheadSec: number;
  meterLevel: number;
  meterPeakDb: number;
  canUndo: boolean;
  canRedo: boolean;
  micSettings: MicSettings;
  onTogglePlay: () => void;
  onStop: () => void;
  onRewind: () => void;
  onToggleRecord: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onUpdateMicSettings: (patch: Partial<MicSettings>) => void;
  onOpenEffects: () => void;
  onOpenCloud: () => void;
}

export const TransportDock: React.FC<TransportDockProps> = ({
  isPlaying,
  isRecording,
  countInRemaining,
  playheadSec,
  meterLevel,
  meterPeakDb,
  canUndo,
  canRedo,
  micSettings,
  onTogglePlay,
  onStop,
  onRewind,
  onToggleRecord,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onUpdateMicSettings,
  onOpenEffects,
  onOpenCloud,
}) => {
  const [micMenuOpen, setMicMenuOpen] = useState(false);

  const formatTimecode = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 100);
    return `${mins.toString().padStart(2, '0')}:${secs
      .toString()
      .padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
  };

  const isClipping = meterPeakDb > -1.0;

  return (
    <div className="sticky bottom-0 z-40 bg-[#10141D]/95 backdrop-blur-md border-t border-slate-800/90 px-2.5 sm:px-5 h-14 md:h-16 flex items-center justify-between gap-2 pb-[env(safe-area-inset-bottom)]">
      {/* Mic Input Settings Popover */}
      {micMenuOpen && (
        <div className="absolute bottom-16 left-3 right-3 sm:left-5 sm:right-auto sm:w-80 bg-[#151C28] border border-slate-700 rounded-2xl p-4 shadow-2xl space-y-3 z-50">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">Microphone Input Setup</span>
            <button
              type="button"
              onClick={() => setMicMenuOpen(false)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Done
            </button>
          </div>
          <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
            <div>
              <div className="text-slate-200 font-medium">Studio Raw Capture</div>
              <div className="text-[11px] text-slate-400">Disables phone auto-gain for clean music</div>
            </div>
            <input
              type="checkbox"
              checked={micSettings.rawStudioMode}
              onChange={(e) => onUpdateMicSettings({ rawStudioMode: e.target.checked })}
              className="w-4 h-4 accent-teal-400"
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
            <div>
              <div className="text-slate-200 font-medium">3-Second Count-In</div>
              <div className="text-[11px] text-slate-400">Countdown before recording starts</div>
            </div>
            <input
              type="checkbox"
              checked={micSettings.countIn}
              onChange={(e) => onUpdateMicSettings({ countIn: e.target.checked })}
              className="w-4 h-4 accent-teal-400"
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
            <div>
              <div className="text-slate-200 font-medium">Headphone Monitoring</div>
              <div className="text-[11px] text-slate-400">Use earphones only to prevent echo</div>
            </div>
            <input
              type="checkbox"
              checked={micSettings.monitorInput}
              onChange={(e) => onUpdateMicSettings({ monitorInput: e.target.checked })}
              className="w-4 h-4 accent-teal-400"
            />
          </label>
        </div>
      )}

      {/* Left: Timecode + Live Peak Meter */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        <div className="bg-[#0B0E14] border border-slate-800 rounded-xl px-2 sm:px-2.5 py-1.5 flex items-center gap-2">
          <span className="font-mono-num text-[11px] sm:text-sm font-semibold text-white">
            {countInRemaining !== null ? `IN ${countInRemaining}` : formatTimecode(playheadSec)}
          </span>
          <div className="hidden sm:flex items-center gap-1.5">
            <div className="w-16 md:w-24 h-2 bg-slate-800 rounded-full overflow-hidden">
              <div
                style={{ width: `${Math.round(meterLevel * 100)}%` }}
                className={`h-full transition-[width] duration-75 ${
                  isClipping ? 'bg-rose-500' : meterLevel > 0.78 ? 'bg-amber-400' : 'bg-teal-400'
                }`}
              />
            </div>
            <span className="font-mono-num text-[10px] text-slate-400 w-10 text-right">
              {meterPeakDb > -80 ? `${meterPeakDb.toFixed(0)}dB` : '-inf'}
            </span>
          </div>
        </div>
      </div>

      {/* Center: Core Transport Buttons (Rewind, Play/Pause, Stop, Record, Mic Setup) */}
      <div className="flex items-center gap-1 sm:gap-2">
        <button
          type="button"
          onClick={onRewind}
          aria-label="Rewind to start"
          className="min-h-[44px] min-w-[38px] sm:min-w-[44px] rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center active:scale-95 transition-transform cursor-pointer"
        >
          <SkipBack className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          className={`min-h-[44px] min-w-[42px] sm:min-w-[48px] px-2 sm:px-3 rounded-xl flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
            isPlaying
              ? 'bg-teal-400 text-slate-950'
              : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
        </button>

        <button
          type="button"
          onClick={onStop}
          aria-label="Stop"
          className="hidden sm:flex min-h-[44px] min-w-[44px] rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 items-center justify-center active:scale-95 transition-transform cursor-pointer"
        >
          <Square className="w-4 h-4 fill-current" />
        </button>

        <button
          type="button"
          onClick={onToggleRecord}
          aria-label={isRecording ? 'Stop Recording' : 'Record'}
          className={`min-h-[44px] min-w-[42px] sm:min-w-[48px] px-2 sm:px-3 rounded-xl font-semibold text-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer ${
            isRecording
              ? 'bg-rose-500 text-white animate-pulse'
              : 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-400 border border-rose-500/40'
          }`}
        >
          <Mic className="w-4 h-4" />
          <span className="hidden md:inline">{isRecording ? 'Stop Rec' : 'Record'}</span>
        </button>

        <button
          type="button"
          onClick={() => setMicMenuOpen((v) => !v)}
          aria-label="Microphone settings"
          className="min-h-[44px] min-w-[38px] sm:min-w-[40px] rounded-xl bg-slate-800/60 hover:bg-slate-800 text-slate-300 flex items-center justify-center cursor-pointer"
        >
          <Settings2 className="w-4 h-4" />
        </button>
      </div>

      {/* Right: Undo/Redo, Zoom, and Mobile Sheet Triggers */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          className="hidden md:flex min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 text-slate-200 items-center justify-center cursor-pointer"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
          className="hidden md:flex min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/70 hover:bg-slate-700 disabled:opacity-30 text-slate-200 items-center justify-center cursor-pointer"
        >
          <Redo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          aria-label="Zoom out"
          className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/70 hover:bg-slate-700 text-slate-200 items-center justify-center cursor-pointer"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          aria-label="Zoom in"
          className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/70 hover:bg-slate-700 text-slate-200 items-center justify-center cursor-pointer"
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        {/* Mobile quick access to FX & Cloud */}
        <button
          type="button"
          onClick={onOpenEffects}
          aria-label="Open Noise & FX"
          className="lg:hidden min-h-[44px] min-w-[40px] sm:min-w-[44px] px-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-teal-300 flex items-center justify-center gap-1 text-xs font-medium cursor-pointer"
        >
          <Sliders className="w-4 h-4" />
          <span className="hidden sm:inline">FX</span>
        </button>
        <button
          type="button"
          onClick={onOpenCloud}
          aria-label="Open Cloud Sync"
          className="md:hidden min-h-[44px] min-w-[40px] sm:min-w-[44px] rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
        >
          <Cloud className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
