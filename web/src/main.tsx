import {useEffect, useMemo, useState, type ReactNode} from 'react';
import {BrandMark} from './Icons';
import {createRoot} from 'react-dom/client';
import {normalizeWord} from '../../shared/cloze.mjs';
import {Account, Login} from './Account';
import {Admin} from './Admin';
import {
    api,
    formatTime,
    initialSession,
    masteryLabels,
    masteryLevels,
    message,
    type History,
    type MasteryLevel,
    type Reviews,
    type Session
} from './api';
import {Dictionary} from './Dictionary';
import {Practice} from './Practice';
import {markStoryHandled, sessionOwner} from './storage';
import {Study} from './Study';
import {UpdateButton} from './Updates';
import './styles.css';

const path = window.location.pathname;
const query = new URLSearchParams(window.location.search);
const modeNames = {email: '邮箱账号', fixture: '模拟墨墨', token: '已连接墨墨', oidc: '已连接墨墨'};

function Shell({session, children}: { session: Session | null; children: ReactNode }) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const announcement = session?.announcement ?? null;
    const dismissKey = announcement ? `storyvocab:banner:${announcement}` : '';
    const [dismissed, setDismissed] = useState(() => {
        try {
            return Boolean(dismissKey && sessionStorage.getItem(dismissKey) === '1');
        } catch {
            return false;
        }
    });
    const mode = session?.mode;

    useEffect(() => {
        try {
            setDismissed(Boolean(dismissKey && sessionStorage.getItem(dismissKey) === '1'));
        } catch {
            setDismissed(false);
        }
    }, [dismissKey]);

    async function logout() {
        setBusy(true);
        try {
            await api('/auth/logout', {body: {}});
            window.location.assign('/');
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    return <>
        <header className="topbar">
            <div className="topbar-inner">
                <a className="brand" href={mode ? '/study/today' : '/'}><BrandMark/><span>词境 <small>STORYVOCAB</small></span></a>
                {mode && <nav aria-label="主导航"><a href="/study/today"
                                                     aria-current={path === '/study/today' ? 'page' : undefined}>今日选词</a><a
                    href="/history" aria-current={path === '/history' ? 'page' : undefined}>练习历史</a></nav>}
                {mode && <div className="account">
                    <a href="/account" aria-current={path === '/account' ? 'page' : undefined}>
                        {session.email ? '账号' : '绑定邮箱'}
                    </a>
                    <span className="status">{modeNames[mode]}</span>
                    <button className="text-button" type="button" disabled={busy} onClick={() => void logout()}>退出
                    </button>
                </div>}
            </div>
        </header>
        {announcement && !dismissed && <div className="site-banner" role="region" aria-label="站点公告">
            <div className="site-banner-inner">
                <span>{announcement}</span>
                <button type="button" className="text-button" onClick={() => {
                    setDismissed(true);
                    try {
                        sessionStorage.setItem(dismissKey, '1');
                    } catch {
                    }
                }}>关闭
                </button>
            </div>
        </div>}
        <main className="wrap">{error && <p className="error" role="alert">{error}</p>}{children}</main>
        <footer className="footer">
            <span>词境 · STORYVOCAB</span>
            <span>从每日反馈开始复习</span>
            <div className="button-row"><UpdateButton/><a href="/admin">管理后台</a></div>
        </footer>
    </>;
}

function MockLogin() {
    const state = query.get('state');
    const callback = `/api/auth/maimemo/callback?state=${encodeURIComponent(state ?? '')}`;
    return <section className="surface login-card centered">
        <p className="eyebrow">SAMPLE AUTHORIZATION</p><h1>模拟墨墨授权</h1>
        <p>词境将使用示例数据展示今日词汇和首次反馈。</p>
        <a className="button primary" href={`${callback}&code=fixture`}>同意并返回词境</a>
        <a className="button subtle" href={`${callback}&error=access_denied`}>取消授权</a>
    </section>;
}

function HistoryPage({session}: { session: Session }) {
    const page = Math.max(1, Number(query.get('page')) || 1);
    const [history, setHistory] = useState<History | null>(null);
    const [reviews, setReviews] = useState<Reviews | null>(null);
    const [activeTier, setActiveTier] = useState<MasteryLevel | null>(null);
    const [lookup, setLookup] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);
    const owner = sessionOwner(session);
    useEffect(() => {
        const controller = new AbortController();
        void api<History>(`/generations?page=${page}`, {signal: controller.signal}).then(setHistory).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        void api<Reviews>('/reviews', {signal: controller.signal}).then(data => {
            if (!controller.signal.aborted) setReviews(data);
        }).catch(() => {
        });
        return () => controller.abort();
    }, [page]);

    const masteryByKey = useMemo(() => new Map(
        (reviews?.mastery ?? []).map(item => [item.key, item])
    ), [reviews]);
    const tierWords = activeTier ? (reviews?.mastery ?? []).filter(item => item.level === activeTier) : [];

    async function deleteStory(id: string, title: string) {
        if (!window.confirm(`永久删除「${title}」及其练习成绩？`)) return;
        setError('');
        setDeleting(id);
        try {
            await api(`/generations/${id}/delete`, {body: {}});
            markStoryHandled(owner, id);
            if (history?.items.length === 1 && page > 1 && !history.has_more) {
                window.location.assign(`/history?page=${page - 1}`);
            } else {
                window.location.reload();
            }
        } catch (error) {
            setError(message(error));
            setDeleting(null);
        }
    }

    return <>
        <header className="page-header"><p className="eyebrow">YOUR STORIES</p><h1>练习历史</h1>
            <p>重开已保存的短文，或点击任意已练单词查看一词多境与掌握度。</p></header>
        {reviews && reviews.mastery_counts.total > 0 && <section className="surface mastery-panel" aria-label="个人词库掌握度">
            <div className="section-head mastery-head">
                <div>
                    <h2 className="mastery-title">个人词库掌握度 · 共 {reviews.mastery_counts.total} 词</h2>
                    <p className="muted small">点击下方档位筛选单词，点击单词查看历史原句与多语境词义</p>
                </div>
            </div>
            <div className="mastery-tiers" role="group" aria-label="掌握度梯队">
                {masteryLevels.map(level => {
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
                        <strong className="mastery-tier-count">{reviews.mastery_counts[level]}<small>词</small></strong>
                    </button>;
                })}
            </div>
            {activeTier && <div className="mastery-drawer">
                {tierWords.length > 0 ? <div className="word-tray">
                    {tierWords.map(item => <button key={item.key} type="button" className="word-chip"
                                                   onClick={() => setLookup(item.word)}>
                        <i className="mastery-dot" data-level={item.level} aria-hidden="true"/>
                        <span lang="en">{item.word}</span>
                        <small className="muted">{Math.round(item.accuracy * 100)}%</small>
                    </button>)}
                </div> : <p className="muted small">该档位当前暂无单词。</p>}
            </div>}
        </section>}
        <section className="surface" aria-label="历史短文">
            {error && <p className="error" role="alert">{error}</p>}
            {!error && !history?.items.length &&
                <p className="empty">{history ? '当前页暂无短文。' : '正在加载历史…'}</p>}
            {!!history?.items.length && <ul className="history-list">{history.items.map(item => <li key={item.id}>
                <div className="history-entry">
                    <div className="history-row-top">
                        <a className="history-title-link" href={`/stories/${item.id}`}>
                            <strong>{item.title}</strong>
                        </a>
                        <div className="history-meta-actions">
                            <span className="muted small">{formatTime(item.created_at)}</span>
                            <button className="text-button history-delete" type="button" aria-label={`删除 ${item.title}`}
                                    disabled={deleting !== null} onClick={() => void deleteStory(item.id, item.title)}>
                                {deleting === item.id ? '删除中…' : '删除'}
                            </button>
                        </div>
                    </div>
                    <div className="history-words">
                        {item.input_words.map(word => {
                            const m = masteryByKey.get(normalizeWord(word));
                            return <button key={word} type="button" className="history-word-tag"
                                           title={m ? `${masteryLabels[m.level]}（正确率 ${Math.round(m.accuracy * 100)}%）· 点击查看一词多境` : '点击查看词典与一词多境'}
                                           onClick={() => setLookup(word)}>
                                {m && <i className="mastery-dot" data-level={m.level} aria-hidden="true"/>}
                                <span lang="en">{word}</span>
                            </button>;
                        })}
                    </div>
                </div>
            </li>)}</ul>}
            <div className="button-row">{page > 1 &&
                <a className="button subtle" href={`/history?page=${page - 1}`}>上一页</a>}
                {history?.has_more && <a className="button subtle" href={`/history?page=${page + 1}`}>下一页</a>}</div>
        </section>
        {lookup && <Dictionary key={lookup} word={lookup} close={() => setLookup(null)}/>}
    </>;
}

