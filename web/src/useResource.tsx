import {useEffect, useState} from 'react';
import {api, message} from './api';
import {useGlobalJob} from './useGenerationJob';

export function useResource<T>(path: string, refreshKey = '') {
    const {version} = useGlobalJob();
    const [value, setValue] = useState<T>();
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setError('');
        api<T>(path, {signal}).then(result => {
            if (!signal.aborted) setValue(result);
        }).catch(err => {
            if (!signal.aborted) setError(message(err));
        });
        return () => controller.abort();
    }, [path, version, attempt, refreshKey]);
    const status = error ? <p className="muted" role="alert">{error} <button className="text-button"
        onClick={() => setAttempt(n => n + 1)}>重试</button></p> :
        !value && <p className="muted" role="status">正在加载…</p>;
    return {value, status};
}
