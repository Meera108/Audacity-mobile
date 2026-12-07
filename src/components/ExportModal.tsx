import React, { useState } from 'react';
import { CheckCircle2, Download, Loader2, X } from 'lucide-react';
import {
  AudioAsset,
  Clip,
  ExportFormat,
  ExportOptions,
  ExportResult,
  MasterEffects,
  SampleRateOption,
  TimeSelection,
  Track,
} from '../types/studio';
import { renderAndExportProject } from '../audio/exporter';

interface ExportModalProps {
  open: boolean;
  projectTitle: string;
  defaultSampleRate: SampleRateOption;
  tracks: Track[];
  clips: Clip[];
  assets: Record<string, AudioAsset>;
  masterEffects: MasterEffects;
  selection: TimeSelection | null;
  onClose: () => void;
}

const FORMAT_OPTIONS: {
  id: ExportFormat;
  label: string;
  detail: string;
}[] = [
  { id: 'wav-24', label: 'WAV · 24-Bit Studio', detail: 'Lossless mastering PCM' },
  { id: 'wav-16', label: 'WAV · 16-Bit CD', detail: 'Standard uncompressed PCM' },
  { id: 'wav-32', label: 'WAV · 32-Bit Float', detail: 'Zero-clip DAW interchange' },
  { id: 'mp3-320', label: 'MP3 · 320 kbps', detail: 'Highest-quality music MP3' },
  { id: 'mp3-192', label: 'MP3 · 192 kbps', detail: 'Compact podcast distribution' },
  { id: 'webm-opus', label: 'WebM · Opus', detail: 'Modern web streaming audio' },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  projectTitle,
  defaultSampleRate,
  tracks,
  clips,
  assets,
  masterEffects,
  selection,
  onClose,
}) => {
  const [format, setFormat] = useState<ExportFormat>('wav-24');
  const [sampleRate, setSampleRate] = useState<SampleRateOption>(defaultSampleRate);
  const [channels, setChannels] = useState<1 | 2>(2);
  const [normalize, setNormalize] = useState(true);
  const [rangeOnly, setRangeOnly] = useState(false);

  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageText, setStageText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);

  if (!open) return null;

  const hasRange = Boolean(selection && selection.end - selection.start > 0.1);

  const handleRender = async () => {
    setRendering(true);
    setProgress(0);
    setStageText('Preparing high-fidelity render...');
    setErrorMsg(null);
    setResult(null);

    try {
      const options: ExportOptions = {
        format,
        sampleRate,
        channels,
        normalize,
        rangeOnly: rangeOnly && hasRange,
      };
      const rendered = await renderAndExportProject(
        projectTitle,
        tracks,
        clips,
        assets,
        masterEffects,
        options,
        selection,
        (pct, stage) => {
          setProgress(pct);
          setStageText(stage);
        }
      );
      setResult(rendered);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setRendering(false);
    }
  };

  const handleDownload = () => {
    if (!result) return;
    const url = URL.createObjectURL(result.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = result.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-[#121722] border border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">High-Fidelity Master Export</h2>
            <p className="text-xs text-slate-400">
              Offline multi-track DSP render with studio dithering & limiting
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Format Grid */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 block">Output Format</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFormat(opt.id)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    format === opt.id
                      ? 'bg-teal-400/15 border-teal-400 text-white'
                      : 'bg-[#0B0E14] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.label}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{opt.detail}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Sample Rate & Channels */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">Sample Rate</label>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#0B0E14] rounded-xl border border-slate-800">
                {([44100, 48000, 96000] as SampleRateOption[]).map((sr) => (
                  <button
                    key={sr}
                    type="button"
                    onClick={() => setSampleRate(sr)}
                    className={`min-h-[36px] rounded-lg text-xs font-mono-num font-medium cursor-pointer ${
                      sampleRate === sr
                        ? 'bg-slate-800 text-teal-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sr / 1000}k
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">Channels</label>
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0B0E14] rounded-xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setChannels(2)}
                  className={`min-h-[36px] rounded-lg text-xs font-medium cursor-pointer ${
                    channels === 2 ? 'bg-slate-800 text-teal-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Stereo
                </button>
                <button
                  type="button"
                  onClick={() => setChannels(1)}
                  className={`min-h-[36px] rounded-lg text-xs font-medium cursor-pointer ${
                    channels === 1 ? 'bg-slate-800 text-teal-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Mono
                </button>
              </div>
            </div>
          </div>

          {/* Mastering Options */}
          <div className="space-y-2">
            <label className="flex items-center justify-between p-3 rounded-xl bg-[#0B0E14] border border-slate-800 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-white">Normalize Master (-1.0 dBFS)</div>
                <div className="text-[11px] text-slate-400">Optimizes loudness for Spotify & podcasts</div>
              </div>
              <input
                type="checkbox"
                checked={normalize}
                onChange={(e) => setNormalize(e.target.checked)}
                className="w-4 h-4 accent-teal-400"
              />
            </label>

            {hasRange && (
              <label className="flex items-center justify-between p-3 rounded-xl bg-[#0B0E14] border border-slate-800 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-white">Export Selected Range Only</div>
                  <div className="text-[11px] text-slate-400">
                    {selection!.start.toFixed(1)}s to {selection!.end.toFixed(1)}s
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={rangeOnly}
                  onChange={(e) => setRangeOnly(e.target.checked)}
                  className="w-4 h-4 accent-teal-400"
                />
              </label>
            )}
          </div>

          {/* Progress / Result */}
          {rendering && (
            <div className="bg-[#0B0E14] border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-200 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400" />
                  {stageText}
                </span>
                <span className="font-mono-num text-teal-300">{progress}%</span>
              </div>
              <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                <div
                  style={{ width: `${progress}%` }}
                  className="h-full bg-teal-400 transition-[width] duration-150"
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {result && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{result.filename}</span>
                </div>
                <span className="font-mono-num text-xs text-slate-300">
                  {formatBytes(result.byteSize)}
                </span>
              </div>
              <div className="flex items-center gap-4 text-[11px] text-slate-300 font-mono-num">
                <span>Duration: {result.durationSec.toFixed(1)}s</span>
                <span>Peak: {result.peakDb} dBFS</span>
                <span>RMS: {result.rmsDb} dBFS</span>
              </div>
              <button
                type="button"
                onClick={handleDownload}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download Master File</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer CTA */}
        <div className="p-4 border-t border-slate-800 bg-[#0E121B]">
          <button
            type="button"
            disabled={rendering}
            onClick={handleRender}
            className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-sm font-semibold transition-colors cursor-pointer"
          >
            {rendering ? 'Rendering Master Audio...' : result ? 'Render Again' : 'Render High-Fidelity Mix'}
          </button>
        </div>
      </div>
    </div>
  );
};
