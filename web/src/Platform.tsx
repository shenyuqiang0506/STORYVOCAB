import {useEffect, useState} from 'react';
import {
    beijingDay, feedback, formatTime, masteryLabels, masteryLevels,
    type History, type Reviews, type Session, type Statistics
} from './api';
import {Icon} from './Icons';
import {Vocabulary} from './Vocabulary';
import type {sections} from './navigation';
import {sessionOwner} from './storage';
import {currentGoal, StudyGoal, type GoalUpdate} from './StudyGoal';
import {goalList, listProgress, lists, recommendWords, type ListId} from '../../shared/study-plan.mjs';
import {ListStatus, useExamWords} from './ExamWords';
import type {Snapshot} from './api';
import {ReadingDesk, DailyReading} from './ReadingDesk';
import {useResource} from './useResource';
import {UpdateNotice} from './Updates';
import {useGlobalJob, useResumeTodayJob} from './useGenerationJob';
import {useTodaySnapshot} from './useTodaySnapshot';
import {ExamLibraryLink, ExamPapers} from './ExamPapers';
import {MaimemoProgress} from './MaimemoProgress';

const dayLabel = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric', weekday: 'long'
});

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
                    <small>{item.reading_id ? '外刊精读' : item.source === 'import' ? '导入短文' : '生成短文'} · {item.input_words.length} 个目标词 · {formatTime(item.created_at)}</small>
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

function ExamProgress({id, reviews, snapshot}: {id: ListId; reviews: Reviews; snapshot: Snapshot | null}) {
    const index = useExamWords();
    if (!index) return <section className="desk-panel"><ListStatus/></section>;
    const list = lists.find(item => item.id === id)!;
    const {practiced, mastered, total} = listProgress(index, id, reviews.mastery);
    const recommended = recommendWords(index, id, snapshot?.items ?? [], reviews.mastery,
        new Set(snapshot?.recent_words), new Set(), false);
    return <section className="desk-panel exam-progress">
        <div className="desk-head">
            <h2>{list.label}词汇</h2>
            <a href={'/study/today?start=exam&list=' + id}>去选词 <Icon name="arrow" size={16}/></a>
        </div>
        <p className="exam-counts">已练 <strong>{practiced}</strong> / {total.toLocaleString('zh-CN')} 词 · 稳定掌握 <strong>{mastered}</strong> 词</p>
        <progress value={practiced} max={total} aria-label={list.label + '词表练习进度'}/>
        <div className="exam-recommendation">
            {recommended.length ? <>
                <p className="muted small">今天建议复习</p>
                <div className="due-preview">{recommended.slice(0, 4).map(word => <span lang="en" key={word}>{word}</span>)}</div>
            </> : <p className="muted small">没有匹配的难词，可以从词表随机抽 10 词练习。</p>}
        </div>
    </section>;
}

