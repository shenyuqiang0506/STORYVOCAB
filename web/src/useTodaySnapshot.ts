import {useEffect, useRef, useState} from 'react';
import {api, getCachedSnapshot, message, setCachedSnapshot, shouldAutoSyncSnapshot, type Snapshot} from './api';

export function useTodaySnapshot(connected: boolean, version: number) {
    const [snapshot, setSnapshot] = useState(() => connected ? getCachedSnapshot() : null);
    const [loading, setLoading] = useState(connected && !snapshot);
    const [syncing, setSyncing] = useState(false);
    const [studyError, setStudyError] = useState('');
    const [retry, setRetry] = useState(0);
    const manual = useRef(false);

    useEffect(() => {
        if (!connected) return;
        const force = manual.current;
        manual.current = false;
        const controller = new AbortController();
        const {signal} = controller;
        async function load() {
            let current = getCachedSnapshot();
            setStudyError('');
            try {
                if (!current && !force) {
                    setLoading(true);
                    current = await api<Snapshot>('/study/today', {signal});
                    if (signal.aborted) return;
                    setCachedSnapshot(current);
                }
                if (current) setSnapshot(current);
                if (current?.items.length) setLoading(false);
                if (force || (current?.items.length === 0 && !current.synced_at) || shouldAutoSyncSnapshot(current)) {
                    setSyncing(true);
                    const synced = await api<Snapshot>('/study/sync', {body: {}, signal});
                    if (signal.aborted) return;
                    setSnapshot(synced);
                    setCachedSnapshot(synced, true);
                }
            } catch (error) {
                if (!signal.aborted) setStudyError(message(error));
            } finally {
                if (!signal.aborted) {
                    setLoading(false);
                    setSyncing(false);
                }
            }
        }
        void load();
        return () => controller.abort();
    }, [connected, version, retry]);

    return {snapshot, loading, syncing, studyError, refreshVersion: retry, refresh: () => {
        manual.current = true;
        setRetry(n => n + 1);
    }};
}
