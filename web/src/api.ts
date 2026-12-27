import type {Goal} from '../../shared/study-plan.mjs';
import type {Score, Story} from '../../shared/cloze.mjs';

export type Session = {
    study_goal?: Goal | null;
    goal_version?: number;
    session_tag: string | null;
    mode: 'email' | 'fixture' | 'token' | 'oidc' | null;
    email: string | null;
    can_keep_history: boolean;
    auth_mode: 'fixture' | 'oidc';
    token_page: string;
    env_token: boolean;
    registration_mode?: 'open' | 'invite' | 'closed';
    announcement?: string | null;
    generation: { mode: 'fixture'; sample_words: string[] } |
        { mode: 'compatible'; deep_thinking_model: string | null } |
        { mode: 'unavailable'; paused?: boolean }
};
export type StudyItem = {
    voc_id: string;
    spelling: string;
    order: number;
    first_response: string | null;
    is_new: boolean;
    is_finished: boolean
};
export type Snapshot = {
    study_date: string;
    items: StudyItem[];
    recent_words: string[];
    synced_at: string | null;
    possibly_incomplete: boolean;
    error?: string
};
export type Attribution = {
    original_title: string; publication: string; authors: string[]; date: string;
    copyright: string; url: string; license: string; changes: string
};
export type SentenceAnalysis = {id: number; core: string; structure: string; phrases: string; tip: string};
export type ReadingQuestion = {stem: string; options: string[]};
export type ReadingGrade = {answer: string; evidence: number; explanation: string};
export type ReadingScore = {correct: number; items: Array<ReadingGrade & {selected: string}>; checked_at: string};
export type MarkKind = 'forget' | 'vague' | 'due' | 'saved' | 'exam';
export type StoryRecord = { saved_sentences?: {word:string;sentence:number;surface?:string}[]; reading_marks?: Record<string,MarkKind[]>; reading_position?: number; reading_progress?: number; comprehension?: ReadingScore; id: string; source: 'ai' | 'import'; created_at: string; story: Story & {attribution?: Attribution; guide?: string; level?: string; questions?: ReadingQuestion[]; analyses?: SentenceAnalysis[]} };
export type Practice = Score & { attempt_id: string; checked_at: string };
export type History = {
    page: number;
    has_more: boolean;
    items: Array<Omit<StoryRecord, 'story'> & { title: string; input_words: string[]; reading_id?: string }>
};
export type Statistics = {
    counts: Record<string, number>; missing: number; sample_count: number; dates: string[];
    difficult: Array<{ spelling: string; days: number; forget: number; vague: number }>
};

export type MasteryLevel = 'struggling' | 'learning' | 'familiar' | 'mastered';
export type MasteryItem = {
    word: string;
    key: string;
    level: MasteryLevel;
    step: number | null;
    due: string | null;
    is_due: boolean;
    correct_count: number;
    wrong_count: number;
    accuracy: number;
    last_checked_at: string;
};
export type MasteryCounts = {
    struggling: number;
    learning: number;
    familiar: number;
    mastered: number;
    total: number;
};
export type Reviews = {
    due: string[];
    next_date: string | null;
    pending: number;
    mastery: MasteryItem[];
    mastery_counts: MasteryCounts;
    flash_available: number;
};
export type WordContextItem = {
    story_id: string;
    story_title: string;
    created_at: string;
    headword: string;
    forms?: string[];
    meaning: string | null;
    surface: string;
    segments: Array<{ text: string; hit?: boolean }>;
    zh: string | null;
};
export type DictionaryPayload = {
    maimemo?: boolean;
    entry: { word: string; phonetic: string; meaning: string } | null;
    contexts?: { distinct_meanings: string[]; items: WordContextItem[] };
    mastery?: MasteryItem | null;
};
export type FlashCard = {
    paper?: {id:string; revision:number; scope:string};
    word: string;
    surface: string;
    forms?: string[];
    meaning: string | null;
    zh: string | null;
    segments: Array<{ text: string; hit?: boolean }>;
    options: string[];
    story_id: string;
    story_title: string;
    sentence?: number;
    is_due: boolean;
    level: MasteryLevel | null;
};
export type FlashRound = {
    items: FlashCard[];
    due_count: number;
    total_available: number;
};
export type FlashResult = {
    attempt_id: string;
    checked_at: string;
    correct_count: number;
    total_count: number;
    ratio: number;
    items: Array<{
        group_id: number;
        word: string;
        forms?: string[];
        answer: string;
        correct: boolean;
        near: boolean;
    }>;
    reviews: Reviews;
};

