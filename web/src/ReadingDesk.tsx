import {useEffect, useRef, useState} from 'react';
import {api, message, type Session} from './api';
import {ReadingHistory} from './ReadingHistory';
import {Icon} from './Icons';
import {navigate, useLocation} from './router';
import {storyListChanged, useGlobalJob} from './useGenerationJob';
import {useResource} from './useResource';
import {useTodaySnapshot} from './useTodaySnapshot';
import './reading-desk.css';

const groups = {forget: '忘记', vague: '模糊', due: '待复练', wrong: '历史错词'};
type Pick = {
    issue?: {hour: string; repeat: boolean};
    id: string; provider: 'plos' | 'owid' | 'manual' | 'private'; level: string; difficulty: string;
    title: string; date: string; publication: string; topic: string; focus: string;
    guide: string; preview: string[]; matches: string[]; storyId?: string; word_count: number;
    minutes: number; weak_total: number; unknown_percent: number; hits: Record<keyof typeof groups, string[]>;
    progress: number; favorite: boolean; hit_forms: Record<string, string>;
};
type ReadingList = {items: Pick[]; next_issue_ms: number};

function useReadingList(key = '', includePrivate = false) {
    const [period, setPeriod] = useState(0);
    const result = useResource<ReadingList>(includePrivate ? '/reading?private=1' : '/reading', key + ':' + period);
    const {value} = result;
    useEffect(() => {
        if (!value?.next_issue_ms) return;
        const timer = setTimeout(() => setPeriod(n => n + 1), value.next_issue_ms + 500);
        return () => clearTimeout(timer);
    }, [value]);
    return result;
}
const tabs = [
    ['selected', '全部精选'], ['plos', 'PLOS'], ['owid', 'Our World in Data'], ['manual', '其他刊物'], ['private','我的导入']
] as const;
const shelves = [['all', '全部'], ['unread', '未读'], ['reading', '在读'], ['read', '已读'], ['saved', '收藏']] as const;
const shelfOf = (item: Pick) => !item.storyId || (item.provider === 'private' && !item.progress) ? 'unread' : item.progress === 10000 ? 'read' : 'reading';

function Metrics({item}: {item: Pick}) {
    return <small className="edition-stats">
        <span>{item.word_count} 词</span><span>约 {item.minutes} 分钟</span>
        <span>预计生词 {item.unknown_percent}%</span>
    </small>;
}

function MatchedWords({item, compact = false}: {item: Pick; compact?: boolean}) {
    if (!item.matches.length) return compact ? null : <div className="reading-words">
        <small>重点词</small>
        {item.preview.slice(0, 6).map(word => <span key={word} lang="en">{word}</span>)}
    </div>;
    const total = item.hits.forget.length + item.hits.vague.length;
    if (compact) {
        const words = total ? [...item.hits.forget, ...item.hits.vague] : item.matches;
        return <div className="daily-match">
            <b>{total ? `覆盖今日难词 ${total} / ${item.weak_total}` : `匹配 ${words.length} 个复习词`}</b>
            <span lang="en">{words.slice(0, 3).join(' · ')}{words.length > 3 && ' …'}</span>
        </div>;
    }
    const keys = (Object.keys(groups) as Array<keyof typeof groups>).filter(k => item.hits[k].length);
    return <div className="reading-match">
        <div className="match-counts">
            {total > 0 && <b>覆盖今日难词 {total} / {item.weak_total}</b>}
            {keys.map(k => <span key={k}>{groups[k]} {item.hits[k].length}</span>)}
        </div>
        <div className="reading-words">{keys.map(k => <WordGroup key={k} kind={k} words={item.hits[k]} forms={item.hit_forms}/>)}</div>
    </div>;
}

function WordGroup({kind, words, forms}: {
    kind: keyof typeof groups; words: string[]; forms: Record<string, string>;
}) {
    const [expanded, setExpanded] = useState(false);
    return <div className="word-group" data-kind={kind}>
        {(expanded ? words : words.slice(0, 5)).map(word =>
            <span key={word} lang="en" title={groups[kind]}>{word}
                {Object.hasOwn(forms, word) && <em> → {forms[word]}</em>}
            </span>)}
        {words.length > 5 && <button type="button" className="text-button" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '再看 ' + (words.length - 5) + ' 词'}</button>}
    </div>;
}

