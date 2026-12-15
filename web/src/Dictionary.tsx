import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {api, message} from './api';

type Entry = { word: string; phonetic: string; meaning: string };
type Result = { entry: Entry | null } | { error: string };

function onBackdrop({target, currentTarget, clientX, clientY}: MouseEvent<HTMLDialogElement>) {
    if (target !== currentTarget) return false;
    const bounds = currentTarget.getBoundingClientRect();
    return clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom;
}

export function Dictionary({word, context, close}: { word: string; context?: string; close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const pressedBackdrop = useRef(false);
    const [result, setResult] = useState<Result | null>(null);

    useEffect(() => {
        dialog.current?.showModal();
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        void api<{ entry: Entry | null }>(`/dictionary?word=${encodeURIComponent(word)}`, {signal})
            .then(value => {
                if (!signal.aborted) setResult(value);
            })
            .catch(error => {
                if (!signal.aborted) setResult({error: message(error)});
            });
        return () => controller.abort();
    }, [word]);

    return <dialog ref={dialog} className="dictionary-dialog" aria-labelledby="dictionary-word" onClose={close}
                   onPointerDown={event => {
                       pressedBackdrop.current = onBackdrop(event);
                   }}
                   onClick={event => {
                       if (pressedBackdrop.current && onBackdrop(event)) event.currentTarget.close();
                       pressedBackdrop.current = false;
                   }}>
        <div className="section-head">
            <h2 id="dictionary-word" lang="en">{word}</h2>
            <form method="dialog">
                <button className="button subtle">关闭</button>
            </form>
        </div>
        {context && <p><strong>文中词义</strong> · {context}</p>}
        {!result ? <p role="status">正在查词…</p> : 'error' in result ?
            <p className="error" role="alert">{result.error}</p> : result.entry ? <>
                {result.entry.word !== word.trim().toLowerCase().replaceAll('’', "'") &&
                    <p className="muted small">词典原形 · <strong lang="en">{result.entry.word}</strong></p>}
                {result.entry.phonetic && <p className="muted">/{result.entry.phonetic}/</p>}
                <p className="dictionary-meaning">{result.entry.meaning}</p>
                <p className="muted small">ECDICT 英汉词典</p>
            </> : <p className="muted" role="status">内置词典暂未收录这个词。</p>}
    </dialog>;
}