export const masteryLabels: Record<MasteryLevel, string> = {
    struggling: '经常遗忘',
    learning: '尚不熟练',
    familiar: '基本掌握',
    mastered: '稳定掌握',
};
export const masteryLevels: MasteryLevel[] = ['struggling', 'learning', 'familiar', 'mastered'];

export class ApiError extends Error {
    constructor(message: string, readonly code?: string, readonly status?: number) {
        super(message);
    }
}

const bootCache = new Map<string, { expires: number; promise: Promise<unknown> }>();

let sessionTag: string | null = null;

export function bindSession(session: Session) {
    sessionTag = session.session_tag;
}

export const sessionSignal = 'storyvocab:session-changed';

async function requestApi<T>(path: string, options: { body?: unknown; signal?: AbortSignal; keepalive?: boolean } = {}): Promise<T> {
    const headers = new Headers();
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    const tag = sessionTag;
    if (tag && path !== '/auth/session' && !path.startsWith('/admin/')) {
        headers.set('X-StoryVocab-Session', tag);
    }
    const response = await fetch(`/api${path}`, {
        method: options.body === undefined ? 'GET' : 'POST',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal,
        keepalive: options.keepalive,
    });
    const payload = await response.json().catch(() => null);
    if (tag && tag === sessionTag && ['session_changed', 'session_required'].includes(payload?.code)) {
        window.dispatchEvent(new Event(sessionSignal));
    }
    if (!response.ok || payload === null) throw new ApiError(payload?.message ?? '无法连接词境服务，请稍后重试。', payload?.code, response.status);
    if (options.body !== undefined && (path.startsWith('/auth/') || path.startsWith('/account/'))) {
        try {
            localStorage.setItem(sessionSignal, crypto.randomUUID());
        } catch {
            // Focus and visibility checks also work when storage is unavailable.
        }
    }
    return payload as T;
}

export function prefetchInitialData(pathname: string, search: string, mode: Session['mode']) {
    const params = new URLSearchParams(search);
    if (params.get('reset_token')?.trim() || (pathname === '/' && params.has('auth'))) return;
    const paths: string[] = [];
    if (pathname === '/' || pathname === '/study/today') {
        const review = params.get('review') ?? '';
        const match = /^([a-f0-9]{24})\.([a-z0-9-]{8,80})$/i.exec(review);
        if (match) paths.push(`/generations/${match[1]}/practice/${match[2]}/mistakes`);
        if (!review || match) {
            if (mode !== 'email') paths.push('/study/today');
            paths.push('/reviews');
            if (!review && pathname === '/') paths.push('/generations?page=1');
        }
    } else if (pathname === '/history') {
        const page = Math.max(1, Number(params.get('page')) || 1);
        paths.push(`/generations?page=${page}`, '/reviews');
    } else {
        const story = /^\/stories\/([0-9a-f]{24})$/.exec(pathname);
        if (story) paths.push(`/generations/${story[1]}`, `/generations/${story[1]}/practice`);
    }
    const expires = Date.now() + 8000;
    for (const path of paths) {
        if (bootCache.has(path)) continue;
        const promise = requestApi(path);
        promise.catch(() => {});
        bootCache.set(path, {expires, promise});
    }
}

export async function api<T>(path: string, options: { body?: unknown; signal?: AbortSignal; keepalive?: boolean } = {}): Promise<T> {
    if (options.body === undefined) {
        const entry = bootCache.get(path);
        if (entry) {
            bootCache.delete(path);
            if (Date.now() < entry.expires) {
                if (options.signal?.aborted) throw options.signal.reason;
                if (!options.signal) return await (entry.promise as Promise<T>);
                return await new Promise<T>((resolve, reject) => {
                    const onAbort = () => reject(options.signal!.reason);
                    options.signal!.addEventListener('abort', onAbort, {once: true});
                    (entry.promise as Promise<T>).then(
                        value => {
                            options.signal!.removeEventListener('abort', onAbort);
                            resolve(value);
                        },
                        error => {
                            options.signal!.removeEventListener('abort', onAbort);
                            reject(error);
                        }
                    );
                });
            }
        }
    }
    return requestApi<T>(path, options);
}

declare global {
    interface Window {
        reportPageLoad?: (
            event:
                | 'script-retry'
                | 'script-recovered'
                | 'script-failed'
                | 'style-retry'
                | 'style-recovered'
                | 'style-failed'
                | 'session-retry'
                | 'session-recovered'
                | 'session-failed'
        ) => void;
    }
}