export function DailyReading() {
    const {value} = useReadingList();
    const first = value?.items[0];
    if (!first) return null;
    return <a className="desk-panel daily-reading" href="/reading">
        <div className="edition-meta">
            <b><Icon name="book"/>每日外刊</b>
            <span>{first.publication} · {first.topic} · {first.level} · {first.difficulty}</span>
            <span className="daily-link">查看外刊 <Icon name="arrow" size={16}/></span>
        </div>
        <strong>{first.title}</strong>
        <Metrics item={first}/>
        <MatchedWords item={first} compact/>
    </a>;
}

export function ReadingDesk({session}: {session: Session}) {
    const params = new URLSearchParams(useLocation().search);
    const {version} = useGlobalJob();
    const {snapshot} = useTodaySnapshot(session.mode !== 'email', version);
    const refreshKey = (snapshot?.synced_at ?? '') + ':' + (session.goal_version ?? 0);
    const {value, status} = useReadingList(refreshKey, true);
    const [opening, setOpening] = useState('');
    const [saving, setSaving] = useState('');
    const [favorites, setFavorites] = useState<Record<string, boolean>>({});
    const [error, setError] = useState('');
    const active = useRef(false);
    useEffect(() => {
        active.current = true;
        return () => {active.current = false;};
    }, []);

    async function open(item: Pick) {
        if (item.provider === 'private' && item.storyId) {
            navigate('/stories/' + item.storyId);
            return;
        }
        setOpening(item.id);
        setError('');
        try {
            const {id} = await api<{id: string}>('/reading/' + item.id + '/open', {body: {}});
            storyListChanged();
            if (active.current) navigate('/stories/' + id);
        } catch (e) {
            if (active.current) setError(message(e));
        } finally {
            if (active.current) setOpening('');
        }
    }

    const favorite = (item: Pick) => favorites[item.id] ?? item.favorite;
    async function toggle(item: Pick) {
        setSaving(item.id);
        setError('');
        try {
            const result = await api<{favorite: boolean}>('/reading/' + item.id + '/favorite',
                {body: {favorite: !favorite(item)}});
            setFavorites(prev => ({...prev, [item.id]: result.favorite}));
        } catch (e) {
            setError(message(e));
        } finally {
            setSaving('');
        }
    }

    const available = tabs.filter(([id]) => id === 'selected' || value?.items.some(item => item.provider === id));
    const tab = available.find(([id]) => id === params.get('source'))?.[0] ?? 'selected';
    const shelf = shelves.find(([id]) => id === params.get('shelf'))?.[0] ?? 'all';
    const topics = [...new Set(value?.items.map(item => item.topic))].sort((a, b) => a.localeCompare(b, 'zh'));
    const filters = [
        ['topic', '主题', topics],
        ['difficulty', '难度', ['基础', '进阶', '挑战']],
        ['level', '考试目标', ['四级', '六级', '考研', '雅思']]
    ] as const;
    function href(key: string, next: string) {
        const query = new URLSearchParams(params);
        if (!next || next === 'all' || next === 'selected') query.delete(key);
        else query.set(key, next);
        return '/reading' + (query.size ? '?' + query : '');
    }
    function select(key: string, next: string) {
        navigate(href(key, next), {replace: true, scroll: false});
    }
    const items = value?.items.filter(item =>
        (tab === 'selected' || item.provider === tab) &&
        (shelf === 'all' || (shelf === 'saved' ? favorite(item) : shelfOf(item) === shelf)) &&
        filters.every(([key]) => !params.get(key) || item[key] === params.get(key)));
    const view = params.get('view');
    const archive = view === 'mistakes' || view === 'history';
    const issue = !params.size && items?.find(item => item.issue);
    return <>
        {issue && issue.issue && <section className="reading-issue">
            <div>
                <span>{issue.issue.hour}:00 · {issue.issue.repeat ? '往期精选' : '本期新读'} · {issue.level}</span>
                <strong>{issue.title}</strong>
            </div>
            <button className="button subtle" disabled={!!opening} onClick={() => void open(issue)}>
                {issue.storyId ? '接着读' : '读这篇'} <Icon name="arrow" size={16}/>
            </button>
        </section>}
        <nav className="journal-tabs" aria-label="外刊来源">
            {available.map(([id, label]) => <a key={id} href={archive ? '/reading' + (id === 'selected' ? '' : '?source=' + id) : href('source', id)}
                aria-current={!archive && tab === id ? 'page' : undefined}>{label}</a>)}
            <a href="/reading?view=history" aria-current={view === 'history' ? 'page' : undefined}>阅读历史</a>
            <a href="/reading?view=mistakes" aria-current={view === 'mistakes' ? 'page' : undefined}>外刊错题本</a>
        </nav>
        {archive ? <ReadingHistory key={view} mistakes={view === 'mistakes'}/> : <>
        <section className="reading-filters" aria-label="筛选外刊">
            <div className="switches">{shelves.map(([id, label]) =>
                <button key={id} aria-pressed={shelf === id} onClick={() => select('shelf', id)}>{label}</button>)}</div>
            <div className="journal-selects">
                {filters.map(([key, label, options]) => <select key={key} aria-label={label} value={params.get(key) ?? ''}
                    onChange={e => select(key, e.target.value)}>
                    <option value="">全部{label}</option>
                    {options.map(o => <option key={o}>{o}</option>)}
                </select>)}
            </div>
            {params.size > 0 && <a className="text-button" href="/reading">清空筛选</a>}
        </section>
        <div className="journal-info">
            <span aria-live="polite">{items && '共 ' + items.length + ' 篇'}</span>
            <details><summary>难度与生词比例怎么算？</summary>
                <p>难度按文中长词的比例估算。考试目标优先采用编辑分级，未分级的文章按难度推荐。</p>
                <p>预计生词包括今日难词、待复练词、尚未掌握的错词，以及参考词表之外的长词。按不同词汇估算，专有名词也可能计入。未设置考试目标时参考四级词表。</p>
            </details>
        </div>
        <div className="editorial-list">
            {status}
            {error && <p className="error" role="alert">{error}</p>}
            {items?.length === 0 && <p className="desk-panel journal-empty">
                {shelf === 'saved' ? '这里还没有符合条件的收藏。点击文章右上角的书签即可收藏。' : '暂无符合条件的外刊，试试其他筛选条件。'}
            </p>}
            {items?.map((item, i) => <article key={item.id} className={'desk-panel editorial' + (i ? '' : ' featured')}>
                <div className="edition-meta">
                    <b>{item === value?.items[0] && '今日推荐 · '}{item.topic} · {item.level} · {item.difficulty}</b>
                    <button className="edition-save" disabled={!!saving} aria-pressed={favorite(item)}
                        aria-label={favorite(item) ? '取消收藏' : '收藏'} onClick={() => void toggle(item)}>
                        <Icon name="bookmark" size={19}/>{favorite(item) ? '已收藏' : '收藏'}
                    </button>
                </div>
                <h2>{item.title}</h2>
                <small>{item.publication} · {item.date}</small>
                <p className="reading-guide">{item.guide}</p>
                <MatchedWords item={item}/>
                <footer>
                    <div><Metrics item={item}/>
                        <small>{item.focus}{item.storyId && (item.progress === 10000 ? ' · 已读' :
                            item.progress ? ' · 已读 ' + Math.max(1, Math.floor(item.progress / 100)) + '%' : ' · 在读')}</small>
                    </div>
                    <button type="button" disabled={!!opening} onClick={() => void open(item)}
                        className={i ? 'button subtle' : 'button primary'}>
                        {opening === item.id ? '打开中…' : shelfOf(item) === 'unread' ? '开始精读' : '继续精读'} <Icon name="arrow" size={16}/>
                    </button>
                </footer>
            </article>)}
        </div>
        </>}
    </>;
}
