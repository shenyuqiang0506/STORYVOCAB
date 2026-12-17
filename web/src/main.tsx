import {Suspense, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {normalizeWord} from '../../shared/cloze.mjs';
import {Account, Login} from './Account';
import {
    api,
    bindSession,
    clearClientCaches,
    sessionSignal,
    formatTime,
    initialSession,
    masteryLabels,
    masteryLevels,
    message,
    prefetchInitialData,
    type History,
    type MasteryLevel,
    type Reviews,
    type Session
} from './api';
import {BrandMark, Icon} from './Icons';
import {sectionFor, sections} from './navigation';
import {ExamWordsProvider} from './ExamWords';
import {Platform} from './Platform';
import {ChunkBoundary, lazyWithRetry} from './lazy';
import {Practice} from './Practice';
import {navigate, useLocation} from './router';
import {sessionOwner} from './storage';
import {Study} from './Study';
import './styles.css';
import './platform.css';
import {UpdateButton} from './Updates';
import {
    dismissReadyJobStory, handleJobStory, onJobPage, openReadyJobStory, resetGlobalJob, storyListChanged, useGlobalJob
} from './useGenerationJob';

const Admin = lazyWithRetry(() => import('./Admin').then(mod => ({default: mod.Admin})));
const Dictionary = lazyWithRetry(() => import('./Dictionary').then(mod => ({default: mod.Dictionary})));

const modeNames = {email: '邮箱账号', fixture: '模拟墨墨', token: '已连接墨墨', oidc: '已连接墨墨'};

function Shell({path, session, children}: { path: string; session: Session | null; children: ReactNode }) {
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
            resetGlobalJob();
            clearClientCaches();
            window.location.assign('/');
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    const menu = useRef<HTMLDetailsElement>(null);
    useEffect(() => {
        if (menu.current) menu.current.open = false;
        function close(event: Event) {
            if (menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
        }
        document.addEventListener('pointerdown', close);
        document.addEventListener('focusin', close);
        return () => {
            document.removeEventListener('pointerdown', close);
            document.removeEventListener('focusin', close);
        };
    }, [path]);
    const job = useGlobalJob();
    const owner = session ? sessionOwner(session) : '';
    const offPage = job.owner === owner && !onJobPage(job.studyHref);
    const showOffPageRunning = offPage && Boolean(job.id);
    const showOffPageReady = offPage && Boolean(job.readyStoryId);
    const showOffPageError = offPage && Boolean(job.error);

    return <>
        <header className="topbar">
            <div className="topbar-inner">
                <a className="brand" href="/"><BrandMark/><span>词境 <small>STORYVOCAB</small></span></a>
                {mode && <nav className="study-nav" aria-label="主导航">
                    {sections.map(item => <a key={item.path} href={item.path}
                        aria-current={(path === '/study/today' ? '/' : path) === item.path ? 'page' : undefined}>
                        <Icon name={item.icon}/>{item.title}
                    </a>)}
                </nav>}
                {mode && <div className="user-actions">
                    <a href="/history" aria-current={path === '/history' ? 'page' : undefined}>
                        <Icon name="history" size={17}/>练习历史
                    </a>
                    <details ref={menu} className="user-menu" onKeyDown={event => {
                        if (event.key === 'Escape') {
                            event.currentTarget.open = false;
                            event.currentTarget.querySelector('summary')?.focus();
                        }
                    }}>
                        <summary aria-label="账号菜单"><Icon name="user" size={19}/></summary>
                        <div>
                            <span>{modeNames[mode]}</span>
                            <a href="/account" aria-current={path === '/account' ? 'page' : undefined}
                               onClick={() => { if (menu.current) menu.current.open = false; }}>
                                <Icon name="user" size={16}/>{session.email ? '账号设置' : '绑定邮箱'}
                            </a>
                            <button type="button" disabled={busy} onClick={() => void logout()}>
                                <Icon name="exit" size={16}/>退出登录
                            </button>
                        </div>
                    </details>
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
        {showOffPageRunning && <div className="site-banner" role="status" aria-label="后台生成进度">
            <div className="site-banner-inner">
                <span>后台生成短文中 · {job.progress || '正在准备…'}</span>
                <a href={job.studyHref || '/study/today'}>查看进度</a>
            </div>
        </div>}
        {showOffPageReady && <div className="site-banner" role="status" aria-label="短文生成完成">
            <div className="site-banner-inner">
                <span>新短文已生成并保存到练习历史。</span>
                <div className="button-row">
                    <button type="button" className="text-button" onClick={openReadyJobStory}>立即打开</button>
                    <button type="button" className="text-button" onClick={dismissReadyJobStory}>稍后</button>
                </div>
            </div>
        </div>}
        {showOffPageError && <div className="site-banner" role="alert" aria-label="后台生成提示">
            <div className="site-banner-inner">
                <span>短文生成未完成：{job.error}</span>
                <button type="button" className="text-button" onClick={dismissReadyJobStory}>关闭</button>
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

function MockLogin({search}: { search: string }) {
    const state = new URLSearchParams(search).get('state');
    const callback = `/api/auth/maimemo/callback?state=${encodeURIComponent(state ?? '')}`;
    return <section className="surface login-card centered">
        <p className="eyebrow">SAMPLE AUTHORIZATION</p><h1>模拟墨墨授权</h1>
        <p>词境将使用示例数据展示今日词汇和首次反馈。</p>
        <a className="button primary" href={`${callback}&code=fixture`}>同意并返回词境</a>
        <a className="button subtle" href={`${callback}&error=access_denied`}>取消授权</a>
    </section>;
}

function HistoryPage({session, search}: { session: Session; search: string }) {
    const page = useMemo(() => Math.max(1, Number(new URLSearchParams(search).get('page')) || 1), [search]);
    const [history, setHistory] = useState<History | null>(null);
    const [reviews, setReviews] = useState<Reviews | null>(null);
    const [activeTier, setActiveTier] = useState<MasteryLevel | null>(null);
    const [lookup, setLookup] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);
    const active = useRef(false);
    useEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);
    const jobVersion = useGlobalJob().version;
    const owner = sessionOwner(session);

    useEffect(() => {
        const controller = new AbortController();
        setError('');
        void api<History>(`/generations?page=${page}`, {signal: controller.signal}).then(data => {
            if (!controller.signal.aborted) setHistory(data);
        }).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        void api<Reviews>('/reviews', {signal: controller.signal}).then(data => {
            if (!controller.signal.aborted) setReviews(data);
        }).catch(() => {
        });
        return () => controller.abort();
    }, [page, jobVersion]);

    const masteryByKey = useMemo(() => new Map(
        (reviews?.mastery ?? []).map(item => [item.key, item])
    ), [reviews]);
    const tierWords = useMemo(
        () => activeTier ? (reviews?.mastery ?? []).filter(item => item.level === activeTier) : [],
        [reviews, activeTier]
    );

    async function deleteStory(id: string, title: string) {
        if (!window.confirm(`永久删除「${title}」及其练习成绩？`)) return;
        setError('');
        setDeleting(id);
        try {
            await api(`/generations/${id}/delete`, {body: {}});
            handleJobStory(owner, id);
            storyListChanged();
            if (!active.current) return;
            setDeleting(null);
            if (history?.items.length === 1 && page > 1 && !history.has_more) {
                navigate(`/history?page=${page - 1}`, {replace: true});
            } else {
                setHistory(prev => prev ? {...prev, items: prev.items.filter(item => item.id !== id)} : prev);
            }
        } catch (error) {
            setError(message(error));
            setDeleting(null);
        }
    }

    return <>
        <header className="page-header"><p className="eyebrow">YOUR STORIES</p><h1>练习历史</h1>
            <p>重开已保存的短文，或点击任意已练单词查看一词多境与掌握度。</p></header>
        {reviews && reviews.mastery_counts.total > 0 &&
            <section className="surface mastery-panel" aria-label="个人词库掌握度">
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
                            <strong
                                className="mastery-tier-count">{reviews.mastery_counts[level]}<small>词</small></strong>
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
                            <button className="text-button history-delete" type="button"
                                    aria-label={`删除 ${item.title}`}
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
        {lookup && <ChunkBoundary key={lookup} onDismiss={() => setLookup(null)}>
            <Suspense fallback={null}>
                <Dictionary key={lookup} word={lookup} close={() => setLookup(null)}/>
            </Suspense>
        </ChunkBoundary>}
    </>;
}

function App() {
    const {pathname: path, search} = useLocation();
    const query = useMemo(() => new URLSearchParams(search), [search]);
    const [session, setSession] = useState<Session | null>(null);
    const [error, setError] = useState('');

    async function refreshSession() {
        const next = await api<Session>('/auth/session');
        bindSession(next);
        setSession(next);
    }

    useEffect(() => {
        const controller = new AbortController();
        void initialSession<Session>('/auth/session', controller.signal).then(initial => {
            if (controller.signal.aborted) return;
            bindSession(initial);
            if (initial.mode) prefetchInitialData(window.location.pathname, window.location.search, initial.mode);
            setSession(initial);
        }).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    useEffect(() => {
        if (!session) return;
        let controller: AbortController | undefined;
        function reload() {
            resetGlobalJob();
            clearClientCaches();
            window.location.reload();
        }
        function verify() {
            if (document.hidden) return;
            controller?.abort();
            controller = new AbortController();
            const {signal} = controller;
            void api<Session>('/auth/session', {signal}).then(next => {
                if (!signal.aborted && (next.session_tag !== session?.session_tag ||
                    next.email !== session?.email || next.mode !== session?.mode)) reload();
                else if (!signal.aborted && (next.goal_version ?? 0) > (session?.goal_version ?? 0)) {
                    setSession(prev => prev && prev.session_tag === next.session_tag &&
                        (next.goal_version ?? 0) > (prev.goal_version ?? 0)
                        ? {...prev, study_goal: next.study_goal, goal_version: next.goal_version} : prev);
                }
            }).catch(() => {
                // A transient network failure cannot authorize a stale write.
            });
        }
        function onStorage(event: StorageEvent) {
            if (event.key === sessionSignal) verify();
        }
        function onShow(event: PageTransitionEvent) {
            if (event.persisted) verify();
        }
        window.addEventListener('focus', verify);
        window.addEventListener('pageshow', onShow);
        window.addEventListener('storage', onStorage);
        window.addEventListener(sessionSignal, reload);
        document.addEventListener('visibilitychange', verify);
        if (path === '/account') verify();
        return () => {
            controller?.abort();
            window.removeEventListener('focus', verify);
            window.removeEventListener('pageshow', onShow);
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(sessionSignal, reload);
            document.removeEventListener('visibilitychange', verify);
        };
    }, [session, path]);

    const story = path.match(/^\/stories\/([0-9a-f]{24})$/);
    const selection = path === '/study/today' || (path === '/' && Boolean(query.get('review')));
    const section = sectionFor(path);
    const hasResetToken = Boolean(query.get('reset_token')?.trim());
    const isLoginView = !session?.mode || hasResetToken || (path === '/login' && !session?.email);
    const isAccountView = !isLoginView && (path === '/account' || path === '/login' || (path === '/' && query.has('auth')));

    useEffect(() => {
        if (!session || isLoginView) {
            document.title = '词境 · StoryVocab';
        } else if (path === '/login/mock' && session.email) {
            document.title = '模拟墨墨授权 · 词境';
        } else if (isAccountView) {
            document.title = '账号设置 · 词境';
        } else if (path === '/history') {
            document.title = '练习历史 · 词境';
        } else if (selection) {
            document.title = query.get('review') ? '错词复练 · 词境' : '今日选词 · 词境';
        } else if (section) {
            document.title = section.title + ' · 词境';
        } else if (!story) {
            document.title = '词境 · StoryVocab';
        }
    }, [session, path, query, isLoginView, isAccountView, story, selection, section]);

    if (!session) return <Shell path={path} session={null}><p className={error ? 'error' : 'empty'}
                                                              role={error ? 'alert' : 'status'}>{error || '正在连接词境服务…'}
        {error && <> <button type="button" className="text-button" onClick={() => window.location.reload()}>刷新页面</button></>}
    </p>
    </Shell>;
    if (path === '/login/mock' && session.email) return <Shell path={path} session={session}><MockLogin search={search}/></Shell>;
    const next = section || selection || path === '/history' || path === '/account' || story
        ? path + (hasResetToken ? '' : search) : '/';
    if (isLoginView) {
        return <Shell path={path} session={session}>
            <Login session={session} next={next} onRefresh={refreshSession}/>
        </Shell>;
    }
    if (isAccountView) {
        return <Shell path={path} session={session}><Account session={session} onRefresh={refreshSession}/></Shell>;
    }
    return <Shell path={path} session={session}>
        <ExamWordsProvider>
        {selection ? <Study session={session}/> : section ?
            <Platform key={section.path + ':' + sessionOwner(session)} section={section} session={session}
                onGoalSave={update => setSession(prev => prev && prev.session_tag === session.session_tag &&
                    update.goal_version >= (prev.goal_version ?? 0) ? {...prev, ...update} : prev)}/> : path === '/history' ?
            <HistoryPage key={search} session={session} search={search}/> : story ?
                <Practice key={story[1]} id={story[1]} session={session}/> :
                <p className="empty">找不到这个页面。<a href="/">返回今日学习</a></p>}
        </ExamWordsProvider>
    </Shell>;
}

createRoot(document.getElementById('root')!).render(
    window.location.pathname === '/admin' ? (
        <ChunkBoundary>
            <Suspense fallback={<main className="wrap"><p className="empty" role="status">正在加载管理后台…</p></main>}>
                <Admin/>
            </Suspense>
        </ChunkBoundary>
    ) : <App/>
);
