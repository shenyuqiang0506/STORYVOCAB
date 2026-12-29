import {Suspense, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent} from 'react';
import {ReaderBar, useReader} from './ReaderBar';
import {sectionFor} from './navigation';
import {useReadingProgress} from './useReadingProgress';
import {ReadingReview} from './ReadingReview';
import {ReadingQuiz} from './ReadingQuiz';
import {Icon} from './Icons';
import {useListPreview} from './ListPreview';
import {closeSpelling, isTargetWord, normalizeWord, readingSentences, segmentText, type Sentence} from '../../shared/cloze.mjs';
import {renderEnglish} from './english';
import {
    api,
    formatTime,
    invalidateReviewsAndContexts,
    message,
    type Practice as Result,
    type Session,
    type SentenceAnalysis,
    type StoryRecord
} from './api';
import {ChunkBoundary, lazyWithRetry} from './lazy';
import {navigate, useLocation} from './router';
import {ReadingCredit} from './ReadingCredit';
import {sessionOwner} from './storage';
import {handleJobStory} from './useGenerationJob';

const Dictionary = lazyWithRetry(() => import('./Dictionary').then(mod => ({default: mod.Dictionary})));

function StoryFeedback({id}: {id: string}) {
    const [category, setCategory] = useState('translation');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState(false);
    const [error, setError] = useState('');
    async function send(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            await api('/generations/' + id + '/feedback', {body: {category, note: note.trim()}});
            setNote('');
            setSent(true);
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }
    return <details className="story-feedback">
        <summary>报错与反馈</summary>
        <form className="form-stack" onSubmit={send} onChange={() => setSent(false)}>
            <label>问题类型<select disabled={busy} value={category} onChange={e => setCategory(e.target.value)}>
                <option value="translation">译文有误</option><option value="meaning">词义不准</option>
                <option value="answer">答案有误</option><option value="other">其他</option>
            </select></label>
            <label>问题描述{category !== 'other' && '（可选）'}
                <textarea rows={3} maxLength={500} required={category === 'other'} value={note} disabled={busy}
                          placeholder="可以写下段落、单词或题号，方便我们核对。" onChange={e => setNote(e.target.value)}/>
            </label>
            <small className="muted">管理员将看到短文标题、问题类型和描述。同一篇短文的同类反馈会更新为最新内容。</small>
            <div className="button-row">
                <button className="button subtle" disabled={busy || sent}>{busy ? '提交中…' : '提交反馈'}</button>
                {sent && <span role="status">已收到，谢谢你的反馈。</span>}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
        </form>
    </details>;
}

const modes = [['reading', '精读'], ['cloze', '做题'], ['quiz', '阅读理解']] as const;
type Mode = typeof modes[number][0];
type Answers = Record<number, string>;

function loadAnswers(key: string, count: number) {
    try {
        const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if (!draft?.answers || typeof draft.answers !== 'object' || Array.isArray(draft.answers)) return;
        const answers: Answers = {};
        for (const [group, value] of Object.entries(draft.answers)) {
            if (!/^[1-9]\d*$/.test(group) || Number(group) > count || typeof value !== 'string' || value.length > 120) return;
            answers[Number(group)] = value;
        }
        const attempt = typeof draft.attempt === 'string' && /^[a-z0-9-]{8,80}$/i.test(draft.attempt)
            ? draft.attempt : null;
        if (attempt || Object.values(answers).some(Boolean)) return {answers, attempt};
    } catch {
    }
}

function storeAnswers(key: string, answers: Answers, attempt: string | null = null) {
    try {
        if (attempt || Object.values(answers).some(Boolean)) {
            sessionStorage.setItem(key, JSON.stringify({answers, attempt}));
        } else {
            sessionStorage.removeItem(key);
        }
    } catch {
    }
}

