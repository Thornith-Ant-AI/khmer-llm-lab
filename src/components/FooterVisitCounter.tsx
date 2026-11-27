import React, { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  Eye,
  ChevronUp,
  ChevronDown,
  LogIn,
  LogOut,
  CheckCircle2,
  Clock,
  Globe,
  Monitor,
  Smartphone,
  Tablet,
  RefreshCw,
  X,
  Database
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useFirebase } from '../contexts/FirebaseContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  ADMIN_EMAIL,
  detectViewportBucket,
  fetchPublicVisitCount,
  fetchRecentVisits,
  getLocalPendingVisits,
  recordVerifiedVisit,
  registerLocalBrowserVisit,
  type WebsiteVisitRecord
} from '../utils/visitTracker';

interface FooterVisitCounterProps {
  activeTab: string;
}

export const FooterVisitCounter: React.FC<FooterVisitCounterProps> = ({ activeTab }) => {
  const { language, isKm, tr } = useLanguage();
  const { user, authReady, isConnected, authLoading, authError, signIn, logOut } = useFirebase();

  const [cloudTotal, setCloudTotal] = useState<number | null>(null);
  const [localVisits, setLocalVisits] = useState<number>(1);
  const [pendingSyncVisits, setPendingSyncVisits] = useState<number>(0);
  const [recentVisits, setRecentVisits] = useState<WebsiteVisitRecord[]>([]);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewport = detectViewportBucket();

  // Register browser visit on mount and load public aggregate count
  useEffect(() => {
    const localState = registerLocalBrowserVisit();
    setLocalVisits(localState.localVisits);
    setPendingSyncVisits(localState.pendingSyncVisits);

    let mounted = true;
    fetchPublicVisitCount().then((data) => {
      if (!mounted) return;
      if (data && typeof data.totalVisits === 'number') {
        setCloudTotal(data.totalVisits);
      }
    });

    return () => {
      mounted = false;
    };
  }, []);

  // Attach real-time onSnapshot listener ONLY when auth is ready and user is authenticated
  useEffect(() => {
    if (!authReady || !user) return;

    const counterPath = 'site_counters/website';
    const unsub = onSnapshot(
      doc(db, 'site_counters', 'website'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          if (typeof data.totalVisits === 'number') {
            setCloudTotal(data.totalVisits);
          }
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, counterPath);
        } catch (err) {
          setSyncError(err instanceof Error ? err.message : String(err));
        }
      }
    );

    return () => unsub();
  }, [authReady, user]);

  // Automatically sync verified user's session visit to Firestore once authenticated
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;

    let cancelled = false;
    const syncVisit = async () => {
      setIsSyncing(true);
      setSyncError(null);
      try {
        const updated = await recordVerifiedVisit(user, activeTab, language);
        if (!cancelled) {
          if (typeof updated === 'number') {
            setCloudTotal(updated);
          }
          const refreshedLocal = getLocalPendingVisits();
          setPendingSyncVisits(refreshedLocal.pendingSyncVisits);
          const logs = await fetchRecentVisits(user);
          if (!cancelled) setRecentVisits(logs);
        }
      } catch (err) {
        if (!cancelled) {
          setSyncError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) setIsSyncing(false);
      }
    };

    syncVisit();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Refresh recent visit logs when popover opens for an authenticated user
  useEffect(() => {
    if (!isOpen || !authReady || !user || !user.emailVerified) return;
    let cancelled = false;
    fetchRecentVisits(user)
      .then((logs) => {
        if (!cancelled) setRecentVisits(logs);
      })
      .catch((err) => {
        if (!cancelled) setSyncError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, authReady, user]);

  // Close popover on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const handleManualLogVisit = async () => {
    if (!user || !user.emailVerified) return;
    setIsSyncing(true);
    setSyncError(null);
    try {
      const updated = await recordVerifiedVisit(user, activeTab, language, { force: true });
      if (typeof updated === 'number') {
        setCloudTotal(updated);
      }
      const logs = await fetchRecentVisits(user);
      setRecentVisits(logs);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSyncing(false);
    }
  };

  // Displayed total combines persisted Firestore total + any un-synced local session visits
  const displayTotalVisits =
    cloudTotal !== null ? cloudTotal + (user?.emailVerified ? 0 : pendingSyncVisits) : localVisits;

  const isCloudSynced = Boolean(user?.emailVerified && cloudTotal !== null);
  const isAdmin = Boolean(user?.email === ADMIN_EMAIL && user?.emailVerified);

  const ViewportIcon =
    viewport === 'mobile' ? Smartphone : viewport === 'tablet' ? Tablet : Monitor;

  const formatDate = (date: Date | null) => {
    if (!date) return tr('Just now', 'អម្បាញ់មិញ');
    try {
      return date.toLocaleString(isKm ? 'km-KH' : 'en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return date.toISOString().slice(0, 16).replace('T', ' ');
    }
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center justify-center">
      {/* Compact Footer Counter Trigger */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-label={tr('Website visit counter details', 'ព័ត៌មានលម្អិតចំនួនអ្នកទស្សនាគេហទំព័រ')}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
          isOpen
            ? 'bg-slate-900 border-amber-500/50 text-white'
            : 'bg-slate-900/75 border-slate-800 hover:border-amber-500/40 text-slate-300 hover:text-white'
        }`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            isCloudSynced
              ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]'
              : isConnected
              ? 'bg-amber-400'
              : 'bg-slate-500'
          }`}
          aria-hidden="true"
        />
        <Eye className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <span className={isKm ? 'font-khmer' : ''}>
          {tr('Website Visits:', 'ចំនួនអ្នកទស្សនា៖')}
        </span>
        <span className="font-mono font-bold text-amber-300 tabular-nums">
          {displayTotalVisits.toLocaleString()}
        </span>
        {isOpen ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {/* Expandable Visit Telemetry Popover */}
      {isOpen && (
        <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 w-[330px] sm:w-[380px] rounded-2xl border border-slate-700/80 bg-slate-900/95 backdrop-blur-md shadow-2xl p-4 space-y-3.5 z-50 text-left">
          {/* Header */}
          <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div className="space-y-0.5">
              <div className={`text-xs font-bold text-white flex items-center gap-1.5 ${isKm ? 'font-khmer' : ''}`}>
                <Database className="w-3.5 h-3.5 text-amber-400" />
                <span>{tr('Visitor Telemetry & Counter', 'ស្ថិតិអ្នកទស្សនាគេហទំព័រ')}</span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isCloudSynced ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span>
                  {isCloudSynced
                    ? tr('Firestore Cloud Synced', 'បានធ្វើសមកាលកម្ម Firestore')
                    : cloudTotal !== null
                    ? tr('Firestore + Local Session', 'Firestore + សម័យបច្ចុប្បន្ន')
                    : tr('Local Browser Counter', 'រាប់ក្នុងកម្មវិធីរុករក')}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label={tr('Close', 'បិទ')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 3 Telemetry KPIs */}
          <div className="grid grid-cols-3 gap-2">
            <div className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800">
              <div className="text-[10px] font-mono text-slate-500">
                {tr('TOTAL VISITS', 'ទស្សនាសរុប')}
              </div>
              <div className="text-base font-bold font-mono text-amber-300 tabular-nums mt-0.5">
                {displayTotalVisits.toLocaleString()}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800">
              <div className="text-[10px] font-mono text-slate-500">
                {tr('YOUR BROWSER', 'កម្មវិធីអ្នក')}
              </div>
              <div className="text-base font-bold font-mono text-emerald-300 tabular-nums mt-0.5">
                {localVisits.toLocaleString()}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800">
              <div className="text-[10px] font-mono text-slate-500">
                {tr('DEVICE', 'ឧបករណ៍')}
              </div>
              <div className="text-xs font-mono font-semibold text-cyan-300 flex items-center gap-1 mt-1.5 capitalize">
                <ViewportIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{viewport}</span>
              </div>
            </div>
          </div>

          {/* Active Context Row */}
          <div className="flex items-center justify-between text-[11px] font-mono px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80 text-slate-400">
            <span className="truncate">
              {tr('Section:', 'ផ្នែក៖')} <strong className="text-slate-200">{activeTab}</strong>
            </span>
            <span className="inline-flex items-center gap-1 shrink-0 text-slate-300">
              <Globe className="w-3 h-3 text-amber-400" />
              {language.toUpperCase()}
            </span>
          </div>

          {/* Auth & Sync Controls */}
          {user ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-950/25 border border-emerald-800/40">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1 truncate">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{user.email || user.displayName || user.uid}</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {isAdmin
                      ? tr('Admin Telemetry View Enabled', 'បើកមើលស្ថិតិអ្នកគ្រប់គ្រង')
                      : tr('Verified Visitor Sync Active', 'ការរក្សាទុកអ្នកទស្សនាបានផ្ទៀងផ្ទាត់')}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleManualLogVisit}
                    disabled={isSyncing}
                    title={tr('Log current section visit', 'កត់ត្រាការចូលមើលផ្នែកនេះ')}
                    className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 disabled:opacity-50 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={logOut}
                    disabled={authLoading}
                    title={tr('Sign out', 'ចាកចេញ')}
                    className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-rose-300 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Recent Verified Visits List */}
              {recentVisits.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
                    <span>
                      {isAdmin
                        ? tr('Recent Website Visits', 'កំណត់ត្រាអ្នកទស្សនាថ្មីៗ')
                        : tr('Your Recent Visits', 'កំណត់ត្រាទស្សនារបស់អ្នក')}
                    </span>
                    <span className="tabular-nums">{recentVisits.length}</span>
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                    {recentVisits.slice(0, 6).map((v) => (
                      <div
                        key={v.visitId}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-slate-800/80 text-[10px] font-mono"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Clock className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="text-slate-200 truncate">{v.section}</span>
                          <span className="text-amber-400/90 uppercase">{v.language}</span>
                        </div>
                        <span className="text-slate-500 shrink-0 tabular-nums">
                          {formatDate(v.visitedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2">
              <p className={`text-[11px] text-slate-300 leading-relaxed ${isKm ? 'font-khmer' : ''}`}>
                {tr(
                  'Your visit is counted locally. Sign in with Google to persist verified visit telemetry to Firestore.',
                  'ការចូលទស្សនារបស់អ្នកត្រូវបានរាប់។ សូមចូលគណនី Google ដើម្បីរក្សាទុកស្ថិតិទៅក្នុង Firestore។'
                )}
              </p>
              <button
                type="button"
                onClick={signIn}
                disabled={authLoading}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs transition-colors disabled:opacity-60"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>
                  {authLoading
                    ? tr('Connecting...', 'កំពុងភ្ជាប់...')
                    : tr('Sign in with Google to Sync', 'ចូលគណនី Google ដើម្បីរក្សាទុក')}
                </span>
              </button>
            </div>
          )}

          {(authError || syncError) && (
            <div className="p-2 rounded-lg bg-rose-950/40 border border-rose-800/50 text-[10px] font-mono text-rose-300 break-words">
              {authError || syncError}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
