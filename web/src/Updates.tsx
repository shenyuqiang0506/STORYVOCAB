import {useEffect, useRef, useState} from 'react';
import {BrandMark, Icon} from './Icons';
import {updates} from './releaseNotes';

const latest = updates[0];
const seenKey = 'storyvocab:update:' + latest.id;

function UpdateDialog({close}: { close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        dialog.current?.showModal();
        try {
            localStorage.setItem(seenKey, '1');
        } catch {
            // The log is still readable with browser storage disabled.
        }
    }, []);

    return <dialog ref={dialog} className="update-dialog" aria-labelledby="updates-title" onClose={close}>
        <div className="section-head">
            <h2 id="updates-title" className="button-row"><BrandMark/>版本更新</h2>
            <form method="dialog">
                <button className="update-close" aria-label="关闭版本更新"><Icon name="close"/></button>
            </form>
        </div>
        <div className="update-history">
            {updates.map(update => <details key={update.id} open={update === latest}>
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

export function UpdateButton({preview = false}: { preview?: boolean }) {
    const [open, setOpen] = useState(false);
    return <>
        <button type="button" className={preview ? 'update-preview' : 'text-button'} aria-haspopup="dialog"
                onClick={() => setOpen(true)}>
            {preview ? <><strong>更新</strong><span>{latest.title}</span><Icon name="arrow" size={16}/></> : '版本更新'}
        </button>
        {open && <UpdateDialog close={() => setOpen(false)}/>}
    </>;
}

export function UpdateNotice() {
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        function showOnce() {
            if (document.hidden) return;
            document.removeEventListener('visibilitychange', showOnce);
            try {
                if (localStorage.getItem(seenKey)) return;
                localStorage.setItem(seenKey, '1');
                setVisible(true);
            } catch {
                // Avoid repeated prompts if we cannot remember the first display.
            }
        }

        function onRestore(event: PageTransitionEvent) {
            if (event.persisted) setVisible(false);
        }

        window.addEventListener('pageshow', onRestore);
        document.addEventListener('visibilitychange', showOnce);
        showOnce();
        return () => {
            document.removeEventListener('visibilitychange', showOnce);
            window.removeEventListener('pageshow', onRestore);
        };
    }, []);

    return visible ? <aside className="update-notice" aria-label="本次更新">
        <UpdateButton preview/>
        <button type="button" className="update-close" aria-label="关闭更新提示" onClick={() => setVisible(false)}>
            <Icon name="close" size={16}/>
        </button>
    </aside> : null;
}
