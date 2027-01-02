import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
    maxTargetWords, normalizeWord, readingBlanks, readingTokens,
    type ReadingBlank, type ReadingToken
} from '../../shared/cloze.mjs';
import {api, invalidateReviewsAndContexts, message, type MarkKind, type Practice, type Session, type StoryRecord} from './api';
import {ClozeBlank, SpellingFeedback} from './ClozeBlank';
import {ReadingWords, type WordList} from './ReadingWords';
import {WordPreview} from './ListPreview';
import {categories} from './ReaderBar';
import './reading-review.css';

// Boolean modes are also used by existing saved drafts.
const hintModes = [['progressive','渐进提示'],[true,'首字母'],[false,'无提示']] as const;
type Round = {positions:number[]; hint:typeof hintModes[number][0]; answers:Record<number,string>; attempt_id:string};
type Props = {record:StoryRecord; draftKey:string; active:boolean; complete:boolean; onScore:(score:Practice)=>void;
    mode:Session['mode']; onSaved:(origins:NonNullable<StoryRecord['saved_sentences']>)=>void};
const kinds = Object.keys(categories) as MarkKind[];

function restoreRound(key:string, tokens:ReadingToken[][]):Round | undefined {
    try {
        const data = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (data && readingBlanks(tokens,data.positions) && hintModes.some(([mode])=>mode===data.hint) &&
            typeof data.attempt_id === 'string' && data.answers && typeof data.answers === 'object' &&
            !Array.isArray(data.answers) && Object.values(data.answers).every(a => typeof a === 'string')) return data;
    } catch { /* Storage is optional. */ }
}

type ReadingStats = {ms:number; fromStart:boolean; saved:string[]};
function priorStats(key:string,record:StoryRecord, saved:ReadingBlank[]):ReadingStats {
    try {
        const stats = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (Number.isFinite(stats?.ms) && stats.ms >= 0 && typeof stats.fromStart === 'boolean' &&
            Array.isArray(stats.saved) && stats.saved.every((s:unknown)=>typeof s === 'string')) return stats;
    } catch { /* Keep time in memory if storage is unavailable. */ }
    return {ms:0, fromStart:!record.reading_position && !record.reading_progress, saved:saved.map(t => t.word)};
}

function useReadingTime(active:boolean, key:string, stats:ReadingStats) {
    const total = useRef(stats.ms);
    const start = useRef<number | null>(null);
    useEffect(() => {
        if (!active) return;
        function pause() {
            if (start.current !== null) total.current += performance.now() - start.current;
            start.current = null;
            try {sessionStorage.setItem(key,JSON.stringify({...stats,ms:total.current}));} catch { /* Optional. */ }
        }
        function sync() {
            pause();
            if (!document.hidden) start.current = performance.now();
        }
        sync();
        document.addEventListener('visibilitychange',sync);
        return () => {pause(); document.removeEventListener('visibilitychange',sync);};
    },[active,key,stats]);
    return () => Math.floor((total.current + (start.current === null ? 0 : performance.now()-start.current))/1000);
}

