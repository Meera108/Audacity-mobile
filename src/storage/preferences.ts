import { CustomFxPreset, MicSettings } from '../types/studio';

const MIC_SETTINGS_KEY = 'waveforge_mic_settings_v1';
const CUSTOM_PRESETS_KEY = 'waveforge_custom_presets_v1';
const DEFAULT_PRESET_ID_KEY = 'waveforge_default_preset_id_v1';

export const DEFAULT_MIC_SETTINGS: MicSettings = {
  rawStudioMode: true,
  countIn: false,
  monitorInput: false,
};

export function loadLocalMicSettings(): MicSettings {
  try {
    const raw = localStorage.getItem(MIC_SETTINGS_KEY);
    if (!raw) return DEFAULT_MIC_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<MicSettings>;
    return {
      rawStudioMode: parsed.rawStudioMode ?? true,
      countIn: parsed.countIn ?? false,
      monitorInput: parsed.monitorInput ?? false,
    };
  } catch {
    return DEFAULT_MIC_SETTINGS;
  }
}

export function saveLocalMicSettings(settings: MicSettings): void {
  try {
    localStorage.setItem(MIC_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function loadLocalCustomPresets(): CustomFxPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomFxPreset[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalCustomPresets(presets: CustomFxPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore
  }
}

export function loadDefaultPresetId(): string | null {
  try {
    return localStorage.getItem(DEFAULT_PRESET_ID_KEY);
  } catch {
    return null;
  }
}

export function saveDefaultPresetId(presetId: string | null): void {
  try {
    if (presetId) {
      localStorage.setItem(DEFAULT_PRESET_ID_KEY, presetId);
    } else {
      localStorage.removeItem(DEFAULT_PRESET_ID_KEY);
    }
  } catch {
    // ignore
  }
}
