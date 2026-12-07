import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { Cloud, CloudUpload, FilePlus2, FolderDown, Loader2, LogOut, Trash2, X } from 'lucide-react';
import {
  deleteCloudProject,
  listCloudProjects,
  loadCloudProject,
  saveProjectToCloud,
  signInWithGoogle,
  signOutStudio,
} from '../storage/cloudSync';
import { AudioAsset, CloudProjectSummary, StudioProject } from '../types/studio';
import { studioEngine } from '../audio/engine';

interface CloudProjectsModalProps {
  open: boolean;
  user: User | null;
  project: StudioProject;
  assets: Record<string, AudioAsset>;
  onClose: () => void;
  onRenameProject: (title: string) => void;
  onLoadProject: (project: StudioProject, assets: Record<string, AudioAsset>) => void;
  onNewProject: () => void;
}

export const CloudProjectsModal: React.FC<CloudProjectsModalProps> = ({
  open,
  user,
  project,
  assets,
  onClose,
  onRenameProject,
  onLoadProject,
  onNewProject,
}) => {
  const [cloudList, setCloudList] = useState<CloudProjectSummary[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const refreshList = async () => {
    if (!user) return;
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const items = await listCloudProjects();
      setCloudList(items);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load cloud projects.');
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (open && user) {
      refreshList();
    }
  }, [open, user?.uid]);

  if (!open) return null;

  const handleSignIn = async () => {
    setErrorMsg(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Sign-In failed.');
    }
  };

  const handleSaveToCloud = async () => {
    setBusyMessage('Starting cloud upload...');
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await saveProjectToCloud(project, assets, (msg) => setBusyMessage(msg));
      setSuccessMsg('Session & audio tracks backed up to Cloud Storage.');
      await refreshList();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cloud save failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleLoadCloud = async (projectId: string) => {
    setBusyMessage('Downloading session...');
    setErrorMsg(null);
    try {
      const ctx = studioEngine.getContext();
      const loaded = await loadCloudProject(projectId, ctx, (msg) => setBusyMessage(msg));
      onLoadProject(loaded.project, loaded.assets);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to open cloud session.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleDeleteCloud = async (projectId: string) => {
    setBusyMessage('Deleting cloud session...');
    setErrorMsg(null);
    try {
      await deleteCloudProject(projectId);
      setCloudList((prev) => prev.filter((p) => p.id !== projectId));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyMessage(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-[#121722] border border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">Cloud Storage & Sessions</h2>
            <p className="text-xs text-slate-400">
              Sync multi-track projects across your phone and desktop
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud modal"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Current Session Title & New Session */}
          <div className="bg-[#0B0E14] border border-slate-800 rounded-2xl p-4 space-y-3">
            <label className="text-xs font-semibold text-slate-300 block">
              Current Session Name
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={project.title}
                onChange={(e) => onRenameProject(e.target.value)}
                placeholder="Podcast Episode 01"
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#121722] border border-slate-700 text-sm text-white focus:outline-none focus:border-teal-400"
              />
              <button
                type="button"
                onClick={() => {
                  onNewProject();
                  onClose();
                }}
                className="min-h-[42px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FilePlus2 className="w-4 h-4 text-teal-400" />
                <span>New</span>
              </button>
            </div>
          </div>

          {/* Auth & Cloud Save */}
          {!user ? (
            <div className="bg-[#0B0E14] border border-slate-800 rounded-2xl p-5 text-center space-y-3">
              <Cloud className="w-8 h-8 text-teal-400 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-white">Sign in to enable Cloud Storage</h3>
                <p className="text-xs text-slate-400">
                  Your local recordings auto-save on this device. Sign in with Google to back up and access projects anywhere.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSignIn}
                className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 text-slate-950 text-sm font-semibold transition-colors cursor-pointer"
              >
                Continue with Google
              </button>
            </div>
          ) : (
            <>
              {/* Signed-in Account Strip */}
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#0B0E14] border border-slate-800">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {user.displayName || user.email}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => signOutStudio()}
                  className="min-h-[36px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>

              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={handleSaveToCloud}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-teal-400 hover:bg-teal-300 disabled:opacity-50 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {busyMessage ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{busyMessage}</span>
                  </>
                ) : (
                  <>
                    <CloudUpload className="w-4 h-4" />
                    <span>Save Current Session to Cloud</span>
                  </>
                )}
              </button>

              {successMsg && (
                <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300">
                  {successMsg}
                </div>
              )}

              {/* Saved Cloud Projects List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Your Cloud Projects</span>
                  <button
                    type="button"
                    onClick={refreshList}
                    className="text-xs text-teal-400 hover:text-teal-300 cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                {loadingList ? (
                  <div className="py-6 flex items-center justify-center text-xs text-slate-400 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading cloud library...</span>
                  </div>
                ) : cloudList.length === 0 ? (
                  <div className="p-4 rounded-xl bg-[#0B0E14] border border-slate-800 text-xs text-slate-400 text-center">
                    No cloud sessions yet. Save your current session above to sync it here.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {cloudList.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-[#0B0E14] border border-slate-800 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono-num">
                            {item.trackCount} tracks · {item.durationSec.toFixed(1)}s · {item.sampleRate / 1000}kHz
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={Boolean(busyMessage)}
                            onClick={() => handleLoadCloud(item.id)}
                            className="min-h-[38px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                          >
                            <FolderDown className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyMessage)}
                            onClick={() => handleDeleteCloud(item.id)}
                            aria-label={`Delete ${item.title}`}
                            className="min-h-[38px] min-w-[38px] rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300 break-words">
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
