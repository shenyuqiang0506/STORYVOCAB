import {useState, type FormEvent} from 'react';
import {api, message, type Session} from './api';

const authErrors = new Map([
    ['invalid', '墨墨授权已失效，请重新连接。'],
    ['cancelled', '已取消本次墨墨授权。'],
    ['exchange', '无法完成墨墨授权，请重试。'],
    ['study_scope', '墨墨授权未获得今日词汇读取权限。请重新授权或手动连接 Token。'],
    ['email_required', '请用邮箱登录后，在账号页连接墨墨。']
]);

function authError() {
    const code = new URLSearchParams(window.location.search).get('auth');
    return authErrors.get(code ?? '');
}

function EmailForm({intent, next}: { intent: 'login' | 'register' | 'upgrade'; next: string }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const registering = intent !== 'login';

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        setError('');
        setBusy(true);
        try {
            await api(registering ? '/auth/email/register' : '/auth/email/login', {
                body: {email: fields.get('email'), password: fields.get('password'), keep_history: intent === 'upgrade'}
            });
            window.location.assign(next);
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    return <form className="form-stack" onSubmit={submit}>
        <label>邮箱<input name="email" type="email" autoComplete="username" maxLength={254} required/></label>
        <label>密码<input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'}
                        minLength={registering ? 12 : undefined} maxLength={128} required/></label>
        {registering && <p className="muted small">密码至少 12 个字符。</p>}
        <button className="button primary" type="submit" disabled={busy}>
            {busy ? '请稍候…' : intent === 'upgrade' ? '绑定邮箱并保留历史' : registering ? '注册' : '登录'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

function TokenForm({legacy, connected, envToken, next}: {
    legacy: boolean; connected?: boolean; envToken?: boolean; next: string
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const token = new FormData(event.currentTarget).get('token');
        if (typeof token !== 'string') return;
        setError('');
        setBusy(true);
        try {
            const value = token.trim();
            await api(legacy ? '/auth/maimemo/token' : '/account/maimemo/token', {body: value ? {token: value} : {}});
            window.location.assign(next);
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    return <form className="form-stack" onSubmit={submit}>
        <label>{legacy ? '旧墨墨 Token' : '墨墨 Token'}
            <input name="token" type="password" autoComplete="off" maxLength={4096} required={!envToken}/>
        </label>
        {envToken && <p className="muted small">留空可使用本机已配置的调试 Token。</p>}
        <button className="button primary" type="submit" disabled={busy}>
            {busy ? '正在验证…' : legacy ? '进入旧账号' : connected ? '验证并更换 Token' : '验证并连接'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

export function Login({session, next}: { session: Session; next: string }) {
    const [registering, setRegistering] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    async function guest() {
        if (session.mode) {
            window.location.assign(next);
            return;
        }
        setBusy(true);
        setError('');
        try {
            await api('/auth/guest', {body: {}});
            window.location.assign(next);
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    const intent = registering ? session.mode ? 'upgrade' : 'register' : 'login';

    return <div className="login-layout">
        <div className="login-intro">
            <h1>把今天的单词<br/>写进一篇短文</h1>
            <p>从墨墨的「忘记」和「模糊」里挑选需要复习的词。读一遍，再试着填回去。</p>
            <div className="login-example" aria-hidden><p lang="en">Art helps Mia <span>02</span> a quiet Saturday.</p></div>
        </div>
        <section className="surface login-card">
            <h2>进入词境</h2>
            <div className="switches" aria-label="登录方式">
                <button type="button" aria-pressed={!registering} onClick={() => setRegistering(false)}>邮箱登录</button>
                <button type="button" aria-pressed={registering} onClick={() => setRegistering(true)}>
                    {session.mode ? '绑定邮箱' : '注册账号'}
                </button>
            </div>
            {intent === 'upgrade' && <p>绑定新邮箱后，当前账号的学习历史会随邮箱账号保留。</p>}
            {intent === 'register' && session.can_resume_guest &&
                <p className="muted small">要保留此浏览器的访客历史，请先点「继续访客练习」，再绑定邮箱。</p>}
            <EmailForm key={intent} intent={intent} next={intent === 'login' ? next : '/account'}/>
            {!session.mode && <details>
                <summary>找回旧账号的学习历史</summary>
                <div className="form-stack inset">
                    <p className="muted small">用原来的登录方式进入，再到「绑定邮箱」保留旧记录。请在注册新账号前完成这一步。</p>
                    <TokenForm legacy next="/account"/>
                    <a className="button subtle" href="/api/auth/maimemo/start">
                        {session.auth_mode === 'oidc' ? '用墨墨授权进入旧账号' : '使用墨墨登录（模拟）'}
                    </a>
                </div>
            </details>}
            <button className="text-button" type="button" disabled={busy} onClick={() => void guest()}>
                {session.mode ? '继续学习' : session.can_resume_guest ? '继续访客练习' : '以访客身份练习'}
            </button>
            {(error || authError()) && <p className="error" role="alert">{error || authError()}</p>}
        </section>
    </div>;
}

export function Account({session}: { session: Session }) {
    const connected = session.mode === 'token' || session.mode === 'oidc';
    const [pending, setPending] = useState(false);
    const [result, setResult] = useState('');
    const [error, setError] = useState('');
    const [removed, setRemoved] = useState<string[]>([]);

    async function manage(action: 'maimemo' | 'markji' | 'history') {
        const descriptions = {
            maimemo: '解绑墨墨背单词并删除词境保存的 Token？',
            markji: '移除记忆卡凭证并停止尚未写入的任务？',
            history: '永久清空词境里的短文、答题记录、词汇快照和写卡任务？'
        };
        if (pending || !window.confirm(descriptions[action])) return;
        setPending(true);
        setResult('');
        setError('');
        try {
            if (action === 'history') {
                await api('/account/history/clear', {body: {confirmed: true}});
                setResult('学习数据已清空。');
            } else {
                await api('/account/disconnect', {body: {service: action}});
                setRemoved(previous => [...previous, action]);
                setResult(action === 'maimemo' ? '墨墨背单词已解绑。' : '记忆卡凭证已移除。');
            }
        } catch (error) {
            setError(message(error));
        } finally {
            setPending(false);
        }
    }

    const maimemoConnected = connected && !removed.includes('maimemo');

    return <>
        <header className="page-header"><h1>账号设置</h1></header>
        <section className="surface login-card centered">
            {session.email ? <>
                <h2>邮箱账号</h2>
                <p className="account-email">{session.email}</p>
                <p className="muted small">学习历史归这个账号，更换墨墨 Token 后仍可查看。</p>
                <h2>墨墨连接</h2>
                <p className="muted small">{maimemoConnected ? '已连接墨墨。可在此验证并更换 Token。' : '连接后可同步墨墨的今日词汇。'}</p>
                <TokenForm legacy={false} connected={maimemoConnected} envToken={session.env_token} next="/study/today"/>
                <a className="button subtle" href={session.token_page} target="_blank" rel="noreferrer">打开墨墨官方 Token 页面 ↗</a>
                {(session.auth_mode === 'oidc' || (!maimemoConnected && session.mode !== 'fixture')) &&
                    <a className="button subtle" href="/api/auth/maimemo/start">
                        {session.auth_mode === 'oidc' ? '前往墨墨授权' : '使用模拟墨墨词表'}
                    </a>}
                <details>
                    <summary>管理连接与学习数据</summary>
                    <div className="form-stack inset">
                        {maimemoConnected && <button className="button subtle" type="button" disabled={pending}
                                                   onClick={() => void manage('maimemo')}>解绑墨墨背单词</button>}
                        {!removed.includes('markji') && session.can_disconnect_markji &&
                            <button className="button subtle" type="button" disabled={pending}
                                    onClick={() => void manage('markji')}>移除记忆卡凭证</button>}
                        <button className="button subtle" type="button" disabled={pending}
                                onClick={() => void manage('history')}>清空学习数据</button>
                        <p className="muted small">清空只影响词境保存的学习记录。已写入墨墨的卡片可在墨墨管理。</p>
                    </div>
                </details>
                {result && <p className="notice" role="status">{result}</p>}
                {error && <p className="error" role="alert">{error}</p>}
            </> : <>
                <h2>绑定邮箱</h2>
                <p>为当前账号注册邮箱和密码，保留现有学习历史。</p>
                <EmailForm intent="upgrade" next="/account"/>
                <a href="/login">登录已有邮箱账号</a>
            </>}
            {authError() && <p className="error" role="alert">{authError()}</p>}
        </section>
    </>;
}
