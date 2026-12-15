import {useEffect, useState, type FormEvent} from 'react';
import {api, ApiError, message} from './api';
import './admin.css';

const accountTypes = {
    guest: '访客',
    fixture: '模拟墨墨',
    token: '墨墨 Token',
    oidc: '墨墨登录',
    email: '邮箱账号',
    other: '未知'
};
const modelModes = {fixture: '样例模式', compatible: '已配置', unavailable: '不可用'};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const clockFormat = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', timeStyle: 'medium'});
const number = new Intl.NumberFormat('zh-CN');
const chartColors = ['#216955', '#77b5a1', '#e3b768', '#64829c', '#aa8880', '#a5b685'];

type AdminSession = { enabled: boolean; enrolled: boolean; authenticated: boolean };
type AdminOverview = {
    users: {
        total: number;
        page: number;
        has_more: boolean;
        items: Array<{ id: string; type: keyof typeof accountTypes; created_at: string | null }>;
    };
    ai: {
        mode: keyof typeof modelModes;
        model: string | null;
        deep_thinking_model: string | null;
        history: Array<{ name: string; generations: number }>;
    };
};

const icons = {
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    exit: 'M10 4H4v16h6m0-8h11m-4-4 4 4-4 4',
    refresh: 'M20 10a8 8 0 1 0-.8 6M20 4v6h-6',
    search: 'M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5L21 21',
    key: 'M14 14a6 6 0 1 0-4-4L3 17v4h4v-3h3zM16 8h.1',
    eye: 'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    hidden: 'M3 3l18 18M9 5.5q7-2 13 6.5l-3 4M6 7l-4 5q8 12 16 5M10 10a3 3 0 0 0 4 4',
    users: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20a7 5 0 0 1 14 0M16 4a4 4 0 0 1 0 8m2 3q4 1 4 5',
    book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
    layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
};

function Icon({name}: {name: keyof typeof icons}) {
    return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={icons[name]}/>
    </svg>;
}

function Summary({data, total}: {data: AdminOverview; total: number}) {
    const {users, ai} = data;
    return <div className="admin-panel admin-summary">
        <div className="admin-metric">
            <span><Icon name="users"/>用户总数</span>
            <strong>{number.format(users.total)}<small>位</small></strong>
        </div>
        <div className="admin-metric">
            <span><Icon name="book"/>已保存 AI 短文</span>
            <strong>{number.format(total)}<small>篇</small></strong>
        </div>
        <section className="admin-models" aria-labelledby="admin-models">
            <h2 id="admin-models"><Icon name="layers"/>AI 模型
                <span className="admin-mode" data-mode={ai.mode}>{modelModes[ai.mode]}</span>
            </h2>
            <dl>
                <dt>当前模型</dt><dd>{ai.model ?? '未配置'}</dd>
                {ai.deep_thinking_model && <><dt>深度思考</dt><dd>{ai.deep_thinking_model}</dd></>}
            </dl>
        </section>
    </div>;
}

function ModelUsage({history, total}: {history: AdminOverview['ai']['history']; total: number}) {
    let offset = 0;
    const segments = history.map(({name, generations}, index) => {
        const share = generations / total * 100;
        const segment = {name, generations, share, offset, color: chartColors[index % chartColors.length]};
        offset += share;
        return segment;
    });

    return <section className="admin-panel admin-usage" aria-labelledby="admin-usage">
        <h2 id="admin-usage">短文生成分布</h2>
        {total ? <>
            <div className="admin-ring" aria-hidden="true">
                <svg viewBox="0 0 100 100">
                    {segments.map(({name, share, offset, color}) =>
                        <circle key={name} cx="50" cy="50" r="42" pathLength="100" fill="none" strokeWidth="12"
                                stroke={color} strokeDasharray={`${share} 100`} strokeDashoffset={-offset}/>)}
                </svg>
                <strong>{history.length}</strong>个模型
            </div>
            <table className="admin-breakdown" aria-label="各模型已保存的 AI 短文">
                <thead><tr><th scope="col">模型</th><th scope="col">占比</th><th scope="col">篇数</th></tr></thead>
                <tbody>{segments.map(({name, generations, share, color}) => <tr key={name}>
                    <th scope="row">
                        <svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" rx="3" fill={color}/></svg>
                        {name}
                    </th>
                    <td>{share < 0.1 ? '<0.1' : Number(share.toFixed(1))}%</td>
                    <td>{number.format(generations)}</td>
                </tr>)}</tbody>
            </table>
        </> : <p className="admin-empty">暂无已保存的 AI 短文。</p>}
    </section>;
}