function distinct(tokens:ReadingBlank[]) {
    const seen = new Set<string>();
    return tokens.filter(token => {
        const key = normalizeWord(token.word);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export function ReadingReview({record,draftKey,active,complete,onScore,mode,onSaved}:Props) {
    const {story,reading_marks:marks={},comprehension} = record;
    const tokens = useMemo(() => readingTokens(story),[story]);
    const words = useMemo(() => tokens.flat().filter((t):t is ReadingBlank => !!t.position),[tokens]);
    const unique = useMemo(() => distinct(words),[words]);
    const [wordList,setWordList] = useState<WordList>(() => ({selected:new Set()}));
    const pools = useMemo(() => {
        const groups:Record<string,ReadingBlank[]> = {};
        for (const k of kinds) groups[k] = distinct(words.filter(t => marks[normalizeWord(t.text)]?.includes?.(k)));
        groups.target = distinct(words.filter(t => story.vocabulary.some(v => v.word === t.word)));
        return groups;
    },[marks,words,story]);
    const review = distinct([...pools.forget,...pools.vague,...pools.due,...pools.saved]);
    const statsKey = draftKey + ':reading';
    const [stats] = useState(() => priorStats(statsKey,record,pools.saved));
    const added = pools.saved.filter(t => !stats.saved.includes(t.word));
    const dialog = useRef<HTMLDialogElement>(null);
    const passage = useRef<HTMLDivElement>(null);
    const [panel,setPanel] = useState<'report'|'words'|'choose'|'round'>();
    const [round,setRound] = useState(() => restoreRound(draftKey,tokens));
    useLayoutEffect(() => {
        if (panel !== 'round') return;
        const inputs = passage.current?.querySelectorAll('input');
        const first = passage.current?.querySelector<HTMLInputElement>('input:placeholder-shown') ?? inputs?.[0];
        first?.focus();
    },[panel,round?.positions]);
    const [result,setResult] = useState<Practice>();
    const [pending,setPending] = useState(false);
    const [error,setError] = useState('');
    const [limit,setLimit] = useState(8);
    const [hint,setHint] = useState<Round['hint']>(round?.hint ?? 'progressive');
    const defaults = review.length ? ['forget','vague','due','saved'].filter(k => pools[k].length) : ['target'];
    const [filters,setFilters] = useState<string[]>(defaults);
    const candidates = (keys:string[]) => distinct(keys.flatMap(k => pools[k]));
    const [selected,setSelected] = useState(() => candidates(filters).slice(0,limit));
    const elapsed = useReadingTime(active && !panel && !(complete && stats.fromStart),statsKey,stats);
    const seconds = elapsed();
    const speed = complete && stats.fromStart && seconds >= 15
        ? Math.round(words.length*60/seconds) : null;

    function open(view:typeof panel) {
        setError('');
        if (view === 'choose' && !round) choose(defaults,limit);
        setPanel(view);
        if (view && !dialog.current?.open) dialog.current?.showModal();
    }
    function save(value?:Round) {
        setRound(value);
        try {
            if (value) sessionStorage.setItem(draftKey,JSON.stringify(value));
            else sessionStorage.removeItem(draftKey);
        } catch { /* Keep the in-memory round. */ }
    }
    async function collect(values:string[]) {
        setPending(true);
        try {
            const {origins} = await api<{origins:NonNullable<StoryRecord['saved_sentences']>}>(
                '/generations/' + record.id + '/words',{body:{words:values}});
            invalidateReviewsAndContexts();
            onSaved(origins);
        } finally {setPending(false);}
    }
    function choose(keys:string[],count:number) {
        setFilters(keys);
        setLimit(count);
        setSelected(candidates(keys).slice(0,count));
        setError('');
    }
    function toggle(t:ReadingBlank) {
        const rest = selected.filter(s => normalizeWord(s.word) !== normalizeWord(t.word));
        if (rest.length === maxTargetWords) {setError('每轮最多选择 30 个词。');return;}
        setError('');
        setSelected(selected.includes(t) ? rest : [...rest,t]);
    }
    function start(blanks:ReadingBlank[]) {
        const positions = blanks.slice(0,maxTargetWords).map(t => t.position).sort((a,b)=>a-b);
        save({positions,answers:{},hint,attempt_id:crypto.randomUUID()});
        setResult(undefined);
        if (panel === 'round') passage.current?.scrollTo(0,0);
        open('round');
    }
    async function check() {
        if (!round || pending || result) return;
        setPending(true);
        setError('');
        try {
            const score = await api<Practice>('/generations/' + record.id + '/practice',{body:round});
            invalidateReviewsAndContexts();
            setResult(score);
            onScore(score);
            try {sessionStorage.removeItem(draftKey);} catch { /* Storage is optional. */ }
            requestAnimationFrame(() => {
                const node = passage.current;
                const first = node?.querySelector('.missed');
                if (first) first.scrollIntoView({block:'center'});
                else node?.scrollTo(0,0);
            });
        } catch (err) {
            setError(message(err));
        } finally {setPending(false);}
    }
    if (!active) return null;
    const choosing = panel === 'choose';
    const blanks = round ? readingBlanks(tokens,round.positions) ?? [] : [];
    const missed = blanks.filter((_,i) => !result?.answer_items[i].correct);
    const current = round && !result;
    return <>
        <div className="button-row review-links">
            <button className="button subtle" type="button" onClick={() => open('report')}>{complete ? '阅读报告' : '阅读进度'}</button>
            {complete && <button className="button subtle" type="button" onClick={() => open('words')}>读后词汇</button>}
            <button className="button primary" type="button" onClick={() => open(current ? 'round' : 'choose')}>
                {current ? '继续挖空练习' : '自定义挖空'}</button>
            {complete && <span className="small muted">已读完 · {words.length} 词{review.length ? ' · 建议复习 ' + review.length + ' 词' : ''}</span>}
        </div>
        <dialog ref={dialog} className="reading-review" aria-labelledby="review-title"
            onCancel={e => {if (pending) e.preventDefault();}} onClose={() => setPanel(undefined)}>
            <header>
                <h2 id="review-title">{panel === 'report' ? complete ? '阅读报告' : '阅读进度' :
                    panel === 'words' ? '读后词汇' : choosing ? '选择挖空词' : '原文挖空'}</h2>
                <button className="text-button" type="button" disabled={pending} onClick={() => dialog.current?.close()}>关闭</button>
            </header>
            {panel === 'report' && <div className="reading-report">
                <h3>{story.title}</h3>
                <dl>
                    <div><dt>本次阅读</dt><dd>{seconds ? Math.floor(seconds/60) + ' 分 ' + seconds%60 + ' 秒' : '不足 1 秒'}</dd></div>
                    <div><dt>全文词数</dt><dd>{words.length}</dd></div>
                    {speed !== null && <div><dt>估计阅读速度</dt><dd>{speed} 词/分</dd></div>}
                    <div><dt>遇到的遗忘词</dt><dd>{pools.forget.length}</dd></div>
                    <div><dt>本次新收藏</dt><dd>{added.length}</dd></div>
                    {!!story.questions?.length && <div><dt>阅读理解</dt><dd>{comprehension ?
                        comprehension.correct + ' / ' + comprehension.items.length + ' · ' + Math.round(100*comprehension.correct/comprehension.items.length) + '%' : '未作答'}</dd></div>}
                </dl>
                <button type="button" className="report-word-link" onClick={() => open('words')}>
                    <strong>读后词汇 · {unique.length} 词</strong>
                    <span>查看墨墨学习状态、反复出错词，批量收藏或练习</span>
                </button>
                {review.length > 0 && <section>
                    <strong>建议复习 · {review.length} 词</strong>
                    <WordPreview className="review-words" words={review}>
                        {term => <span lang="en" key={term.position}>{term.text}</span>}
                    </WordPreview>
                </section>}
                <div className="button-row">
                    {current ? <button className="button primary" onClick={() => open('round')}>继续挖空练习</button> :
                        !!review.length && <button className="button primary" onClick={() => start(review)}>
                            {review.length > maxTargetWords ? `练前 ${maxTargetWords} 词` : `练习全部 ${review.length} 词`}
                        </button>}
                    {!current && <button className="button subtle" onClick={() => open('choose')}>自己选词</button>}
                </div>
            </div>}
            {panel === 'words' && <ReadingWords mode={mode} tokens={unique} record={record}
                list={wordList} change={setWordList} saving={pending} save={collect} back={() => open('report')}
                practice={picked => {
                    if (current && !window.confirm('开始新一轮会替换未交卷的挖空答案，继续吗？')) return;
                    start(picked);
                }}/>}
            {(choosing || panel === 'round') && <>
                {choosing ? <div className="review-settings">
                    <div className="reader-kinds">{['target',...kinds].map(k =>
                        <button key={k} type="button" data-legend={k} aria-pressed={filters.includes(k)}
                            disabled={!pools[k].length} onClick={() => choose(filters.includes(k) ? filters.filter(v => v!==k) : [...filters,k],limit)}>
                            {k==='target' ? '目标词' : categories[k as MarkKind]} {pools[k].length}</button>)}</div>
                    <div className="review-limits" role="group" aria-label="自动选词上限">
                        <span>上限</span>
                        {[3,5,8,10,15,20,30].map(n=><button key={n} type="button" aria-pressed={limit===n}
                            onClick={()=>choose(filters,n)}>{n}</button>)}
                    </div>
                    <div className="switches review-hints" role="group" aria-label="挖空提示">
                        {hintModes.map(([value,label])=><button key={label} type="button" aria-pressed={hint===value}
                            onClick={()=>setHint(value)}>{label}</button>)}
                    </div>
                    <p className="muted small">点原文可增减考点，每个词只留一处。</p>
                </div> : <div role="status">{result ?
                    '答对 ' + result.correct_count + ' / ' + result.total_count + ' 词 · ' + Math.round(result.ratio*100) + '%'
                    : '按原文词形填空，回车跳到下一空。'}</div>}
                <div className="review-passage" lang="en" ref={passage} key={choosing ? 'choose' : round?.positions.join('-')}>
                    {tokens.map((para,i) => <p key={i}>{para.map((t,j) => {
                        if (!t.position) return t.text;
                        if (choosing) return <button className="pick-token" key={j} type="button" aria-pressed={selected.includes(t)} onClick={() => toggle(t)}>{t.text}</button>;
                        const n = blanks.indexOf(t)+1;
                        if (!round || !n) return t.text;
                        const value = round.answers[n] ?? '';
                        if (result) return result.answer_items[n-1].correct ? <mark key={j}>{t.text} ✓</mark> :
                            <mark className="missed" key={j}><s>{value || '未填'}</s>{' '}
                                <SpellingFeedback surface={t.text} entry={{word:t.text}} answer={value}/></mark>;
                        return <ClozeBlank key={j} number={n} surface={t.text}
                            entry={story.vocabulary.find(entry=>entry.word===t.word) ?? {word:t.word}}
                            withHint={round.hint==='progressive'} disabled={pending} aria-label={'第 '+n+' 空'}
                            placeholder={round.hint===true && t.text.length>1 ? t.text[0]+'…' : String(n)}
                            value={value} onChange={e => save({...round,answers:{...round.answers,[n]:e.target.value},attempt_id:crypto.randomUUID()})}
                            onKeyDown={e => {
                                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                                e.preventDefault();
                                const inputs = passage.current?.querySelectorAll('input');
                                (inputs?.[n] ?? passage.current?.querySelector<HTMLInputElement>('input:placeholder-shown') ??
                                    dialog.current?.querySelector<HTMLButtonElement>('footer .primary'))?.focus();
                            }}/>;
                    })}</p>)}
                </div>
                {error && <p className="error" role="alert">{error}</p>}
                <footer className="button-row">
                    {choosing ? <>
                        <button className="text-button" onClick={() => choose([],limit)}>清空</button>
                        <button className="button primary" disabled={!selected.length} onClick={() => start(selected)}>开始练习（{selected.length}）</button>
                    </> : <>
                        <button className="text-button" disabled={pending} onClick={() => {
                            if (current && !window.confirm('重新选词将清空当前答案，继续吗？')) return;
                            setSelected(blanks); save(); setResult(undefined); open('choose');
                        }}>重新选词</button>
                        {result ? missed.length > 0 && <button className="button primary" onClick={() => start(missed)}>只练错词</button>
                            : <button className="button primary" disabled={pending} onClick={() => void check()}>{pending ? '检查中…' : '检查答案'}</button>}
                    </>}
                </footer>
            </>}
        </dialog>
    </>;
}
