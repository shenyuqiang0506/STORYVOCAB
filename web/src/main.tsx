import {useEffect, useState, type FormEvent, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Admin} from './Admin';
import {api, formatTime, message, type History, type Session} from './api';
import {Practice} from './Practice';
import {Study} from './Study';
import './styles.css';

const path = window.location.pathname;
const query = new URLSearchParams(window.location.search);
const modeNames = {guest: '本地访客', fixture: '模拟墨墨', token: '已连接墨墨', oidc: '已连接墨墨'};
const authErrors = new Map([['invalid', '授权请求已过期或已使用，请重新登录。'], ['cancelled', '已取消本次授权。'], ['exchange', '无法完成授权，请重新登录。']]);

function Shell({session, children}: { session: Session | null; children: ReactNode }) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const mode = session?.mode;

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
                {mode && <div className="account"><span className="status">{modeNames[mode]}</span>
                    <button className="text-button" type="button" disabled={busy} onClick={() => void logout()}>退出
                    </button>
                </div>}
            </div>
        </header>
        <main className="wrap">{error && <p className="error" role="alert">{error}</p>}{children}</main>
        <footer className="footer"><span>词境 · STORYVOCAB</span><span>从每日反馈开始复习</span><a href="/admin">管理后台</a></footer>
    </>;
}

function Login({session}: { session: Session }) {
    const [token, setToken] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(authErrors.get(query.get('auth') ?? '') ?? '');

    async function start(mode: 'guest' | 'token') {
        setError('');
        setBusy(true);
        try {
            await api(mode === 'guest' ? '/auth/guest' : '/auth/maimemo/token', {body: token.trim() && mode === 'token' ? {token: token.trim()} : {}});
            window.location.assign(path === '/history' ? `/history${window.location.search}` : '/study/today');
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void start('token');
    }

    return <div className="login-layout">
        <div className="login-intro">
            <p className="eyebrow">STORYVOCAB / 学习工作台</p>
            <h1>把今天的单词<br/>写进一篇短文</h1>
            <p>从墨墨的「忘记」和「模糊」里挑选需要复习的词。读一遍，再试着填回去。</p>
            <div className="login-example" aria-hidden><span className="eyebrow">一段挖空练习</span><p lang="en">Art
                helps Mia <span>02</span> a quiet Saturday.</p></div>
        </div>
        <section className="surface login-card">
            <p className="eyebrow">01 / 登录</p><h2>进入词境</h2>
            <a className="button primary"
               href="/api/auth/maimemo/start">{session.auth_mode === 'oidc' ? '使用墨墨登录' : '使用墨墨登录（模拟）'}</a>
            <p className="muted small">{session.auth_mode === 'oidc' ? '在墨墨完成授权后，词境会打开今日选词页。' : '本机模拟授权回跳。用真实墨墨数据时，请从官方页面获取 Token。'}</p>
            <a className="button subtle" href={session.token_page} target="_blank" rel="noreferrer">打开墨墨官方 Token
                页面 ↗</a>
            <details>
                <summary>连接墨墨 Token</summary>
                <form className="form-stack inset" onSubmit={submit}>
                    <label>墨墨 Token<input type="password" autoComplete="off" value={token}
                                            onChange={event => setToken(event.target.value)} maxLength={4096}
                                            required={!session.env_token}/></label>
                    {session.env_token && <p className="muted small">留空可使用本机已配置的 Token。</p>}
                    <button className="button primary" type="submit"
                            disabled={busy}>{busy ? '正在连接…' : '验证并进入'}</button>
                </form>
            </details>
            <button className="text-button" type="button" disabled={busy}
                    onClick={() => void start('guest')}>{session.mode ? '返回选词页' :
                session.can_resume_guest ? '继续访客练习' : '以访客身份练习'}</button>
            {error && <p className="error" role="alert">{error}</p>}
        </section>
    </div>;
}

function MockLogin() {
    const state = query.get('state');
    const callback = `/api/auth/maimemo/callback?state=${encodeURIComponent(state ?? '')}`;
    return <section className="surface login-card centered">
        <p className="eyebrow">LOCAL AUTHORIZATION</p><h1>模拟墨墨授权</h1>
        <p>词境将使用示例数据展示今日词汇和首次反馈。</p>
        <a className="button primary" href={`${callback}&code=fixture`}>同意并返回词境</a>
        <a className="button subtle" href={`${callback}&error=access_denied`}>取消授权</a>
    </section>;
}

function HistoryPage() {
    const page = Math.max(1, Number(query.get('page')) || 1);
    const [history, setHistory] = useState<History | null>(null);
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState<string | null>(null);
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
                    <div><strong>{item.title}</strong><span className="muted small">{item.input_words.join(' · ')}</span></div>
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
    useEffect(() => {
        const controller = new AbortController();
        void api<Session>('/auth/session', {signal: controller.signal}).then(setSession).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    if (path === '/login/mock') return <Shell session={session}><MockLogin/></Shell>;
    if (!session) return <Shell session={null}><p className={error ? 'error' : 'empty'}
                                                  role={error ? 'alert' : 'status'}>{error || '正在连接本机服务…'}</p>
    </Shell>;
    if (path === '/' || !session.mode) return <Shell session={session}><Login session={session}/></Shell>;
    const story = path.match(/^\/stories\/([0-9a-f]{24})$/);
    return <Shell session={session}>
        {path === '/study/today' ? <Study session={session}/> : path === '/history' ? <HistoryPage/> : story ?
            <Practice id={story[1]} canBrowseCards={session.can_browse_cards} canWrite={session.can_write}/> :
            <p className="empty">找不到这个页面。<a href="/study/today">返回今日选词</a></p>}
    </Shell>;
}

createRoot(document.getElementById('root')!).render(path === '/admin' ? <Shell session={null}><Admin/></Shell> : <App/>);
