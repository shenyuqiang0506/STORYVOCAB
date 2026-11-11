import {useEffect, useState, type FormEvent} from 'react';
import {api, message} from './api';

const accountTypes = {guest: '访客', fixture: '模拟墨墨', token: '墨墨 Token', oidc: '墨墨登录', email: '邮箱账号', other: '未知'};
const modelModes = {fixture: '样例模式', compatible: '已配置', unavailable: '不可用'};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
});

type AdminSession = {enabled: boolean; authenticated: boolean};
type AdminOverview = {
    users: {
        total: number;
        page: number;
        has_more: boolean;
        items: Array<{id: string; type: keyof typeof accountTypes; created_at: string | null}>;
    };
    ai: {
        mode: keyof typeof modelModes;
        model: string | null;
        deep_thinking_model: string | null;
        history: Array<{name: string; generations: number}>;
    };
};

function Overview() {
    const [overview, setOverview] = useState<AdminOverview | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        const page = new URLSearchParams(window.location.search).get('page') ?? '1';
        void api<AdminOverview>(`/admin/overview?page=${encodeURIComponent(page)}`, {signal: controller.signal})
            .then(setOverview).catch(error => {
                if (!controller.signal.aborted) setError(message(error));
            });
        return () => controller.abort();
    }, []);

    if (error) return <p className="error" role="alert">{error} <a href="/admin">返回管理后台</a></p>;
    if (!overview) return <p className="empty" role="status">正在读取管理数据…</p>;

    const {users, ai} = overview;
    return <div className="columns">
        <section className="surface" aria-labelledby="admin-users">
            <div className="section-head">
                <h2 id="admin-users">用户</h2>
                <span className="count">共 {users.total} 位</span>
            </div>
            {users.items.length ? <table className="admin-table" aria-labelledby="admin-users">
                <thead><tr><th scope="col">用户编号</th><th scope="col">账户类型</th><th scope="col">创建时间</th></tr></thead>
                <tbody>{users.items.map(user => <tr key={user.id}>
                    <td><code>{user.id.slice(0, 12)}</code></td>
                    <td>{accountTypes[user.type]}</td>
                    <td>{user.created_at ? <time dateTime={user.created_at}>{dateFormat.format(new Date(user.created_at))}</time> : '—'}</td>
                </tr>)}</tbody>
            </table> : <p className="empty">当前页暂无用户。</p>}
            {(users.page > 1 || users.has_more) && <div className="button-row" aria-label="用户分页">
                {users.page > 1 && <a className="button subtle" href={`/admin?page=${users.page - 1}`}>上一页</a>}
                <span className="muted small">第 {users.page} 页</span>
                {users.has_more && <a className="button subtle" href={`/admin?page=${users.page + 1}`}>下一页</a>}
            </div>}
        </section>
        <section className="surface" aria-labelledby="admin-models">
            <div className="section-head">
                <h2 id="admin-models">AI 模型</h2>
                <span className="status">{modelModes[ai.mode]}</span>
            </div>
            <p>当前模型 <code>{ai.model ?? '未配置'}</code></p>
            {ai.deep_thinking_model && <p>深度思考 <code>{ai.deep_thinking_model}</code></p>}
            {ai.history.length ? <table className="admin-table" aria-label="模型生成记录">
                <thead><tr><th scope="col">模型</th><th scope="col">已保存短文</th></tr></thead>
                <tbody>{ai.history.map(model => <tr key={model.name}>
                    <td><code>{model.name}</code></td><td>{model.generations}</td>
                </tr>)}</tbody>
            </table> : <p className="empty">暂无模型生成记录。</p>}
        </section>
    </div>;
}

export function Admin() {
    const [session, setSession] = useState<AdminSession | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const controller = new AbortController();
        void api<AdminSession>('/admin/session', {signal: controller.signal}).then(setSession).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    async function login(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const access_key = new FormData(event.currentTarget).get('access_key');
        setError('');
        setBusy(true);
        try {
            await api('/admin/login', {body: {access_key}});
            setSession({enabled: true, authenticated: true});
        } catch (error) {
            setError(message(error));
        } finally {
            setBusy(false);
        }
    }

    async function logout() {
        setError('');
        setBusy(true);
        try {
            await api('/admin/logout', {body: {}});
            setSession({enabled: true, authenticated: false});
        } catch (error) {
            setError(message(error));
        } finally {
            setBusy(false);
        }
    }

    return <>
        <header className="page-header">
            <div className="section-head">
                <h1>管理后台</h1>
                {session?.authenticated &&
                    <button className="button subtle" type="button" disabled={busy} onClick={() => void logout()}>退出管理</button>}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
        </header>
        {session?.authenticated ? <Overview/> : session?.enabled ?
            <section className="surface admin-login">
                <form className="form-stack" onSubmit={event => void login(event)}>
                    <label>管理员密钥
                        <input name="access_key" type="password" autoComplete="current-password" maxLength={64} required/>
                    </label>
                    <button className="button primary" type="submit" disabled={busy}>{busy ? '正在登录…' : '登录'}</button>
                </form>
            </section> : session ? <p className="empty">管理后台尚未启用。</p> :
                !error && <p className="empty" role="status">正在检查管理员会话…</p>}
    </>;
}
