import React, { useState } from 'react';
import { BookmarkPlus, Check, RotateCcw, Sparkles, Star, Trash2, Waves, X } from 'lucide-react';
import {
  AudioAsset,
  Clip,
  CustomFxPreset,
  DEFAULT_MASTER_EFFECTS,
  DEFAULT_TRACK_EFFECTS,
  MasterEffects,
  TimeSelection,
  Track,
  TrackEffects,
} from '../types/studio';

interface EffectsDrawerProps {
  open: boolean;
  track: Track | null;
  selectedClip: Clip | null;
  selectedAsset: AudioAsset | null;
  selection: TimeSelection | null;
  masterEffects: MasterEffects;
  customPresets: CustomFxPreset[];
  defaultPresetId: string | null;
  onClose: () => void;
  onUpdateTrack: (trackId: string, patch: Partial<Track>) => void;
  onUpdateTrackEffects: (trackId: string, patch: Partial<TrackEffects>) => void;
  onUpdateMasterEffects: (patch: Partial<MasterEffects>) => void;
  onCaptureNoiseProfile: (assetId: string, fromSelection: boolean) => void;
  onBakeNoiseReduction: (clipId: string, trackEffects: TrackEffects) => void;
  onSaveCustomPreset: (name: string, effects: TrackEffects) => void;
  onDeleteCustomPreset: (presetId: string) => void;
  onSetDefaultPreset: (presetId: string | null) => void;
}

type FxTab = 'noise' | 'eq' | 'space' | 'master';

const EQ_PRESETS: { name: string; patch: Partial<TrackEffects> }[] = [
  {
    name: 'Studio Mic Pro',
    patch: {
      eqLow: 2.5,
      eqMid: 3.0,
      eqHigh: 4.5,
      compThreshold: -22,
      compRatio: 4.0,
      highPassHz: 95,
      noiseReductionDb: 12,
      noiseSensitivity: 1.6,
      reverbMix: 0.04,
      reverbDecay: 0.6,
    },
  },
  {
    name: 'Podcast Voice',
    patch: { eqLow: -2, eqMid: 3.5, eqHigh: 4.0, compThreshold: -22, compRatio: 4.0, highPassHz: 100 },
  },
  {
    name: 'Warm Acoustic',
    patch: { eqLow: 3.5, eqMid: -1.5, eqHigh: 2.0, compThreshold: -18, compRatio: 2.8, highPassHz: 80 },
  },
  {
    name: 'Broadcast Punch',
    patch: { eqLow: 4.0, eqMid: 2.0, eqHigh: 5.5, compThreshold: -26, compRatio: 6.0, highPassHz: 90 },
  },
  {
    name: 'Flat',
    patch: { ...DEFAULT_TRACK_EFFECTS },
  },
];