function Revision({value, status}: ReturnType<typeof useResource<Reviews>>) {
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

function Today({session, today, onGoalSave}: {
    session: Session; today: string; onGoalSave: (update: GoalUpdate) => void
}) {
    const {version} = useGlobalJob();
    const owner = sessionOwner(session);
    const reviews = useResource<Reviews>('/reviews');
    const list = goalList(currentGoal(session)?.exam);
    useResumeTodayJob(owner, today);
    const connected = session.mode !== 'email';
    const {snapshot, loading, syncing, studyError, refresh, refreshVersion} = useTodaySnapshot(connected, version);
    const items = snapshot?.items ?? [];
    const forget = items.filter(item => item.first_response === 'FORGET').length;
    const vague = items.filter(item => item.first_response === 'VAGUE').length;
    return <>
        <header className="today-cover">
            <div className="today-date">
                <time dateTime={today}><Icon name="calendar" size={16}/>{dayLabel.format(new Date(today))}</time>
                <StudyGoal session={session} today={today} onSave={onGoalSave}/>
            </div>
            <h1>今日学习</h1>
            <div className="today-summary">
                {!connected ? <p><a href="/account">连接墨墨</a> 同步今日词汇，也可以手动选词练习。</p>
                    : !snapshot && (loading || syncing) ? <p role="status">正在同步今日词汇…</p>
                    : items.length ? <p>{session.mode === 'fixture' ? '模拟反馈' : '墨墨已同步'} <b>{items.length}</b> 词
                        <span>忘记 <b>{forget}</b></span><span>模糊 <b>{vague}</b></span></p>
                    : !studyError && <p>今日暂无词汇。去选词页看看近期难词，或手动添加。</p>}
                {studyError && <p role="alert">{studyError} <a href="/account">管理连接</a></p>}
                {connected && <>
                    <MaimemoProgress key={refreshVersion} snapshot={snapshot}/>
                    <button type="button" className="text-button small" disabled={loading || syncing} onClick={refresh}>
                        {syncing ? '同步中…' : '刷新墨墨数据'}</button>
                </>}
            </div>
            <div className="button-row">
                <a href="/study/today" className="button primary">选词练习 <Icon name="arrow" size={18}/></a>
                <a href="/study/today?start=import" className="button subtle"><Icon name="paper" size={17}/>粘贴短文</a>
            </div>
        </header>
        <UpdateNotice/>
        {list && reviews.value && <ExamProgress id={list.id} reviews={reviews.value} snapshot={snapshot}/>}
        <DailyReading key={today + ':' + (snapshot?.synced_at ?? '') + ':' + session.goal_version}/>
        <div className="desk-columns"><RecentStories/><Revision {...reviews}/></div>
    </>;
}

function FeedbackSummary({stats}: {stats: Statistics}) {
    const counts = Object.entries(stats.counts).filter(([, count]) => count > 0);
    return <>
        <p className="report-summary muted">
            <span>记录 {stats.dates.length} 天</span>
            <span>已分类 {stats.sample_count} 条</span>
            {stats.missing > 0 && <span>未分类 {stats.missing} 条</span>}
        </p>
        {stats.sample_count > 0 && <>
            <div className="report-strip" aria-hidden="true">{counts.map(([key, count]) =>
                <i key={key} data-feedback={key} style={{flexGrow: count}}/>)}</div>
            <dl className="report-counts" aria-label="已分类反馈的数量和占比">{counts.map(([key, count]) =>
                <div key={key} data-feedback={key}>
                    <dt>{feedback[key] ?? '其他'}</dt>
                    <dd>{count} <span>{(100 * count / stats.sample_count).toFixed(1)}%</span></dd>
                </div>)}</dl>
        </>}
    </>;
}

const difficultPreviewSize = 5;

function DifficultWords({words}: {words: Statistics['difficult']}) {
    const [expanded, setExpanded] = useState(false);
    const visible = expanded ? words : words.slice(0, difficultPreviewSize);
    return <section className="report-difficult">
        <h3>近期难词</h3>
        <ul id="report-words">
            {visible.map(({spelling, forget, vague}) =>
                <li className="report-word" key={spelling}>
                    <strong lang="en">{spelling}</strong>
                    <span>{[forget && `忘记 ${forget} 天`, vague && `模糊 ${vague} 天`].filter(Boolean).join(' · ')}</span>
                </li>)}
        </ul>
        {words.length > difficultPreviewSize && <button type="button" className="preview-toggle"
            aria-controls="report-words" aria-expanded={expanded} onClick={() => setExpanded(open => !open)}>
            {expanded ? '收起' : `查看全部 ${words.length} 词`} <Icon name="back" size={16}/>
        </button>}
    </section>;
}

function Report() {
    const {value, status} = useResource<Statistics>('/stats/forget?days=30');
    return <section className="desk-panel study-report">
        <div className="desk-head"><h2>近 30 天墨墨反馈</h2><a href="/study/today">复习单词 <Icon name="arrow" size={16}/></a></div>
        {status}
        {value && (value.dates.length ? <>
            <FeedbackSummary stats={value}/>
            {value.difficult.length > 0 && <DifficultWords words={value.difficult}/>}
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

export function Platform({section, session, onGoalSave}: {
    section: typeof sections[number]; session: Session; onGoalSave: (update: GoalUpdate) => void
}) {
    const today = useBeijingDay();
    const {path, title, icon} = section;
    const preferred = goalList(currentGoal(session)?.exam);
    const canGenerate = session.generation.mode === 'compatible';
    return <div className="study-desk">
        {path === '/' ? <Today key={today} session={session} today={today} onGoalSave={onGoalSave}/> : <>
            <header className="desk-intro"><Icon name={icon} size={30}/><h1>{title}</h1>
                {path === '/exams' && <ExamLibraryLink/>}
                {path === '/vocabulary' && <a className="button subtle import-reading" href="/study/today">选词练习 <Icon name="arrow" size={16}/></a>}
                {path === '/reading' && <a className="button subtle import-reading" href="/study/today?start=import">
                    <Icon name="plus" size={16}/>导入文章</a>}
            </header>
            {path === '/vocabulary' ? <Vocabulary mode={session.mode}/> : path === '/report' ? <Report/> :
                path === '/reading' ? <ReadingDesk key={today} session={session}/> :
                path === '/exams' ? <ExamPapers owner={sessionOwner(session)} mode={session.mode}>
                    <section className="desk-panel module-intro">
                        <h2>分级阅读练习</h2>
                        <p>{canGenerate ? '选择词汇，按考试风格生成阅读短文。' : '从备考词表选词，导入自己的阅读材料练习。'}</p>
                        <div className="exam-links">{lists.map(list =>
                            <a key={list.id} href={'/study/today?start=exam&list=' + list.id}>
                                <strong>{list.style}{preferred?.id === list.id && <small>我的目标</small>}</strong>
                                <span>{canGenerate ? list.length + ' 词左右' : '选择词汇'} <Icon name="arrow" size={16}/></span>
                            </a>)}</div>
                    </section>
                    <RecentStories/>
                </ExamPapers> : <>
                    <section className="desk-panel module-intro">
                        <h2>逐句翻译练习</h2>
                        <p>打开短文，先试着自己翻译，再点击每句下方的遮罩核对译文。</p>
                        <a className="button primary" href="/study/today?start=import">导入双语短文 <Icon name="arrow"/></a>
                        <small>作文批改与长难句解析尚未开放。</small>
                    </section>
                    <RecentStories/>
            </>}
        </>}
    </div>;
}
