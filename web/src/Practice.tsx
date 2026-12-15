import {useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {isTargetWord, readingSentences, segmentText, toMarkji, type Sentence} from '../../shared/cloze.mjs';
import {Dictionary} from './Dictionary';
import {api, formatTime, message, type CardTarget, type Job, type Practice as Result, type StoryRecord} from './api';

const jobLabels = {
    pending: '已排队',
    running: '写入中',
    succeeded: '已写入',
    needs_reconcile: '待核对',
    failed: '失败'
};

function jobStatus(job: Job) {
    const part = job.part_count && job.part_count > 1 ? `第 ${job.part}/${job.part_count} 张 · ` : '';
    return `${part}${jobLabels[job.status]}`;
}

function MarkjiPanel({storyId, canWrite}: { storyId: string; canWrite: boolean }) {
    const [decks, setDecks] = useState<CardTarget[] | null>(null);
    const [chapters, setChapters] = useState<CardTarget[] | null>(null);
    const [deck, setDeck] = useState('');
    const [chapter, setChapter] = useState('');
    const [token, setToken] = useState('');
    const [job, setJob] = useState<Job | null>(null);
    const [jobs, setJobs] = useState<Job[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirmed, setConfirmed] = useState(false);
    const jobId = job?.id;
    const watching = job?.status === 'pending' || job?.status === 'running' ||
        (job?.status === 'needs_reconcile' && Boolean(job.next_retry_at));

    useEffect(() => {
        const controller = new AbortController();
        void api<{ items: Job[] }>(`/generations/${storyId}/jobs`, {signal: controller.signal}).then(({items}) => {
            setJobs(items);
            setJob(items[0] ?? null);
        }).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, [storyId]);

    useEffect(() => {
        if (!jobId || !watching) return;
        const controller = new AbortController();
        let timer: number;

        async function refresh() {
            try {
                const value = await api<Job>(`/jobs/${jobId}`, {signal: controller.signal});
                if (controller.signal.aborted) return;
                setJob(previous => previous?.id === value.id ? value : previous);
                setJobs(previous => previous.map(item => item.id === value.id ? value : item));
            } catch (error) {
                if (!controller.signal.aborted) setError(message(error));
            }
            if (!controller.signal.aborted) timer = window.setTimeout(refresh, 2500);
        }

        timer = window.setTimeout(refresh, 2500);
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [jobId, watching]);

    function showJob(value: Job) {
        setJob(value);
        setJobs(previous => [value, ...previous.filter(item => item.id !== value.id)]);
    }

    function showSubmittedJobs(value: Job & { items: Job[] }) {
        setJob(value);
        const ids = new Set(value.items.map(item => item.id));
        setJobs(previous => [...value.items, ...previous.filter(item => !ids.has(item.id))]);
    }

    async function run(action: () => Promise<void>) {
        setError('');
        setBusy(true);
        try {
            await action();
        } catch (error) {
            setError(message(error));
        } finally {
            setBusy(false);
        }
    }

    function showDecks(items: CardTarget[]) {
        setDecks(items);
        setDeck('');
        setChapter('');
        setChapters(null);
    }

    function connect(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || !token.trim()) return;
        void run(async () => {
            const {items} = await api<{ items: CardTarget[] }>('/cards/connect', {body: {token: token.trim()}});
            showDecks(items);
            setToken('');
        });
    }

    function selectDeck(value: string) {
        setDeck(value);
        setChapter('');
        setChapters(null);
        if (value) void run(async () => setChapters((await api<{
            items: CardTarget[]
        }>(`/cards/targets?deck=${encodeURIComponent(value)}`)).items));
    }

    function create(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canWrite || busy || !chapter) return;
        setConfirmed(false);
        void run(async () => showSubmittedJobs(await api<Job & { items: Job[] }>('/cards/create', {
            body: {
                generation_id: storyId,
                deck_id: deck,
                chapter_id: chapter
            }
        })));
    }

    return <details className="surface markji-panel">
        <summary>墨墨记忆卡</summary>
        {canWrite && <p className="muted small inset">连接记忆卡 Token，选择自建牌组和章节后提交写卡。</p>}
        <details className="inset">
            <summary>连接或更换记忆卡 Token</summary>
            <p className="muted small inset">在墨墨记忆卡网页端的「开放 API」获取 Token。<a href="https://www.markji.com/"
                                                                                         target="_blank"
                                                                                         rel="noreferrer">打开墨墨记忆卡
                ↗</a></p>
            <form className="form-stack inset" onSubmit={connect}>
                <label>记忆卡 API Token<input type="password" autoComplete="off" required maxLength={4096}
                                              value={token} onChange={event => setToken(event.target.value)}/></label>
                <button className="button subtle" type="submit" disabled={busy || !token.trim()}>验证并连接</button>
            </form>
        </details>
        <form className="form-stack inset" onSubmit={create}>
            <button type="button" className="button subtle" disabled={busy}
                    onClick={() => void run(async () => showDecks((await api<{
                        items: CardTarget[]
                    }>('/cards/targets')).items))}>读取自建牌组
            </button>
            <div className="field-grid">
                <label>牌组<select value={deck} disabled={busy || !decks?.length}
                                   onChange={event => selectDeck(event.target.value)}>
                    <option value="">选择牌组</option>
                    {decks?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label>章节<select value={chapter} disabled={busy || !chapters?.length}
                                   onChange={event => setChapter(event.target.value)}>
                    <option value="">选择章节</option>
                    {chapters?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            </div>
            {decks?.length === 0 && <p className="muted small">没有可用的自建牌组。</p>}
            {chapters?.length === 0 && <p className="muted small">这个牌组还没有章节。</p>}
            {canWrite ?
                <button className="button primary" type="submit" disabled={busy || !chapter}>提交写卡任务</button>
                : <p className="muted small">当前可浏览牌组和章节，写入尚未启用。</p>}
        </form>
        {job && <div className="form-stack inset">
            {jobs.length > 1 && <label>已提交任务<select value={job.id} onChange={event => {
                setJob(jobs.find(item => item.id === event.target.value) ?? null);
                setConfirmed(false);
            }}>{jobs.map(item => {
                const target = item.deck_id === deck ? chapters?.find(chapter => chapter.id === item.chapter_id)?.name : undefined;
                return <option key={item.id} value={item.id}>
                    {jobStatus(item)} · {target ?? `章节 ${item.chapter_id.slice(-8)}`}
                </option>;
            })}</select></label>}
            <p role="status">{jobStatus(job)}{job.error && ` · ${job.error}`}</p>
            <button className="button subtle" type="button" disabled={busy}
                    onClick={() => void run(async () => showJob(await api<Job>(`/jobs/${job.id}`)))}>刷新任务状态
            </button>
            {canWrite && (job.status === 'needs_reconcile' || job.status === 'failed') && !job.next_retry_at && <>
                <label className="check-row"><input type="checkbox" checked={confirmed}
                                                    onChange={event => setConfirmed(event.target.checked)}/>我已在墨墨检查目标章节，确认没有创建卡片</label>
                <button className="button subtle" type="button" disabled={busy || !confirmed}
                        onClick={() => void run(async () => {
                            showSubmittedJobs(await api<Job & {
                                items: Job[]
                            }>(`/jobs/${job.id}/retry`, {body: {confirmed: true}}));
                            setConfirmed(false);
                        })}>重试原任务
                </button>
            </>}
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
    </details>;
}

const modes = [['reading', '精读'], ['cloze', '做题']] as const;
type Mode = typeof modes[number][0];

function Translation({text, error, load}: { text?: string; error?: string; load: () => void }) {
    const [revealed, setRevealed] = useState(false);

    function toggle() {
        setRevealed(!revealed);
        if (!revealed && !text && !error) load();
    }

    return <>
        <button type="button" className="translation translation-mask" onClick={toggle}
                aria-expanded={revealed} aria-label={revealed ? undefined : '查看翻译'}
                title={revealed ? '隐藏翻译' : '查看翻译'}>
            <span aria-hidden={!revealed} role={text ? undefined : error ? 'alert' : 'status'}>
                {text || error || '正在补齐本段的逐句译文…'}
            </span>
            {!revealed && <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
                               fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path
                    d="M3 3l18 18M9 5.5c5-1.6 10 1 13 6.5a17 17 0 0 1-3 4M6 7C4.4 8.2 3 10 2 12c4 7 10 9 16 5M10 10a3 3 0 0 0 4 4"/>
            </svg>}
        </button>
        {revealed && !text && error &&
            <button className="text-button" type="button" onClick={load}>重试翻译</button>}
    </>;
}

export function Practice({id, canBrowseCards, canWrite}: { id: string; canBrowseCards: boolean; canWrite: boolean }) {
    const [lookup, setLookup] = useState<{ word: string; meaning?: string } | null>(null);
    const [record, setRecord] = useState<StoryRecord | null>(null);
    const [past, setPast] = useState<Result[]>([]);
    const [mode, setMode] = useState<Mode>('reading');
    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [score, setScore] = useState<Result | null>(null);
    const [hints, setHints] = useState(false);
    const [reveal, setReveal] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [exportText, setExportText] = useState('');
    const [copied, setCopied] = useState(false);
    const [translationErrors, setTranslationErrors] = useState<Record<number, string>>({});
    const translating = useRef(new Set<number>());
    const attempt = useRef<string | null>(null);
    const submitting = useRef(false);
    const paragraphs = useMemo(() => {
        if (!record) return [];
        const {story} = record;
        const segment = (text: string) => segmentText(text, story.vocabulary, {includeWords: true});
        return story.paragraphs.map(paragraph => ({
            segments: segment(paragraph.en),
            lines: readingSentences(paragraph).map(({en, zh}) => ({segments: segment(en), zh}))
        }));
    }, [record]);

    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        void api<StoryRecord>(`/generations/${id}`, {signal}).then(setRecord).catch(error => {
            if (!signal.aborted) setError(message(error));
        });
        void api<{
            items: Result[]
        }>(`/generations/${id}/practice`, {signal}).then(({items}) => setPast(items)).catch(() => {
        });
        return () => controller.abort();
    }, [id]);

    async function translate(index: number) {
        if (translating.current.has(index)) return;
        translating.current.add(index);
        setTranslationErrors(previous => ({...previous, [index]: ''}));
        try {
            const {sentences} = await api<{
                sentences: Sentence[]
            }>(`/generations/${id}/paragraphs/${index}/translate`, {body: {}});
            setRecord(previous => previous?.id === id ? {
                ...previous,
                story: {
                    ...previous.story,
                    paragraphs: previous.story.paragraphs.map((paragraph, i) => i === index ? {
                        ...paragraph,
                        sentences
                    } : paragraph)
                }
            } : previous);
        } catch (error) {
            setTranslationErrors(previous => ({...previous, [index]: message(error)}));
        } finally {
            translating.current.delete(index);
        }
    }

    async function check(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (submitting.current || mode !== 'cloze' || reveal) return;
        submitting.current = true;
        attempt.current ??= crypto.randomUUID();
        setBusy(true);
        setError('');
        try {
            const saved = await api<Result>(`/generations/${id}/practice`, {
                body: {
                    attempt_id: attempt.current,
                    answers
                }
            });
            setScore(saved);
            setPast(previous => [saved, ...previous.filter(item => item.attempt_id !== saved.attempt_id)]);
        } catch (error) {
            setError(message(error));
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    }

    function update(group: number, value: string) {
        setAnswers(previous => ({...previous, [group]: value}));
        setScore(null);
        attempt.current = null;
    }

    function reset() {
        setAnswers({});
        setScore(null);
        setReveal(false);
        setMode('cloze');
        attempt.current = null;
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(exportText);
            setCopied(true);
        } catch {
            setError('浏览器未允许复制，可以选中文本手动复制。');
        }
    }

    function download() {
        const url = URL.createObjectURL(new Blob([exportText], {type: 'text/plain;charset=utf-8'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'storyvocab-markji.txt';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    if (!record) return <p className={error ? 'error' : 'empty'}
                           role={error ? 'alert' : 'status'}>{error || '正在加载短文…'}</p>;
    const {story} = record;
    const grades = new Map(score?.answer_items.map(item => [item.group_id, item.correct]));
    const filling = mode === 'cloze' && !reveal;

    function renderWords(segments: ReturnType<typeof segmentText>) {
        return segments.map(({text, group_id: group}, index) => {
            if (group !== undefined && filling) {
                const grade = grades.get(group);
                return <input
                    className={`blank ${grade === true ? 'correct' : grade === false ? 'incorrect' : ''}`}
                    key={index} aria-label={`空格 ${group}`} aria-invalid={grade === false || undefined}
                    placeholder={String(group)}
                    autoComplete="off" spellCheck={false} maxLength={120} value={answers[group] ?? ''}
                    disabled={busy} onChange={event => update(group, event.target.value)}/>;
            }
            if (!isTargetWord(text) || text.length > 60) return <span key={index}>{text}</span>;
            const word = <button key={index} type="button" className="word-lookup"
                                 tabIndex={filling ? -1 : undefined} aria-label={`查询 ${text}`}
                                 onClick={() => setLookup({
                                     word: text,
                                     meaning: group === undefined ? undefined : story.vocabulary[group - 1]?.meaning
                                 })}>{text}</button>;
            return group === undefined ? word : <mark key={index}>{word}</mark>;
        });
    }

    return <>
        <div className="practice-layout">
            <section className="surface reading" aria-label="短文练习">
                <header className="reading-header">
                    <div className="reading-heading">
                        <a className="reading-back" href="/history" aria-label="返回练习历史">‹</a>
                        <div>
                            <h1>{story.title}</h1>
                            <p className="muted small">{story.vocabulary.length} 个目标词 · {paragraphs.length} 段</p>
                        </div>
                    </div>
                    <div className="switches" role="group" aria-label="阅读模式">{modes.map(([key, label]) =>
                        <button type="button" key={key} aria-pressed={mode === key}
                                onClick={() => setMode(key)}>{label}</button>)}</div>
                </header>
                <form onSubmit={check}>
                    <div key={mode} className="reading-text" role="region" aria-label="短文正文" tabIndex={0}>
                        {paragraphs.map(({segments, lines}, index) => <section key={index}
                                                                               className="reading-paragraph">
                            <h2 className="paragraph-number" aria-label={`第 ${index + 1} 段`}>P{index + 1}</h2>
                            {mode === 'reading' ? <>
                                {lines.map((line, sentenceIndex) => <div className="reading-sentence"
                                                                         key={sentenceIndex}>
                                    <p className="english" lang="en">{renderWords(line.segments)}</p>
                                    <Translation text={line.zh} error={translationErrors[index]}
                                                 load={() => void translate(index)}/>
                                </div>)}
                                {translationErrors[index] && story.paragraphs[index].zh &&
                                    <details className="translation-details">
                                        <summary>查看原有段落译文</summary>
                                        <p className="translation">{story.paragraphs[index].zh}</p>
                                    </details>}
                            </> : <p className="english" lang="en">{renderWords(segments)}</p>}
                        </section>)}
                        {mode === 'reading' && story.extra_zh && story.extra_zh.length > 0 &&
                            <details className="translation-details">
                                <summary>其余译文</summary>
                                {story.extra_zh.map((paragraph, index) => <p className="translation"
                                                                             key={index}>{paragraph}</p>)}
                            </details>}
                    </div>
                    <div className="button-row">
                        {filling && <button className="button primary" type="submit"
                                            disabled={busy}>{busy ? '检查中…' : '检查答案'}</button>}
                        <button className="button subtle" type="button" aria-pressed={hints}
                                onClick={() => setHints(!hints)}>{hints ? '隐藏提示' : '显示提示'}</button>
                        {mode === 'cloze' && <button className="button subtle" type="button" disabled={busy}
                                                     onClick={() => setReveal(!reveal)}>{reveal ? '隐藏答案' : '查看答案'}</button>}
                        {mode === 'cloze' && <button className="text-button" type="button" disabled={busy}
                                                     onClick={reset}>重新作答</button>}
                    </div>
                </form>
                {error && <p className="error" role="alert">{error}</p>}
                {lookup && <Dictionary key={lookup.word} word={lookup.word} context={lookup.meaning}
                                       close={() => setLookup(null)}/>}
                {score && <p className="notice" role="status">答对 {score.correct_count} / {score.total_count} 题
                    · {Math.round(score.ratio * 100)}%</p>}
            </section>
            <aside className="practice-tools">
                <section className="surface">
                    <h2>词义提示</h2>
                    {hints ? <ol className="notes">{story.vocabulary.map(({word, meaning}) => <li
                            key={word}>{meaning || '暂无释义'}</li>)}</ol> :
                        <p className="muted">点击「显示提示」查看每组的中文释义。</p>}
                </section>
                <section className="surface">
                    <h2>导出到记忆卡</h2>
                    <button type="button" className="button subtle" onClick={() => {
                        setError('');
                        setCopied(false);
                        try {
                            setExportText(toMarkji(story));
                        } catch (error) {
                            setError(message(error));
                        }
                    }}>生成 Markji 文本
                    </button>
                    {exportText && <div className="form-stack inset">
                        <textarea aria-label="Markji 文本" rows={5} readOnly value={exportText}/>
                        <div className="button-row">
                            <button type="button" className="button subtle"
                                    onClick={() => void copy()}>{copied ? '已复制' : '复制'}</button>
                            <button type="button" className="text-button" onClick={download}>下载文本</button>
                        </div>
                    </div>}
                </section>
                {canBrowseCards && <MarkjiPanel storyId={id} canWrite={canWrite}/>}
                <section className="surface">
                    <h2>练习记录</h2>
                    {past.length ? <ul className="simple-list">{past.map(item => <li
                            key={item.attempt_id}>{formatTime(item.checked_at)}
                            <strong>{item.correct_count} / {item.total_count}</strong></li>)}</ul> :
                        <p className="muted">提交检查后，成绩会保存在这里。</p>}
                </section>
            </aside>
        </div>
    </>;
}
