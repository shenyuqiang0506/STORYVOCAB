import {useState, type FormEvent} from 'react';
import {Icon} from './Icons';
import {AnswerFillSwitch} from './AnswerFill';
import {api, clearClientCaches, message, type Session} from './api';
import {navigate, useLocation} from './router';
import {clearLearningStorage} from './storage';
import {resetGlobalJob} from './useGenerationJob';

const authErrors = new Map([
    ['invalid', '墨墨授权已失效，请重新连接。'],
    ['cancelled', '已取消本次墨墨授权。'],
    ['exchange', '无法完成墨墨授权，请重试。'],
    ['study_scope', '墨墨授权未获得今日词汇读取权限。请重新授权或手动连接 Token。'],
    ['email_required', '请用邮箱登录后，在账号页连接墨墨。']
]);

function authError(search: string) {
    const code = new URLSearchParams(search).get('auth');
    return authErrors.get(code ?? '');
}

function EmailForm({intent, next, canKeepHistory, registrationMode = 'open', onRefresh}: {
    intent: 'login' | 'register' | 'upgrade';
    next: string;
    canKeepHistory?: boolean;
    registrationMode?: 'open' | 'invite' | 'closed';
    onRefresh?: () => Promise<void>;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const registering = intent !== 'login';

    if (intent === 'register' && registrationMode === 'closed') {
        return <p className="notice" role="status">当前站点已关闭新用户注册，请使用已有邮箱账号登录。</p>;
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        setError('');
        setBusy(true);
        try {
            const inviteCode = fields.get('invite_code');
            await api(registering ? '/auth/email/register' : '/auth/email/login', {
                body: {
                    email: fields.get('email'),
                    password: fields.get('password'),
                    ...(registering && typeof inviteCode === 'string' && inviteCode.trim() ? {invite_code: inviteCode.trim()} : {}),
                    keep_history: intent === 'upgrade' || fields.has('keep_history')
                }
            });
            resetGlobalJob();
            clearClientCaches();
            if (onRefresh) {
                await onRefresh();
                navigate(next, {replace: true});
            } else {
                window.location.assign(next);
            }
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    return <form className="form-stack" onSubmit={submit}>
        <label>邮箱<input name="email" type="email" autoComplete="username" maxLength={254} required/></label>
        <label>密码<input name="password" type="password"
                          autoComplete={registering ? 'new-password' : 'current-password'}
                          minLength={registering ? 12 : undefined} maxLength={128} required/></label>
        {registering && <p className="muted small">密码至少 12 个字符。</p>}
        {intent === 'register' && registrationMode === 'invite' &&
            <label>邀请码<input name="invite_code" autoComplete="off" maxLength={64} required
                                placeholder="请输入邀请码"/></label>}
        {intent === 'register' && canKeepHistory && <label className="check-row">
            <input type="checkbox" name="keep_history"/>将此浏览器原有的练习记录保留到新账号
        </label>}
        <button className="button primary" type="submit" disabled={busy}>
            {busy ? '请稍候…' : intent === 'upgrade' ? '绑定邮箱并保留历史' : registering ? '注册' : '登录'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

function TokenForm({legacy, connected, envToken, next, onRefresh}: {
    legacy: boolean; connected?: boolean; envToken?: boolean; next: string; onRefresh?: () => Promise<void>;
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
            resetGlobalJob();
            clearClientCaches();
            if (onRefresh) {
                await onRefresh();
                navigate(next);
            } else {
                window.location.assign(next);
            }
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    return <form className="form-stack" onSubmit={submit}>
        <label>{legacy ? '旧墨墨 Token' : '墨墨 Token'}
            <input name="token" type="password" autoComplete="off" maxLength={4096} required={!envToken}/>
        </label>
        {envToken && <p className="muted small">留空将使用本机预设的墨墨 Token。</p>}
        <button className="button primary" type="submit" disabled={busy}>
            {busy ? '正在验证…' : legacy ? '进入旧账号' : connected ? '验证并更换 Token' : '验证并连接'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

function ResetPasswordForm({session, initialEmail, initialToken, next}: {
    session: Session; initialEmail: string; initialToken: string; next: string;
}) {
    const [targetEmail, setTargetEmail] = useState(initialEmail);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const normalizedTarget = targetEmail.trim().toLowerCase();
    const currentEmail = session.email?.toLowerCase() ?? null;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        setError('');
        setBusy(true);
        try {
            await api('/auth/email/reset-password', {
                body: {
                    email: targetEmail.trim(),
                    reset_token: fields.get('reset_token'),
                    new_password: fields.get('new_password'),
                }
            });
            window.location.assign(next);
        } catch (error) {
            setError(message(error));
            setBusy(false);
        }
    }

    return <form className="form-stack inset" onSubmit={submit}>
        {currentEmail && normalizedTarget && currentEmail !== normalizedTarget &&
            <p className="notice" role="status">
                当前已登录 {session.email}，重置密码后将自动切换为 {targetEmail.trim()} 的登录会话。
            </p>}
        {currentEmail && (!normalizedTarget || currentEmail === normalizedTarget) &&
            <p className="muted small" role="status">
                当前已登录 {session.email}，重置密码后将更新登录会话并退出其他设备。
            </p>}
        {!currentEmail && session.mode &&
            <p className="notice" role="status">
                当前处于未绑定邮箱的会话，完成密码重置后将切换到对应邮箱账号。
            </p>}
        <label>邮箱<input name="email" type="email" value={targetEmail}
                          onChange={event => setTargetEmail(event.target.value)}
                          autoComplete="username" maxLength={254} required/></label>
        <label>一次性重置口令<input name="reset_token" defaultValue={initialToken} autoComplete="off"
                                    maxLength={128} required placeholder="svrst_..."/></label>
        <label>新密码<input name="new_password" type="password" autoComplete="new-password"
                            minLength={12} maxLength={128} required placeholder="至少 12 个字符"/></label>
        <button className="button primary" type="submit" disabled={busy}>
            {busy ? '正在重置…' : '确认重置并登录'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

export function Login({session, next, onRefresh}: { session: Session; next: string; onRefresh?: () => Promise<void> }) {
    const {search} = useLocation();
    const params = new URLSearchParams(search);
    const presetResetToken = params.get('reset_token')?.trim() ?? '';
    const presetEmail = params.get('email')?.trim() ?? '';
    const [registering, setRegistering] = useState(false);
    const canUpgrade = Boolean(session.mode && !session.email);
    const intent = registering ? canUpgrade ? 'upgrade' : 'register' : 'login';
    const resetOnly = Boolean(session.email && presetResetToken);
    const authMessage = authError(search);

    return <div className="login-layout">
        <div className="login-intro">
            <h1>把今天的单词<br/>写进一篇短文</h1>
            <p>从墨墨的「忘记」和「模糊」里挑选需要复习的词。读一遍，再试着填回去。</p>
            <div className="login-example" aria-hidden><p lang="en">Art helps Mia <span>02</span> a quiet Saturday.</p>
            </div>
        </div>
        <section className="surface login-card">
            {resetOnly ? <>
                <h2>重置账号密码</h2>
                <ResetPasswordForm session={session} initialEmail={presetEmail} initialToken={presetResetToken} next={next}/>
                <a className="text-button" href={next}>放弃重置，返回当前账号</a>
            </> : <>
                <h2>进入词境</h2>
                <div className="switches" role="group" aria-label="登录方式">
                    <button type="button" aria-pressed={!registering} onClick={() => setRegistering(false)}>邮箱登录
                    </button>
                    <button type="button" aria-pressed={registering} onClick={() => setRegistering(true)}>
                        {canUpgrade ? '绑定邮箱' : '注册账号'}
                    </button>
                </div>
                {intent === 'upgrade' && <p>绑定新邮箱后，当前账号的学习历史会随邮箱账号保留。</p>}
                <EmailForm key={intent} intent={intent} canKeepHistory={session.can_keep_history}
                           registrationMode={session.registration_mode}
                           onRefresh={onRefresh}
                           next={intent === 'login' ? next : '/account'}/>
                <details open={Boolean(presetResetToken)}>
                    <summary>使用管理员重置口令修改密码</summary>
                    <ResetPasswordForm session={session} initialEmail={presetEmail} initialToken={presetResetToken} next={next}/>
                </details>
                {!session.mode && <details>
                    <summary>找回旧账号的学习历史</summary>
                    <div className="form-stack inset">
                        <p className="muted small">用原来的登录方式进入，再到「绑定邮箱」保留旧记录。请在注册新账号前完成这一步。</p>
                        <TokenForm legacy next="/account" onRefresh={onRefresh}/>
                        {session.auth_mode === 'oidc' && <a className="button subtle" href="/api/auth/maimemo/start">
                            用墨墨授权进入旧账号
                        </a>}
                    </div>
                </details>}
                {session.mode && <a className="text-button" href={next}>继续学习</a>}
            </>}
            {authMessage && <p className="error" role="alert">{authMessage}</p>}
        </section>
    </div>;
}

function ChangePasswordForm({email, onRefresh}: { email: string; onRefresh?: () => Promise<void> }) {
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        setNotice('');
        setError('');
        setBusy(true);
        try {
            await api('/account/password', {
                body: {
                    current_password: fields.get('current_password'),
                    new_password: fields.get('new_password'),
                }
            });
            form.reset();
            await onRefresh?.();
            setNotice('密码已更新，其他设备的登录会话已退出。');
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    return <form className="form-stack inset" onSubmit={submit}>
        <input type="email" name="username" value={email} autoComplete="username" readOnly hidden aria-hidden="true"/>
        <label>当前密码<input name="current_password" type="password" autoComplete="current-password"
                              maxLength={128} required/></label>
        <label>新密码<input name="new_password" type="password" autoComplete="new-password"
                            minLength={12} maxLength={128} required placeholder="至少 12 个字符"/></label>
        <button className="button subtle" type="submit" disabled={busy}>
            {busy ? '正在更新…' : '更新密码并退出其他设备'}
        </button>
        {notice && <p className="notice" role="status">{notice}</p>}
        {error && <p className="error" role="alert">{error}</p>}
    </form>;
}

export function Account({session, onRefresh}: { session: Session; onRefresh?: () => Promise<void> }) {
    const {search} = useLocation();
    const authMessage = authError(search);
    const maimemoConnected = session.mode === 'token' || session.mode === 'oidc';
    const isFixture = session.mode === 'fixture';
    const [pending, setPending] = useState(false);
    const [result, setResult] = useState('');
    const [error, setError] = useState('');

    async function manage(action: 'maimemo' | 'history') {
        const descriptions = {
            maimemo: isFixture ? '退出模拟墨墨词表并回到普通邮箱账号状态？' : '解绑墨墨背单词并删除词境保存的 Token？',
            history: '永久清空词境里的短文、外刊收藏与进度、私密试卷及配图、真题复练清单、试卷草稿、答题记录和已同步的词表？'
        };
        if (pending || !window.confirm(descriptions[action])) return;
        setPending(true);
        setResult('');
        setError('');
        try {
            if (action === 'history') {
                await api('/account/history/clear', {body: {confirmed: true}});
                resetGlobalJob();
                clearLearningStorage(session);
                clearClientCaches();
                setResult('学习数据已清空。');
            } else {
                await api('/account/disconnect', {body: {service: action}});
                clearClientCaches();
                await onRefresh?.();
                setResult(isFixture ? '已退出模拟墨墨词表。' : '墨墨背单词已解绑。');
            }
        } catch (error) {
            setError(message(error));
        } finally {
            setPending(false);
        }
    }

    return <>
        <header className="page-header"><h1><Icon name="user" size={30}/>账号设置</h1></header>
        <section className="surface login-card centered">
            {session.email ? <>
                <h2>邮箱账号</h2>
                <p className="account-email">{session.email}</p>
                <p className="muted small">学习历史归这个账号，更换墨墨 Token 后仍可查看。</p>
                <details>
                    <summary>修改登录密码</summary>
                    <ChangePasswordForm email={session.email} onRefresh={onRefresh}/>
                </details>
                <h2>墨墨连接</h2>
                <p className="muted small">{maimemoConnected ? '已连接墨墨。可在此验证并更换 Token。'
                    : isFixture ? '当前正在使用模拟墨墨词表。可连接真实 Token，或在下方退出模拟状态。'
                        : '连接后可同步墨墨的今日词汇。'}</p>
                <TokenForm legacy={false} connected={maimemoConnected} envToken={session.env_token}
                           onRefresh={onRefresh}
                           next="/"/>
                <a className="button subtle" href={session.token_page} target="_blank" rel="noreferrer">打开墨墨官方
                    Token 页面 <Icon name="open" size={14}/></a>
                {(session.auth_mode === 'oidc' || (!maimemoConnected && !isFixture)) &&
                    <a className="button subtle" href="/api/auth/maimemo/start">
                        {session.auth_mode === 'oidc' ? '前往墨墨授权' : '使用模拟墨墨词表'}
                    </a>}
                <details>
                    <summary>管理连接与学习数据</summary>
                    <div className="form-stack inset">
                        {(maimemoConnected || isFixture) &&
                            <button className="button subtle" type="button" disabled={pending}
                                    onClick={() => void manage('maimemo')}>
                                {isFixture ? '退出模拟墨墨词表' : '解绑墨墨背单词'}
                            </button>}
                        <button className="button subtle" type="button" disabled={pending}
                                onClick={() => void manage('history')}>清空学习数据
                        </button>
                        <p className="muted small">清空只影响词境保存的学习记录。</p>
                    </div>
                </details>
                {result && <p className="notice" role="status">{result}</p>}
                {error && <p className="error" role="alert">{error}</p>}
            </> : <>
                <h2>绑定邮箱</h2>
                <p>为当前账号注册邮箱和密码，保留现有学习历史。</p>
                <EmailForm intent="upgrade" registrationMode={session.registration_mode} onRefresh={onRefresh} next="/account"/>
                <a href="/login">登录已有邮箱账号</a>
            </>}
            {authMessage && <p className="error" role="alert">{authMessage}</p>}
            <div className="answer-settings">
                <h2>答题设置</h2>
                <AnswerFillSwitch/>
                <p className="muted small">完形填空、选词填空和四选一闪练中，选中的词会显示在原文空格里。关闭后仍保留答案。</p>
            </div>
        </section>
    </>;
}
