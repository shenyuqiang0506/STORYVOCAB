import {Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent} from 'react';
import {goalList, lists, randomWords, recommendWords, type ListId} from '../../shared/study-plan.mjs';
import {ExamTags, ListPicker, ListStatus, useExamWords} from './ExamWords';
import {currentGoal} from './StudyGoal';
import {Icon} from './Icons';
import {ChunkBoundary, lazyWithRetry} from './lazy';
import {navigate, useLocation} from './router';
import {useTodaySnapshot} from './useTodaySnapshot';
import {MaimemoProgress} from './MaimemoProgress';
import {useResource} from './useResource';
import {UpdateNotice} from './Updates';
import {
    inferVocabularyForms,
    isTargetWord,
    maxTargetWords,
    missingWords,
    normalizeWord,
    wordCoverage,
    type Vocabulary
} from '../../shared/cloze.mjs';
import {onJobPage, storyListChanged, useGenerationJob} from './useGenerationJob';
import {sessionOwner} from './storage';
import {
    api,
    beijingDay,
    feedback,
    formatTime,
    invalidateReviewsAndContexts,
    masteryLabels,
    masteryLevels,
    message,
    type MasteryItem,
    type MasteryLevel,
    type Reviews,
    type Session,
    type StudyItem,
    type Statistics,
    type StoryRecord
} from './api';

const Dictionary = lazyWithRetry(() => import('./Dictionary').then(mod => ({default: mod.Dictionary})));
const FlashPractice = lazyWithRetry(() => import('./FlashPractice').then(mod => ({default: mod.FlashPractice})));

const filters = [
    ['focus', '需要复习'], ['FORGET', '忘记'], ['VAGUE', '模糊'], ['all', '全部'],
] as const;

const splitParagraphs = (value: string) => value.trim() ? value.trim().split(/\r?\n\s*\r?\n/) : [];
const reviewOrder = new Map([['FORGET', 0], ['VAGUE', 1]]);
const selectable = (word: string) => word.length <= 60 && isTargetWord(word);

type DifficultWord = {spelling: string; study_date: string; first_response: 'FORGET' | 'VAGUE'};

function RecentDifficult({selected, busy, toggle, add}: {
    selected: Set<string>; busy: boolean; toggle: (word: string) => void; add: (words: string[]) => void
}) {
    const {value, status} = useResource<{items: DifficultWord[]}>('/study/recent-difficult');
    const [limit, setLimit] = useState(12);
    if (status) return status;
    if (!value?.items.length) return null;
    const batch = value.items.filter(item => !selected.has(item.spelling)).slice(0, Math.min(10, maxTargetWords - selected.size));
    return <section className="exam-pick">
        <div className="section-head"><strong>此前 7 天的难词</strong>
            {!!batch.length && <button type="button" className="text-button" disabled={busy}
                onClick={() => add(batch.map(item => item.spelling))}>选入前 {batch.length} 词</button>}
        </div>
        <p className="muted small">以下为历史首次反馈，已排除近 7 天练过的词。</p>
        <div className="memo-choices">{value.items.slice(0, limit).map(({spelling, study_date, first_response}) =>
            <button type="button" key={spelling} aria-pressed={selected.has(spelling)} onClick={() => toggle(spelling)}
                disabled={busy || (!selected.has(spelling) && selected.size >= maxTargetWords)}>
                <strong lang="en">{spelling}</strong>
                <small><time dateTime={study_date}>{study_date.slice(5)}</time> · {feedback[first_response]}</small>
            </button>)}</div>
        {limit < value.items.length && <button className="text-button" type="button" onClick={() => setLimit(limit + 24)}>
            查看更多（共 {value.items.length} 词）</button>}
    </section>;
}

function importMatches(en: string, items: StudyItem[], recent: Set<string>) {
    if (!en.trim() || !items.length) return [];
    const unique = new Map<string, string>();
    for (const {spelling, first_response} of items) {
        if (!reviewOrder.has(first_response ?? '') || !selectable(spelling)) continue;
        const key = normalizeWord(spelling);
        if (!recent.has(key) && !unique.has(key)) unique.set(key, spelling);
    }
    const vocabulary = inferVocabularyForms([{en}], Array.from(unique.values(), word => ({word})));
    const {found} = wordCoverage([{en}], vocabulary);
    return vocabulary.filter((_, index) => found[index].size).map(item => item.word);
}

type StudyDraft = {
    words?: Vocabulary[];
    title?: string;
    en?: string;
    zh?: string;
    level?: string;
    style?: string;
    listId?: ListId | '';
    exam?: string;
    deepThinking?: boolean;
    form?: 'ai' | 'import';
};

function loadDraft(key: string): StudyDraft {
    try {
        const raw = sessionStorage.getItem(key);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as StudyDraft;
        const validWords = Array.isArray(parsed.words)
            ? parsed.words.filter(item => typeof item?.word === 'string' && selectable(item.word))
                .slice(0, maxTargetWords)
            : undefined;
        return {...parsed, words: validWords};
    } catch {
        return {};
    }
}

type Review = { key: string; words: string[] };

