import React from 'react';
import { Download } from 'lucide-react';

interface TopBarProps {
  activeSection: 'studio' | 'effects' | 'cloud';
  onSelectSection: (section: 'studio' | 'effects' | 'cloud') => void;
  onImportClick: () => void;
  onExportClick: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeSection,
  onSelectSection,
  onImportClick,
  onExportClick,
}) => {
  return (
    <header className="sticky top-0 z-30 h-12 md:h-14 bg-[#0B0E14]/95 backdrop-blur-md border-b border-slate-800/80 px-4 md:px-6 flex items-center justify-between gap-4 md:gap-8">
      {/* Zone 1: Single text element wordmark */}
      <a
        href="#studio"
        onClick={(e) => {
          e.preventDefault();
          onSelectSection('studio');
        }}
        className="text-base md:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
      >
        WaveForge Studio
      </a>

      {/* Zone 2: Clean single-line navigation links (desktop/tablet) */}
      <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
        <button
          type="button"
          onClick={() => onSelectSection('studio')}
          className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeSection === 'studio'
              ? 'text-white underline underline-offset-8 decoration-teal-400 decoration-2'
              : 'hover:text-slate-200'
          }`}
        >
          Timeline
        </button>
        <button
          type="button"
          onClick={() => onSelectSection('effects')}
          className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeSection === 'effects'
              ? 'text-white underline underline-offset-8 decoration-teal-400 decoration-2'
              : 'hover:text-slate-200'
          }`}
        >
          Noise & FX
        </button>
        <button
          type="button"
          onClick={() => onSelectSection('cloud')}
          className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeSection === 'cloud'
              ? 'text-white underline underline-offset-8 decoration-teal-400 decoration-2'
              : 'hover:text-slate-200'
          }`}
        >
          Cloud Sync
        </button>
        <button
          type="button"
          onClick={onImportClick}
          className="py-1 hover:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Import Audio
        </button>
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onExportClick}
          className="min-h-[38px] md:min-h-[40px] px-3.5 md:px-4 py-1.5 rounded-lg bg-teal-400 text-slate-950 text-xs md:text-sm font-semibold hover:bg-teal-300 active:scale-[0.98] transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Export</span>
        </button>
      </div>
    </header>
  );
};
