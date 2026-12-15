import type {Score, Story} from '../../shared/cloze.mjs';

export type Session = {
    mode: 'guest' | 'fixture' | 'token' | 'oidc' | null;
    email: string | null;
    can_resume_guest: boolean;
    auth_mode: 'fixture' | 'oidc';
    token_page: string;
    env_token: boolean;
    can_disconnect_markji: boolean;
    can_browse_cards: boolean;
    can_write: boolean;
    generation: { mode: 'fixture'; sample_words: string[] } |
        { mode: 'compatible'; deep_thinking_model: string | null } | { mode: 'unavailable' }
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
export type CardTarget = { id: string; name: string };
export type Job = {
    id: string; status: 'pending' | 'running' | 'succeeded' | 'needs_reconcile' | 'failed';
    deck_id: string; chapter_id: string; remote_card_id?: string; next_retry_at?: string | null; error?: string | null
    part?: number;
    part_count?: number;
};

export class ApiError extends Error {
    constructor(message: string, readonly code?: string) {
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
    if (!response.ok || payload === null) throw new ApiError(payload?.message ?? '无法连接本机服务，请稍后重试。', payload?.code);
    return payload as T;
}

export const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请稍后重试。';
export const formatTime = (date: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(date));

export const feedback: Record<string, string> = {
    FORGET: '忘记', VAGUE: '模糊', FAMILIAR: '认识', WELL_FAMILIAR: '熟知', CANCEL_WELL_FAMILIAR: '取消熟知',
};