function ReviewQueue({queue, failed, onRetry, selected, busy, add, toggle, onOpenFlash}: {
    queue: Reviews | null;
    failed: boolean;
    onRetry: () => void;
    selected: Set<string>;
    busy: boolean;
    add: (words: string[]) => void;
    toggle: (word: string) => void;
    onOpenFlash: () => void;
}) {
    const [expanded, setExpanded] = useState(false);
    const masteryByKey = useMemo(() => new Map((queue?.mastery ?? []).map(item => [item.key, item])), [queue]);
    if (failed) return <p className="muted small">暂时无法读取待复练词。
        <button type="button" className="text-button" onClick={onRetry}>重试</button></p>;
    if (!queue?.due.length) return null;
    const {due, flash_available} = queue;
    const batch = due.filter(word => !selected.has(normalizeWord(word))).slice(0, maxTargetWords - selected.size);
    return <section className="surface review-queue" aria-label="间隔复习">
        <div className="section-head">
            <div>
                <h2>今日待复练 · {due.length} 词</h2>
                <p className="muted small">答错后次日复练。连续答对，复练间隔延长到 3 天、7 天。</p>
            </div>
            <div className="button-row">
                {flash_available > 0 && <button className="button primary" type="button" disabled={busy}
                                                onClick={onOpenFlash}>
                    错词闪练
                </button>}
                <button className="button subtle" type="button" disabled={busy || !batch.length}
                        onClick={() => add(batch)}>{batch.length ? `选入 ${batch.length} 个错词`
                    : selected.size >= maxTargetWords ? '已选满' : '已全部选入'}</button>
            </div>
        </div>
        <div className="word-tray">
            {(expanded ? due : due.slice(0, 10)).map(word => {
                const key = normalizeWord(word);
                const chipSelected = selected.has(key);
                const chipAtLimit = !chipSelected && selected.size >= maxTargetWords;
                const tier = masteryByKey.get(key)?.level;
                return <button type="button" key={word}
                               className="word-chip"
                               aria-pressed={chipSelected}
                               disabled={busy || chipAtLimit}
                               title={chipAtLimit ? `最多选择 ${maxTargetWords} 个目标词` : (tier ? masteryLabels[tier] : undefined)}
                               onClick={() => toggle(word)}>
                    {tier && !chipSelected && <i className="mastery-dot" data-level={tier} aria-hidden="true"/>}
                    {chipSelected && <Icon name="check" size={15}/>}{word}
                </button>;
            })}
            {due.length > 10 && <button className="text-button" type="button" aria-expanded={expanded}
                                        onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '查看全部'}</button>}
        </div>
        {due.length === 1 && selected.size === 1 && selected.has(normalizeWord(due[0])) &&
            <p className="muted small" role="status">已选入今日待复练词，再选至少 1 个词即可开始练习。</p>}
    </section>;
}

function MasteryOverview({reviews, selected, busy, flashOpen, toggle, onLookup, onOpenFlash}: {
    reviews: Reviews | null;
    selected: Set<string>;
    busy: boolean;
    flashOpen: boolean;
    toggle: (word: string) => void;
    onLookup: (word: string) => void;
    onOpenFlash: () => void;
}) {
    const [activeTier, setActiveTier] = useState<MasteryLevel | null>(null);
    const filtered = useMemo(
        () => activeTier && reviews ? reviews.mastery.filter(item => item.level === activeTier) : [],
        [reviews, activeTier]
    );
    if (!reviews || reviews.mastery_counts.total === 0) return null;
    const {mastery_counts, flash_available, due, next_date} = reviews;
    const showFlashTrigger = due.length === 0 && !flashOpen && flash_available > 0;

    return <section className="surface mastery-panel" aria-label="个人词库与掌握度">
        <div className="section-head mastery-head">
            <div>
                <h2 className="mastery-title">个人词库掌握度 · 共 {mastery_counts.total} 词</h2>
                <p className="muted small">
                    {due.length === 0 && next_date
                        ? `今日暂无到期错词 · 下次复练 ${next_date} · 点按档位查看词表与一词多境`
                        : '点按下方档位筛选已练词，点击单词可查看历史原句与多语境词义'}
                </p>
            </div>
            {showFlashTrigger && <button type="button" className="button subtle small-button" disabled={busy}
                                         onClick={onOpenFlash}>
                错词闪练（{Math.min(8, flash_available)} 词热身）
            </button>}
        </div>
        <div className="mastery-tiers" role="group" aria-label="按掌握度筛选词库">
            {masteryLevels.map(level => {
                const count = mastery_counts[level];
                const open = activeTier === level;
                return <button key={level} type="button"
                               className="mastery-tier-btn"
                               data-level={level}
                               aria-pressed={open}
                               onClick={() => setActiveTier(open ? null : level)}>
                    <span className="mastery-tier-label">
                        <i className="mastery-dot" data-level={level} aria-hidden="true"/>
                        <span>{masteryLabels[level]}</span>
                    </span>
                    <strong className="mastery-tier-count">{count}<small>词</small></strong>
                </button>;
            })}
        </div>
        {activeTier && <div className="mastery-drawer">
            {filtered.length > 0 ? <div className="word-tray">
                {filtered.map(item => {
                    const isPicked = selected.has(item.key);
                    const atLimit = !isPicked && selected.size >= maxTargetWords;
                    return <span key={item.key} className="word-chip mastery-word-chip" data-level={item.level}>
                        <button type="button" className="word-lookup" lang="en" onClick={() => onLookup(item.word)}
                                aria-label={`查询 ${item.word} 的一词多境`}>
                            {item.word}
                        </button>
                        <small className="mastery-chip-acc">{Math.round(item.accuracy * 100)}%</small>
                        <button type="button" className="word-remove mastery-chip-action"
                                disabled={busy || atLimit}
                                title={isPicked ? `从已选中移除 ${item.word}` : atLimit ? '已选满 30 词' : '加入今日选词'}
                                aria-label={isPicked ? `移除 ${item.word}` : `选入 ${item.word}`}
                                onClick={() => toggle(item.word)}>
                            <Icon name={isPicked ? 'check' : 'plus'} size={16}/>
                        </button>
                    </span>;
                })}
            </div> : <p className="muted small">该档位当前暂无单词。</p>}
        </div>}
    </section>;
}

