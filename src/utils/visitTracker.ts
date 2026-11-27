import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type Timestamp
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';

export const ADMIN_EMAIL = 'tommatin6@gmail.com';
const SITE_COUNTER_PATH = 'site_counters';
const SITE_COUNTER_DOC_ID = 'website';
const VISITS_COLLECTION_PATH = 'website_visits';

const LOCAL_PENDING_KEY = 'khmer_llm_pending_visits_v1';
const LOCAL_TOTAL_KEY = 'khmer_llm_local_visits_v1';
const SESSION_LOGGED_KEY = 'khmer_llm_session_visit_counted_v1';
const SESSION_CLOUD_LOGGED_KEY = 'khmer_llm_cloud_visit_logged_v1';

export type ViewportBucket = 'mobile' | 'tablet' | 'desktop';

export interface SiteCounterData {
  counterId: 'website';
  totalVisits: number;
  lastSection: string;
  updatedAt?: Date | null;
}

export interface WebsiteVisitRecord {
  visitId: string;
  userId: string;
  section: string;
  language: 'en' | 'km';
  pagePath: string;
  referrerHost: string;
  viewportCategory: ViewportBucket;
  visitedAt: Date | null;
}

function sanitizeId(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  return cleaned.length > 0 ? cleaned : fallback;
}

function generateVisitId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return sanitizeId(`vis_${ts}_${rand}`, `vis_${ts}`);
}

export function detectViewportBucket(): ViewportBucket {
  if (typeof window === 'undefined') return 'desktop';
  const w = window.innerWidth;
  if (w < 640) return 'mobile';
  if (w < 1024) return 'tablet';
  return 'desktop';
}

function getSanitizedPagePath(section: string): string {
  try {
    const raw = `${window.location.pathname}${window.location.search}` || `/?section=${section}`;
    return raw.trim().slice(0, 256) || '/';
  } catch {
    return '/';
  }
}

function getSanitizedReferrerHost(): string {
  try {
    if (!document.referrer) return 'direct';
    const host = new URL(document.referrer).hostname.trim();
    return host.slice(0, 128) || 'direct';
  } catch {
    return 'direct';
  }
}

export function registerLocalBrowserVisit(): {
  localVisits: number;
  pendingSyncVisits: number;
  isNewSession: boolean;
} {
  try {
    const alreadyCounted = sessionStorage.getItem(SESSION_LOGGED_KEY) === '1';
    let localVisits = Number(localStorage.getItem(LOCAL_TOTAL_KEY) || '0');
    let pending = Number(localStorage.getItem(LOCAL_PENDING_KEY) || '0');

    if (!Number.isFinite(localVisits) || localVisits < 0) localVisits = 0;
    if (!Number.isFinite(pending) || pending < 0) pending = 0;

    if (!alreadyCounted) {
      localVisits += 1;
      pending += 1;
      localStorage.setItem(LOCAL_TOTAL_KEY, String(localVisits));
      localStorage.setItem(LOCAL_PENDING_KEY, String(pending));
      sessionStorage.setItem(SESSION_LOGGED_KEY, '1');
      return { localVisits, pendingSyncVisits: pending, isNewSession: true };
    }

    return { localVisits, pendingSyncVisits: pending, isNewSession: false };
  } catch {
    return { localVisits: 1, pendingSyncVisits: 1, isNewSession: true };
  }
}

export function getLocalPendingVisits(): { localVisits: number; pendingSyncVisits: number } {
  try {
    const localVisits = Math.max(0, Number(localStorage.getItem(LOCAL_TOTAL_KEY) || '0') || 0);
    const pending = Math.max(0, Number(localStorage.getItem(LOCAL_PENDING_KEY) || '0') || 0);
    return { localVisits, pendingSyncVisits: pending };
  } catch {
    return { localVisits: 1, pendingSyncVisits: 0 };
  }
}

export function clearPendingLocalVisits(): void {
  try {
    localStorage.setItem(LOCAL_PENDING_KEY, '0');
  } catch {
    // Ignore storage errors
  }
}