// Retry only the initial, read-only session check. Never replay a user action.
export async function initialSession<T>(path: '/auth/session' | '/admin/session', signal: AbortSignal): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        if (signal.aborted) throw signal.reason;
        const request = new AbortController();
        const cancel = () => request.abort();
        signal.addEventListener('abort', cancel, {once: true});
        const timeout = setTimeout(cancel, 10000);
        try {
            const session = await api<T>(path, {signal: request.signal});
            if (attempt) window.reportPageLoad?.('session-recovered');
            return session;
        } catch (error) {
            if (signal.aborted) throw error;
            if (error instanceof ApiError && error.status && error.status >= 400 && error.status < 500) throw error;
            if (attempt) {
                window.reportPageLoad?.('session-failed');
                throw new Error('暂时连不上词境，请检查网络后重试。');
            }
            window.reportPageLoad?.('session-retry');
        } finally {
            clearTimeout(timeout);
            signal.removeEventListener('abort', cancel);
        }
        await new Promise(resolve => setTimeout(resolve, 900));
    }
}

const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});
const beijingDayFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});

export const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请稍后重试。';
export const formatTime = (date: string) => timeFormatter.format(new Date(date));
export const beijingDay = () => beijingDayFormatter.format(new Date());

let cacheVersion = 0;
const dictionaryCache = new Map<string, DictionaryPayload>();
let cachedSnapshot: Snapshot | null = null;
let lastAutoSyncAt = 0;
let refreshAfterWrite = false;
const AUTO_SYNC_COOLDOWN_MS = 90_000;

function dictionaryKey(word: string) {
    return word.trim().toLowerCase().replaceAll('’', "'");
}

export function getCachedDictionary(word: string): DictionaryPayload | null {
    return dictionaryCache.get(dictionaryKey(word)) ?? null;
}

export async function fetchDictionary(word: string, signal?: AbortSignal): Promise<DictionaryPayload> {
    const key = dictionaryKey(word);
    const cached = dictionaryCache.get(key);
    if (cached) return cached;
    const version = cacheVersion;
    const payload = await api<DictionaryPayload>(`/dictionary?word=${encodeURIComponent(word)}`, {signal});
    if (version !== cacheVersion || signal?.aborted) return payload;
    if (dictionaryCache.size >= 120) {
        const oldest = dictionaryCache.keys().next().value;
        if (oldest !== undefined) dictionaryCache.delete(oldest);
    }
    dictionaryCache.set(key, payload);
    return payload;
}

export function getCachedSnapshot(): Snapshot | null {
    if (cachedSnapshot && cachedSnapshot.study_date !== beijingDay()) {
        cachedSnapshot = null;
        lastAutoSyncAt = 0;
        return null;
    }
    return cachedSnapshot;
}

export function setCachedSnapshot(snapshot: Snapshot | null, markSynced = false) {
    cachedSnapshot = snapshot;
    if (markSynced) {
        refreshAfterWrite = false;
        lastAutoSyncAt = Date.now();
    }
}

export function invalidateMaimemoSnapshot() {
    cachedSnapshot = null;
    bootCache.delete('/study/today');
    refreshAfterWrite = true;
}

export function shouldAutoSyncSnapshot(snapshot: Snapshot | null): boolean {
    if (refreshAfterWrite) return true;
    const now = Date.now();
    if (now - lastAutoSyncAt < AUTO_SYNC_COOLDOWN_MS) return false;
    if (snapshot?.synced_at) {
        const syncedTime = new Date(snapshot.synced_at).getTime();
        if (Number.isFinite(syncedTime) && now - syncedTime < AUTO_SYNC_COOLDOWN_MS) return false;
    }
    return true;
}

export function invalidateReviewsAndContexts() {
    cacheVersion++;
    dictionaryCache.clear();
    bootCache.clear();
}

export function invalidateStoryData() {
    invalidateReviewsAndContexts();
    cachedSnapshot = null;
}

export function clearClientCaches() {
    invalidateStoryData();
    lastAutoSyncAt = 0;
    refreshAfterWrite = false;
}

export const feedback: Record<string, string> = {
    FORGET: '忘记', VAGUE: '模糊', FAMILIAR: '认识', WELL_FAMILIAR: '熟知', CANCEL_WELL_FAMILIAR: '取消熟知',
};
