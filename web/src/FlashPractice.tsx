import {useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent} from 'react';
import {Icon} from './Icons';
import {AnswerFillSwitch, useAnswerFill} from './AnswerFill';
import {normalizeWord, segmentText} from '../../shared/cloze.mjs';
import {renderEnglish} from './english';
import {
    api,
    invalidateReviewsAndContexts,
    masteryLabels,
    message,
    type FlashCard,
    type FlashResult,
    type FlashRound,
    type MasteryItem,
    type Reviews
} from './api';

type FlashMode = 'choice' | 'spell';

export function FlashPractice({onReviewsUpdated, onPickWords, pickIssue, onLookup, onClose, words, sources}: {
    words?:string[];
    sources?:{id:string;revision:number}[];
    onReviewsUpdated: (reviews: Reviews) => void;
    onPickWords?: (words: string[]) => void;
    pickIssue?: (words: string[]) => string;
    onLookup: (word: string, meaning?: string) => void;
    onClose: () => void;
}) {
    const paper = !!sources;
    const title = paper ? '真题词汇复练' : words ? '原句练习' : '错词闪练';
    const [mode, setMode] = useState<FlashMode>('choice');
    const fill = useAnswerFill();
    const [round, setRound] = useState<FlashRound | null>(null);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');
    const [activeIndex, setActiveIndex] = useState(0);
    const [answers, setAnswers] = useState<Record<number, string>>({});
    const [result, setResult] = useState<FlashResult | null>(null);
    const [reloadTick, setReloadTick] = useState(0);
    const attemptId = useRef<string | null>(null);
    const containerRef = useRef<HTMLElement>(null);
    const advanceTimer = useRef<number>(undefined);

    // Never advance a different card after a manual jump, mode change or submission.
    useEffect(() => () => window.clearTimeout(advanceTimer.current), [activeIndex, mode, fill, round, submitting]);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setRound(null);
        setError('');
        setResult(null);
        setAnswers({});
        setActiveIndex(0);
        attemptId.current = null;
        const endpoint = words ? '/vocabulary/flash' : '/reviews/flash?limit=8';
        void api<FlashRound>(endpoint, {signal: controller.signal, body:words ? {words,paper,sources} : undefined})
            .then(data => {
                if (!controller.signal.aborted) setRound(data);
            })
            .catch(err => {
                if (!controller.signal.aborted) setError(message(err));
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [reloadTick, words, paper, sources]);

    const items = round?.items ?? [];

    function setAnswer(index: number, value: string, autoAdvance = false) {
        attemptId.current = null;
        setAnswers(prev => ({...prev, [index]: value}));
        window.clearTimeout(advanceTimer.current);
        if (!autoAdvance || index >= items.length - 1) return;
        const unanswered = items.findIndex((_, idx) => idx > index && !answers[idx]?.trim());
        const next = unanswered !== -1 ? unanswered : index + 1;
        if (fill) advanceTimer.current = window.setTimeout(() => setActiveIndex(next), 1000);
        else setActiveIndex(next);
    }

    async function submitRound(event?: FormEvent) {
        event?.preventDefault();
        if (!items.length || submitting || result) return;
        setSubmitting(true);
        setError('');
        attemptId.current ??= crypto.randomUUID();
        try {
            const payload = await api<FlashResult>('/reviews/flash', {
                body: {
                    attempt_id: attemptId.current,
                    wordbook:words && !paper ? true : undefined,
                    paper,
                    items: items.map((card, idx) => ({
                        word: card.word,
                        ...(paper && {paper:card.paper,surface:card.surface}),
                        story_id: card.story_id,
                        sentence: card.sentence,
                        answer: answers[idx] ?? '',
                    })),
                }
            });
            invalidateReviewsAndContexts();
            setResult(payload);
            onReviewsUpdated(payload.reviews);
        } catch (err) {
            setError(message(err));
        } finally {
            setSubmitting(false);
        }
    }

    function onSpellKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (submitting || result) return;
        const nextEmpty = items.findIndex((_, idx) => idx !== index && !(answers[idx] ?? '').trim());
        if (nextEmpty !== -1) {
            setActiveIndex(nextEmpty);
            requestAnimationFrame(() => {
                containerRef.current?.querySelector<HTMLInputElement>(`input[data-flash-index="${nextEmpty}"]`)?.focus();
            });
        } else {
            void submitRound();
        }
    }

    const answeredCount = items.filter((_, idx) => Boolean(answers[idx]?.trim())).length;
    const masteryAfter = new Map<string, MasteryItem>(
        (result?.reviews.mastery ?? []).map(item => [item.key, item])
    );
    const wrongWords = result
        ? result.items.filter(item => !item.correct).map(item => item.word)
        : [];
    const issueId = useId();
    const issue = wrongWords.length ? pickIssue?.(wrongWords) : '';

    function renderCardSentence(card: FlashCard, index: number) {
        const answer = answers[index] ?? '';
        const graded = result?.items[index];
        // A second selected word may occur in this sentence. Restore the full text after grading.
        const parts = !words || result ? card.segments : card.segments.map(part => {
            if (part.hit) return part;
            const masked = segmentText(part.text,items.map(item => ({word:item.surface})));
            return {text:masked.map(t => t.group_id ? '〔' + t.group_id + '〕' : t.text).join(''),hit:false};
        });
        return <p className="english flash-sentence" lang="en">
            {renderEnglish(parts, seg => {
                if (!seg.hit) return null;
                if (result && graded) {
                    return <span className="blank-pair">
                        <span className={`flash-filled ${graded.correct ? 'correct' : 'incorrect'}`}>
                            {answer.trim() || '（未填）'}
                        </span>
                        {!graded.correct && <span className="blank-solution">
                            {graded.near && <span lang="zh">接近 · </span>}{card.surface}
                        </span>}
                    </span>;
                }
                if (mode === 'choice') {
                    return <button type="button"
                                   className={`flash-slot ${fill && answer ? 'filled' : ''} ${activeIndex === index ? 'active' : ''}`}
                                   onClick={() => setActiveIndex(index)}>
                        {fill && answer ? <mark className="answer-word">{answer}</mark> : `第 ${index + 1} 题`}
                    </button>;
                }
                const blankWidth = answer.length > 6
                    ? `calc(${Math.min(answer.length + 1, 34)}ch + 1.15em)`
                    : undefined;
                return <input className="blank"
                              data-flash-index={index}
                              style={blankWidth ? {width: blankWidth} : undefined}
                              aria-label={`闪练第 ${index + 1} 题`}
                              placeholder={`拼写 ${index + 1}`}
                              autoComplete="off" spellCheck={false} autoCapitalize="none" autoCorrect="off" maxLength={120}
                              disabled={submitting}
                              value={answer}
                              onFocus={() => setActiveIndex(index)}
                              onKeyDown={e => onSpellKeyDown(index, e)}
                              onChange={e => setAnswer(index, e.target.value)}/>;
            })}
        </p>;
    }

    const currentCard = items[activeIndex];

    return <section ref={containerRef} className="surface flash-panel" aria-label={title} id={pickIssue ? 'study-flash' : undefined}>
        <div className="section-head">
            <h2>{title}</h2>
            {!result && items.length > 0 && <div className="switches" role="group" aria-label="闪练模式">
                <button type="button" aria-pressed={mode === 'choice'} disabled={submitting}
                        onClick={() => setMode('choice')}>四选一热身
                </button>
                <button type="button" aria-pressed={mode === 'spell'} disabled={submitting}
                        onClick={() => setMode('spell')}>单句拼写
                </button>
            </div>}
            <button type="button" className="button subtle" disabled={submitting} onClick={onClose}>{paper ? '返回复练清单' : words ? '返回词库' : '收起'}</button>
        </div>

        {loading && <p className="empty" role="status">正在准备练习原句…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {!loading && !error && items.length === 0 &&
            <p className="empty">当前没有待复练或曾答错的词，完成短文练习后再来快刷吧。</p>}

        {!loading && items.length > 0 && !result && <form className="form-stack" onSubmit={submitRound}>
            <div className="flash-progress">
                <div className="flash-dots" role="tablist" aria-label="题目切换">
                    {items.map((card, idx) => {
                        const filled = Boolean(answers[idx]?.trim());
                        return <button key={`${card.word}-${idx}`} type="button" role="tab"
                                       aria-selected={activeIndex === idx}
                                       className={`flash-step ${filled ? 'done' : ''} ${activeIndex === idx ? 'current' : ''}`}
                                       onClick={() => setActiveIndex(idx)}>
                            {idx + 1}
                        </button>;
                    })}
                </div>
                <span className="muted small">
                    已答 {answeredCount} / {items.length} 题{round?.due_count ? `（含 ${round.due_count} 个今日到期词）` : ''}
                </span>
                {mode === 'choice' && <AnswerFillSwitch/>}
            </div>

            {mode === 'choice' && currentCard ? <div className="flash-card">
                <div className="context-meta">
                    <div className="button-row">
                        <span className="mastery-badge" data-level={currentCard.level}>
                            <i className="mastery-dot" aria-hidden="true"/>
                            {currentCard.level ? masteryLabels[currentCard.level] : '未练习'}
                        </span>
                        <span className="muted small">{currentCard.is_due ? '今日到期复练' : words ? '按原文词形作答' : '历史错词巩固'}</span>
                    </div>
                    <span className="muted small">出自《{currentCard.story_title}》</span>
                </div>
                {renderCardSentence(currentCard, activeIndex)}
                {(currentCard.zh || currentCard.meaning) && <p className="flash-clue">
                    {currentCard.zh || (paper ? '词典释义 · ' : '语境释义：')+currentCard.meaning}
                    {currentCard.zh && currentCard.meaning && <span className="muted small">（词义：{currentCard.meaning}）</span>}
                </p>}
                <div className="flash-options" role="group" aria-label="四选一选项">
                    {currentCard.options.map(option => {
                        const chosen = answers[activeIndex] === option;
                        return <button key={option} type="button"
                                       className="button subtle flash-option"
                                       aria-pressed={chosen}
                                       disabled={submitting}
                                       onClick={() => setAnswer(activeIndex, option, true)}>
                            <span lang="en">{option}</span>
                        </button>;
                    })}
                </div>
                <div className="section-head small">
                    <button type="button" className="text-button small" disabled={activeIndex === 0}
                            onClick={() => setActiveIndex(i => Math.max(0, i - 1))}><Icon name="previous" size={16}/> 上一题
                    </button>
                    <button type="button" className="text-button small" disabled={activeIndex >= items.length - 1}
                            onClick={() => setActiveIndex(i => Math.min(items.length - 1, i + 1))}>下一题 <Icon name="arrow" size={16}/>
                    </button>
                </div>
            </div> : <div className="flash-list">
                {words && <p className="muted small">请按原文词形填空，按回车跳到下一空。</p>}
                {items.map((card, idx) => <div key={`${card.word}-${idx}`} className="flash-card">
                    <div className="context-meta">
                        <div className="button-row">
                            <strong>#{idx + 1}</strong>
                            <span className="mastery-badge" data-level={card.level}>
                                <i className="mastery-dot" aria-hidden="true"/>
                                {card.level ? masteryLabels[card.level] : '未练习'}
                            </span>
                        </div>
                        <span className="muted small">出自《{card.story_title}》</span>
                    </div>
                    {renderCardSentence(card, idx)}
                    {(card.zh || card.meaning) && <p className="flash-clue">
                        {card.zh || (paper ? '词典释义 · ' : '语境释义：')+card.meaning}
                        {card.zh && card.meaning && <span className="muted small">（词义：{card.meaning}）</span>}
                    </p>}
                </div>)}
            </div>}

            <div className="button-row">
                <button type="submit" className="button primary" disabled={submitting}>
                    {submitting ? '正在判分…' : answeredCount === items.length ? '提交闪练并更新掌握度' : `提交闪练（已填 ${answeredCount}/${items.length}）`}
                </button>
                <button type="button" className="button subtle" disabled={submitting}
                        onClick={() => setReloadTick(v => v + 1)}>{paper?'重新开始':'换一组句子'}
                </button>
            </div>
        </form>}

        {result && <div className="form-stack">
            <div className="notice score-actions">
                <strong role="status">
                    本轮闪练答对 {result.correct_count} / {result.total_count} 词 · {Math.round(result.ratio * 100)}%
                </strong>
                <div className="button-row">
                    <button type="button" className="button primary" onClick={() => setReloadTick(v => v + 1)}>
                        再来一轮
                    </button>
                    {wrongWords.length > 0 && onPickWords &&
                        <button type="button" className="button subtle" disabled={!!issue}
                                aria-describedby={issue ? issueId : undefined} onClick={() => onPickWords(wrongWords)}>
                            {words ? '只练错词（' + wrongWords.length + '）' : '选入本轮 ' + wrongWords.length + ' 个错词'}
                        </button>}
                </div>
                {issue && <div className="flash-pick-issue" role="status">
                    <span id={issueId}>{issue}</span>
                    <a href="#prepare">查看已选词</a>
                </div>}
            </div>
            <ul className="context-list">
                {items.map((card, idx) => {
                    const graded = result.items[idx];
                    const updated = masteryAfter.get(normalizeWord(card.word));
                    return <li key={`${card.word}-${idx}`} className="context-card">
                        <div className="context-meta">
                            <div className="button-row">
                                <button type="button" className="study-word word-lookup"
                                        onClick={() => onLookup(card.word, card.meaning ?? undefined)}>
                                    {card.word}
                                </button>
                                <span className={`status ${graded?.correct ? '' : 'forget'}`}>
                                    <Icon name={graded?.correct ? 'check' : graded?.near ? 'near' : 'close'} size={14}/>{' '}
                                    {graded?.correct ? '答对' : graded?.near ? '拼写接近' : '答错'}
                                </span>
                                {updated && <span className="mastery-badge" data-level={updated.level}>
                                    <i className="mastery-dot" aria-hidden="true"/>
                                    {masteryLabels[updated.level]}
                                </span>}
                            </div>
                            <a className="small" href={card.paper ? '/exams?paper='+card.paper.id+'&v='+card.paper.revision+
                                (card.paper.scope==='private'?'&library=private':'') :
                                `/stories/${card.story_id}` + (card.sentence ? '?sentence=' + card.sentence : '')}>{card.story_title} <Icon name="open" size={14}/></a>
                        </div>
                        {renderCardSentence(card, idx)}
                        {card.zh && <p className="context-zh muted small">{card.zh}</p>}
                    </li>;
                })}
            </ul>
        </div>}
    </section>;
}
