import {useEffect, useRef, useState} from 'react';
import {api, ApiError, message} from './api';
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

function pendingJob(key: string) {
    try {
        const value = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (typeof value?.id === 'string' && /^[a-z0-9-]{8,80}$/i.test(value.id) &&
            Date.now() - value.started < 86_400_000) return value.id as string;
    } catch {
    }
    return '';
}

export function useGenerationJob(owner: string, key: string, draftKey: string, setError: (error: string) => void) {
    const [id, setId] = useState(() => pendingJob(key));
    const [starting, setStarting] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [progress, setProgress] = useState('');
    const [notice, setNotice] = useState('');
    const posting = useRef(false);
    const resumed = useRef(Boolean(id));
    const uncertainStart = useRef(false);

    function forget(jobId: string) {
        try {
            if (pendingJob(key) === jobId) localStorage.removeItem(key);
        } catch {
        }
    }

    function forgetRetry(jobId: string, clearDraft: boolean) {
        try {
            const retry = JSON.parse(sessionStorage.getItem(draftKey + ':generation') ?? 'null');
            if (retry?.id === jobId) {
                if (clearDraft) sessionStorage.removeItem(draftKey);
                sessionStorage.removeItem(draftKey + ':generation');
            }
        } catch {
        }
    }

    async function start(jobId: string, body: object) {
        if (id || posting.current) return;
        posting.current = true;
        resumed.current = false;
        uncertainStart.current = false;
        setStarting(true);
        setProgress('');
        setNotice('');
        try {
            // Only the opaque ID is shared across tabs. The draft stays in this tab.
            try {
                localStorage.setItem(key, JSON.stringify({id: jobId, started: Date.now()}));
            } catch {
            }
            await api('/generate', {
                body: {...body, request_id: jobId, background: true}, signal: AbortSignal.timeout(10_000)
            });
            setId(jobId);
        } catch (error) {
            if (error instanceof ApiError && error.code) {
                forget(jobId);
                setError(message(error));
            } else {
                // The server may have accepted the job even if the response was lost.
                uncertainStart.current = true;
                setId(jobId);
            }
        } finally {
            posting.current = false;
            setStarting(false);
        }
    }

    useEffect(() => {
        if (!id) return;
        let stopped = false;
        let timer: number;
        let misses = 0;
        const controller = new AbortController();

        async function poll() {
            try {
                const result = await api<Status>('/generate/' + id, {
                    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
                });
                if (stopped) return;
                misses = 0;
                if (result.status === 'running') {
                    resumed.current = false;
                    uncertainStart.current = false;
                    setProgress(stages[result.stage] + ' · ' + result.elapsed + ' 秒');
                    timer = window.setTimeout(poll, 1200);
                    return;
                }
                forget(id);
                if (result.status === 'succeeded') {
                    if (isStoryHandled(owner, result.id)) {
                        forgetRetry(id, false);
                        resumed.current = false;
                        setId('');
                        setCancelling(false);
                        return;
                    }
                    markStoryHandled(owner, result.id);
                    forgetRetry(id, true);
                    window.location.assign('/stories/' + result.id);
                    return;
                }
                if (result.status === 'cancelled') setNotice('已取消生成，选词已保留，本次不占生成次数。');
                else {
                    setNotice('');
                    setError(result.message);
                }
            } catch (error) {
                if (stopped) return;
                const missing = error instanceof ApiError && error.code === 'job_not_found';
                if (missing && resumed.current && !uncertainStart.current) {
                    forget(id);
                    forgetRetry(id, false);
                    resumed.current = false;
                    setId('');
                    setCancelling(false);
                    return;
                }
                if (++misses < (missing ? 3 : 6)) {
                    setProgress('正在重新连接…');
                    timer = window.setTimeout(poll, 1500);
                    return;
                }
                if (missing) {
                    forget(id);
                    forgetRetry(id, false);
                }
                setError(missing ? message(error) : '暂时无法读取进度。任务可能仍在运行，请刷新或查看练习历史。');
                setNotice('');
            }
            resumed.current = false;
            uncertainStart.current = false;
            setId('');
            setCancelling(false);
        }

        void poll();
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [id, owner, key, draftKey, setError]);

    async function cancel() {
        if (!id || cancelling) return;
        setCancelling(true);
        try {
            const result = await api<{ cancelled: boolean }>('/generate/' + id + '/cancel', {
                body: {}, signal: AbortSignal.timeout(5000)
            });
            if (!result.cancelled) {
                setNotice('未能取消，正在确认保存结果。');
                setCancelling(false);
            }
        } catch {
            setNotice('未能确认取消，请重试或等待生成结果。');
            setCancelling(false);
        }
    }

    return {
        busy: starting || Boolean(id), starting, cancelling, start, cancel,
        progress: progress || '正在准备…', notice, setNotice
    };
}
