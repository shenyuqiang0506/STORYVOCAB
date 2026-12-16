import type {Score, Story} from '../../shared/cloze.mjs';

export type Session = {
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
export type StoryRecord = { id: string; source: 'ai' | 'import'; created_at: string; story: Story };
export type Practice = Score & { attempt_id: string; checked_at: string };
export type History = {
    page: number;
    has_more: boolean;
    items: Array<Omit<StoryRecord, 'story'> & { title: string; input_words: string[] }>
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
    entry: { word: string; phonetic: string; meaning: string } | null;
    contexts?: { distinct_meanings: string[]; items: WordContextItem[] };
    mastery?: MasteryItem | null;
};
export type FlashCard = {
    word: string;
    surface: string;
    forms?: string[];
    meaning: string | null;
    zh: string | null;
    segments: Array<{ text: string; hit?: boolean }>;
    options: string[];
    story_id: string;
    story_title: string;
    is_due: boolean;
    level: MasteryLevel;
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

export async function api<T>(path: string, options: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
    const response = await fetch(`/api${path}`, {
        method: options.body === undefined ? 'GET' : 'POST',
        headers: options.body === undefined ? undefined : {'Content-Type': 'application/json'},
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload === null) throw new ApiError(payload?.message ?? '无法连接词境服务，请稍后重试。', payload?.code, response.status);
    return payload as T;
}

declare global {
    interface Window {
        reportPageLoad?: (event: 'session-retry' | 'session-recovered' | 'session-failed') => void;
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

export const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请稍后重试。';
export const formatTime = (date: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(date));

export const feedback: Record<string, string> = {
    FORGET: '忘记', VAGUE: '模糊', FAMILIAR: '认识', WELL_FAMILIAR: '熟知', CANCEL_WELL_FAMILIAR: '取消熟知',
};
