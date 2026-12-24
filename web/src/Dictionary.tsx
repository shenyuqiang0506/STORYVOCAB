import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {ExamTags} from './ExamWords';
import {Icon} from './Icons';
import {api, feedback, fetchDictionary, formatTime, getCachedDictionary, masteryLabels, message, type DictionaryPayload} from './api';
import {isTargetWord, normalizeWord} from '../../shared/cloze.mjs';
import {useLocation} from './router';

type Result = DictionaryPayload | { error: string };

type StudyHistory = {
    source: string;
    records: Array<{
        spelling: string; study_count: number; add_date: string; first_study_date: string | null;
        last_study_date: string | null; next_study_date: string | null; last_response: string | null;
    }>;
    feedback: Array<{spelling: string; study_date: string; first_response: string}>;
};

const responseLabel = (name: string) => Object.hasOwn(feedback, name) ? feedback[name] : '未知反馈';

function MaimemoHistory({word, headword}: {word: string; headword?: string}) {
    const [history, setHistory] = useState<StudyHistory>();
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);
    const spellings = [...new Set([word, headword ?? word].map(normalizeWord))]
        .filter(value => value.length <= 60 && isTargetWord(value));
    if (!spellings.length) return null;
    async function load() {
        const controller = new AbortController();
        pending.current = controller;
        setLoading(true);
        setError('');
        try {
            const data = await api<StudyHistory>('/study/records', {body: {spellings}, signal: controller.signal});
            if (!controller.signal.aborted) setHistory(data);
        } catch (err) {
            if (!controller.signal.aborted) setError(message(err));
        } finally {
            if (!controller.signal.aborted) setLoading(false);
        }
    }
    return <section className="memo-history small">
        {!history && <button type="button" className="text-button" disabled={loading} onClick={() => void load()}>
            {loading ? '正在查询…' : error ? '重试查询' : '查看墨墨学习记录'} · {spellings.join(' / ')}</button>}
        {error && <p role="alert">{error} <a href="/account">管理连接</a></p>}
        {history && <>
            <strong>{history.source === 'fixture' ? '模拟墨墨学习记录' : '墨墨学习记录'}</strong>
            {history.records.map((record, i) => <div className="memo-record" key={i}>
                <b lang="en">{record.spelling}</b> · 学习 {record.study_count} 次（每天最多计 1 次）
                <dl>
                    <div><dt>加入墨墨</dt><dd>{record.add_date}</dd></div>
                    <div><dt>首次学习</dt><dd>{record.first_study_date ?? '暂无记录'}</dd></div>
                    <div><dt>上次学习</dt><dd>{record.last_study_date ?? (record.study_count ? '日期未知' : '暂无记录')}
                        {record.last_response && ' · ' + responseLabel(record.last_response)}</dd></div>
                    <div><dt>下次学习</dt><dd>{record.next_study_date ?? '暂无安排'}</dd></div>
                </dl>
            </div>)}
            {!history.records.length && <p className="muted">墨墨未返回 {spellings.join(' / ')} 的学习记录。</p>}
            {!!history.feedback.length && <details>
                <summary>词境已同步的每日首次反馈 · 近 30 天</summary>
                {history.feedback.map((item, i) => <div key={i}>
                    <time>{item.study_date}</time> · <b lang="en">{item.spelling}</b> · {responseLabel(item.first_response)}
                </div>)}
            </details>}
        </>}
    </section>;
}

export function isDialogBackdropClick({target, currentTarget, clientX, clientY}: MouseEvent<HTMLDialogElement>) {
    if (target !== currentTarget) return false;
    const bounds = currentTarget.getBoundingClientRect();
    return clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom;
}