function mergePracticeHistory(current: Result[], incoming: Result[]): Result[] {
    const byId = new Map<string, Result>();
    for (const item of [...current, ...incoming]) {
        if (!byId.has(item.attempt_id)) byId.set(item.attempt_id, item);
    }
    return [...byId.values()]
        .sort((a, b) => new Date(b.checked_at).getTime() - new Date(a.checked_at).getTime())
        .slice(0, 30);
}

function PracticeHistory({past}: {past: Result[]}) {
    const {id, visible, toggle} = useListPreview(past, '条记录');
    return <section className="surface">
        <h2>练习记录</h2>
        <ul className="simple-list" id={id}>{visible.map(item => <li key={item.attempt_id}>
            {formatTime(item.checked_at)}
            <strong>{item.correct_count} / {item.total_count}</strong>
        </li>)}</ul>
        {toggle}
    </section>;
}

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
            {!revealed && <Icon name="hidden"/>}
        </button>
        {revealed && !text && error &&
            <button className="text-button" type="button" onClick={load}>重试翻译</button>}
    </>;
}

function SentenceNotes({note}: {note: SentenceAnalysis}) {
    return <details className="sentence-analysis">
        <summary>长难句解析</summary>
        <dl>
            <dt>句子主干</dt><dd lang="en">{note.core}</dd>
            <dt>结构拆解</dt><dd>{note.structure}</dd>
            <dt>重点搭配</dt><dd>{note.phrases}</dd>
            <dt>翻译思路</dt><dd>{note.tip}</dd>
        </dl>
    </details>;
}

