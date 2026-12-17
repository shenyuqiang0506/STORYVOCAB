import {Suspense, useEffect, useState} from 'react';
import {
    api, beijingDay, feedback, formatTime, masteryLabels, masteryLevels, message,
    type History, type MasteryLevel, type Reviews, type Session, type Statistics
} from './api';
import {Icon} from './Icons';
import {ChunkBoundary, lazyWithRetry} from './lazy';
import {useLocation} from './router';
import type {sections} from './navigation';
import {sessionOwner} from './storage';
import {StudyGoal} from './StudyGoal';
import {UpdateNotice} from './Updates';
import {useGlobalJob, useResumeTodayJob} from './useGenerationJob';
import {useTodaySnapshot} from './useTodaySnapshot';

const Dictionary = lazyWithRetry(() => import('./Dictionary').then(mod => ({default: mod.Dictionary})));
const dayLabel = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long'
});

function useResource<T>(path: string) {
    const {version} = useGlobalJob();
    const [value, setValue] = useState<T>();
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setError('');
        api<T>(path, {signal}).then(result => {
            if (!signal.aborted) setValue(result);
        }).catch(err => {
            if (!signal.aborted) setError(message(err));
        });
        return () => controller.abort();
    }, [path, version, attempt]);
    const status = error ? <p className="muted" role="alert">{error} <button className="text-button"
        onClick={() => setAttempt(n => n + 1)}>重试</button></p> :
        !value && <p className="muted" role="status">正在加载…</p>;
    return {value, status};
}

function RecentStories() {
    const {value, status} = useResource<History>('/generations?page=1');
    return <section className="desk-panel recent-stories">
        <div className="desk-head">
            <h2>最近练习</h2>
            <a href="/history">全部历史 <Icon name="arrow" size={16}/></a>
        </div>
        {status}
        {value && (value.items.length ? value.items.slice(0, 4).map(item =>
            <a key={item.id} className="recent-story" href={'/stories/' + item.id}>
                <span className="story-symbol"><Icon name={item.source === 'import' ? 'paper' : 'book'} size={22}/></span>
                <span>
                    <strong>{item.title}</strong>
                    <small>{item.source === 'import' ? '导入短文' : '生成短文'} · {item.input_words.length} 个目标词 · {formatTime(item.created_at)}</small>
                </span>
                <Icon name="back" size={16}/>
            </a>) : <div className="first-story">
                <Icon name="book" size={36}/>
                <h3>从第一篇短文开始</h3>
                <p>选两个想复习的词，或粘贴一篇自己的文章。</p>
                <a className="button subtle" href="/study/today">开始练习 <Icon name="arrow" size={16}/></a>
            </div>)}
    </section>;
}

function MasterySummary({reviews}: {reviews: Reviews}) {
    const counts = reviews.mastery_counts;
    return <section className="desk-panel">
        <div className="desk-head">
            <h2>词库掌握度</h2>
            <a href="/vocabulary">共 {counts.total} 词 <Icon name="arrow" size={16}/></a>
        </div>
        {counts.total ? <>
            <div className="level-strip" aria-hidden="true">{masteryLevels.map(level =>
                counts[level] > 0 && <i key={level} className="mastery-dot" data-level={level}
                                       style={{flexGrow: counts[level]}}/>)}</div>
            <div className="level-links">{masteryLevels.map(level =>
                <a key={level} href={'/vocabulary?level=' + level}>
                    <i className="mastery-dot" data-level={level}/>{masteryLabels[level]}<strong>{counts[level]}</strong>
                </a>)}</div>
        </> : <p className="muted">完成挖空练习后，这里会显示每个词的掌握情况。</p>}
    </section>;
}

