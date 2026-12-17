import {useEffect, useState, useSyncExternalStore} from 'react';
import {api, ApiError, invalidateStoryData, message} from './api';
import {navigate} from './router';
import {isStoryHandled, markStoryHandled} from './storage';

const stages = {
    preparing: '正在准备',
    writing: '正在生成短文',
    rewriting: '正在修订短文',
    supplementing: '正在补齐目标词',
    saving: '正在保存',
};
type Status = { status: 'running'; stage: keyof typeof stages; elapsed: number }
    | { status: 'succeeded'; id: string }
    | { status: 'failed' | 'cancelled'; message: string };

export type GlobalJobSnapshot = {
    id: string;
    owner: string;
    studyHref: string;
    progress: string;
    readyStoryId: string;
    error: string;
    notice: string;
    version: number;
};

const emptyGlobal: GlobalJobSnapshot = {
    id: '',
    owner: '',
    studyHref: '/study/today',
    progress: '',
    readyStoryId: '',
    error: '',
    notice: '',
    version: 0,
};

let globalJob: GlobalJobSnapshot = emptyGlobal;
const jobListeners = new Set<() => void>();
let activePollAbort: (() => void) | null = null;
let activePollId = '';
let startingId = '';

function emitGlobal(patch: Partial<GlobalJobSnapshot>) {
    globalJob = {...globalJob, ...patch};
    for (const listener of jobListeners) listener();
}

export function subscribeGlobalJob(listener: () => void) {
    jobListeners.add(listener);
    return () => {
        jobListeners.delete(listener);
    };
}

export function useGlobalJob(): GlobalJobSnapshot {
    return useSyncExternalStore(subscribeGlobalJob, () => globalJob);
}

export function resetGlobalJob() {
    activePollAbort?.();
    activePollAbort = null;
    activePollId = '';
    startingId = '';
    globalJob = emptyGlobal;
    for (const listener of jobListeners) listener();
}

export function handleJobStory(owner: string, storyId: string) {
    markStoryHandled(owner, storyId);
    if (globalJob.owner === owner && globalJob.readyStoryId === storyId) {
        emitGlobal({readyStoryId: ''});
    }
}

export function storyListChanged() {
    invalidateStoryData();
    emitGlobal({version: globalJob.version + 1});
}

export function openReadyJobStory() {
    const {readyStoryId, owner} = globalJob;
    if (!readyStoryId) return;
    handleJobStory(owner, readyStoryId);
    navigate('/stories/' + readyStoryId);
}

export function dismissReadyJobStory() {
    const {readyStoryId, owner} = globalJob;
    if (readyStoryId) markStoryHandled(owner, readyStoryId);
    emitGlobal({readyStoryId: '', error: '', notice: ''});
}

function pendingJob(key: string) {
    try {
        const value = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (typeof value?.id === 'string' && /^[a-z0-9-]{8,80}$/i.test(value.id) &&
            Date.now() - value.started < 86_400_000) return value.id as string;
    } catch {
    }
    return '';
}

function forgetStorage(key: string, jobId: string) {
    try {
        if (pendingJob(key) === jobId) localStorage.removeItem(key);
    } catch {
    }
}

function forgetRetryStorage(draftKey: string, jobId: string, clearDraft: boolean) {
    try {
        const retry = JSON.parse(sessionStorage.getItem(draftKey + ':generation') ?? 'null');
        if (retry?.id === jobId) {
            if (clearDraft) sessionStorage.removeItem(draftKey);
            sessionStorage.removeItem(draftKey + ':generation');
        }
    } catch {
    }
}

// The regular picker and each mistake-review link have separate drafts.
export function onJobPage(studyHref: string) {
    const {pathname, search, origin} = window.location;
    const params = new URLSearchParams(search);
    if ((pathname !== '/' && pathname !== '/study/today') || params.has('reset_token') ||
        (pathname === '/' && (!params.get('review') || params.has('auth')))) return false;
    const source = new URL(studyHref, origin);
    return (params.get('review') ?? '') === (source.searchParams.get('review') ?? '');
}