export function Practice({id, session}: { id: string; session: Session }) {
    const {back, search} = useLocation();
    const query = new URLSearchParams(search);
    const sentence = Number(query.get('sentence'));
    const retryWrong = query.get('retry') === 'wrong';
    const [retry, setRetry] = useState(false);
    const section = back && sectionFor(back.split('?')[0]);
    const fromStudy = back?.startsWith('/study/today') || (back?.startsWith('/?') && back.includes('review='));
    const backHref = back && (section || fromStudy || back.startsWith('/history') || back.startsWith('/stories/'))
        ? back : '/history';
    const backLabel = section && !fromStudy ? '返回' + section.title : fromStudy
        ? (backHref.includes('review=') ? '返回错词复练' : '返回今日选词')
        : backHref.startsWith('/stories/')
            ? '返回上一篇短文'
            : '返回练习历史';
    const aiAvailable = session.generation.mode === 'compatible';
    const [lookup, setLookup] = useState<{ word: string; meaning?: string; sentence?:number } | null>(null);
    const [stored, setRecord] = useState<StoryRecord | null>(null);
    const record = useMemo(() => {
        if (!stored?.saved_sentences?.length) return stored;
        const reading_marks = {...stored.reading_marks};
        for (const item of stored.saved_sentences) {
            const key = item.surface ?? item.word;
            const labels = Object.hasOwn(reading_marks,key) ? reading_marks[key] : [];
            if (!labels.includes('saved')) reading_marks[key] = [
                ...labels.filter(k => k !== 'exam'),'saved',...labels.filter(k => k === 'exam')
            ];
        }
        return {...stored,reading_marks};
    },[stored]);
    const [openingBank,setOpeningBank] = useState(false);
    const [bankError,setBankError] = useState('');
    const [past, setPast] = useState<Result[]>([]);
    const [mode, setMode] = useState<Mode>('reading');
    const draftKey = `storyvocab:practice:${sessionOwner(session)}:${id}`;
    const [answers, setAnswers] = useState<Answers>({});
    const [restored, setRestored] = useState(false);
    const [score, setScore] = useState<Result | null>(null);
    const [staleWrong, setStaleWrong] = useState<Set<number>>(() => new Set());
    const [hints, setHints] = useState(false);
    const [hideHighlights, setHideHighlights] = useState(false);
    const [reveal, setReveal] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [translationErrors, setTranslationErrors] = useState<Record<number, string>>({});
    const translating = useRef(new Set<number>());
    const attempt = useRef<string | null>(null);
    const submitting = useRef(false);
    const reading = useRef<HTMLDivElement>(null);
    const reader = useReader(sessionOwner(session), Number.isInteger(sentence) && sentence > 0);
    const journal = mode === 'reading' && record?.source === 'import';
    const exam = journal && reader.options.mode === 'exam';
    const bilingual = journal && reader.options.mode === 'bilingual';
    const focused = journal && reader.focus;
    const progress = useReadingProgress(record, reading, mode === 'reading', journal
        ? [reader.options.mode, reader.options.size, reader.options.line, focused].join('/') : '');
    const paragraphs = useMemo(() => {
        if (!record) return [];
        const {story} = record;
        const notes = new Map(story.analyses?.map(note => [note.id, note]));
        let number = 0;
        const segment = (text: string) => segmentText(text, story.vocabulary, {includeWords: true});
        return story.paragraphs.map(paragraph => ({
            segments: segment(paragraph.en),
            // Reviewed notes use the server's sentence numbers, independent of browser segmentation.
            lines: (paragraph.sentences?.length ? paragraph.sentences : readingSentences(paragraph))
                .map(({en, zh}) => ({segments: segment(en), zh, number:++number, note: notes.get(number)}))
        }));
    }, [record]);

    useEffect(() => {
        document.title = record ? `${record.story.title} · 词境` : '短文练习 · 词境';
    }, [record]);

    useEffect(() => {
        handleJobStory(sessionOwner(session), id);
        setPast([]);
        setScore(null);
        setStaleWrong(new Set());
        const controller = new AbortController();
        const {signal} = controller;
        void api<StoryRecord>(`/generations/${id}`, {signal}).then(record => {
            if (signal.aborted) return;
            const draft = loadAnswers(draftKey, record.story.vocabulary.length);
            if (draft) {
                setAnswers(draft.answers);
                attempt.current = draft.attempt;
                setRestored(true);
            }
            if (retryWrong && record.story.questions?.length && record.comprehension) {
                setRetry(record.comprehension.correct < record.story.questions.length);
                setMode('quiz');
            } else if (draft && !sentence) setMode('cloze');
            setRecord(record);
        }).catch(error => {
            if (!signal.aborted) setError(message(error));
        });
        void api<{
            items: Result[]
        }>(`/generations/${id}/practice`, {signal}).then(({items}) => {
            if (!signal.aborted) setPast(previous => mergePracticeHistory(previous, items));
        }).catch(() => {
        });
        return () => controller.abort();
    }, [id, draftKey, session, retryWrong, sentence]);

    useEffect(() => {
        if (!record || mode !== 'reading' || exam || !Number.isInteger(sentence) || sentence < 1) return;
        const target = reading.current?.querySelectorAll('.reading-sentence')[sentence-1];
        if (!target) return;
        target.classList.add('located-line');
        target.scrollIntoView({block:'center'});
        return () => target.classList.remove('located-line');
    }, [record?.id, mode, exam, sentence, id]);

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
        if (!record || submitting.current || mode !== 'cloze' || reveal) return;
        submitting.current = true;
        attempt.current ??= crypto.randomUUID();
        const attemptId = attempt.current;
        storeAnswers(draftKey, answers, attemptId);
        setRestored(false);
        setBusy(true);
        setError('');
        try {
            const saved = await api<Result>(`/generations/${id}/practice`, {
                body: {
                    attempt_id: attemptId,
                    answers
                }
            });
            // The user may already have reopened this story and started a new draft.
            if (loadAnswers(draftKey, record.story.vocabulary.length)?.attempt === attemptId) {
                storeAnswers(draftKey, {});
            }
            invalidateReviewsAndContexts();
            setScore(saved);
            setStaleWrong(new Set(saved.answer_items.filter(item => !item.correct).map(item => item.group_id)));
            setPast(previous => mergePracticeHistory([saved], previous));
        } catch (error) {
            setError(message(error));
        } finally {
            submitting.current = false;
            setBusy(false);
        }
    }

    function update(group: number, value: string) {
        const next = {...answers, [group]: value};
        storeAnswers(draftKey, next);
        setAnswers(next);
        setRestored(false);
        setScore(null);
        setStaleWrong(previous => {
            if (!previous.has(group)) return previous;
            const updated = new Set(previous);
            updated.delete(group);
            return updated;
        });
        attempt.current = null;
    }

    function advance(event: KeyboardEvent<HTMLInputElement>) {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing || !reading.current) return;
        event.preventDefault();
        if (event.repeat || busy) return;
        const first = new Map<string, HTMLInputElement>();
        for (const field of reading.current.querySelectorAll<HTMLInputElement>('input.blank')) {
            if (!first.has(field.name)) first.set(field.name, field);
        }
        const fields = [...first.values()];
        const at = fields.findIndex(field => field.name === event.currentTarget.name);
        const needsEdit = (field: HTMLInputElement) => !field.value.trim() || staleWrong.has(Number(field.name));
        const next = [...fields.slice(at + 1), ...fields.slice(0, at)].find(needsEdit);
        if (next) {
            next.focus();
            if (next.value) next.select();
        } else if (needsEdit(event.currentTarget)) {
            event.currentTarget.focus();
            if (event.currentTarget.value) event.currentTarget.select();
        } else {
            event.currentTarget.form?.requestSubmit();
        }
    }

    function reset(onlyMistakes = false) {
        const kept: Record<number, string> = {};
        if (onlyMistakes && score) {
            for (const item of score.answer_items) {
                if (item.correct) kept[item.group_id] = item.answer;
            }
        }
        storeAnswers(draftKey, kept);
        setAnswers(kept);
        setRestored(false);
        setScore(null);
        setStaleWrong(new Set());
        setReveal(false);
        setError('');
        setMode('cloze');
        attempt.current = null;
        requestAnimationFrame(() => {
            const first = reading.current?.querySelector<HTMLInputElement>('input.blank:placeholder-shown');
            first?.focus();
            first?.scrollIntoView({block: 'center'});
        });
    }

    async function openBank() {
        setOpeningBank(true);
        setBankError('');
        try {
            const item = await api<{_id:string;revision:number;progress:string}>('/generations/'+id+'/cet',{body:{}});
            navigate('/exams?paper='+item._id+'&v='+item.revision+(item.progress==='drilling'?'&drill=1':''));
        } catch (err) {
            setBankError(message(err));
        } finally {
            setOpeningBank(false);
        }
    }

    if (!record) return <p className={error ? 'error' : 'empty'}
                           role={error ? 'alert' : 'status'}>{error || '正在加载短文…'}</p>;
    const {story} = record;
    const grades = new Map(score?.answer_items.map(item => [item.group_id, item.correct]));
    const quiz = mode === 'quiz' && !!story.questions?.length;
    const filling = mode === 'cloze' && !reveal;
    const hasMeanings = story.vocabulary.some(item => item.meaning?.trim());
    const showHints = hints && hasMeanings;

    function marks(word:string) {
        const labels = record?.reading_marks?.[normalizeWord(word)];
        return Array.isArray(labels) ? labels : [];
    }
    const savedSentence = lookup && record.saved_sentences?.find(item =>
        (item.surface ?? item.word) === normalizeWord(lookup.word) && item.sentence === lookup.sentence);
    function savedWords(origins:NonNullable<StoryRecord['saved_sentences']>) {
        setRecord(prev => {
            if (!prev || prev.id !== id) return prev;
            const sentences = new Map((prev.saved_sentences ?? []).map(item => [item.word + ':' + item.sentence,item]));
            for (const item of origins) sentences.set(item.word + ':' + item.sentence,item);
            return {...prev,saved_sentences:[...sentences.values()]};
        });
    }
    async function bookmark(word:string, favorite:boolean) {
        const origin = savedSentence || record?.saved_sentences?.find(item => item.surface === normalizeWord(word));
        const key = origin?.word ?? normalizeWord(word);
        const saved = await api<{sentence:number}>('/generations/' + id + '/word',
            {body:{word:key,favorite,sentence:lookup?.sentence,target:!!origin?.surface}});
        const labels = marks(key).filter(k=>k!=='saved');
        setRecord(prev => {
            if (!prev || prev.id !== id) return prev;
            const origins = (prev.saved_sentences ?? []).filter(item => item.word !== key || (favorite && item.sentence !== saved.sentence));
            if (favorite) origins.push({word:key,sentence:saved.sentence,...(origin?.surface && {surface:origin.surface})});
            return {...prev,saved_sentences:origins,reading_marks:{...prev.reading_marks,
                [key]:favorite ? [...labels.filter(k=>k!=='exam'),'saved',...labels.filter(k=>k==='exam')] : labels}};
        });
    }

    function onReadingClick(event: MouseEvent<HTMLDivElement>) {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const el = target.closest<HTMLElement>('[data-word]');
        if (!el) return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return;
        const word = el.dataset.word;
        if (!word) return;
        const rawGroup = el.dataset.group;
        const group = rawGroup ? Number(rawGroup) : undefined;
        setLookup({
            word,
            sentence:Number(el.closest<HTMLElement>('[data-sentence]')?.dataset.sentence) || undefined,
            meaning: group === undefined ? undefined : story.vocabulary[group - 1]?.meaning
        });
    }

    function renderWords(segments: ReturnType<typeof segmentText>) {
        return renderEnglish(segments, ({text, group_id: group}) => {
            if (group !== undefined && filling) {
                const grade = grades.get(group);
                const answer = answers[group] ?? '';
                const near = grade === false && closeSpelling(answer, story.vocabulary[group - 1]);
                const blankWidth = answer.length > 6
                    ? `calc(${Math.min(answer.length + 1, 36)}ch + 1.15em)`
                    : undefined;
                return <span className="blank-pair">
                    <input className={`blank ${grade === true ? 'correct' : grade === false ? 'incorrect' : ''}`}
                           style={blankWidth ? {width: blankWidth} : undefined}
                           name={String(group)} aria-label={`空格 ${group}`} aria-invalid={grade === false || undefined}
                           placeholder={String(group)} onKeyDown={advance}
                           autoComplete="off" spellCheck={false} maxLength={120} value={answer}
                           disabled={busy} onChange={event => update(group, event.target.value)}/>
                    {grade === false && <span className="blank-solution">
                        {near && <span lang="zh">接近 · </span>}{text}
                    </span>}
                </span>;
            }
            if (!isTargetWord(text) || text.length > 60) return null;
            if (journal && (hideHighlights || !reader.options.enabled.length)) return null;
            if (journal) {
                const category = marks(text).find(k => reader.options.enabled.includes(k));
                if (category) return <button type="button" className="word-lookup" data-category={category}
                    data-word={text} data-group={group} aria-label={'查询 ' + text}>{text}</button>;
            }
            if (group === undefined) {
                return <span className="word-lookup" data-word={text}>{text}</span>;
            }
            return <mark>
                <button type="button" className="word-lookup"
                        tabIndex={filling ? -1 : undefined}
                        data-word={text} data-group={group}
                        aria-label={`查询 ${text}`}>{text}</button>
            </mark>;
        });
    }

    return <>
        <div className={quiz ? 'practice-layout quiz-layout' : focused ? 'practice-layout reader-focus' : 'practice-layout'}>
            <section className="surface reading" aria-label="短文练习">
                <header className="reading-header">
                    <div className="reading-heading">
                        <a data-route-back className="reading-back" href={backHref} aria-label={backLabel}><Icon name="back" size={25}/></a>
                        <div>
                            <h1>{exam ? story.attribution?.original_title || 'Reading test' : story.title}</h1>
                            <p className="muted small">{story.level && story.level + ' · '}{story.vocabulary.length} 个目标词 · {paragraphs.length} 段</p>
                        </div>
                    </div>
                    <div className="switches" role="group" aria-label="阅读模式">{modes.filter(([key]) => key !== 'quiz' || story.questions?.length).map(([key, label]) =>
                        <button type="button" key={key} aria-pressed={mode === key}
                                onClick={() => setMode(key)}>{label}</button>)}
                        {story.vocabulary.length>=10 && <button type="button" disabled={openingBank || busy}
                            onClick={()=>void openBank()}>{openingBank?'准备中…':'15 选 10'}</button>}
                    </div>
                </header>
                {bankError && <p className="error" role="alert">{bankError}</p>}
                {journal && <ReaderBar reader={reader} record={record} hidden={hideHighlights} toggle={()=>setHideHighlights(v=>!v)}/>}
                {story.attribution && !exam && <div className="reading-credit small">
                    <ReadingCredit source={story.attribution}/>
                    {mode === 'reading' && <p>{story.guide}</p>}
                </div>}
                {quiz ? <ReadingQuiz key={id + String(retry)} retry={retry} onRetry={setRetry} record={record} draftKey={draftKey + ':comprehension'}
                    onScore={comprehension => setRecord(prev => prev?.id === id ? {...prev, comprehension} : prev)}/>
                    : <form onSubmit={check}>
                    {filling && !score && <div className="cloze-help muted small">
                        {restored && <span role="status">已恢复上次作答。</span>}
                        <details>
                            <summary>作答说明</summary>
                            <p>相同编号只填一次。{story.vocabulary.some(item => item.forms?.length) && '原形和文中词形均可。'}
                                按回车跳到下一处空格，填完后再按回车检查。</p>
                        </details>
                    </div>}
                    {filling && score && score.correct_count < score.total_count &&
                        <p className="muted small">错题旁为原文答案。「接近」表示差一个字母，仍计错。</p>}
                    <div key={mode} ref={reading} className="reading-text" role="region" aria-label="短文正文"
                         data-plain={mode === 'reading' && hideHighlights ? 'true' : undefined}
                         style={journal ? {'--reader-size':reader.options.size ? reader.options.size+'px' : undefined,
                             '--reader-line':reader.options.line} as React.CSSProperties : undefined}
                         tabIndex={0} onClick={onReadingClick}>
                        {paragraphs.map(({segments, lines}, index) => {
                            const paragraph = story.paragraphs[index];
                            const hasMissingSentenceZh = lines.some(line => !line.zh);
                            const joinedSentenceZh = hasMissingSentenceZh ? null : lines.map(line => line.zh ?? '').join('');
                            const showOriginalParagraphZh = Boolean(paragraph.zh && (
                                hasMissingSentenceZh ||
                                Boolean(translationErrors[index]) ||
                                (record.source === 'import' && Boolean(paragraph.sentences?.length)) ||
                                paragraph.zh.trim() !== joinedSentenceZh?.trim()
                            ));
                            return <section key={index} className="reading-paragraph">
                                <h2 className="paragraph-number" aria-label={`第 ${index + 1} 段`}>P{index + 1}</h2>
                                {exam ? <p className="english" lang="en">{paragraph.en}</p> : mode === 'reading' ? <>
                                    {lines.map((line, sentenceIndex) => <div className="reading-sentence" data-sentence={line.number}
                                                                             key={sentenceIndex}>
                                        <p className="english" lang="en">{renderWords(line.segments)}</p>
                                        {bilingual && line.zh && <p className="translation">{line.zh}</p>}
                                        {!hideHighlights && line.note && <SentenceNotes note={line.note}/>}
                                        {!(bilingual && line.zh) && (Boolean(line.zh) || aiAvailable) &&
                                            <Translation text={line.zh} error={translationErrors[index]}
                                                         load={() => void translate(index)}/>}
                                    </div>)}
                                    {bilingual && hasMissingSentenceZh && paragraph.zh ? <p className="translation">{paragraph.zh}</p>
                                        : showOriginalParagraphZh &&
                                        <details className="translation-details">
                                            <summary>查看原有段落译文</summary>
                                            <p className="translation">{paragraph.zh}</p>
                                        </details>}
                                </> : <p className="english" lang="en">{renderWords(segments)}</p>}
                            </section>;
                        })}
                        {!exam && mode === 'reading' && story.extra_zh && story.extra_zh.length > 0 &&
                            <details className="translation-details">
                                <summary>其余译文</summary>
                                {story.extra_zh.map((paragraph, index) => <p className="translation"
                                                                             key={index}>{paragraph}</p>)}
                            </details>}
                    </div>
                    <div className="button-row">
                        {filling && <button className="button primary" type="submit"
                                            disabled={busy}>{busy ? '检查中…' : '检查答案'}</button>}
                        {!exam && !focused && hasMeanings && <button className="button subtle" type="button" aria-pressed={hints}
                                onClick={() => setHints(!hints)}>{hints ? '隐藏提示' : '显示提示'}</button>}
                        {mode === 'reading' && !journal && <button className="button subtle" type="button" aria-pressed={hideHighlights}
                                                       onClick={() => setHideHighlights(v => !v)}>
                            {hideHighlights ? '显示高亮' : '隐藏高亮'}
                        </button>}
                        {journal && <>
                            <button className="text-button" type="button" onClick={() => progress.jump(progress.complete ? 0 : 10000)}>
                                {progress.complete ? '已读 · 回到开头' : '标记已读'}
                            </button>
                            {progress.failed && <span role="alert">进度保存失败，<button className="text-button"
                                type="button" onClick={progress.retry}>重试</button></span>}
                        </>}
                        {mode === 'cloze' && <button className="button subtle" type="button" disabled={busy}
                                                     onClick={() => setReveal(!reveal)}>{reveal ? '隐藏答案' : '查看答案'}</button>}
                        {mode === 'cloze' && <button className="text-button" type="button" disabled={busy}
                                                     onClick={() => reset()}>重新作答</button>}
                    </div>
                </form>}
                {error && <p className="error" role="alert">{error}</p>}
                {record.source === 'import' && <ReadingReview key={draftKey} record={record} draftKey={draftKey + ':workout'}
                    active={journal && !exam} complete={progress.complete} mode={session.mode} onSaved={savedWords}
                    onScore={item => setPast(previous => mergePracticeHistory([item],previous))}/>}
                {!focused && !exam && <StoryFeedback id={id}/>}
                {lookup && !exam && <ChunkBoundary key={lookup.word} onDismiss={() => setLookup(null)}>
                    <Suspense fallback={null}>
                        <Dictionary key={lookup.word} word={lookup.word} context={lookup.meaning}
                                    favorite={!!savedSentence || marks(lookup.word).includes('saved')}
                                    savedSentence={!!savedSentence}
                                    bookmark={mode === 'reading' && lookup.sentence ? bookmark : undefined}
                                    close={() => setLookup(null)}/>
                    </Suspense>
                </ChunkBoundary>}
                {!quiz && !exam && !focused && score && <div className="notice score-actions">
                    <strong role="status">答对 {score.correct_count} / {score.total_count} 题
                        · {Math.round(score.ratio * 100)}%</strong>
                    {score.correct_count < score.total_count && <div className="button-row">
                        <button className="button subtle" type="button" disabled={busy}
                                onClick={() => reset(true)}>仅重做错题
                        </button>
                        <a className="button primary" href={`/study/today?review=${id}.${score.attempt_id}`}>
                            {aiAvailable ? '用错词生成新短文' : '用错词练新短文'}
                        </a>
                    </div>}
                </div>}
            </section>
            {!quiz && !exam && !focused && (showHints || past.length > 0) && <aside className="practice-tools">
                {showHints && <section className="surface">
                    <h2>词义提示</h2>
                    <ol className="notes">{story.vocabulary.map(({word, meaning}) =>
                        <li key={word}>{meaning || '暂无释义'}</li>)}</ol>
                </section>}
                {past.length > 0 && <PracticeHistory past={past}/>}
            </aside>}
        </div>
    </>;
}
