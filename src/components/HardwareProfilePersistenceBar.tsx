import React, { useState } from 'react';
import {
  BookmarkPlus,
  Check,
  FolderOpen,
  HardDrive,
  RotateCcw,
  Trash2
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import type { ScalingConfig } from '../types';
import { CLOUD_INSTANCES } from '../utils/scalingCalculator';

export interface SavedHardwareProfile {
  id: string;
  name: string;
  savedAt: string;
  config: ScalingConfig;
}

export const ACTIVE_CONFIG_STORAGE_KEY = 'khmer_llm_scaling_active_config_v1';
export const SAVED_PROFILES_STORAGE_KEY = 'khmer_llm_scaling_saved_profiles_v1';

interface HardwareProfilePersistenceBarProps {
  currentConfig: ScalingConfig;
  isValid: boolean;
  onLoadConfig: (cfg: ScalingConfig, profileName?: string) => void;
  onResetDefaults: () => void;
}

export function loadSavedProfilesFromStorage(): SavedHardwareProfile[] {
  try {
    const raw = localStorage.getItem(SAVED_PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedHardwareProfile =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        Boolean(item.config) &&
        typeof item.config.modelParamsB === 'number'
    );
  } catch {
    return [];
  }
}

export function persistProfilesToStorage(profiles: SavedHardwareProfile[]): void {
  try {
    localStorage.setItem(SAVED_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore storage quota / restricted iframe errors
  }
}

export const HardwareProfilePersistenceBar: React.FC<HardwareProfilePersistenceBarProps> = ({
  currentConfig,
  isValid,
  onLoadConfig,
  onResetDefaults
}) => {
  const { isKm, tr } = useLanguage();
  const [profiles, setProfiles] = useState<SavedHardwareProfile[]>(() =>
    loadSavedProfilesFromStorage()
  );
  const [profileName, setProfileName] = useState<string>('');
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [justSavedId, setJustSavedId] = useState<string | null>(null);

  const activeInst = CLOUD_INSTANCES[currentConfig.gpuType];
  const suggestedName = `${currentConfig.modelParamsB}B · ${currentConfig.gpuCount}× ${
    activeInst?.provider || 'Cluster'
  } (${(currentConfig.precision || 'bf16').toUpperCase()})`;

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;

    const finalName = (profileName.trim() || suggestedName).slice(0, 60);
    const newProfile: SavedHardwareProfile = {
      id: `prof_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: finalName,
      savedAt: new Date().toISOString(),
      config: { ...currentConfig }
    };

    const next = [newProfile, ...profiles].slice(0, 12);
    setProfiles(next);
    persistProfilesToStorage(next);
    setProfileName('');
    setActiveProfileId(newProfile.id);
    setJustSavedId(newProfile.id);
    setTimeout(() => setJustSavedId(null), 2000);
  };

  const handleLoadProfile = (profile: SavedHardwareProfile) => {
    setActiveProfileId(profile.id);
    onLoadConfig(profile.config, profile.name);
  };

  const handleDeleteProfile = (id: string) => {
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    persistProfilesToStorage(next);
    if (activeProfileId === id) {
      setActiveProfileId(null);
    }
  };

  const formatTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString(isKm ? 'km-KH' : 'en-US', {
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return '';
    }
  };

  return (
    <section className="p-5 rounded-2xl border border-slate-800 bg-slate-900/60 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className={isKm ? 'font-khmer' : ''}>
              {tr('Saved Hardware Configuration Profiles (Browser Storage)', 'ទម្រង់ផ្នែករឹងដែលបានរក្សាទុក (ក្នុងកម្មវិធីរុករក)')}
            </span>
          </div>
          <p className={`text-[11px] text-slate-400 ${isKm ? 'font-khmer' : ''}`}>
            {tr(
              'Active parameters auto-save across visits. Save named hardware presets below to switch clusters in one click.',
              'ប៉ារ៉ាម៉ែត្របច្ចុប្បន្នត្រូវបានរក្សាទុកដោយស្វ័យប្រវត្តិ។ រក្សាទុកឈ្មោះទម្រង់ខាងក្រោមដើម្បីប្តូរចង្កោមដោយចុចតែម្ដង។'
            )}
          </p>
        </div>

        {/* Save Profile Form + Reset */}
        <form onSubmit={handleSaveProfile} className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            type="text"
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder={suggestedName}
            maxLength={60}
            aria-label={tr('Hardware profile name', 'ឈ្មោះទម្រង់ផ្នែករឹង')}
            className="w-56 sm:w-64 py-1.5 px-3 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
          />
          <button
            type="submit"
            disabled={!isValid}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {justSavedId ? <Check className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
            <span>
              {justSavedId
                ? tr('Saved', 'បានរក្សាទុក')
                : tr('Save Profile', 'រក្សាទុកទម្រង់')}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveProfileId(null);
              onResetDefaults();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white text-xs font-mono transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
            <span>{tr('Reset', 'កំណត់ឡើងវិញ')}</span>
          </button>
        </form>
      </div>

      {/* Saved Profiles List */}
      {profiles.length === 0 ? (
        <div className={`text-xs text-slate-500 font-mono py-2 border-t border-slate-800/70 ${isKm ? 'font-khmer' : ''}`}>
          {tr(
            'No named hardware profiles saved yet. Enter a label above and click "Save Profile" to bookmark your current setup.',
            'មិនទាន់មានទម្រង់ផ្នែករឹងដែលបានរក្សាទុកនៅឡើយទេ។ សូមបញ្ចូលឈ្មោះខាងលើ រួចចុច "រក្សាទុកទម្រង់" ដើម្បីចងចាំការកំណត់របស់អ្នក។'
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2 border-t border-slate-800/70">
          {profiles.map((prof) => {
            const isActive = activeProfileId === prof.id;
            const inst = CLOUD_INSTANCES[prof.config.gpuType];
            return (
              <div
                key={prof.id}
                className={`flex items-center justify-between gap-2 p-3 rounded-xl border transition-colors ${
                  isActive
                    ? 'bg-emerald-950/25 border-emerald-500/50'
                    : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleLoadProfile(prof)}
                  className="flex-1 min-w-0 text-left space-y-0.5 group cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white group-hover:text-emerald-300 transition-colors truncate">
                    <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{prof.name}</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums truncate">
                    {prof.config.modelParamsB}B · {prof.config.targetTokensB}B tok · {prof.config.gpuCount}× {inst?.provider || prof.config.gpuType} · {(prof.config.precision || 'bf16').toUpperCase()}
                    {prof.savedAt ? ` · ${formatTimestamp(prof.savedAt)}` : ''}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLoadProfile(prof)}
                    className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-emerald-400 text-slate-950'
                        : 'bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200'
                    }`}
                  >
                    {isActive ? tr('Loaded', 'បានផ្ទុក') : tr('Load', 'ផ្ទុក')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteProfile(prof.id)}
                    aria-label={tr('Delete profile', 'លុបទម្រង់')}
                    className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-900 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