function UserList({users}: {users: AdminOverview['users']}) {
    const [query, setQuery] = useState('');
    const filter = query.trim().toLowerCase();
    const items = users.items.filter(user => user.id.slice(0, 12).includes(filter));

    return <section className="admin-panel admin-users" aria-labelledby="admin-users">
        <div className="admin-panel-head">
            <h2 id="admin-users">用户列表</h2>
            <div className="admin-search">
                <Icon name="search"/>
                <input type="search" placeholder="查找本页用户编号" aria-label="查找本页用户编号"
                       value={query} onChange={event => setQuery(event.target.value)}/>
            </div>
        </div>
        {items.length ? <div className="admin-records" role="region" aria-label="用户记录" tabIndex={0}>
            <table className="admin-table" aria-labelledby="admin-users">
                <thead>
                <tr>
                    <th scope="col">用户编号</th>
                    <th scope="col">账户类型</th>
                    <th scope="col">创建时间<small>（北京时间）</small></th>
                </tr>
                </thead>
                <tbody>{items.map(user => <tr key={user.id}>
                    <td><code>{user.id.slice(0, 12)}</code></td>
                    <td><span className="admin-type" data-type={user.type}>{accountTypes[user.type]}</span></td>
                    <td>{user.created_at ? <time
                        dateTime={user.created_at}>{dateFormat.format(new Date(user.created_at))}</time> : '—'}</td>
                </tr>)}</tbody>
            </table>
        </div> : <div className="admin-empty" role="status">
            {filter ? <>本页未找到匹配的编号。<button type="button" onClick={() => setQuery('')}>清除搜索</button></>
                : users.page > 1 ? <a href="/admin">本页暂无用户，返回首页</a> : '暂无用户。'}
        </div>}
        <div className="admin-pager" role="group" aria-label="用户分页">
            <span aria-live="polite">{filter ? '本页匹配' : '本页'} {items.length} 位</span>
            {users.page > 1 ? <a href={`/admin?page=${users.page - 1}`}>上一页</a> : <button disabled>上一页</button>}
            <span>第 {users.page} 页</span>
            {users.has_more ? <a href={`/admin?page=${users.page + 1}`}>下一页</a> : <button disabled>下一页</button>}
        </div>
    </section>;
}

function Overview() {
    const [overview, setOverview] = useState<AdminOverview | null>(null);
    const [updated, setUpdated] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!loading) return;
        const controller = new AbortController();
        const page = new URLSearchParams(window.location.search).get('page') ?? '1';
        void api<AdminOverview>(`/admin/overview?page=${encodeURIComponent(page)}`, {signal: controller.signal})
            .then(data => {
                setOverview(data);
                setUpdated(clockFormat.format(new Date()));
                setError('');
            }).catch(error => {
                if (!controller.signal.aborted) {
                    setOverview(null);
                    setError(message(error));
                }
            }).finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [loading]);

    const total = overview?.ai.history.reduce((sum, model) => sum + model.generations, 0) ?? 0;
    return <>
        <div className="admin-heading">
            <h1>数据概览</h1>
            <span aria-live="polite">{overview && `更新于 ${updated}`}</span>
            <button type="button" disabled={loading} onClick={() => setLoading(true)}>
                <Icon name="refresh"/>{loading ? '刷新中' : '刷新'}
            </button>
        </div>
        {overview ? <>
            <Summary data={overview} total={total}/>
            <div className="admin-grid">
                <UserList users={overview.users}/>
                <ModelUsage history={overview.ai.history} total={total}/>
            </div>
        </> : loading ? <div className="admin-loading" role="status" aria-label="正在读取管理数据"/>
            : <p className="error" role="alert">{error} <a href="/admin">返回管理后台</a></p>}
    </>;
}

type AdminChallenge = {
    challenge: string;
    expires_in: number;
    setup: {qr: string; secret: string};
};

