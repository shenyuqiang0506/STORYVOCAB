import {useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {api, type StoryRecord} from './api';

// Store the current location separately from the furthest point reached.
// Leaving the reading tab flushes any pending scroll, even on a page reload.
export function useReadingProgress(record: StoryRecord | null, reading: RefObject<HTMLDivElement | null>, enabled: boolean, layout = '') {
    const id = record?.source === 'import' ? record.id : undefined;
    const position = useRef(0);
    const [complete, setComplete] = useState(false);
    const [failed, setFailed] = useState(false);
    const save = useRef<(n: number) => void>(() => {});

    useLayoutEffect(() => {
        position.current = record?.reading_position ?? 0;
        setComplete(record?.reading_progress === 10000);
        setFailed(false);
    }, [id, record?.reading_position, record?.reading_progress]);

    useLayoutEffect(() => {
        const node = reading.current;
        if (!node || !enabled || !id) return;
        const max = () => Math.max(0, node.scrollHeight - node.clientHeight);
        node.scrollTop = position.current * max() / 10000;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let pending: number | undefined;
        let active = true;
        function flush() {
            clearTimeout(timer);
            if (pending === undefined) return;
            const current = pending;
            pending = undefined;
            void api('/generations/' + id + '/reading-progress', {body: {position: current}, keepalive: true})
                .then(() => {if (active) setFailed(false);})
                .catch(() => {
                    if (active && position.current === current) {
                        pending = current;
                        setFailed(true);
                    }
                });
        }
        function update(n: number) {
            position.current = pending = n;
            clearTimeout(timer);
            if (n === 10000) {
                setComplete(true);
                flush();
            } else timer = setTimeout(flush, 450);
        }
        function scroll() {
            const height = max();
            if (!height || !node) return;
            const n = node.scrollTop >= height - 1 ? 10000 : Math.max(0, Math.round(10000 * node.scrollTop / height));
            if (n !== position.current) update(n);
        }
        function hide() {
            if (document.visibilityState === 'hidden') flush();
        }
        save.current = n => {update(n); flush();};
        node.addEventListener('scroll', scroll, {passive: true});
        window.addEventListener('pagehide', flush);
        document.addEventListener('visibilitychange', hide);
        return () => {
            active = false;
            node.removeEventListener('scroll', scroll);
            window.removeEventListener('pagehide', flush);
            document.removeEventListener('visibilitychange', hide);
            flush();
        };
    }, [id, enabled, reading, layout]);

    function jump(n: number) {
        const node = reading.current;
        if (node) node.scrollTop = n ? node.scrollHeight : 0;
        save.current(n);
    }
    return {complete, failed, jump, retry: () => save.current(position.current)};
}