export const EffectsDrawer: React.FC<EffectsDrawerProps> = ({
  open,
  track,
  selectedClip,
  selectedAsset,
  selection,
  masterEffects,
  customPresets,
  defaultPresetId,
  onClose,
  onUpdateTrack,
  onUpdateTrackEffects,
  onUpdateMasterEffects,
  onCaptureNoiseProfile,
  onBakeNoiseReduction,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onSetDefaultPreset,
}) => {
  const [tab, setTab] = useState<FxTab>('noise');
  const [profileCapturedMsg, setProfileCapturedMsg] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');

  if (!open) return null;

  const hasProfile = Boolean(selectedAsset?.noiseProfile);

  const handleCapture = (fromSelection: boolean) => {
    if (!selectedAsset) return;
    onCaptureNoiseProfile(selectedAsset.id, fromSelection);
    setProfileCapturedMsg(
      fromSelection ? 'Noise profile captured from range' : 'Auto-detected room noise floor'
    );
    setTimeout(() => setProfileCapturedMsg(null), 2600);
  };

  return (
    <aside className="fixed inset-x-0 bottom-14 md:bottom-16 lg:static lg:inset-auto z-30 lg:w-[340px] xl:w-[370px] bg-[#121722] border-t lg:border-t-0 lg:border-l border-slate-800 rounded-t-3xl lg:rounded-none max-h-[70vh] lg:max-h-none flex flex-col shadow-2xl lg:shadow-none">
      {/* Mobile Drag Handle */}
      <div className="lg:hidden pt-2.5 pb-1 flex justify-center">
        <div className="w-10 h-1 rounded-full bg-slate-700" />
      </div>

      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-white truncate">
            {tab === 'master' ? 'Master Bus Rack' : track ? `${track.name} · FX & Denoise` : 'Studio FX'}
          </h2>
          <p className="text-[11px] text-slate-400 truncate">
            Real-time preview & high-fidelity offline export
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close effects panel"
          className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 flex items-center justify-center lg:hidden cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2.5 pb-2 border-b border-slate-800/80 flex items-center gap-1 overflow-x-auto no-scrollbar">
        {[
          { id: 'noise', label: 'Denoise' },
          { id: 'eq', label: 'EQ & Comp' },
          { id: 'space', label: 'Reverb & Echo' },
          { id: 'master', label: 'Master' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as FxTab)}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'bg-teal-400 text-slate-950 font-semibold'
                : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Controls Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {tab === 'noise' && track && (
          <>
            <div className="bg-[#0E121B] border border-slate-800 rounded-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  1. Spectral Noise Profile
                </span>
                <span className="text-[11px] font-medium text-teal-400">
                  {hasProfile ? 'Profile Ready' : 'Auto Floor'}
                </span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Highlight a quiet background section with the Range tool or let WaveForge sample the noise floor automatically.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!selectedAsset}
                  onClick={() => handleCapture(false)}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Waves className="w-3.5 h-3.5 text-teal-400" />
                  <span>Auto-Detect Noise</span>
                </button>
                <button
                  type="button"
                  disabled={!selectedAsset || !selection || selection.end - selection.start < 0.08}
                  onClick={() => handleCapture(true)}
                  className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium text-slate-100 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Use Selection</span>
                </button>
              </div>
              {profileCapturedMsg && (
                <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                  <Check className="w-3.5 h-3.5" />
                  <span>{profileCapturedMsg}</span>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <SliderRow
                label="Noise Reduction"
                valueText={`${track.effects.noiseReductionDb.toFixed(0)} dB`}
                min={0}
                max={32}
                step={1}
                value={track.effects.noiseReductionDb}
                onChange={(v) => onUpdateTrackEffects(track.id, { noiseReductionDb: v })}
              />
              <SliderRow
                label="Sensitivity"
                valueText={`${track.effects.noiseSensitivity.toFixed(1)}x`}
                min={0.6}
                max={3.5}
                step={0.1}
                value={track.effects.noiseSensitivity}
                onChange={(v) => onUpdateTrackEffects(track.id, { noiseSensitivity: v })}
              />
              <SliderRow
                label="Rumble High-Pass Filter"
                valueText={track.effects.highPassHz <= 10 ? 'Off' : `${track.effects.highPassHz} Hz`}
                min={0}
                max={220}
                step={10}
                value={track.effects.highPassHz}
                onChange={(v) => onUpdateTrackEffects(track.id, { highPassHz: v })}
              />
            </div>

            {selectedClip && track.effects.noiseReductionDb > 0 && (
              <button
                type="button"
                onClick={() => onBakeNoiseReduction(selectedClip.id, track.effects)}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-400/15 hover:bg-teal-400/25 border border-teal-400/30 text-teal-300 text-xs font-semibold transition-colors cursor-pointer"
              >
                Apply Denoise Permanently to Selected Clip
              </button>
            )}
          </>
        )}

        {tab === 'eq' && track && (
          <>
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-slate-300">Studio Presets</span>
                <button
                  type="button"
                  onClick={() => onUpdateTrackEffects(track.id, DEFAULT_TRACK_EFFECTS)}
                  className="text-xs text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {EQ_PRESETS.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => onUpdateTrackEffects(track.id, preset.patch)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-medium text-left cursor-pointer ${
                      preset.name === 'Studio Mic Pro'
                        ? 'col-span-2 bg-teal-400/10 hover:bg-teal-400/20 border-teal-400/30 text-teal-200 font-semibold'
                        : 'bg-[#0E121B] hover:bg-slate-800 border-slate-800 text-slate-200'
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Saved Custom Voice Presets */}
            <div className="bg-[#0E121B] border border-slate-800 rounded-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">
                  My Saved Voice Presets
                </span>
                <span className="text-[11px] text-slate-400">
                  {customPresets.length} saved
                </span>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="Preset name (e.g. My Voice)"
                  maxLength={60}
                  className="flex-1 min-h-[38px] px-2.5 rounded-xl bg-[#121722] border border-slate-700 text-xs text-white focus:outline-none focus:border-teal-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    const name = presetName.trim() || `${track.name} Preset`;
                    onSaveCustomPreset(name, track.effects);
                    setPresetName('');
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-teal-400 hover:bg-teal-300 text-slate-950 text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
              </div>

              {customPresets.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {customPresets.map((cp) => {
                    const isDefault = defaultPresetId === cp.id;
                    return (
                      <div
                        key={cp.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-xl bg-[#121722] border border-slate-800/80"
                      >
                        <button
                          type="button"
                          onClick={() => onUpdateTrackEffects(track.id, cp.effects)}
                          className="flex-1 text-left text-xs font-medium text-slate-100 hover:text-teal-300 truncate cursor-pointer"
                        >
                          {cp.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSetDefaultPreset(isDefault ? null : cp.id)}
                          title={isDefault ? 'Default for new tracks' : 'Set as default for new tracks'}
                          className={`min-h-[32px] px-2 rounded-lg text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                            isDefault
                              ? 'bg-amber-400/20 text-amber-300'
                              : 'bg-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          <Star className={`w-3 h-3 ${isDefault ? 'fill-current' : ''}`} />
                          <span>{isDefault ? 'Default' : 'Set Default'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteCustomPreset(cp.id)}
                          aria-label={`Delete ${cp.name}`}
                          className="min-h-[32px] min-w-[32px] rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <SliderRow
                label="Stereo Pan"
                valueText={
                  Math.abs(track.pan) < 0.03
                    ? 'Center'
                    : track.pan < 0
                    ? `L ${Math.round(Math.abs(track.pan) * 100)}`
                    : `R ${Math.round(track.pan * 100)}`
                }
                min={-1}
                max={1}
                step={0.05}
                value={track.pan}
                onChange={(v) => onUpdateTrack(track.id, { pan: v })}
              />
              <SliderRow
                label="Low EQ (110 Hz)"
                valueText={`${track.effects.eqLow > 0 ? '+' : ''}${track.effects.eqLow.toFixed(1)} dB`}
                min={-15}
                max={15}
                step={0.5}
                value={track.effects.eqLow}
                onChange={(v) => onUpdateTrackEffects(track.id, { eqLow: v })}
              />
              <SliderRow
                label="Mid Presence (1 kHz)"
                valueText={`${track.effects.eqMid > 0 ? '+' : ''}${track.effects.eqMid.toFixed(1)} dB`}
                min={-15}
                max={15}
                step={0.5}
                value={track.effects.eqMid}
                onChange={(v) => onUpdateTrackEffects(track.id, { eqMid: v })}
              />
              <SliderRow
                label="High Air (6.5 kHz)"
                valueText={`${track.effects.eqHigh > 0 ? '+' : ''}${track.effects.eqHigh.toFixed(1)} dB`}
                min={-15}
                max={15}
                step={0.5}
                value={track.effects.eqHigh}
                onChange={(v) => onUpdateTrackEffects(track.id, { eqHigh: v })}
              />
              <SliderRow
                label="Compressor Threshold"
                valueText={`${track.effects.compThreshold} dB`}
                min={-48}
                max={0}
                step={1}
                value={track.effects.compThreshold}
                onChange={(v) => onUpdateTrackEffects(track.id, { compThreshold: v })}
              />
              <SliderRow
                label="Compressor Ratio"
                valueText={`${track.effects.compRatio.toFixed(1)} : 1`}
                min={1}
                max={16}
                step={0.5}
                value={track.effects.compRatio}
                onChange={(v) => onUpdateTrackEffects(track.id, { compRatio: v })}
              />
            </div>
          </>
        )}

        {tab === 'space' && track && (
          <div className="space-y-4">
            <div className="bg-[#0E121B] border border-slate-800 rounded-2xl p-3.5 space-y-4">
              <span className="text-xs font-semibold text-white block">Studio Room Reverb</span>
              <SliderRow
                label="Reverb Mix"
                valueText={`${Math.round(track.effects.reverbMix * 100)}%`}
                min={0}
                max={0.8}
                step={0.02}
                value={track.effects.reverbMix}
                onChange={(v) => onUpdateTrackEffects(track.id, { reverbMix: v })}
              />
              <SliderRow
                label="Decay Tail"
                valueText={`${track.effects.reverbDecay.toFixed(1)} s`}
                min={0.3}
                max={5.0}
                step={0.1}
                value={track.effects.reverbDecay}
                onChange={(v) => onUpdateTrackEffects(track.id, { reverbDecay: v })}
              />
            </div>

            <div className="bg-[#0E121B] border border-slate-800 rounded-2xl p-3.5 space-y-4">
              <span className="text-xs font-semibold text-white block">Stereo Echo / Delay</span>
              <SliderRow
                label="Delay Mix"
                valueText={`${Math.round(track.effects.delayMix * 100)}%`}
                min={0}
                max={0.8}
                step={0.02}
                value={track.effects.delayMix}
                onChange={(v) => onUpdateTrackEffects(track.id, { delayMix: v })}
              />
              <SliderRow
                label="Delay Time"
                valueText={`${track.effects.delayTimeMs} ms`}
                min={40}
                max={1200}
                step={10}
                value={track.effects.delayTimeMs}
                onChange={(v) => onUpdateTrackEffects(track.id, { delayTimeMs: v })}
              />
              <SliderRow
                label="Feedback"
                valueText={`${Math.round(track.effects.delayFeedback * 100)}%`}
                min={0}
                max={0.82}
                step={0.02}
                value={track.effects.delayFeedback}
                onChange={(v) => onUpdateTrackEffects(track.id, { delayFeedback: v })}
              />
            </div>
          </div>
        )}

        {tab === 'master' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Master Output Chain</span>
              <button
                type="button"
                onClick={() => onUpdateMasterEffects(DEFAULT_MASTER_EFFECTS)}
                className="text-xs text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>
            <SliderRow
              label="Master Output Gain"
              valueText={`${Math.round(masterEffects.masterGain * 100)}%`}
              min={0}
              max={1.6}
              step={0.02}
              value={masterEffects.masterGain}
              onChange={(v) => onUpdateMasterEffects({ masterGain: v })}
            />
            <SliderRow
              label="Master Low Shelf"
              valueText={`${masterEffects.eqLow > 0 ? '+' : ''}${masterEffects.eqLow.toFixed(1)} dB`}
              min={-12}
              max={12}
              step={0.5}
              value={masterEffects.eqLow}
              onChange={(v) => onUpdateMasterEffects({ eqLow: v })}
            />
            <SliderRow
              label="Master Mid"
              valueText={`${masterEffects.eqMid > 0 ? '+' : ''}${masterEffects.eqMid.toFixed(1)} dB`}
              min={-12}
              max={12}
              step={0.5}
              value={masterEffects.eqMid}
              onChange={(v) => onUpdateMasterEffects({ eqMid: v })}
            />
            <SliderRow
              label="Master High Air"
              valueText={`${masterEffects.eqHigh > 0 ? '+' : ''}${masterEffects.eqHigh.toFixed(1)} dB`}
              min={-12}
              max={12}
              step={0.5}
              value={masterEffects.eqHigh}
              onChange={(v) => onUpdateMasterEffects({ eqHigh: v })}
            />
            <SliderRow
              label="Bus Compressor"
              valueText={`${masterEffects.compThreshold} dB (${masterEffects.compRatio.toFixed(1)}:1)`}
              min={-36}
              max={0}
              step={1}
              value={masterEffects.compThreshold}
              onChange={(v) => onUpdateMasterEffects({ compThreshold: v })}
            />
            <label className="flex items-center justify-between p-3.5 rounded-2xl bg-[#0E121B] border border-slate-800 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-white">Brickwall Limiter (-0.8 dBFS)</div>
                <div className="text-[11px] text-slate-400">Prevents digital clipping on loud mixes</div>
              </div>
              <input
                type="checkbox"
                checked={masterEffects.limiterEnabled}
                onChange={(e) => onUpdateMasterEffects({ limiterEnabled: e.target.checked })}
                className="w-5 h-5 accent-teal-400 rounded cursor-pointer"
              />
            </label>
          </div>
        )}
      </div>
    </aside>
  );
};

interface SliderRowProps {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  valueText,
  min,
  max,
  step,
  value,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-slate-300 font-medium">{label}</span>
      <span className="font-mono-num text-teal-300">{valueText}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full studio-slider"
    />
  </div>
);
