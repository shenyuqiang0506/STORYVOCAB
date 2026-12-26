import {useEffect, useRef, useState} from 'react';
import {api, ApiError, message} from './api';
import type {PaperSolution} from '../../shared/exam-paper.mjs';
import type {Draft, Score} from './ExamSheet';

export type Attempt = Draft & {
    id:string; run:number; version:number; server_time:string; started_at:string; deadline:string|null;
    solutions?:Record<number,PaperSolution>; score?:Score; reason?:'manual'|'timeout'; submitted_at?:string;
};

function remaining(attempt:Attempt) {
    return attempt.deadline ? Date.parse(attempt.deadline) - Date.parse(attempt.server_time) : Infinity;
}

type Pending = {version:number; draft:Draft; sent?:Draft};
function same(a:Draft,b?:Draft) {
    return b && a.section===b.section && JSON.stringify(a.responses)===JSON.stringify(b.responses);
}

// A reload may interrupt the response to an earlier save, after MongoDB already accepted it.
// Replay newer typing only when we can identify that exact intermediate draft.
function pending(key:string,attempt:Attempt): Pending | null {
    try {
        const data:Pending|null = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (!data || attempt.score || remaining(attempt)<=0 || same(attempt,data.draft)) return null;
        if (data.version===attempt.version) return data;
        if (data.version+1===attempt.version && same(attempt,data.sent)) return {version:attempt.version,draft:data.draft};
    } catch { /* The server copy remains available when storage is disabled. */ }
    return null;
}

export function usePaperAttempt(owner:string,path:string, revision:number, initial:Attempt, finish:(value:Attempt)=>void) {
    const server = useRef(initial);
    const key = 'storyvocab:practice:'+owner+':paper:'+initial.id;
    const [recovered] = useState(()=>pending(key,initial));
    const [draft,setDraft] = useState<Draft>(recovered?.draft ?? {section:initial.section,responses:initial.responses});
    const edits = useRef(draft);
    const inFlight = useRef(recovered?.sent);
    const dirty = useRef(!!recovered);
    const busy = useRef(false);
    const queue = useRef<'submit'|'check'|null>(null);
    const timer = useRef<number | undefined>(undefined);
    const cutoff = useRef(Date.now()+remaining(initial));
    const [seconds,setSeconds] = useState(Math.ceil(remaining(initial)/1000));
    const [status,setStatus] = useState(initial.version ? '已恢复草稿' : '自动保存');
    const [error,setError] = useState('');
    const [submitting,setSubmitting] = useState(false);
    const [conflict,setConflict] = useState(false);
    const stopped = useRef(false);

    function remember() {
        try {
            if (dirty.current) sessionStorage.setItem(key, JSON.stringify({version:server.current.version,draft:edits.current,sent:inFlight.current}));
            else sessionStorage.removeItem(key);
        } catch { /* Cloud saves do not depend on browser storage. */ }
    }

    // Serialize writes so a slow autosave cannot arrive after a newer edit or a submission.
    async function flush(request?:'submit'|'check') {
        if (stopped.current || server.current.score) return;
        if (request && queue.current!=='submit') queue.current = request;
        if (busy.current) return;
        window.clearTimeout(timer.current);
        timer.current = undefined;
        busy.current = true;
        setError('');
        try {
            while (queue.current || dirty.current) {
                const action = queue.current ?? 'save';
                queue.current = null;
                const sent = edits.current;
                const version = server.current.version;
                if (action==='submit') setSubmitting(true);
                const body = {action,revision,version,...(action!=='check' && sent)};
                const previous = inFlight.current;
                if (action==='save') {
                    // On pagehide a cancelled response may trigger a second save at the same version.
                    inFlight.current ??= sent;
                    remember();
                }
                // Browsers cap outstanding keepalive bodies at 64 KiB.
                const keepalive = new Blob([JSON.stringify(body)]).size < 60*1024;
                let result:Attempt;
                try {
                    result = await api<Attempt>(path+'/'+initial.id,{body,keepalive,signal:AbortSignal.timeout(12000)});
                } catch (err) {
                    if (action!=='save' || !(err instanceof ApiError) || err.code!=='draft_changed') throw err;
                    result = await api<Attempt>(path+'/'+initial.id,{body:{action:'check',revision},signal:AbortSignal.timeout(12000)});
                    if (!result.score && !(result.version===version+1 && (same(result,previous) || same(result,sent)))) throw err;
                }
                if (result.score) {
                    stopped.current = true;
                    dirty.current = false;
                    remember();
                    finish(result);
                    return;
                }
                if (action==='check' && result.version!==version) {
                    if (!dirty.current) {
                        edits.current = {section:result.section,responses:result.responses};
                        setDraft(edits.current);
                        setStatus('已恢复草稿');
                    } else if (result.version!==version+1 || !same(result,previous)) {
                        throw new ApiError('另一页面已更新作答，请刷新后继续。','draft_changed',409);
                    }
                }
                server.current = result;
                cutoff.current = Date.now()+remaining(result);
                setSeconds(Math.max(0,Math.ceil(remaining(result)/1000)));
                inFlight.current = undefined;
                if (dirty.current && same(result,edits.current)) {
                    dirty.current = false;
                    setStatus('草稿已保存');
                }
                remember();
            }
        } catch (err) {
            queue.current = null;
            if (err instanceof ApiError && [404,409].includes(err.status ?? 0)) {
                stopped.current = true;
                setConflict(true);
                setError(message(err));
            } else {
                setError('未能确认保存或交卷结果，请检查网络后重试。');
            }
        } finally {
            busy.current = false;
            setSubmitting(false);
        }
    }

    function change(next:Draft, immediate=true) {
        if (stopped.current || submitting || Date.now()>=cutoff.current) return;
        edits.current = next;
        setDraft(next);
        dirty.current = true;
        remember();
        setStatus('保存中…');
        if (immediate || seconds<=2) void flush();
        else if (timer.current===undefined) timer.current = window.setTimeout(()=>void flush(),400);
    }

    useEffect(()=>{
        if (!dirty.current) remember();
        if (initial.score) return;
        let checkedCutoff = 0;
        function tick() {
            const left = Math.max(0,Math.ceil((cutoff.current-Date.now())/1000));
            setSeconds(left);
            if (!left && checkedCutoff!==cutoff.current) {
                checkedCutoff = cutoff.current;
                void flush('check');
            }
        }
        function save() { if (dirty.current) void flush(); }
        function sync() { if (document.hidden) save(); else void flush('check'); }
        if (dirty.current) void flush();
        const clock = initial.deadline ? window.setInterval(tick,250) : undefined;
        document.addEventListener('visibilitychange',sync);
        window.addEventListener('online',sync);
        window.addEventListener('pagehide',save);
        return ()=>{
            window.clearInterval(clock);
            window.clearTimeout(timer.current);
            document.removeEventListener('visibilitychange',sync);
            window.removeEventListener('online',sync);
            window.removeEventListener('pagehide',save);
            save();
        };
    },[]);

    return {draft, change, seconds, status, error, conflict, submitting,
        retry:()=>void flush('check'),
        submit:()=>{ setSubmitting(true); void flush('submit'); }};
}