export function Dictionary({word, context, close, bookmark, favorite, savedSentence}: {
    word:string; context?:string; close:()=>void; bookmark?:(word:string,favorite:boolean)=>Promise<void>; favorite?:boolean; savedSentence?:boolean
}) {
    const [saving,setSaving] = useState(false);
    const [error,setError] = useState('');
    async function save(next:boolean) {
        setSaving(true); setError('');
        try {await bookmark?.(word,next);}
        catch (e) {setError(message(e));}
        finally {setSaving(false);}
    }
    const dialog = useRef<HTMLDialogElement>(null);
    const pressedBackdrop = useRef(false);
    const [result, setResult] = useState<Result | null>(() => getCachedDictionary(word));
    const {pathname: currentPath} = useLocation();

    useEffect(() => {
        dialog.current?.showModal();
    }, []);

    useEffect(() => {
        const cached = getCachedDictionary(word);
        if (cached) {
            setResult(cached);
            return;
        }
        setResult(null);
        const controller = new AbortController();
        const {signal} = controller;
        void fetchDictionary(word, signal)
            .then(value => {
                if (!signal.aborted) setResult(value);
            })
            .catch(error => {
                if (!signal.aborted) setResult({error: message(error)});
            });
        return () => controller.abort();
    }, [word]);

    const payload = result && !('error' in result) ? result : null;
    const contexts = payload?.contexts;
    const mastery = payload?.mastery;
    const storyCount = contexts ? new Set(contexts.items.map(item => item.story_id)).size : 0;

    return <dialog ref={dialog} className="dictionary-dialog" aria-labelledby="dictionary-word" onClose={close}
                   onPointerDown={event => {
                       pressedBackdrop.current = isDialogBackdropClick(event);
                   }}
                   onClick={event => {
                       if (pressedBackdrop.current && isDialogBackdropClick(event)) event.currentTarget.close();
                       pressedBackdrop.current = false;
                   }}>
        <div className="section-head">
            <div className="dictionary-title-group">
                <h2 id="dictionary-word" lang="en">{word}</h2>
                <ExamTags word={payload?.entry?.word ?? word}/>
                {mastery && <span className="mastery-badge" data-level={mastery.level}>
                    <i className="mastery-dot" aria-hidden="true"/>
                    {masteryLabels[mastery.level]}
                </span>}
            </div>
            <form method="dialog">
                <button className="button subtle">关闭</button>
            </form>
        </div>
        {bookmark && <div className="button-row">
            {favorite && (savedSentence ? <span className="small muted" role="status">原句已收藏</span> :
                <button className="button subtle" disabled={saving} onClick={()=>void save(true)}>收藏此句</button>)}
            <button className="text-button" disabled={saving} aria-pressed={favorite}
                onClick={() => {
                    if (!favorite || window.confirm('取消收藏将从生词本移除该词和它的全部收藏原句，练习记录会保留。')) void save(!favorite);
                }}>{favorite ? '取消收藏单词' : '收藏单词'}</button>
            {favorite && <a className="small" href="/vocabulary?shelf=saved">查看生词本</a>}
        </div>}
        {error && <p role="alert" className="error">{error}</p>}
        {mastery && <p className="muted small">
            累计答对 {mastery.correct_count} 次 · 答错 {mastery.wrong_count} 次（正确率 {Math.round(mastery.accuracy * 100)}%）
            {mastery.due && ` · ${mastery.is_due ? '今日待复练' : `下次复练 ${mastery.due}`}`}
        </p>}
        {context && <p><strong>当前文中词义</strong> · {context}</p>}
        {!result ? <p role="status">正在查词…</p> : 'error' in result ?
            <p className="error" role="alert">{result.error}</p> : <>
                {result.entry ? <>
                    {result.entry.word !== word.trim().toLowerCase().replaceAll('’', "'") &&
                        <p className="muted small">词典原形 · <strong lang="en">{result.entry.word}</strong></p>}
                    {result.entry.phonetic && <p className="muted">/{result.entry.phonetic}/</p>}
                    <p className="dictionary-meaning">{result.entry.meaning}</p>
                    <p className="muted small">ECDICT 英汉词典</p>
                </> : <p className="muted" role="status">内置词典暂未收录这个词。</p>}

                {result.maimemo && <MaimemoHistory key={word} word={word} headword={result.entry?.word}/>}
                {contexts && contexts.items.length > 0 && <section className="word-contexts" aria-label="一词多境历史例句">
                    <div className="section-head small">
                        <strong>一词多境 · {storyCount} 篇历史短文</strong>
                        <span className="muted small">{contexts.items.length} 条原句</span>
                    </div>
                    {contexts.distinct_meanings.length >= 2 && <div className="polysemy-box" role="region" aria-label="多语境词义对比">
                        <span className="small muted">多语境词义对比：</span>
                        <div className="word-tray">
                            {contexts.distinct_meanings.map(meaning =>
                                <span key={meaning} className="polysemy-pill">{meaning}</span>)}
                        </div>
                    </div>}
                    <ul className="context-list">
                        {contexts.items.map((item, idx) => {
                            const storyHref = `/stories/${item.story_id}`;
                            const isCurrentStory = currentPath === storyHref;
                            return <li key={`${item.story_id}-${idx}`} className="context-card">
                                <div className="context-meta">
                                    <span className="context-meaning">
                                        {item.meaning ? <>语境词义：<strong>{item.meaning}</strong></> : <span className="muted">手动导入短文</span>}
                                    </span>
                                    {isCurrentStory
                                        ? <span className="muted small">当前短文 · {formatTime(item.created_at)}</span>
                                        : <a className="small" href={storyHref}>{item.story_title} <Icon name="open" size={14}/></a>}
                                </div>
                                <p className="context-en" lang="en">
                                    {item.segments.map((seg, sIdx) => seg.hit
                                        ? <mark key={sIdx}>{seg.text}</mark>
                                        : <span key={sIdx}>{seg.text}</span>)}
                                </p>
                                {item.zh && <p className="context-zh muted small">{item.zh}</p>}
                            </li>;
                        })}
                    </ul>
                </section>}
            </>}
    </dialog>;
}
