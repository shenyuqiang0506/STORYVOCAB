import {useEffect, useRef, useState} from 'react';
import {api, message, type Session} from './api';
import {Icon} from './Icons';
import {navigate, useLocation} from './router';
import {storyListChanged, useGlobalJob} from './useGenerationJob';
import {useResource} from './useResource';
import {useTodaySnapshot} from './useTodaySnapshot';
import './reading-desk.css';

type Pick = {
    id: string; provider: 'plos' | 'owid' | 'manual'; level?: string; title: string; date: string; publication: string; topic: string; focus: string;
    guide: string; preview: string[]; matches: string[]; storyId?: string; word_count: number
};
type ReadingList = {items: Pick[]};
const tabs = [
    ['selected', '全部精选'], ['plos', 'PLOS'], ['owid', 'Our World in Data'], ['manual', '其他刊物']
] as const;

export function DailyReading() {
    const {value} = useResource<ReadingList>('/reading');
    const first = value?.items[0];
    if (!first) return null;
    return <a className="desk-panel daily-reading" href="/reading">
        <b><Icon name="book"/>每日外刊</b>
        <strong>{first.title}</strong>
        <span>{first.topic} · {first.word_count} 词{first.matches.length > 0 && ' · 命中 ' + first.matches.length + ' 个难词'}</span>
        <Icon name="arrow"/>
    </a>;
}

export function ReadingDesk({session}: {session: Session}) {
    const source = new URLSearchParams(useLocation().search).get('source');
    const {version} = useGlobalJob();
    const {snapshot} = useTodaySnapshot(session.mode !== 'email', version);
    const refreshKey = (snapshot?.synced_at ?? '') + ':' + (session.goal_version ?? 0);
    const {value, status} = useResource<ReadingList>('/reading', refreshKey);
    const [opening, setOpening] = useState('');
    const [error, setError] = useState('');
    const active = useRef(false);
    useEffect(() => {
        active.current = true;
        return () => {active.current = false;};
    }, []);

    async function open(item: Pick) {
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

    const available = tabs.filter(([id]) => id === 'selected' || value?.items.some(item => item.provider === id));
    const tab = available.find(([id]) => id === source)?.[0] ?? 'selected';
    const items = value?.items.filter(item => tab === 'selected' || item.provider === tab);
    return <>
        <nav className="journal-tabs" aria-label="外刊来源">
            {available.map(([id, label]) => <a key={id} href={id === 'selected' ? '/reading' : '/reading?source=' + id}
                aria-current={tab === id ? 'page' : undefined}>{label}</a>)}
        </nav>
        <div className="editorial-list">
            {status}
            {error && <p className="error" role="alert">{error}</p>}
            {items?.map((item, i) => <article key={item.id} className={'desk-panel editorial' + (i ? '' : ' featured')}>
                <div className="edition-meta">
                    <b>{!i ? '今日推荐 · ' : ''}{item.topic}{item.level && ' · ' + item.level}</b>
                    <span>{item.publication} · {item.date}</span>
                </div>
                <h2>{item.title}</h2>
                <p className="reading-guide">{item.guide}</p>
                <div className="reading-words">
                    <small>{item.matches.length ? '今日难词' : '重点词'}</small>
                    {(item.matches.length ? item.matches : item.preview).map(word => <span key={word} lang="en">{word}</span>)}
                </div>
                <footer>
                    <small>{item.focus} · {item.word_count} 词 · 约 {Math.ceil(item.word_count / 110)} 分钟</small>
                    <button type="button" disabled={!!opening} onClick={() => void open(item)}
                        className={i ? 'button subtle' : 'button primary'}>
                        {opening === item.id ? '打开中…' : item.storyId ? '继续精读' : '开始精读'} <Icon name="arrow" size={16}/>
                    </button>
                </footer>
            </article>)}
        </div>
    </>;
}