export async function fetchPublicVisitCount(): Promise<SiteCounterData | null> {
  const docPath = `${SITE_COUNTER_PATH}/${SITE_COUNTER_DOC_ID}`;
  try {
    const snap = await getDoc(doc(db, SITE_COUNTER_PATH, SITE_COUNTER_DOC_ID));
    if (!snap.exists()) return null;
    const data = snap.data();
    const updatedAtTs = data.updatedAt as Timestamp | undefined;
    return {
      counterId: 'website',
      totalVisits: typeof data.totalVisits === 'number' ? data.totalVisits : 0,
      lastSection: typeof data.lastSection === 'string' ? data.lastSection : 'data-matrix',
      updatedAt: updatedAtTs && typeof updatedAtTs.toDate === 'function' ? updatedAtTs.toDate() : null
    };
  } catch (error) {
    // Allow graceful fallback if rules have not been populated yet or transient permission error
    console.warn(`Unable to read ${docPath}:`, error);
    return null;
  }
}

export async function recordVerifiedVisit(
  user: User,
  section: string,
  language: 'en' | 'km',
  options?: { force?: boolean }
): Promise<number | null> {
  if (!user.emailVerified) return null;

  try {
    if (!options?.force && sessionStorage.getItem(SESSION_CLOUD_LOGGED_KEY) === '1') {
      return null;
    }
  } catch {
    // Ignore sessionStorage errors
  }

  const visitId = generateVisitId();
  const safeSection = (section || 'data-matrix').trim().slice(0, 64) || 'data-matrix';
  const safeLang: 'en' | 'km' = language === 'km' ? 'km' : 'en';
  const safePagePath = getSanitizedPagePath(safeSection);
  const safeReferrer = getSanitizedReferrerHost();
  const viewportCategory = detectViewportBucket();

  const counterRef = doc(db, SITE_COUNTER_PATH, SITE_COUNTER_DOC_ID);
  const visitRef = doc(db, VISITS_COLLECTION_PATH, visitId);

  try {
    const newTotal = await runTransaction(db, async (transaction) => {
      const counterSnap = await transaction.get(counterRef);
      const nextCount = counterSnap.exists()
        ? Number(counterSnap.data().totalVisits || 0) + 1
        : 1;

      transaction.set(visitRef, {
        visitId,
        userId: user.uid,
        section: safeSection,
        language: safeLang,
        pagePath: safePagePath,
        referrerHost: safeReferrer,
        viewportCategory,
        visitedAt: serverTimestamp()
      });

      if (!counterSnap.exists()) {
        transaction.set(counterRef, {
          counterId: 'website',
          totalVisits: 1,
          lastSection: safeSection,
          updatedAt: serverTimestamp()
        });
      } else {
        transaction.update(counterRef, {
          totalVisits: increment(1),
          lastSection: safeSection,
          updatedAt: serverTimestamp()
        });
      }

      return nextCount;
    });

    try {
      sessionStorage.setItem(SESSION_CLOUD_LOGGED_KEY, '1');
    } catch {
      // Ignore
    }
    clearPendingLocalVisits();
    return newTotal;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${VISITS_COLLECTION_PATH}/${visitId}`);
  }
}

export async function fetchRecentVisits(user: User): Promise<WebsiteVisitRecord[]> {
  if (!user.emailVerified) return [];

  const isAdminUser = user.email === ADMIN_EMAIL;
  const colRef = collection(db, VISITS_COLLECTION_PATH);
  const q = isAdminUser
    ? query(colRef, orderBy('visitedAt', 'desc'), limit(15))
    : query(colRef, where('userId', '==', user.uid), limit(25));

  try {
    const snapshot = await getDocs(q);
    const items = snapshot.docs.map((docSnap) => {
      const d = docSnap.data();
      const ts = d.visitedAt as Timestamp | undefined;
      return {
        visitId: String(d.visitId || docSnap.id),
        userId: String(d.userId || ''),
        section: String(d.section || 'data-matrix'),
        language: (d.language === 'km' ? 'km' : 'en') as 'en' | 'km',
        pagePath: String(d.pagePath || '/'),
        referrerHost: String(d.referrerHost || 'direct'),
        viewportCategory: (
          d.viewportCategory === 'mobile' || d.viewportCategory === 'tablet'
            ? d.viewportCategory
            : 'desktop'
        ) as ViewportBucket,
        visitedAt: ts && typeof ts.toDate === 'function' ? ts.toDate() : null
      };
    });
    return items
      .sort((a, b) => (b.visitedAt?.getTime() || 0) - (a.visitedAt?.getTime() || 0))
      .slice(0, 15);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, VISITS_COLLECTION_PATH);
  }
}