function App() {
    const [session, setSession] = useState<Session | null>(null);
    const [error, setError] = useState('');

    async function refreshSession() {
        setSession(await api<Session>('/auth/session'));
    }

    useEffect(() => {
        const controller = new AbortController();
        void initialSession<Session>('/auth/session', controller.signal).then(setSession).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    if (!session) return <Shell session={null}><p className={error ? 'error' : 'empty'}
                                                  role={error ? 'alert' : 'status'}>{error || '正在连接词境服务…'}
        {error && <> <button type="button" className="text-button" onClick={() => window.location.reload()}>刷新页面</button></>}
    </p>
    </Shell>;
    if (path === '/login/mock' && session.email) return <Shell session={session}><MockLogin/></Shell>;
    const story = path.match(/^\/stories\/([0-9a-f]{24})$/);
    const hasResetToken = Boolean(query.get('reset_token')?.trim());
    const next = path === '/history' || path === '/account' || story ? `${path}${window.location.search}` : '/study/today';
    if (!session.mode || hasResetToken || (path === '/login' && !session.email)) {
        return <Shell session={session}><Login session={session} next={next}/></Shell>;
    }
    if (path === '/account' || path === '/login' || (path === '/' && query.has('auth'))) {
        return <Shell session={session}><Account session={session} onRefresh={refreshSession}/></Shell>;
    }
    return <Shell session={session}>
        {path === '/' || path === '/study/today' ? <Study session={session}/> : path === '/history' ?
            <HistoryPage session={session}/> : story ?
                <Practice id={story[1]} session={session}/> :
                <p className="empty">找不到这个页面。<a href="/study/today">返回今日选词</a></p>}
    </Shell>;
}

createRoot(document.getElementById('root')!).render(path === '/admin' ? <Admin/> : <App/>);