export function Study({session}: { session: Session }) {
    const {search} = useLocation();
    const key = new URLSearchParams(search).get('review') ?? '';
    const [review, setReview] = useState<Review | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        setError('');
        if (!key) {
            setReview(null);
            return;
        }
        setReview(prev => prev?.key === key ? prev : null);
        const match = /^([a-f0-9]{24})\.([a-z0-9-]{8,80})$/i.exec(key);
        if (!match) {
            setError('错题链接无效。');
            return;
        }
        const controller = new AbortController();
        void api<{ words: string[] }>(`/generations/${match[1]}/practice/${match[2]}/mistakes`,
            {signal: controller.signal}).then(({words}) => {
            if (words.length) setReview({key, words});
            else setError('这次练习已全部答对。');
        }).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, [key]);

    if (error) return <p className="notice" role="alert">{error} <a href="/study/today">返回今日选词</a></p>;
    const activeReview = key && review?.key === key ? review : null;
    if (key && !activeReview) return <p className="empty" role="status">正在读取本轮错词…</p>;
    return <StudyForm key={activeReview ? `review:${activeReview.key}` : 'today'} session={session} review={activeReview}/>;
}

function StudyForm({session, review}: { session: Session; review: Review | null }) {
    const connected = session.mode !== 'email' && session.mode !== null;
    const {generation} = session;
    const index = useExamWords();
    const goal = currentGoal(session);
    const preferred = goalList(goal?.exam);
    const params = new URLSearchParams(useLocation().search);
    const action = params.get('start');
    const requestedList = lists.find(list => list.id === params.get('list'));
    const sample = generation.mode === 'fixture' ? generation.sample_words : null;
    const deepThinkingModel = generation.mode === 'compatible' ? generation.deep_thinking_model : null;
    const preferAI = review ? generation.mode === 'compatible'
        : connected && (generation.mode === 'compatible' || (sample && session.mode === 'fixture'));
    const defaultForm = preferAI ? 'ai' : 'import';
    const [day] = useState(beijingDay);
    const owner = sessionOwner(session);
    const draftKey = `storyvocab:study:${owner}:${day}` +
        (review ? `:review:${review.key}` : '');
    const [initialDraft] = useState(() => loadDraft(draftKey));
    const exam = goal?.exam;
    const [listId, setListId] = useState<ListId | ''>(() => {
        if (requestedList) return requestedList.id;
        const saved = initialDraft.listId;
        if (initialDraft.exam === exam && saved !== undefined &&
            ((connected && saved === '') || lists.some(item => item.id === saved))) return saved;
        return preferred?.id ?? (connected ? '' : 'cet4');
    });
    const list = lists.find(item => item.id === listId);

    const [filter, setFilter] = useState('focus');
    const [search, setSearch] = useState('');
    const [words, setWords] = useState<Vocabulary[]>(() =>
        initialDraft.words ?? review?.words.map(word => ({word})) ?? []);
    const [skipRecent, setSkipRecent] = useState(false);
    const [selectionNote, setSelectionNote] = useState('');
    const prepare = useRef<HTMLElement>(null);
    const importText = useRef<HTMLTextAreaElement>(null);
    const [lookup, setLookup] = useState<{ word: string; meaning?: string } | null>(null);
    const [reviews, setReviews] = useState<Reviews | null>(null);
    const [reviewsFailed, setReviewsFailed] = useState(false);
    const [reviewsReload, setReviewsReload] = useState(0);
    const [flashOpen, setFlashOpen] = useState(false);
    const [manual, setManual] = useState('');
    const [title, setTitle] = useState(() => initialDraft.title ?? '');
    const [en, setEn] = useState(() => initialDraft.en ?? '');
    const [zh, setZh] = useState(() => initialDraft.zh ?? '');
    const [level, setLevel] = useState(() => initialDraft.level ?? '中级');
    const [style, setStyle] = useState(() => initialDraft.style ?? preferred?.style ?? '生活故事');
    const reading = lists.find(item => item.style === style);
    const [deepThinking, setDeepThinking] = useState(() => !!deepThinkingModel && initialDraft.deepThinking === true);
    const [form, setForm] = useState<'ai' | 'import'>(() =>
        generation.mode === 'unavailable' ? 'import' : (initialDraft.form ?? defaultForm));
    const [importing, setImporting] = useState(false);
    const [error, setError] = useState('');
    const [stats, setStats] = useState<Statistics | null>(null);
    const [statsError, setStatsError] = useState('');
    const job = useGenerationJob(owner, `storyvocab:job:${owner}:${review?.key ?? ''}`, draftKey, setError);
    const busy = importing || job.busy;
    const {snapshot, loading, syncing, studyError, refresh, refreshVersion} = useTodaySnapshot(connected, job.version);
    const active = useRef(false);
    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);
    const retryKey = draftKey + ':generation';
    const retry = useRef<{ id: string; payload: string } | null>(null);

    useEffect(() => {
        if (review) prepare.current?.scrollIntoView({block: 'start'});
    }, [review]);

    useEffect(() => {
        if (review || !action) return;
        if (action === 'flash') setFlashOpen(true);
        if (action === 'import') {
            if (form !== 'import') {
                setForm('import');
                return;
            }
            importText.current?.scrollIntoView({block: 'center'});
        }
        if (action === 'exam') {
            const target = requestedList ?? preferred ?? lists[2];
            setListId(target.id);
            setStyle(target.style);
            setForm(generation.mode === 'compatible' ? 'ai' : 'import');
            document.getElementById('exam-pick')?.scrollIntoView({block: 'start'});
        }
        // Consume a shortcut once so returning to this draft keeps the learner's edits.
        navigate('/study/today', {replace: true, scroll: false});
    }, [review, action, generation.mode, form, preferred, requestedList]);

    const serializedDraft = useMemo(() => JSON.stringify({words, title, en, zh, level, style, form, deepThinking, listId, exam}),
        [words, title, en, zh, level, style, form, deepThinking, listId, exam]);
    useEffect(() => {
        try {
            sessionStorage.setItem(draftKey, serializedDraft);
        } catch {
        }
    }, [draftKey, serializedDraft]);

    useEffect(() => {
        const controller = new AbortController();
        setReviewsFailed(false);
        void api<Reviews>('/reviews', {signal: controller.signal})
            .then(data => {
                if (!controller.signal.aborted) setReviews(data);
            })
            .catch(() => {
                if (!controller.signal.aborted) setReviewsFailed(true);
            });
        return () => controller.abort();
    }, [reviewsReload, job.version]);

    const items = useMemo(() => (snapshot?.items ?? []).slice().sort((a, b) =>
        (reviewOrder.get(a.first_response ?? '') ?? 2) - (reviewOrder.get(b.first_response ?? '') ?? 2) ||
        a.order - b.order), [snapshot]);
    const query = useMemo(() => normalizeWord(search), [search]);
    const visible = useMemo(() => items.filter(item => {
        const matchesFeedback = filter === 'all' || item.first_response === filter ||
            (filter === 'focus' && (item.first_response === 'FORGET' || item.first_response === 'VAGUE'));
        const key = normalizeWord(item.spelling);
        return matchesFeedback && key.includes(query) && (!listId || !index || index.byWord.get(key)?.includes(listId));
    }), [items, filter, query, index, listId]);
    const selected = useMemo(() => new Set(words.map(({word}) => normalizeWord(word))), [words]);
    const recent = useMemo(() => new Set(snapshot?.recent_words), [snapshot]);
    const masteryByKey = useMemo(() => new Map<string, MasteryItem>(
        (reviews?.mastery ?? []).map(item => [item.key, item])
    ), [reviews]);
    const recommended = useMemo(() => index && listId
        ? recommendWords(index, listId, items, reviews?.mastery ?? [], recent, selected, skipRecent)
            .slice(0, maxTargetWords - selected.size) : [],
    [index, listId, items, reviews, recent, selected, skipRecent]);
    const deferredEn = useDeferredValue(en);
    const matches = useMemo(
        () => form === 'import' ? importMatches(deferredEn, items, skipRecent ? recent : new Set()) : [],
        [form, deferredEn, items, skipRecent, recent]
    );
    const suggestions = useMemo(() => matches.filter(word => !selected.has(normalizeWord(word))), [matches, selected]);
    const additions = suggestions.slice(0, maxTargetWords - words.length);
    const candidates = useMemo(() => visible.filter(item => reviewOrder.has(item.first_response ?? '') &&
        selectable(item.spelling) && !(skipRecent && recent.has(normalizeWord(item.spelling)))), [visible, skipRecent, recent]);
    const onlySampleWords = sample !== null && [...selected].every(word => sample.includes(word));
    const canGenerate = generation.mode === 'compatible' || (onlySampleWords && selected.size === sample.length);
    const deferredEnglishParagraphs = useMemo(() => form === 'import' ? splitParagraphs(deferredEn) : [], [form, deferredEn]);
    const englishParagraphs = useMemo(() => form === 'import' ? splitParagraphs(en) : [], [form, en]);
    const chineseParagraphs = useMemo(() => form === 'import' ? splitParagraphs(zh) : [], [form, zh]);
    const importParagraphObjects = useMemo(() => deferredEnglishParagraphs.map(value => ({en: value})), [deferredEnglishParagraphs]);
    const importVocabulary = useMemo(() => form === 'import'
        ? inferVocabularyForms(importParagraphObjects, words) : words, [form, importParagraphObjects, words]);
    const inferredForms = useMemo(() => importVocabulary.flatMap((entry, index) => {
        const declared = new Set((words[index]?.forms ?? []).map(normalizeWord));
        const detected = (entry.forms ?? []).filter(item => !declared.has(normalizeWord(item)));
        return detected.length ? [`${entry.word} → ${detected.join('/')}`] : [];
    }), [importVocabulary, words]);
    const missing = useMemo(() => missingWords(importParagraphObjects, importVocabulary), [importParagraphObjects, importVocabulary]);
    const canImport = englishParagraphs.length > 0 && deferredEnglishParagraphs.length > 0 && missing.length === 0;
    const canSubmit = !busy && words.length >= 2 && (form === 'import' ? canImport : canGenerate);
    const translationDifference = chineseParagraphs.length - englishParagraphs.length;

    function addWords(values: string[]) {
        setSelectionNote('');
        const invalid = values.find(word => !selectable(word));
        if (invalid) {
            setError(`「${invalid}」须为单个英文词。`);
            return false;
        }
        const next = new Map(words.map(item => [normalizeWord(item.word), item]));
        for (const word of values) if (!next.has(normalizeWord(word))) next.set(normalizeWord(word), {word});
        if (next.size > maxTargetWords) {
            setError(`最多选择 ${maxTargetWords} 个目标词。`);
            return false;
        }
        setWords([...next.values()]);
        setError('');
        return true;
    }

    function addExamWords(pool: string[]) {
        const batch = pool.slice(0, maxTargetWords - words.length);
        if (!batch.length) {
            setSelectionNote('没有更多符合条件的词。');
            return;
        }
        if (!addWords(batch)) return;
        setSelectionNote(`已选入 ${batch.length} 个${list?.label}词。`);
    }

    function selectBatch(items: StudyItem[], limit = items.length) {
        const unique = new Map<string, string>();
        for (const {spelling} of items) {
            const key = normalizeWord(spelling);
            if (!unique.has(key)) unique.set(key, spelling);
            if (unique.size === limit) break;
        }
        const additions = [...unique].filter(([key]) => !selected.has(key)).map(([, spelling]) => spelling);
        const available = maxTargetWords - words.length;
        addWords(additions.slice(0, available));
        setSelectionNote(additions.length > available
            ? `已选满 ${maxTargetWords} 个，保留了原有选词。`
            : additions.length ? `已添加 ${additions.length} 个词。` : '这些词都已选中。');
    }

    function addManual(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (addWords(manual.trim().split(/[\s,，]+/).filter(Boolean))) setManual('');
    }

    function toggleWord(word: string) {
        setSelectionNote('');
        setError('');
        const key = normalizeWord(word);
        if (selected.has(key)) setWords(words.filter(item => normalizeWord(item.word) !== key));
        else addWords([word]);
    }

    function requestId(payload: string) {
        // Keep the same ID after a lost response or reload. Editing generation inputs starts a new request.
        try {
            retry.current ??= JSON.parse(sessionStorage.getItem(retryKey) ?? 'null');
        } catch {
        }
        if (retry.current?.payload === payload && typeof retry.current.id === 'string') return retry.current.id;
        retry.current = {payload, id: crypto.randomUUID()};
        try {
            sessionStorage.setItem(retryKey, JSON.stringify(retry.current));
        } catch {
        }
        return retry.current.id;
    }

    async function create(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canSubmit) return;
        setError('');
        job.setNotice('');
        if (form === 'ai') {
            const body = {words: words.map(item => item.word), level, style, deep_thinking: deepThinking,
                ...(goal?.topics.length && {topics: goal.topics})};
            await job.start(requestId(JSON.stringify(body)), body);
            return;
        }
        setImporting(true);
        try {
            const finalParagraphObjects = englishParagraphs.map(value => ({en: value}));
            const finalVocabulary = inferVocabularyForms(finalParagraphObjects, words);
            if (missingWords(finalParagraphObjects, finalVocabulary).length > 0) {
                setImporting(false);
                return;
            }
            const source = window.location.pathname + window.location.search;
            const record = await api<StoryRecord>('/stories/import', {
                body: {title, en_paragraphs: englishParagraphs, zh_paragraphs: chineseParagraphs, vocabulary: finalVocabulary}
            });
            storyListChanged();
            if (!active.current || !onJobPage(source)) return;
            try {
                const draft = sessionStorage.getItem(draftKey);
                if (draft && draft !== serializedDraft) {
                    setImporting(false);
                    job.setNotice('短文已保存到练习历史，当前草稿已保留。');
                    return;
                }
                sessionStorage.removeItem(draftKey);
                sessionStorage.removeItem(retryKey);
            } catch {
            }
            navigate(`/stories/${record.id}`);
        } catch (error) {
            setError(message(error));
            setImporting(false);
        }
    }

    async function showStats() {
        setStatsError('');
        try {
            setStats(await api<Statistics>('/stats/forget?days=30'));
        } catch (error) {
            setStatsError(message(error));
        }
    }

    const clearSelection = <button className="text-button small" type="button" disabled={busy || !words.length}
                                   onClick={() => {
                                       setWords([]);
                                       setError('');
                                       setSelectionNote('');
                                   }}>清空已选</button>;

    return <>
        <header className="page-header study-intro">
            <p className="eyebrow">DAILY REVIEW</p>
            <h1>{review ? '错词复练' : '今日选词'}</h1>
            <p>{review ? '用本轮错词再练一篇，也可以从今日反馈中补充目标词。'
                : '从备考词表或墨墨今日反馈中选词，放进一篇短文里练习。'}</p>
            {!review && !flashOpen && !job.busy && <UpdateNotice/>}
        </header>
        {job.busy && <div className="notice job-banner">
            <strong>{job.progress}</strong>
            <a href="#generation-controls">查看进度与取消</a>
        </div>}
        {flashOpen && <ChunkBoundary onDismiss={() => setFlashOpen(false)}>
            <Suspense fallback={<section className="surface flash-panel" aria-label="错词闪练">
                <p className="empty" role="status">正在准备错词闪练…</p>
            </section>}>
                <FlashPractice
                    onReviewsUpdated={updated => {
                        invalidateReviewsAndContexts();
                        setReviews(updated);
                    }}
                    onPickWords={picked => {
                        addWords(picked);
                        setFlashOpen(false);
                    }}
                    onLookup={(word, meaning) => setLookup({word, meaning})}
                    onClose={() => setFlashOpen(false)}/>
            </Suspense>
        </ChunkBoundary>}
        {!review && !flashOpen && <ReviewQueue
            queue={reviews}
            failed={reviewsFailed}
            onRetry={() => setReviewsReload(n => n + 1)}
            selected={selected}
            busy={busy}
            add={addWords}
            toggle={toggleWord}
            onOpenFlash={() => setFlashOpen(true)}/>}
        {!review && <MasteryOverview
            reviews={reviews}
            selected={selected}
            busy={busy}
            flashOpen={flashOpen}
            toggle={toggleWord}
            onLookup={word => setLookup({word})}
            onOpenFlash={() => setFlashOpen(true)}/>}
        <div className={review ? 'columns reviewing' : 'columns'}>
            <section className="surface" aria-labelledby="study-heading">
                <div className="section-head">
                    <div>{!review && <p className="eyebrow">01 / 词汇</p>}<h2 id="study-heading">{connected ? '今日反馈' : '备考选词'}</h2></div>
                    {connected && <button className="button subtle" type="button" onClick={() => void refresh()}
                                          disabled={loading || syncing}>{loading || syncing ? '同步中…' : '刷新'}</button>}
                </div>
                <div id="exam-pick" className="exam-pick">
                    {index ? <>
                        <div className="section-head">
                            <strong>备考词表</strong>
                            <ListPicker all={connected} value={listId} onChange={id => {
                                setListId(id);
                                const next = lists.find(item => item.id === id);
                                if (next && (reading || (!words.length && style === '生活故事'))) setStyle(next.style);
                                setSelectionNote('');
                            }}/>
                        </div>
                        {list ? <>
                            <p className="muted small">{list.label}参考词表 · {index.pools.get(list.id)?.length.toLocaleString('zh-CN')} 词
                                {connected && ` · 今日筛选匹配 ${visible.length} 项`}</p>
                            {!!recommended.length && <div className="due-preview">
                                <small>推荐</small>
                                {recommended.map(word => <span key={word} lang="en">{word}</span>)}
                            </div>}
                            <div className="button-row">
                                {!!recommended.length && <button className="button primary" type="button"
                                    disabled={busy || words.length === maxTargetWords} onClick={() => addExamWords(recommended)}>
                                    选入推荐词</button>}
                                <button className="button subtle" type="button" disabled={busy || words.length === maxTargetWords}
                                    onClick={() => addExamWords(randomWords(index, list.id, selected, skipRecent ? recent : new Set()))}>
                                    {words.length === maxTargetWords ? '已选满' : `随机抽 ${Math.min(10, maxTargetWords - words.length)} 词`}
                                </button>
                                <a className="small" href="#prepare">已选 {words.length} / {maxTargetWords}</a>
                            </div>
                            {selectionNote && <p className="small muted" role="status">{selectionNote}</p>}
                        </> : <p className="muted small">选择四级、六级或考研，筛选今日词汇或随机抽 10 词。</p>}
                    </> : <ListStatus/>}
                </div>
                {session.mode === 'fixture' && <p className="notice">当前显示模拟墨墨反馈。</p>}
                {!connected &&
                    <p className="empty">可在「准备练习」中手动添加词汇。<a
                        href="/account">{session.email ? '连接墨墨' : '绑定邮箱'}</a>后可同步每日反馈。</p>}
                {studyError && <p className="error" role="alert">{studyError}{session.email && <> <a
                    href="/account">管理墨墨连接</a></>}</p>}
                {connected && <>
                    <p className="muted small">{snapshot?.study_date ?? '北京时间'}{snapshot?.synced_at && ` · 上次同步 ${formatTime(snapshot.synced_at)}`}</p>
                    <MaimemoProgress key={refreshVersion} snapshot={snapshot}/>
                    {!loading && !syncing && !items.some(item => item.first_response) && (snapshot?.synced_at || !studyError) &&
                        <RecentDifficult key={refreshVersion} selected={selected} busy={busy} toggle={toggleWord} add={addWords}/>}
                    <div className="switches" aria-label="反馈筛选">
                        {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={key === filter}
                                                               onClick={() => {
                                                                   setFilter(key);
                                                                   setSelectionNote('');
                                                               }}>{label}</button>)}
                    </div>
                    <label>搜索今日词汇<input type="search" autoComplete="off" placeholder="在当前反馈筛选中按拼写搜索"
                                              value={search} onChange={event => {
                        setSearch(event.target.value);
                        setSelectionNote('');
                    }}/></label>
                    <div className="quick-pick" role="group" aria-label="快捷选词">
                        <div className="section-head small">
                            <span className="muted">批量选择待复习词</span>
                            <div className="button-row">
                                <a href="#prepare">已选 {words.length} / {maxTargetWords}</a>
                                {clearSelection}
                            </div>
                        </div>
                        <div className="quick-actions">
                            <button className="button subtle" type="button"
                                    disabled={busy || !candidates.some(item => item.first_response === 'FORGET')}
                                    onClick={() => selectBatch(candidates.filter(item => item.first_response === 'FORGET'))}>
                                全选忘记词
                            </button>
                            {[15, maxTargetWords].map(limit => <button key={limit} className="button subtle"
                                                                       type="button"
                                                                       disabled={busy || !candidates.length}
                                                                       onClick={() => selectBatch(candidates, limit)}>
                                选前 {limit} 个
                            </button>)}
                        </div>
                        {recent.size > 0 && <label className="check-row small muted">
                            <input type="checkbox" checked={skipRecent} onChange={event => {
                                setSkipRecent(event.target.checked);
                                setSelectionNote('');
                            }}/>
                            批量选词时跳过近 7 天已练词
                        </label>}
                        {selectionNote && !list ? <p className="small muted" role="status">{selectionNote}</p>
                            : words.length >= maxTargetWords &&
                            <p className="small muted" role="status">已选满 {maxTargetWords} 个目标词，取消勾选后可更换其他词。</p>}
                    </div>
                    {visible.length ? <ul className="study-list">
                        {visible.map(item => {
                            const validWord = selectable(item.spelling);
                            const normKey = normalizeWord(item.spelling);
                            const isSelected = validWord && selected.has(normKey);
                            const atLimit = validWord && !isSelected && words.length >= maxTargetWords;
                            const wordMastery = validWord ? masteryByKey.get(normKey) : undefined;
                            return <li key={item.voc_id}>
                                <div className="study-row">
                                    <label className="study-check">
                                        <input type="checkbox"
                                               disabled={!validWord || busy || atLimit}
                                               checked={isSelected}
                                               title={atLimit ? `最多选择 ${maxTargetWords} 个目标词` : undefined}
                                               aria-label={validWord ? (atLimit ? `${item.spelling}（已选满 ${maxTargetWords} 个目标词）` : `选择 ${item.spelling}`) : `${item.spelling}（仅支持单个英文词）`}
                                               onChange={() => validWord && toggleWord(item.spelling)}/>
                                    </label>
                                    {validWord ? <span className="study-spelling">
                                            <button type="button" className="study-word word-lookup"
                                                    onClick={() => setLookup({word: item.spelling})}
                                                    aria-label={`查询 ${item.spelling}`}>{item.spelling}</button>
                                            <ExamTags word={item.spelling}/>
                                            {(wordMastery || recent.has(normKey)) && <span className="study-tags">
                                                {wordMastery && <span className="mastery-badge compact" data-level={wordMastery.level}
                                                                      title={`累计正确率 ${Math.round(wordMastery.accuracy * 100)}%`}>
                                                    <i className="mastery-dot" aria-hidden="true"/>
                                                    {masteryLabels[wordMastery.level]}
                                                </span>}
                                                {recent.has(normKey) &&
                                                    <small className="recent-word"
                                                           title="近 7 天内已用于生成或导入短文">近期已练</small>}
                                            </span>}
                                    </span>
                                        : <span className="study-word study-word-disabled">
                                            <span>{item.spelling}</span>
                                            <small className="phrase-hint">仅支持单个英文词</small>
                                        </span>}
                                    <span
                                        className="muted small study-meta">{item.is_new ? '新学' : '复习'} · {item.is_finished ? '已完成' : '未完成'}</span>
                                    <span
                                        className={`status ${item.first_response === 'FORGET' ? 'forget' : item.first_response === 'VAGUE' ? 'vague' : ''}`}>
                      {item.first_response ? (Object.hasOwn(feedback, item.first_response) ? feedback[item.first_response] : '未知反馈') : '未反馈'}</span>
                                </div>
                            </li>;
                        })}
                    </ul> : <p className="empty">{loading || syncing ? '正在读取今日词汇…' : '当前筛选下没有匹配的词汇。'}</p>}
                    <button className="text-button" type="button" onClick={() => void showStats()}>查看近 30 天反馈
                    </button>
                    {statsError && <p className="error" role="alert">{statsError}</p>}
                    {stats && <div className="stats">
                        <p className="muted small">覆盖 {stats.dates.length} 天{stats.dates.length > 0 && `（${stats.dates.at(-1)} 至 ${stats.dates[0]}）`} · {stats.sample_count} 条反馈
                            · {stats.missing} 条未分类</p>
                        <ul className="inline-list">{Object.entries(stats.counts).map(([key, count]) =>
                            <li key={key}>{feedback[key]} {count}{stats.sample_count > 0 && `（${Math.round(100 * count / stats.sample_count)}%）`}</li>)}</ul>
                        {stats.difficult.length > 0 && <ul className="inline-list">{stats.difficult.map(item => <li
                            key={item.spelling}>{item.spelling} · 忘记 {item.forget} 天 · 模糊 {item.vague} 天 ·
                            共 {item.days} 天</li>)}</ul>}
                    </div>}
                </>}
            </section>
            <section className="surface" id="prepare" ref={prepare} aria-labelledby="create-heading">
                <div className="section-head">
                    <div>{!review && <p className="eyebrow">02 / 短文</p>}<h2 id="create-heading">准备练习</h2></div>
                    <div className="button-row">
                        {!connected && clearSelection}
                        <span className="count">{words.length} / {maxTargetWords}</span>
                    </div>
                </div>
                {review && <div className="notice">
                    <p>本轮错词 {review.words.length} 个。{words.length < 2
                        ? `再选 ${2 - words.length} 个词就能开始练习。`
                        : form === 'ai' ? '确认选词后再生成新短文。' : '可粘贴包含这些词的新短文。'}</p>
                    <a href="/study/today">返回原选词草稿</a>
                </div>}
                <form className="inline-form" onSubmit={addManual}>
                    <label><span>手动补词</span><input placeholder="例如 art, recall" value={manual} disabled={busy}
                                                       onChange={event => setManual(event.target.value)}/></label>
                    <button className="button subtle" type="submit" disabled={busy}>添加</button>
                </form>
                <div className="word-tray" aria-label="已选目标词">
                    {words.length === 0 && <span className="muted small">选择 2–{maxTargetWords} 个目标词</span>}
                    {words.map(({word}) => <span key={word} className="word-chip">
                        <button type="button" className="word-lookup" onClick={() => setLookup({word})}
                                aria-label={`查询 ${word}`}>{word}</button>
                        <button type="button" className="word-remove" disabled={busy} onClick={() => toggleWord(word)}
                                aria-label={`移除 ${word}`}><Icon name="close" size={16}/></button>
                    </span>)}
                </div>
                {!review && words.length === 1 &&
                    <p className="notice" role="status">已选 1 个目标词，再选至少 1 个词即可开始练习。</p>}
                {lookup && <ChunkBoundary key={lookup.word} onDismiss={() => setLookup(null)}>
                    <Suspense fallback={null}>
                        <Dictionary key={lookup.word} word={lookup.word} context={lookup.meaning}
                                    close={() => setLookup(null)}/>
                    </Suspense>
                </ChunkBoundary>}
                <div className="switches" aria-label="短文来源">
                    <button type="button" aria-pressed={form === 'ai'}
                            disabled={generation.mode === 'unavailable' || busy}
                            onClick={() => {
                                setForm('ai');
                                setError('');
                            }}>{sample ? '样例短文' : 'AI 生成'}</button>
                    <button type="button" aria-pressed={form === 'import'} disabled={busy}
                            onClick={() => {
                                setForm('import');
                                setError('');
                            }}>粘贴短文
                    </button>
                </div>
                {generation.mode === 'unavailable' &&
                    <p className="notice">{generation.paused
                        ? 'AI 生成已暂停，你可以粘贴短文继续练习。'
                        : 'AI 生成暂不可用，你可以粘贴短文继续练习。'}</p>}
                <form className="form-stack" onSubmit={create}>
                    {form === 'ai' && sample && <>
                        <p className="notice">样例短文使用 {sample.join(' 和 ')}。你可以切到「粘贴短文」，用当前选词练习。</p>
                        {onlySampleWords && !canGenerate && <button className="button subtle" type="button"
                                                                    onClick={() => addWords(sample)}>选入样例词</button>}
                    </>}
                    {form === 'ai' && !sample && <>
                        <div className="field-grid">
                            <label>难度<select value={level} disabled={busy}
                                               onChange={event => setLevel(event.target.value)}>
                                <option>初级</option>
                                <option>中级</option>
                                <option>高级</option>
                            </select></label>
                            <label>风格<select value={style} disabled={busy}
                                               onChange={event => setStyle(event.target.value)}>
                                <option>生活故事</option>
                                <option>旅行见闻</option>
                                <option>校园故事</option>
                                {lists.map(item => <option key={item.id}>{item.style}</option>)}
                            </select></label>
                        </div>
                        {(reading || !!goal?.topics.length) && <p className="small muted">
                            {[reading && `目标篇幅 ${reading.length} 词`, goal?.topics.length && '兴趣主题 ' + goal.topics.join('、')]
                                .filter(Boolean).join(' · ')}
                        </p>}
                        <div className="button-row">
                            <div className="switches">
                                <button type="button" aria-pressed={deepThinking} aria-describedby="deep-thinking-model"
                                        disabled={!deepThinkingModel || busy}
                                        onClick={() => setDeepThinking(value => !value)}>深度思考
                                </button>
                            </div>
                            <span id="deep-thinking-model" className="muted small">{deepThinkingModel
                                ? deepThinking ? '已开启，生成可能需要更长时间' : '开启后生成可能需要更长时间'
                                : '暂不可用'}</span>
                        </div>
                    </>}
                    {form === 'import' && <>
                        <label>标题（可选）<input value={title} onChange={event => setTitle(event.target.value)}
                                                maxLength={150}/></label>
                        <label>英文原文<textarea ref={importText} required rows={5} value={en}
                                                 onChange={event => setEn(event.target.value)}
                                                 aria-describedby="import-coverage"
                                                 placeholder="用空行分隔段落。原文需包含所有目标词。"/></label>
                        {suggestions.length > 0 && <div className="notice import-matches">
                            <div>
                                <strong>文中还有 {suggestions.length} 个今日忘记或模糊的词</strong>
                                <p lang="en">{suggestions.slice(0, 6).join(' · ')}{suggestions.length > 6 && ' …'}</p>
                            </div>
                            {additions.length > 0 ? <button type="button" className="button subtle" disabled={busy}
                                                            onClick={() => addWords(additions)}>选入 {additions.length} 个词</button>
                                : <span>已选满 {maxTargetWords} 个词</span>}
                        </div>}
                        <p id="import-coverage"
                           className={missing.length && englishParagraphs.length ? 'notice' : 'muted small'}
                           role="status">
                            {englishParagraphs.length > 0 && words.length > 0
                                ? <>原文已匹配 {words.length - missing.length} / {words.length} 个目标词。{missing.length > 0 && `缺少 ${missing.join('、')}。`}{inferredForms.length > 0 && `已识别词形变化：${inferredForms.join('、')}。`}</>
                                : '粘贴英文原文并选择目标词后，这里会显示匹配情况。'}
                        </p>
                        <label>中文译文（可选）<textarea rows={3} value={zh} onChange={event => setZh(event.target.value)}
                                                       placeholder="按英文的段落顺序粘贴译文"/></label>
                        {englishParagraphs.length > 0 && chineseParagraphs.length > 0 && translationDifference !== 0 &&
                            <p className="notice" role="status">
                                {translationDifference < 0 ? `后 ${-translationDifference} 段英文没有对应译文。`
                                    : `多出的 ${translationDifference} 段译文会显示在正文之后。`}
                            </p>}
                        {words.length > 0 && <details>
                            <summary>添加词义提示</summary>
                            <div className="form-stack inset">
                                {words.map((item, index) => <label key={item.word}>{item.word}<input
                                    value={item.meaning ?? ''} maxLength={300}
                                    onChange={event => setWords(words.map((word, i) => i === index ? {
                                        ...word,
                                        meaning: event.target.value
                                    } : word))}/></label>)}
                            </div>
                        </details>}
                    </>}
                    {job.busy && <p className="muted small" role="status">可离开此页，完成后短文会保存到练习历史。</p>}
                    {job.notice && <p className="notice" role="status">{job.notice}</p>}
                    {error && <p className="error" role="alert">{error}</p>}
                    <div className="button-row" id="generation-controls">
                        <button className="button primary" type="submit" disabled={!canSubmit}>
                            {job.busy ? job.progress : importing ? '正在准备…'
                                : form === 'import' ? '导入并开始练习' : sample ? '开始样例练习' : '生成并开始练习'}
                        </button>
                        {job.busy &&
                            <button className="button subtle" type="button" disabled={job.starting || job.cancelling}
                                    onClick={() => void job.cancel()}>
                                {job.cancelling ? '正在取消…' : '取消生成'}
                            </button>}
                    </div>
                </form>
            </section>
        </div>
    </>;
}