function Revision() {
    const {value, status} = useResource<Reviews>('/reviews');
    return <aside className="revision">
        <section className="desk-panel">
            <div className="desk-head">
                <h2><Icon name="bolt" size={21}/>错词闪练</h2>
                {value && <span>今日待复练 <b>{value.due.length}</b> 词</span>}
            </div>
            {status}
            {value && <>
                {value.due.length > 0 ? <div className="due-preview">
                    {value.due.slice(0, 3).map(word => <span key={word} lang="en">{word}</span>)}
                    {value.due.length > 3 && <small>+{value.due.length - 3}</small>}
                </div> : <p className="muted">{value.next_date ? '下次复练在 ' + value.next_date + '。'
                    : '今天没有待复练的词。答错的词会在这里提醒你复习。'}</p>}
                {value.flash_available > 0 ? <a className="button primary" href="/study/today?start=flash">
                    开始闪练 <Icon name="arrow" size={16}/></a> :
                    value.due.length > 0 && <a className="button subtle" href="/study/today">去选词复练</a>}
            </>}
        </section>
        {value && <MasterySummary reviews={value}/>}
    </aside>;
}

function Today({session, today}: {session: Session; today: string}) {
    const {version} = useGlobalJob();
    const owner = sessionOwner(session);
    useResumeTodayJob(owner, today);
    const connected = session.mode !== 'email';
    const {snapshot, loading, syncing, studyError, refresh} = useTodaySnapshot(connected, version);
    const items = snapshot?.items ?? [];
    const forget = items.filter(item => item.first_response === 'FORGET').length;
    const vague = items.filter(item => item.first_response === 'VAGUE').length;
    return <>
        <header className="today-cover">
            <div className="today-date">
                <time dateTime={today}><Icon name="calendar" size={16}/>{dayLabel.format(new Date(today))}</time>
                <StudyGoal owner={owner} today={today}/>
            </div>
            <h1>今日学习</h1>
            <div className="today-summary">
                {!connected ? <p><a href="/account">连接墨墨</a> 同步今日词汇，也可以手动选词练习。</p>
                    : !snapshot && (loading || syncing) ? <p role="status">正在同步今日词汇…</p>
                    : items.length ? <p>{session.mode === 'fixture' ? '模拟反馈' : '墨墨已同步'} <b>{items.length}</b> 词
                        <span>忘记 <b>{forget}</b></span><span>模糊 <b>{vague}</b></span></p>
                    : !studyError && <p>今天还没有同步到词汇，可以手动选词或导入短文。</p>}
                {snapshot?.possibly_incomplete && <small>今日反馈可能不完整。</small>}
                {studyError && <p role="alert">暂时无法同步今日词汇。 <button type="button" className="text-button"
                    disabled={syncing} onClick={refresh}>重试</button></p>}
            </div>
            <div className="button-row">
                <a href="/study/today" className="button primary">选词练习 <Icon name="arrow" size={18}/></a>
                <a href="/study/today?start=import" className="button subtle"><Icon name="paper" size={17}/>粘贴短文</a>
            </div>
        </header>
        <UpdateNotice/>
        <div className="desk-columns"><RecentStories/><Revision/></div>
    </>;
}

function Vocabulary() {
    const {value, status} = useResource<Reviews>('/reviews');
    const [word, setWord] = useState('');
    const [query, setQuery] = useState('');
    const tier = new URLSearchParams(useLocation().search).get('level') as MasteryLevel;
    const level = masteryLevels.includes(tier) ? tier : null;
    const search = query.trim().toLowerCase();
    const items = value?.mastery.filter(item => (!level || item.level === level) &&
        item.word.toLowerCase().includes(search));
    return <section className="desk-panel">
        <div className="desk-head"><h2>已练词汇</h2><a href="/study/today">选词练习 <Icon name="arrow" size={16}/></a></div>
        {status}
        {value && <>
            <div className="vocab-filter">
                <a href="/vocabulary" aria-current={!level ? 'page' : undefined}>全部 {value.mastery_counts.total}</a>
                {masteryLevels.map(key => <a key={key} href={'/vocabulary?level=' + key}
                    aria-current={level === key ? 'page' : undefined}>{masteryLabels[key]} {value.mastery_counts[key]}</a>)}
                <input type="search" aria-label="搜索已练词汇" placeholder="搜索已练词汇" value={query}
                       onChange={e => setQuery(e.target.value)}/>
            </div>
            <div className="word-tray">{items?.length ? items.map(item => <button className="word-chip"
                key={item.key} onClick={() => setWord(item.word)}>
                <i className="mastery-dot" data-level={item.level}/>{item.word}
            </button>) : <p className="muted">{value.mastery_counts.total ?
                '没有匹配的单词。' : '完成第一次挖空练习后，就可以在这里查看单词和历史原句。'}</p>}</div>
        </>}
        {word && <ChunkBoundary key={word} onDismiss={() => setWord('')}>
            <Suspense fallback={null}><Dictionary word={word} close={() => setWord('')}/></Suspense>
        </ChunkBoundary>}
    </section>;
}