function ensurePolling(params: {
    jobId: string;
    owner: string;
    key: string;
    draftKey: string;
    studyHref: string;
    isResumed: boolean;
    isUncertainStart: boolean;
}) {
    const {jobId, owner, key, draftKey, studyHref} = params;
    if (!jobId || activePollId === jobId) return;
    activePollAbort?.();

    let stopped = false;
    let timer = 0;
    let misses = 0;
    let resumed = params.isResumed;
    let uncertainStart = params.isUncertainStart;
    const controller = new AbortController();

    activePollId = jobId;
    activePollAbort = () => {
        stopped = true;
        window.clearTimeout(timer);
        controller.abort();
        if (activePollId === jobId) {
            activePollId = '';
            activePollAbort = null;
        }
    };

    emitGlobal({
        id: jobId,
        owner,
        studyHref,
        progress: '正在准备…',
        readyStoryId: '',
        error: '',
    });

    function finish() {
        if (activePollId === jobId) {
            activePollId = '';
            activePollAbort = null;
        }
    }

    async function poll() {
        try {
            const result = await api<Status>('/generate/' + jobId, {
                signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
            });
            if (stopped) return;
            misses = 0;
            if (result.status === 'running') {
                resumed = false;
                uncertainStart = false;
                emitGlobal({progress: stages[result.stage] + ' · ' + result.elapsed + ' 秒'});
                timer = window.setTimeout(poll, 1200);
                return;
            }
            forgetStorage(key, jobId);
            finish();
            if (result.status === 'succeeded') {
                storyListChanged();
                if (isStoryHandled(owner, result.id)) {
                    forgetRetryStorage(draftKey, jobId, false);
                    emitGlobal({id: '', progress: ''});
                    return;
                }
                forgetRetryStorage(draftKey, jobId, true);
                if (onJobPage(studyHref)) {
                    markStoryHandled(owner, result.id);
                    emitGlobal({id: '', progress: ''});
                    navigate('/stories/' + result.id);
                } else {
                    emitGlobal({
                        id: '',
                        progress: '',
                        readyStoryId: result.id,
                    });
                }
                return;
            }
            if (result.status === 'cancelled') {
                emitGlobal({id: '', progress: '', notice: '已取消生成，选词已保留，本次不占生成次数。'});
            } else {
                emitGlobal({id: '', progress: '', notice: '', error: result.message});
            }
        } catch (error) {
            if (stopped) return;
            const missing = error instanceof ApiError && error.code === 'job_not_found';
            if (missing && resumed && !uncertainStart) {
                forgetStorage(key, jobId);
                forgetRetryStorage(draftKey, jobId, false);
                finish();
                emitGlobal({id: '', progress: ''});
                return;
            }
            if (++misses < (missing ? 3 : 6)) {
                emitGlobal({progress: '正在重新连接…'});
                timer = window.setTimeout(poll, 1500);
                return;
            }
            if (missing) {
                forgetStorage(key, jobId);
                forgetRetryStorage(draftKey, jobId, false);
            }
            finish();
            emitGlobal({
                id: '',
                progress: '',
                notice: '',
                error: missing ? message(error) : '暂时无法读取进度。任务可能仍在运行，请刷新或查看练习历史。',
            });
        }
    }

    void poll();
}

function resumeJob(owner: string, key: string, draftKey: string, studyHref: string) {
    const stored = pendingJob(key);
    if (!stored || globalJob.id || activePollId) return;
    ensurePolling({jobId: stored, owner, key, draftKey, studyHref, isResumed: true, isUncertainStart: false});
}

export function useResumeTodayJob(owner: string, day: string) {
    useEffect(() => {
        resumeJob(owner, `storyvocab:job:${owner}:`, `storyvocab:study:${owner}:${day}`, '/study/today');
    }, [owner, day]);
}

export function useGenerationJob(owner: string, key: string, draftKey: string, setError: (error: string) => void) {
    const snap = useGlobalJob();
    const here = snap.owner === owner && onJobPage(snap.studyHref);
    const activeId = here ? snap.id : '';
    const otherRunning = Boolean(snap.id && !here);
    const [cancelling, setCancelling] = useState(false);
    const [localNotice, setLocalNotice] = useState('');
    const studyHref = window.location.pathname + window.location.search;

    useEffect(() => {
        if (snap.readyStoryId && here) {
            if (isStoryHandled(owner, snap.readyStoryId)) dismissReadyJobStory();
            else openReadyJobStory();
            return;
        }
        if (!otherRunning) resumeJob(owner, key, draftKey, studyHref);
    }, [owner, key, draftKey, studyHref, snap.readyStoryId, otherRunning, here]);

    useEffect(() => {
        if (!activeId) setCancelling(false);
    }, [activeId]);

    useEffect(() => {
        if (here && snap.error) {
            setError(snap.error);
            emitGlobal({error: ''});
        }
    }, [here, snap.error, setError]);

    useEffect(() => {
        if (here && snap.notice) {
            setLocalNotice(snap.notice);
            emitGlobal({notice: ''});
        }
    }, [here, snap.notice]);

    async function start(jobId: string, body: object) {
        if (globalJob.id) {
            setError('已有一篇短文正在生成，请等待完成或点击“查看进度”。');
            return;
        }
        startingId = jobId;
        setLocalNotice('');
        emitGlobal({id: jobId, owner, studyHref, progress: '正在准备…', notice: '', error: '', readyStoryId: ''});
        try {
            // Only the opaque ID is shared across tabs. The draft stays in this tab.
            try {
                localStorage.setItem(key, JSON.stringify({id: jobId, started: Date.now()}));
            } catch {
            }
            await api('/generate', {
                body: {...body, request_id: jobId, background: true}, signal: AbortSignal.timeout(10_000)
            });
        } catch (error) {
            if (startingId !== jobId) return;
            startingId = '';
            if (error instanceof ApiError && error.code) {
                forgetStorage(key, jobId);
                emitGlobal({id: '', progress: '', error: message(error)});
                return;
            }
            // The server may have accepted the job even if the response was lost.
            ensurePolling({jobId, owner, key, draftKey, studyHref, isResumed: false, isUncertainStart: true});
            return;
        }
        if (startingId !== jobId) return;
        startingId = '';
        ensurePolling({jobId, owner, key, draftKey, studyHref, isResumed: false, isUncertainStart: false});
    }

    async function cancel() {
        const currentId = activeId;
        if (!currentId || cancelling) return;
        setCancelling(true);
        try {
            const result = await api<{ cancelled: boolean }>('/generate/' + currentId + '/cancel', {
                body: {}, signal: AbortSignal.timeout(5000)
            });
            if (!result.cancelled) {
                setLocalNotice('未能取消，正在确认保存结果。');
                setCancelling(false);
            }
        } catch {
            setLocalNotice('未能确认取消，请重试或等待生成结果。');
            setCancelling(false);
        }
    }

    return {
        version: snap.version,
        busy: Boolean(activeId),
        starting: Boolean(activeId && activeId === startingId),
        cancelling,
        start,
        cancel,
        progress: (activeId && snap.progress) || '正在准备…',
        notice: localNotice,
        setNotice: setLocalNotice,
    };
}
