import {useEffect, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Account, Login} from './Account';
import {Admin} from './Admin';
import {api, formatTime, message, type History, type Session} from './api';
import {Practice} from './Practice';
import {markStoryHandled, sessionOwner} from './storage';
import {Study} from './Study';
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
                <a className="brand" href={mode ? '/study/today' : '/'}><span className="brand-mark"
                                                                              aria-hidden>词</span><span>词境 <small>STORYVOCAB</small></span></a>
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
        <footer className="footer"><span>词境 · STORYVOCAB</span><span>从每日反馈开始复习</span><a
            href="/admin">管理后台</a></footer>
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
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);
    const owner = sessionOwner(session);
    useEffect(() => {
        const controller = new AbortController();
        void api<History>(`/generations?page=${page}`, {signal: controller.signal}).then(setHistory).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, [page]);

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
            <p>重开已保存的短文，查看或继续练习。</p></header>
        <section className="surface" aria-label="历史短文">
            {error && <p className="error" role="alert">{error}</p>}
            {!error && !history?.items.length &&
                <p className="empty">{history ? '当前页暂无短文。' : '正在加载历史…'}</p>}
            {!!history?.items.length && <ul className="history-list">{history.items.map(item => <li key={item.id}>
                <a href={`/stories/${item.id}`}>
                    <div><strong>{item.title}</strong><span
                        className="muted small">{item.input_words.join(' · ')}</span></div>
                    <span className="muted small">{formatTime(item.created_at)}</span>
                </a>
                <button className="text-button history-delete" type="button" aria-label={`删除 ${item.title}`}
                        disabled={deleting !== null} onClick={() => void deleteStory(item.id, item.title)}>
                    {deleting === item.id ? '删除中…' : '删除'}
                </button>
            </li>)}</ul>}
            <div className="button-row">{page > 1 &&
                <a className="button subtle" href={`/history?page=${page - 1}`}>上一页</a>}
                {history?.has_more && <a className="button subtle" href={`/history?page=${page + 1}`}>下一页</a>}</div>
        </section>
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
        void api<Session>('/auth/session', {signal: controller.signal}).then(setSession).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    if (!session) return <Shell session={null}><p className={error ? 'error' : 'empty'}
                                                  role={error ? 'alert' : 'status'}>{error || '正在连接词境服务…'}</p>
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