function Report() {
    const {value, status} = useResource<Statistics>('/stats/forget?days=30');
    return <section className="desk-panel">
        <div className="desk-head"><h2>近 30 天墨墨反馈</h2><a href="/study/today">复习单词 <Icon name="arrow" size={16}/></a></div>
        {status}
        {value && (value.dates.length ? <>
            <p className="muted">有记录的天数 {value.dates.length} 天 · 已分类 {value.sample_count} 条 · 未分类 {value.missing} 条</p>
            <dl className="report-counts">{Object.entries(value.counts).map(([key, count]) =>
                <div key={key}><dt>{feedback[key] ?? '其他'}</dt><dd>{count}</dd></div>)}</dl>
            {!!value.difficult.length && <><h3>近期难词</h3>{value.difficult.map(item =>
                <div className="report-word" key={item.spelling}><strong>{item.spelling}</strong>
                    <span>忘记 {item.forget} 天 · 模糊 {item.vague} 天</span></div>)}</>}
        </> : <p className="muted">还没有墨墨反馈记录。<a href="/account">查看墨墨连接</a></p>)}
    </section>;
}

function useBeijingDay() {
    const [today, setToday] = useState(beijingDay);
    useEffect(() => {
        const check = () => setToday(beijingDay());
        const timer = window.setTimeout(check, Date.parse(today + 'T00:00:00+08:00') + 86400000 - Date.now() + 100);
        document.addEventListener('visibilitychange', check);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', check);
        };
    }, [today]);
    return today;
}

export function Platform({section, session}: {section: typeof sections[number]; session: Session}) {
    const today = useBeijingDay();
    const {path, title, icon} = section;
    const exam = path === '/exams' && session.generation.mode === 'compatible';
    return <div className="study-desk">
        {path === '/' ? <Today key={today} session={session} today={today}/> : <>
            <header className="desk-intro"><Icon name={icon} size={30}/><h1>{title}</h1></header>
            {path === '/vocabulary' ? <Vocabulary/> : path === '/report' ? <Report/> : <>
                <section className="desk-panel module-intro">
                    {path === '/reading' ? <>
                        <h2>用自己的文章精读</h2>
                        <p>粘贴英文原文，选出想练的词。逐句查看译文，再用原文做挖空练习。</p>
                        <a className="button primary" href="/study/today?start=import">导入文章 <Icon name="arrow"/></a>
                        <small>外刊文章库与个性化推荐尚未开放。</small>
                    </> : path === '/exams' ? <>
                        <h2>{exam ? '考研英语阅读' : '练习阅读词汇'}</h2>
                        <p>{exam ? '选择目标词，生成一篇考研风格的阅读短文。' : '导入一段阅读材料，选择目标词做挖空练习。'}</p>
                        <a className="button primary" href={exam ? '/study/today?start=exam' : '/study/today?start=import'}>
                            {exam ? '选择考研阅读词汇' : '导入阅读材料'} <Icon name="arrow"/></a>
                        <small>真题答题与限时考试尚未开放。</small>
                    </> : <>
                        <h2>逐句翻译练习</h2>
                        <p>打开短文，先试着自己翻译，再点击每句下方的遮罩核对译文。</p>
                        <a className="button primary" href="/study/today?start=import">导入双语短文 <Icon name="arrow"/></a>
                        <small>作文批改与长难句解析尚未开放。</small>
                    </>}
                </section>
                <RecentStories/>
            </>}
        </>}
    </div>;
}
