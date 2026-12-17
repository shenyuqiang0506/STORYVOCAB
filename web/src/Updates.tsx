import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {BrandMark, Icon} from './Icons';

type ReleaseNote = { id: string; date: string; title: string; notes: string[] };

const seenKey = (id: string) => 'storyvocab:update:' + id;

function isBackdrop({target, currentTarget, clientX, clientY}: MouseEvent<HTMLDialogElement>) {
    if (target !== currentTarget) return false;
    const bounds = currentTarget.getBoundingClientRect();
    return clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom;
}

function UpdateDialog({close}: { close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const pressedBackdrop = useRef(false);
    const [notes, setNotes] = useState<ReleaseNote[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        dialog.current?.showModal();
        let cancelled = false;
        import('./releaseNotes')
            .then(mod => {
                if (cancelled) return;
                setNotes(mod.updates);
                const latest = mod.updates[0];
                if (latest) {
                    try {
                        localStorage.setItem(seenKey(latest.id), '1');
                    } catch {
                        // The log is still readable with browser storage disabled.
                    }
                }
            })
            .catch(() => {
                if (!cancelled) setFailed(true);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    return <dialog ref={dialog} className="update-dialog" aria-labelledby="updates-title" onClose={close}
                   onPointerDown={event => {
                       pressedBackdrop.current = isBackdrop(event);
                   }}
                   onClick={event => {
                       if (pressedBackdrop.current && isBackdrop(event)) event.currentTarget.close();
                       pressedBackdrop.current = false;
                   }}>
        <div className="section-head">
            <h2 id="updates-title" className="button-row"><BrandMark/>版本更新</h2>
            <form method="dialog">
                <button className="update-close" aria-label="关闭版本更新"><Icon name="close"/></button>
            </form>
        </div>
        <div className="update-history">
            {failed ? <p className="empty">无法加载更新记录，请刷新页面后重试。</p>
                : !notes ? <p className="empty" role="status">正在加载更新记录…</p>
                    : notes.map((update, index) => <details key={update.id} open={index === 0}>
                        <summary>
                            <span>
                                <time className="eyebrow" dateTime={update.date}>{update.date}</time>
                                <strong>{update.title}</strong>
                            </span>
                            <Icon name="back" size={16}/>
                        </summary>
                        <ul>{update.notes.map(note => <li key={note}>{note}</li>)}</ul>
                    </details>)}
        </div>
    </dialog>;
}

export function UpdateButton({previewTitle}: { previewTitle?: string }) {
    const [open, setOpen] = useState(false);
    const preview = Boolean(previewTitle);
    return <>
        <button type="button" className={preview ? 'update-preview' : 'text-button'} aria-haspopup="dialog"
                onClick={() => setOpen(true)}>
            {preview ? <><strong>更新</strong><span>{previewTitle}</span><Icon name="arrow" size={16}/></> : '版本更新'}
        </button>
        {open && <UpdateDialog close={() => setOpen(false)}/>}
    </>;
}

export function UpdateNotice() {
    const [latestTitle, setLatestTitle] = useState<string | null>(null);
    useEffect(() => {
        let cancelled = false;

        function showOnce() {
            if (document.hidden) return;
            document.removeEventListener('visibilitychange', showOnce);
            void import('./releaseNotes').then(mod => {
                if (cancelled) return;
                const latest = mod.updates[0];
                if (!latest) return;
                try {
                    const key = seenKey(latest.id);
                    if (localStorage.getItem(key)) return;
                    localStorage.setItem(key, '1');
                    setLatestTitle(latest.title);
                } catch {
                    // Avoid repeated prompts if we cannot remember the first display.
                }
            }).catch(() => {
            });
        }

        function onRestore(event: PageTransitionEvent) {
            if (event.persisted) setLatestTitle(null);
        }

        window.addEventListener('pageshow', onRestore);
        document.addEventListener('visibilitychange', showOnce);
        showOnce();
        return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange', showOnce);
            window.removeEventListener('pageshow', onRestore);
        };
    }, []);

    return latestTitle ? <aside className="update-notice" aria-label="本次更新">
        <UpdateButton previewTitle={latestTitle}/>
        <button type="button" className="update-close" aria-label="关闭更新提示" onClick={() => setLatestTitle(null)}>
            <Icon name="close" size={16}/>
        </button>
    </aside> : null;
}