function Login({enrolled, onLogin}: {enrolled: boolean; onLogin: () => void}) {
    const [visible, setVisible] = useState(false);
    const [pending, setPending] = useState<AdminChallenge | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const setup = pending?.setup;
    const needsCode = enrolled || !!pending;

    useEffect(() => {
        if (!pending) return;
        const timer = window.setTimeout(() => {
            setPending(null);
            setError('验证已超时，请重新输入管理员密钥。');
        }, pending.expires_in * 1000);
        return () => window.clearTimeout(timer);
    }, [pending]);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const form = event.currentTarget;
        const fields = new FormData(form);
        setBusy(true);
        setError('');
        try {
            if (!needsCode) {
                const result = await api<AdminChallenge>('/admin/challenge', {body: {access_key: fields.get('access_key')}});
                setVisible(false);
                setPending(result);
                return;
            }
            await api('/admin/login', {body: {challenge: pending?.challenge, code: fields.get('code')}});
            onLogin();
        } catch (error) {
            if (error instanceof ApiError && (error.code === 'admin_already_enrolled' || error.code === 'admin_enrollment_required')) {
                window.location.reload();
                return;
            }
            if (pending && error instanceof ApiError && error.code === 'admin_challenge_expired') {
                setPending(null);
            } else if (needsCode) {
                form.reset();
                form.querySelector('input')?.focus();
            }
            setError(message(error));
        } finally {
            setBusy(false);
        }
    }

    return <form className="admin-panel admin-login" onSubmit={submit}>
        <div className="admin-cover">
            <svg viewBox="0 0 440 140" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
                <circle cx="352" cy="54" r="23" fill="#f6d793"/>
                <path d="M0 115Q85 62 174 95T340 82T460 65V150H0Z" fill="#6da58b"/>
                <path d="M0 101Q80 128 200 81T440 111V150H0Z" fill="#43846f"/>
                <path d="M0 84Q116 74 208 117T440 74V150H0Z" fill="#235d50"/>
                <path d="M0 128C190 108 253 174 440 91V150H0Z" fill="#174639"/>
            </svg>
            <h1>{enrolled ? '管理员登录' : '绑定验证器'}</h1>
        </div>
        <div className="admin-fields">
            {needsCode ? <>
                {setup ? <div className="admin-enroll">
                    <p>打开 Google Authenticator，点「+」扫描二维码，再输入应用显示的验证码。</p>
                    <img src={setup.qr} alt="Google Authenticator 绑定二维码" width="216" height="216"/>
                    <details>
                        <summary>无法扫码？手动输入设置密钥</summary>
                        <p>账号名称填「StoryVocab」，类型选「基于时间」。请勿分享此密钥。</p>
                        <code>{setup.secret}</code>
                    </details>
                </div> : <p className="admin-instruction">打开 Google Authenticator，输入「StoryVocab」显示的 6 位验证码。</p>}
                <label htmlFor="admin-code">动态验证码</label>
                <input id="admin-code" type="text" name="code" inputMode="numeric" autoComplete="one-time-code"
                       pattern="[0-9]{6}" maxLength={6} required autoFocus={!setup} placeholder="000000"
                       aria-invalid={!!error} aria-describedby={error ? 'admin-error' : undefined}/>
            </> : <>
                <label htmlFor="admin-key">管理员密钥</label>
                <div className="admin-key">
                    <Icon name="key"/>
                    <input id="admin-key" name="access_key" type={visible ? 'text' : 'password'}
                           placeholder="请输入管理员密钥" autoComplete="current-password" maxLength={64}
                           aria-invalid={!!error} aria-describedby={error ? 'admin-error' : undefined} required/>
                    <button type="button" aria-label={visible ? '隐藏密钥' : '显示密钥'} onClick={() => setVisible(!visible)}>
                        <Icon name={visible ? 'hidden' : 'eye'}/>
                    </button>
                </div>
            </>}
            {error && <p id="admin-error" className="error" role="alert">{error}</p>}
            <button className="admin-submit" type="submit" disabled={busy}>
                {busy ? '正在验证…' : setup ? '确认绑定并登录' : enrolled ? '验证并登录' : '下一步'}<Icon name="arrow"/>
            </button>
            {pending ? <div className="admin-restart">
                <button type="button" disabled={busy} onClick={() => { setPending(null); setError(''); }}>返回上一步</button>
                <span>请在 5 分钟内完成验证</span>
            </div> : enrolled ? <p>验证码只能使用一次，刚退出时请等待新码。</p>
                : <p>首次绑定 Google Authenticator 需要管理员密钥。</p>}
        </div>
    </form>;
}

export function Admin() {
    const [session, setSession] = useState<AdminSession | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        document.title = '管理后台 · 词境';
        const controller = new AbortController();
        void api<AdminSession>('/admin/session', {signal: controller.signal}).then(setSession).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    async function logout() {
        setError('');
        setBusy(true);
        try {
            await api('/admin/logout', {body: {}});
            setSession({enabled: true, enrolled: true, authenticated: false});
        } catch (error) {
            setError(message(error));
        } finally {
            setBusy(false);
        }
    }

    return <div className="admin">
        <header className="admin-bar">
            <div className="admin-width">
                <a href="/" className="brand"><span className="brand-mark" aria-hidden>词</span>词境</a>
                <span>管理后台</span>
                <a href="/study/today">返回学习端</a>
                {session?.authenticated && <button type="button" disabled={busy} onClick={() => void logout()}>
                    <Icon name="exit"/>退出管理
                </button>}
            </div>
        </header>
        {session?.authenticated ? <main className="admin-width admin-dashboard">
            {error && <p className="error" role="alert">{error}</p>}
            <Overview/>
        </main> : <main className="admin-auth">
            {session?.enabled ? <Login enrolled={session.enrolled} onLogin={() => setSession({...session, enrolled: true, authenticated: true})}/> :
                session ? <p className="empty">管理后台尚未启用。</p> :
                    error ? <p className="error" role="alert">{error} <a href="/admin">重新连接</a></p> :
                        <p role="status">正在检查管理员会话…</p>}
        </main>}
    </div>;
}
