import {Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent} from 'react';
import {BrandMark, Icon} from './Icons';
import {api, ApiError, initialSession, message} from './api';
import './admin.css';
import {CostSummary, FeedbackList, formatCost, ModelSettings, SharedAddresses, type Operations} from './AdminOperations';
import {AdminReadings} from './AdminReadings';
import {AdminPapers} from './AdminPapers';

const accountTypes: Record<string, string> = {
    guest: '旧访客',
    fixture: '模拟墨墨',
    token: '墨墨 Token',
    oidc: '墨墨授权',
    email: '邮箱账号',
    other: '其他'
};
const maimemoLabels: Record<string, string> = {
    token: 'Token 已连',
    oidc: 'OIDC 已连',
    fixture: '模拟词表',
    none: '未连接',
};
const registrationLabels: Record<string, string> = {
    open: '开放注册',
    invite: '仅邀请码注册',
    closed: '关闭注册',
};
const auditLabels: Record<string, string> = {
    'reading.automation': '设置外刊自动加工',
    'reading.process': '加工外刊',
    'reading.analyze': '补充外刊长难句',
    'reading.collect': '采集外刊',
    'reading.create': '导入外刊',
    'reading.save': '保存外刊',
    'reading.schedule': '审核并智能排期',
    'reading.review': '审核通过外刊',
    'reading.publish': '审核发布外刊',
    'reading.archive': '下架或归档外刊',
    'reading.reopen': '外刊转为草稿',
    'paper.create': '新建试卷',
    'paper.save': '修改试卷',
    'paper.review': '校对试卷',
    'paper.publish': '发布试卷',
    'paper.unpublish': '下架试卷',
    'paper.archive': '归档试卷',
    'paper.reopen': '恢复试卷草稿',
    'paper.delete': '删除试卷草稿',
    'admin.enroll': '绑定验证器并登录',
    'admin.login': '管理员动态码登录',
    'admin.logout': '管理员退出登录',
    'admin.revoke_other_sessions': '踢出其他管理员会话',
    'models.update': '更新模型与参考单价',
    'user.password_cli': '服务器重置账号密码',
    'settings.update': '更新站点动态配置',
    'invite.create': '生成注册邀请码',
    'invite.revoke': '作废注册邀请码',
    'user.quota': '调整用户 AI 配额',
    'user.force_logout': '强制用户下线',
    'user.disable': '停用用户账号',
    'user.enable': '恢复用户账号',
    'user.reset_token': '签发一次性重置密码口令',
};
const modelModes = {fixture: '样例模式', compatible: '已配置', unavailable: '不可用'};
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const clockFormat = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', timeStyle: 'medium'});
const number = new Intl.NumberFormat('zh-CN');
const chartColors = ['#216955', '#77b5a1', '#e3b768', '#64829c', '#aa8880', '#a5b685'];

type AdminTab = 'overview' | 'users' | 'papers' | 'readings' | 'settings' | 'system';
type AdminSession = { enabled: boolean; enrolled: boolean; authenticated: boolean };

type TokenBucket = { prompt_tokens: number; completion_tokens: number; total_tokens: number };
type TrendDay = {
    date: string;
    new_users: number;
    active_users: number;
    estimated_cost: number | null;
    stories_ai: number;
    stories_import: number;
    stories_regular: number;
    stories_deep_thinking: number;
    practice_count: number;
    avg_accuracy: number | null;
};

type AdminOverview = Operations & {
    users: {
        total: number;
        disabled_count?: number;
        wau: number;
        mau: number;
    };
    ai: {
        mode: keyof typeof modelModes;
        model: string | null;
        fallback: string | null;
        deep_thinking_model: string | null;
        history: Array<{ name: string; generations: number }>;
    };
    tokens: {
        today: TokenBucket;
        days_7: TokenBucket;
        total: TokenBucket;
        missing_usage_count: number;
        by_model: Array<{
            model: string;
            estimated_cost: number | null;
            generations: number;
            calls: number;
            with_usage: number;
            prompt_tokens: number;
            completion_tokens: number;
            total_tokens: number;
            avg_tokens: number;
        }>;
    };
    trends: {
        daily: TrendDay[];
    };
    preferences: {
        total_stories: number;
        ai_stories: number;
        import_stories: number;
        avg_target_words: number;
        total_practices: number;
        overall_accuracy: number | null;
        by_style: Array<{ style: string; count: number }>;
        by_level: Array<{ level: string; count: number }>;
    };
};

type AdminUserItem = {
    uid: string;
    id: string;
    email: string | null;
    type: string;
    maimemo_status: string;
    stories_count: number;
    practices_count: number;
    today_ai_used: number;
    daily_generation_limit: number | null;
    effective_daily_limit: number;
    active_sessions: number;
    disabled_at: string | null;
    last_active_at: string | null;
    last_active_ip: string | null;
    created_at: string | null;
};

type AdminUsersResponse = {
    total: number;
    page: number;
    page_size: number;
    has_more: boolean;
    default_daily_limit: number;
    items: AdminUserItem[];
};

type SiteSettingsPayload = {
    settings: {
        registration_mode: 'open' | 'invite' | 'closed';
        daily_user_ai_limit: number;
        daily_global_ai_limit: number;
        daily_global_token_limit: number;
        ai_paused: boolean;
        announcement: string;
        active_announcement: string;
        announcement_expires_at: string | null;
    };
    defaults: {
        registration_mode: string;
        daily_user_ai_limit: number;
        daily_global_ai_limit: number;
        daily_global_token_limit: number;
        ai_paused: boolean;
    };
    today_usage: {
        study_date: string;
        global_ai_calls: number;
        global_tokens: number;
    };
};

type InviteItem = {
    id: string;
    code_hint: string;
    note: string;
    max_uses: number;
    used_count: number;
    expires_at: string | null;
    revoked_at: string | null;
    last_used_at: string | null;
    created_at: string | null;
};

type SystemPayload = {
    backup: {status: 'ok'; completed_at: string; size_bytes: number} | {status: 'missing' | 'invalid'};
    health: {
        mongo: string;
        ping_ms: number;
        database: string;
        uptime_seconds: number;
        node_version: string;
    };
    collections: Array<{
        name: string;
        count: number;
        size_bytes: number;
        storage_bytes: number;
    }>;
    config: {
        ai_mode: keyof typeof modelModes;
        ai_model: string | null;
        deep_thinking_model: string | null;
        maimemo_oidc_ready: boolean;
        token_encryption_key_ready: boolean;
        admin_ip_allowlist: string | null;
    };
    security: {
        totp_enrolled_at: string | null;
        rates: {
            email_auth_windows: number;
            email_auth_attempts: number;
            email_rate_throttled: number;
            admin_auth_windows: number;
            admin_auth_attempts: number;
            admin_rate_throttled: number;
            upstream_token_buckets: number;
            upstream_recent_calls: number;
        };
        admin_sessions: Array<{
            id_prefix: string;
            created_at: string | null;
            expires_at: string;
            current: boolean;
        }>;
    };
};

type AuditLogResponse = {
    total: number;
    page: number;
    has_more: boolean;
    items: Array<{
        id: string;
        action: string;
        target: string | null;
        details: Record<string, unknown> | null;
        created_at: string;
    }>;
};

function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUptime(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (hours >= 24) return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
    if (hours > 0) return `${hours} 小时 ${minutes} 分`;
    return `${minutes} 分 ${seconds % 60} 秒`;
}

function formatDate(value: string | null) {
    return value ? dateFormat.format(new Date(value)) : '—';
}

function toBeijingDatetimeInput(value: string | null) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 16);
}

function fromBeijingDatetimeInput(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const withOffset = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)
        ? `${trimmed}:00+08:00`
        : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)
            ? `${trimmed}+08:00`
            : trimmed;
    const date = new Date(withOffset);
    return Number.isNaN(date.getTime()) ? trimmed : date.toISOString();
}

function ModelUsage({history, total}: { history: AdminOverview['ai']['history']; total: number }) {
    let offset = 0;
    const segments = history.map(({name, generations}, index) => {
        const share = generations / total * 100;
        const segment = {name, generations, share, offset, color: chartColors[index % chartColors.length]};
        offset += share;
        return segment;
    });

    return <section className="admin-panel admin-usage" aria-labelledby="admin-usage">
        <h2 id="admin-usage">AI 模型分布</h2>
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
                <thead>
                <tr>
                    <th scope="col">模型</th>
                    <th scope="col">占比</th>
                    <th scope="col">篇数</th>
                </tr>
                </thead>
                <tbody>{segments.map(({name, generations, share, color}) => <tr key={name}>
                    <th scope="row">
                        <svg width="10" height="10" aria-hidden="true">
                            <rect width="10" height="10" rx="3" fill={color}/>
                        </svg>
                        {name}
                    </th>
                    <td>{share < 0.1 ? '<0.1' : Number(share.toFixed(1))}%</td>
                    <td>{number.format(generations)}</td>
                </tr>)}</tbody>
            </table>
        </> : <p className="admin-empty">暂无已保存的 AI 短文。</p>}
    </section>;
}

function OverviewTab() {
    const [overview, setOverview] = useState<AdminOverview | null>(null);
    const [range, setRange] = useState<7 | 30>(7);
    const [updated, setUpdated] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!loading) return;
        const controller = new AbortController();
        void api<AdminOverview>('/admin/overview', {signal: controller.signal})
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

    if (!overview) {
        return loading ? <div className="admin-loading" role="status" aria-label="正在读取管理数据"/>
            : <p className="error" role="alert">{error}</p>;
    }

    const aiTotal = overview.ai.history.reduce((sum, model) => sum + model.generations, 0);
    const {users, ai, tokens, preferences, trends} = overview;
    const days = trends.daily.slice(-range);
    const maxStories = Math.max(1, ...days.map(item => item.stories_ai + item.stories_import));

    return <>
        <div className="admin-heading">
            <h1>数据概览</h1>
            <span aria-live="polite">{updated && `更新于 ${updated}`}</span>
            <button type="button" disabled={loading} onClick={() => setLoading(true)}>
                <Icon name="refresh"/>{loading ? '刷新中' : '刷新'}
            </button>
        </div>

        <div className="admin-panel admin-summary">
            <div className="admin-metric">
                <span><Icon name="users"/>用户总数</span>
                <strong>{number.format(users.total)}<small>位</small></strong>
                <small className="admin-subnote ops-active" title="按同步词表、生成或导入短文、交卷的账号去重">
                    <span>7 天活跃 {number.format(users.wau)}</span>
                    <span>30 天活跃 {number.format(users.mau)}</span>
                </small>
                {Boolean(users.disabled_count) &&
                    <small className="admin-subnote">已停用 {users.disabled_count} 位</small>}
            </div>
            <div className="admin-metric">
                <span><Icon name="book"/>短文总量</span>
                <strong>{number.format(preferences.total_stories)}<small>篇</small></strong>
                <small className="admin-subnote">AI {number.format(preferences.ai_stories)} ·
                    导入 {number.format(preferences.import_stories)}</small>
            </div>
            <div className="admin-metric">
                <span><Icon name="practice"/>累计练习</span>
                <strong>{number.format(preferences.total_practices)}<small>次</small></strong>
                <small className="admin-subnote">
                    平均正确率 {preferences.overall_accuracy !== null ? `${Math.round(preferences.overall_accuracy * 100)}%` : '—'}
                </small>
            </div>
            <section className="admin-models" aria-labelledby="admin-models">
                <h2 id="admin-models"><Icon name="layers"/>AI 模型
                    <span className="admin-mode" data-mode={ai.mode}>{modelModes[ai.mode]}</span>
                </h2>
                <dl>
                    <dt>常规模型</dt>
                    <dd>{ai.model ?? '未配置'}</dd>
                    {ai.fallback && <><dt>备用模型</dt><dd>{ai.fallback}</dd></>}
                    {ai.deep_thinking_model && <>
                        <dt>深度思考</dt>
                        <dd>{ai.deep_thinking_model}</dd>
                    </>}
                </dl>
            </section>
        </div>

        <CostSummary deepseek_usage={overview.deepseek_usage} costs={overview.costs} requests_7d={overview.requests_7d}/>
        <section className="admin-panel admin-pad admin-mt" aria-labelledby="admin-tokens-heading">
            <div className="admin-flex-between">
                <h2 id="admin-tokens-heading">Token 消耗监控</h2>
                {tokens.missing_usage_count > 0 &&
                    <span className="admin-subnote">{tokens.missing_usage_count} 次调用未返回用量</span>}
            </div>
            <div className="admin-stat-cards">
                <div className="admin-stat-card">
                    <span>今日总消耗</span>
                    <strong>{number.format(tokens.today.total_tokens)}</strong>
                    <small>输入 {number.format(tokens.today.prompt_tokens)} ·
                        输出 {number.format(tokens.today.completion_tokens)}</small>
                </div>
                <div className="admin-stat-card">
                    <span>近 7 天总消耗</span>
                    <strong>{number.format(tokens.days_7.total_tokens)}</strong>
                    <small>输入 {number.format(tokens.days_7.prompt_tokens)} ·
                        输出 {number.format(tokens.days_7.completion_tokens)}</small>
                </div>
                <div className="admin-stat-card">
                    <span>累计总消耗</span>
                    <strong>{number.format(tokens.total.total_tokens)}</strong>
                    <small>输入 {number.format(tokens.total.prompt_tokens)} ·
                        输出 {number.format(tokens.total.completion_tokens)}</small>
                </div>
            </div>
            <p className="admin-subnote">统计模型返回的用量，含补译和重试。升级前的用量按已保存短文统计。</p>
            {tokens.by_model.length > 0 && <div className="admin-table-scroll">
                <table className="admin-data-table">
                    <thead>
                    <tr>
                        <th>模型</th>
                        <th>总篇数</th>
                        <th>已统计 / 调用</th>
                        <th>输入 Token</th>
                        <th>输出 Token</th>
                        <th>总 Token</th>
                        <th>每次均值</th>
                        <th>累计预估费用</th>
                    </tr>
                    </thead>
                    <tbody>
                    {tokens.by_model.map(row => <tr key={row.model}>
                        <td><code>{row.model}</code></td>
                        <td>{number.format(row.generations)}</td>
                        <td>{number.format(row.with_usage)} / {number.format(row.calls)}</td>
                        <td>{number.format(row.prompt_tokens)}</td>
                        <td>{number.format(row.completion_tokens)}</td>
                        <td><strong>{number.format(row.total_tokens)}</strong></td>
                        <td>{row.with_usage ? number.format(row.avg_tokens) : '—'}</td>
                        <td>{formatCost(row.estimated_cost)}</td>
                    </tr>)}
                    </tbody>
                </table>
            </div>}
        </section>

        <div className="admin-grid">
            <section className="admin-panel admin-pad" aria-labelledby="admin-trends-heading">
                <div className="admin-flex-between">
                    <h2 id="admin-trends-heading">活跃与使用趋势</h2>
                    <div className="switches admin-pill-group" role="group" aria-label="趋势时间范围">
                        <button type="button" aria-pressed={range === 7} onClick={() => setRange(7)}>近 7 天</button>
                        <button type="button" aria-pressed={range === 30} onClick={() => setRange(30)}>近 30 天</button>
                    </div>
                </div>
                <div className="admin-table-scroll admin-records">
                    <table className="admin-data-table">
                        <thead>
                        <tr>
                            <th>日期</th>
                            <th>新增/活跃</th>
                            <th>短文（AI / 导入）</th>
                            <th>深度思考</th>
                            <th>练习 / 正确率</th>
                            <th>参考费用</th>
                        </tr>
                        </thead>
                        <tbody>
                        {days.slice().reverse().map(day => {
                            const totalDayStories = day.stories_ai + day.stories_import;
                            const barWidth = Math.round((totalDayStories / maxStories) * 100);
                            return <tr key={day.date}>
                                <td><code>{day.date.slice(5)}</code></td>
                                <td>{day.new_users} / <strong>{day.active_users}</strong></td>
                                <td>
                                    <div className="admin-bar-cell">
                                        <span>{day.stories_ai} / {day.stories_import}</span>
                                        {totalDayStories > 0 && <i style={{width: `${Math.max(8, barWidth)}%`}}/>}
                                    </div>
                                </td>
                                <td>{day.stories_deep_thinking} / {day.stories_regular} 常规</td>
                                <td>
                                    {day.practice_count} 次
                                    {day.avg_accuracy !== null && ` · ${Math.round(day.avg_accuracy * 100)}%`}
                                </td>
                                <td>{formatCost(day.estimated_cost)}</td>
                            </tr>;
                        })}
                        </tbody>
                    </table>
                </div>
            </section>

            <div className="admin-stack">
                <ModelUsage history={ai.history} total={aiTotal}/>
                <section className="admin-panel admin-pad" aria-labelledby="admin-pref-heading">
                    <h2 id="admin-pref-heading">内容偏好分布</h2>
                    <p className="admin-subnote">单篇平均目标词：<strong>{preferences.avg_target_words}</strong> 词</p>
                    <div className="admin-pref-cols">
                        <div>
                            <h3>短文风格</h3>
                            {preferences.by_style.length ? <ul className="admin-kv-list">
                                {preferences.by_style.map(item => <li key={item.style}>
                                    <span>{item.style}</span><strong>{number.format(item.count)}</strong>
                                </li>)}
                            </ul> : <p className="admin-subnote">暂无数据</p>}
                        </div>
                        <div>
                            <h3>难度分布</h3>
                            {preferences.by_level.length ? <ul className="admin-kv-list">
                                {preferences.by_level.map(item => <li key={item.level}>
                                    <span>{item.level}</span><strong>{number.format(item.count)}</strong>
                                </li>)}
                            </ul> : <p className="admin-subnote">暂无数据</p>}
                        </div>
                    </div>
                </section>
            </div>
        </div>
    </>;
}

type IssuedReset = {email: string; token: string; link: string; expires_at: string};

function UserControls({user, defaultLimit, loading, onChanged, onSearchIp}: {
    user: AdminUserItem;
    defaultLimit: number;
    loading: boolean;
    onChanged: () => void;
    onSearchIp: (ip: string) => void;
}) {
    const serverLimit = String(user.daily_generation_limit ?? '');
    const [baseLimit, setBaseLimit] = useState(serverLimit);
    const [customLimit, setCustomLimit] = useState(serverLimit);
    const [conflictLimit, setConflictLimit] = useState<string | null>(null);
    const [issuedReset, setIssuedReset] = useState<IssuedReset | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const {uid, last_active_ip: ip} = user;
    const target = user.email ?? `编号 ${user.id.slice(0, 12)}`;
    const disabled = busy || loading;
    const controls = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        controls.current?.scrollIntoView({block: 'nearest'});
    }, []);

    useEffect(() => {
        if (serverLimit === baseLimit) {
            setConflictLimit(null);
            return;
        }
        if (customLimit === baseLimit) {
            setCustomLimit(serverLimit);
            setBaseLimit(serverLimit);
            setConflictLimit(null);
        } else {
            setConflictLimit(serverLimit);
        }
    }, [serverLimit, baseLimit, customLimit]);

    async function runAction(confirmText: string, action: () => Promise<string>) {
        if (disabled || !window.confirm(confirmText)) return;
        setBusy(true);
        setError('');
        setNotice('');
        setIssuedReset(null);
        try {
            setNotice(await action());
            onChanged();
        } catch (err) {
            if (err instanceof ApiError && err.code === 'quota_conflict') onChanged();
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    function saveLimit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (conflictLimit !== null) {
            setError('该用户的每日上限已在其他位置变更，请先选择采用最新值或确认覆盖。');
            return;
        }
        const limit = customLimit === '' ? null : Number(customLimit);
        const expected = baseLimit === '' ? null : Number(baseLimit);
        const next = limit === null ? `全站默认值（${defaultLimit} 次）` : `${limit} 次`;
        void runAction(`确认将「${target}」的每日 AI 上限设为${next}？`, async () => {
            await api('/admin/users/quota', {
                body: {uid, daily_generation_limit: limit, expected_daily_generation_limit: expected}
            });
            const savedStr = limit === null ? '' : String(limit);
            setBaseLimit(savedStr);
            setCustomLimit(savedStr);
            setConflictLimit(null);
            return '已更新每日 AI 上限。';
        });
    }

    return <div ref={controls} className="admin-user-controls" role="region" aria-label={`管理 ${target}`}>
        <div className="admin-user-meta">
            <span>今日 AI 已用 <strong>{user.today_ai_used} / {user.effective_daily_limit}</strong> 次</span>
            <span>有效会话 <strong>{user.active_sessions}</strong> 个</span>
            {ip && <button type="button" className="admin-find-ip" disabled={disabled}
                           onClick={() => onSearchIp(ip)}><Icon name="search"/>查同 IP</button>}
        </div>
        <div className="admin-user-actions">
            <form className="admin-limit-form" onSubmit={saveLimit}>
                <label>每日上限
                    <input type="number" min={0} max={500} step={1} placeholder={`默认 ${defaultLimit}`}
                           title={`留空使用全站默认值（${defaultLimit} 次）`} disabled={disabled}
                           value={customLimit} onChange={event => setCustomLimit(event.target.value)}/>
                </label>
                <button type="submit" disabled={disabled || conflictLimit !== null}>保存上限</button>
                <button type="button" disabled={disabled} onClick={() => void runAction(
                    `确认重置「${target}」今日已用 AI 额度？`,
                    async () => {
                        await api('/admin/users/quota', {body: {uid, reset_today: true}});
                        return '已清零今日已用 AI 额度。';
                    }
                )}>重置今日额度</button>
            </form>
            <div className="admin-btn-row">
                <button type="button" disabled={disabled || !user.active_sessions} onClick={() => void runAction(
                    `确认强制下线「${target}」的全部有效会话？`,
                    async () => {
                        await api('/admin/users/logout', {body: {uid}});
                        return '已清理该账号的登录会话。';
                    }
                )}>强制下线</button>
                {user.email && <button type="button" disabled={disabled} onClick={() => void runAction(
                    `确认为「${target}」签发 30 分钟有效的一次性密码重置口令？`,
                    async () => {
                        setIssuedReset(await api<IssuedReset>('/admin/users/reset-password-token', {body: {uid}}));
                        return '';
                    }
                )}>生成重置密码口令</button>}
                <button type="button" className={user.disabled_at ? '' : 'admin-danger-btn'}
                        disabled={disabled} onClick={() => void runAction(
                    user.disabled_at
                        ? `确认恢复账号「${target}」？`
                        : `确认停用账号「${target}」并清空其当前会话？`,
                    async () => {
                        await api('/admin/users/status', {body: {uid, disabled: !user.disabled_at}});
                        return user.disabled_at ? '账号已恢复正常。' : '账号已停用并清理全部会话。';
                    }
                )}>{user.disabled_at ? '恢复账号' : '停用账号'}</button>
            </div>
        </div>
        {conflictLimit !== null && <div className="admin-error-box" role="alert">
            <p>
                该用户的每日上限已更新为 <strong>{conflictLimit ? `${conflictLimit} 次` : `默认 ${defaultLimit} 次`}</strong>，
                与当前未保存输入（{customLimit ? `${customLimit} 次` : `默认 ${defaultLimit} 次`}）不一致。
            </p>
            <div className="admin-btn-row">
                <button type="button" disabled={disabled} onClick={() => {
                    setCustomLimit(serverLimit);
                    setBaseLimit(serverLimit);
                    setConflictLimit(null);
                    setError('');
                }}>采用最新值
                </button>
                <button type="button" disabled={disabled} onClick={() => {
                    setBaseLimit(serverLimit);
                    setConflictLimit(null);
                    setError('');
                }}>保留当前输入
                </button>
            </div>
        </div>}
        {notice && <p className="admin-notice" role="status">{notice}</p>}
        {error && <p className="admin-error-box" role="alert">{error}</p>}
        {issuedReset && <div className="admin-secret-box" role="region" aria-label="一次性重置密码口令">
            <div>
                <strong>已为 {issuedReset.email} 生成一次性重置口令</strong>
                <p className="admin-subnote">有效期至 {formatDate(issuedReset.expires_at)}，单次使用后立即失效。</p>
                <code>{issuedReset.token}</code>
                <code>{issuedReset.link}</code>
            </div>
            <div className="admin-btn-row">
                <button type="button" onClick={() => void navigator.clipboard?.writeText(issuedReset.link)}>复制重置链接</button>
                <button type="button" onClick={() => void navigator.clipboard?.writeText(issuedReset.token)}>复制口令</button>
                <button type="button" onClick={() => setIssuedReset(null)}>关闭</button>
            </div>
        </div>}
    </div>;
}

function UsersTab() {
    const searchInput = useRef<HTMLInputElement>(null);
    const [page, setPage] = useState(1);
    const [qInput, setQInput] = useState('');
    const [q, setQ] = useState('');
    const [type, setType] = useState('all');
    const [maimemo, setMaimemo] = useState('all');
    const [status, setStatus] = useState('all');
    const [data, setData] = useState<AdminUsersResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [selectedUid, setSelectedUid] = useState<string | null>(null);
    const [reloadTick, setReloadTick] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        const params = new URLSearchParams({page: String(page), type, maimemo, status});
        const path = q ? '/admin/users/search' : '/admin/users';
        void api<AdminUsersResponse>(`${path}?${params}`, {signal: controller.signal, body: q ? {q} : undefined})
            .then(result => {
                if (controller.signal.aborted) return;
                setData(result);
                setSelectedUid(uid => result.items.some(user => user.uid === uid) ? uid : null);
                setError('');
            })
            .catch(err => {
                if (!controller.signal.aborted) {
                    setData(null);
                    setSelectedUid(null);
                    setError(message(err));
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [page, q, type, maimemo, status, reloadTick]);

    function refresh() {
        setReloadTick(value => value + 1);
    }

    function changePage(next: number) {
        setSelectedUid(null);
        setPage(next);
    }

    function searchAll(query: string) {
        setQInput(query);
        setQ(query);
        setType('all');
        setMaimemo('all');
        setStatus('all');
        changePage(1);
        searchInput.current?.focus();
        refresh();
    }

    function submitSearch(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        changePage(1);
        setQ(qInput.trim());
        refresh();
    }

    return <>
        <div className="admin-heading">
            <h1>用户管理</h1>
            <span>{data ? `共 ${number.format(data.total)} 位匹配用户` : ''}</span>
            <button type="button" disabled={loading} onClick={refresh}>
                <Icon name="refresh"/>{loading ? '刷新中' : '刷新'}
            </button>
        </div>

        <SharedAddresses search={searchAll} revision={reloadTick}/>
        <section className="admin-panel">
            <form className="admin-filter-bar" onSubmit={submitSearch}>
                <div className="admin-search admin-search-wide">
                    <Icon name="search"/>
                    <input ref={searchInput} type="search" autoComplete="off" spellCheck={false} placeholder="搜索邮箱、用户编号或完整 IP"
                           aria-label="搜索邮箱、用户编号或完整 IP"
                           value={qInput} onChange={event => setQInput(event.target.value)}/>
                </div>
                <select aria-label="账户类型" value={type} onChange={event => {
                    setType(event.target.value);
                    changePage(1);
                }}>
                    <option value="all">全部账户类型</option>
                    <option value="email">邮箱账号</option>
                    <option value="token">墨墨 Token</option>
                    <option value="oidc">墨墨授权</option>
                    <option value="fixture">模拟墨墨</option>
                    <option value="guest">旧访客</option>
                </select>
                <select aria-label="墨墨连接状态" value={maimemo} onChange={event => {
                    setMaimemo(event.target.value);
                    changePage(1);
                }}>
                    <option value="all">全部墨墨状态</option>
                    <option value="token">Token 已连</option>
                    <option value="oidc">OIDC 已连</option>
                    <option value="fixture">模拟词表</option>
                    <option value="none">未连接</option>
                </select>
                <select aria-label="账号状态" value={status} onChange={event => {
                    setStatus(event.target.value);
                    changePage(1);
                }}>
                    <option value="all">全部账号状态</option>
                    <option value="active">正常</option>
                    <option value="disabled">已停用</option>
                </select>
                <button type="submit">检索</button>
                {(q || type !== 'all' || maimemo !== 'all' || status !== 'all') &&
                    <button type="button" onClick={() => searchAll('')}>重置</button>}
            </form>

            {error && <p className="admin-error-box" role="alert">{error}</p>}

            {data && data.items.length > 0 ? <div className="admin-table-scroll">
                <table className="admin-data-table admin-users-table">
                    <thead>
                    <tr>
                        <th>邮箱 / 编号</th>
                        <th>类型 / 墨墨</th>
                        <th>短文 / 练习</th>
                        <th>今日 AI 额度</th>
                        <th>最近活跃 / IP</th>
                        <th>状态</th>
                        <th>创建时间</th>
                        <th>操作</th>
                    </tr>
                    </thead>
                    <tbody>
                    {data.items.map(user => {
                        const expanded = selectedUid === user.uid;
                        const panelId = `admin-user-${user.id}`;
                        return <Fragment key={user.uid}>
                            <tr className="admin-user-row" data-selected={expanded || undefined}>
                                <td className="admin-user-identity">
                                    <div className="admin-user-cell">
                                        <strong>{user.email ?? '未绑定邮箱'}</strong>
                                        <code>{user.id.slice(0, 12)}</code>
                                    </div>
                                </td>
                                <td className="admin-user-type">
                                    <span className="admin-type" data-type={user.type}>{accountTypes[user.type] ?? user.type}</span>
                                    <div className="admin-subnote">{maimemoLabels[user.maimemo_status] ?? user.maimemo_status}</div>
                                </td>
                                <td className="admin-user-study" data-label="短文 / 练习">{user.stories_count} 篇 / {user.practices_count} 次</td>
                                <td className="admin-user-usage" data-label="今日 AI 额度">
                                    {user.today_ai_used} / {user.effective_daily_limit}
                                    {user.daily_generation_limit !== null && <span className="admin-badge">自定义</span>}
                                </td>
                                <td className="admin-user-active" data-label="最近活跃 / IP">
                                    {formatDate(user.last_active_at)}
                                    <div className="admin-subnote">
                                        {user.last_active_ip ? <code>{user.last_active_ip}</code> : '暂无记录'}
                                    </div>
                                </td>
                                <td className="admin-user-status">
                                    <span className="admin-status-badge" data-disabled={Boolean(user.disabled_at)}>
                                        {user.disabled_at ? '已停用' : '正常'}
                                    </span>
                                </td>
                                <td className="admin-user-created" data-label="创建时间">{formatDate(user.created_at)}</td>
                                <td className="admin-user-toggle">
                                    <button type="button" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
                                            disabled={loading} onClick={() => setSelectedUid(expanded ? null : user.uid)}>
                                        {expanded ? '收起' : '管理'}
                                    </button>
                                </td>
                            </tr>
                            {expanded && <tr className="admin-user-detail" id={panelId}>
                                <td colSpan={8}>
                                    <UserControls user={user} defaultLimit={data.default_daily_limit} loading={loading}
                                                  onChanged={refresh} onSearchIp={searchAll}/>
                                </td>
                            </tr>}
                        </Fragment>;
                    })}
                    </tbody>
                </table>
            </div> : <p className="admin-empty">{loading ? '正在检索用户…' : '没有符合筛选条件的用户。'}</p>}

            <div className="admin-pager" role="group" aria-label="用户分页">
                <span>第 {page} 页 · 本页 {data?.items.length ?? 0} 位</span>
                <button type="button" disabled={page <= 1 || loading} onClick={() => changePage(page - 1)}>上一页
                </button>
                <button type="button" disabled={!data?.has_more || loading} onClick={() => changePage(page + 1)}>下一页
                </button>
            </div>
        </section>
    </>;
}

function SettingsTab() {
    const [payload, setPayload] = useState<SiteSettingsPayload | null>(null);
    const [settingsReady, setSettingsReady] = useState(false);
    const [invites, setInvites] = useState<InviteItem[]>([]);
    const [invitesError, setInvitesError] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [createdCode, setCreatedCode] = useState<string | null>(null);

    const [regMode, setRegMode] = useState<'open' | 'invite' | 'closed'>('open');
    const [userLimit, setUserLimit] = useState(20);
    const [globalLimit, setGlobalLimit] = useState(0);
    const [globalTokenLimit, setGlobalTokenLimit] = useState(0);
    const [aiPaused, setAiPaused] = useState(false);
    const [announcement, setAnnouncement] = useState('');
    const [expiresAt, setExpiresAt] = useState('');

    const [inviteUses, setInviteUses] = useState(5);
    const [inviteDays, setInviteDays] = useState('30');
    const [inviteNote, setInviteNote] = useState('');
    const [customCode, setCustomCode] = useState('');
    const [reloadTick, setReloadTick] = useState(0);

    function applyLoadedSettings(settingsData: SiteSettingsPayload) {
        setPayload(settingsData);
        const s = settingsData.settings;
        setRegMode(s.registration_mode);
        setUserLimit(s.daily_user_ai_limit);
        setGlobalLimit(s.daily_global_ai_limit);
        setGlobalTokenLimit(s.daily_global_token_limit);
        setAiPaused(s.ai_paused);
        setAnnouncement(s.announcement);
        setExpiresAt(toBeijingDatetimeInput(s.announcement_expires_at));
        setSettingsReady(true);
    }

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setSettingsReady(false);
        Promise.allSettled([
            api<SiteSettingsPayload>('/admin/settings', {signal: controller.signal}),
            api<{ items: InviteItem[] }>('/admin/invites', {signal: controller.signal}),
        ]).then(([settingsResult, invitesResult]) => {
            if (controller.signal.aborted) return;
            if (settingsResult.status === 'fulfilled') {
                applyLoadedSettings(settingsResult.value);
                setError('');
            } else {
                setPayload(null);
                setSettingsReady(false);
                setError(message(settingsResult.reason));
            }
            if (invitesResult.status === 'fulfilled') {
                setInvites(invitesResult.value.items);
                setInvitesError('');
            } else {
                setInvitesError(message(invitesResult.reason));
            }
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [reloadTick]);

    async function saveSettings(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || loading || !settingsReady || !payload) return;
        if (!window.confirm('确认保存站点动态配置？新配置将立即生效。')) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const saved = await api<{ ok: boolean; settings: SiteSettingsPayload['settings'] }>('/admin/settings', {
                body: {
                    registration_mode: regMode,
                    daily_user_ai_limit: Number(userLimit),
                    daily_global_ai_limit: Number(globalLimit),
                    daily_global_token_limit: Number(globalTokenLimit),
                    ai_paused: aiPaused,
                    announcement,
                    announcement_expires_at: fromBeijingDatetimeInput(expiresAt),
                }
            });
            applyLoadedSettings({...payload, settings: saved.settings});
            setNotice('站点动态配置已保存并生效。');
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    async function createInvite(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const res = await api<{ code: string; item: InviteItem }>('/admin/invites', {
                body: {
                    max_uses: Number(inviteUses),
                    expires_in_days: inviteDays.trim() === '' ? null : Number(inviteDays),
                    note: inviteNote,
                    custom_code: customCode.trim() || undefined,
                }
            });
            setCreatedCode(res.code);
            setInviteNote('');
            setCustomCode('');
            setInvites(prev => [res.item, ...prev]);
            setNotice('已生成新邀请码，请及时复制保存。');
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    async function revokeInvite(item: InviteItem) {
        if (busy || !window.confirm(`确认作废邀请码「${item.code_hint}」？`)) return;
        setBusy(true);
        setError('');
        try {
            await api('/admin/invites/revoke', {body: {id: item.id}});
            setReloadTick(v => v + 1);
            setNotice(`邀请码 ${item.code_hint} 已作废。`);
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    return <>
        <div className="admin-heading">
            <h1>站点设置</h1>
            <span>{payload ? `今日全站生成 ${payload.today_usage.global_ai_calls} 次 · Token ${number.format(payload.today_usage.global_tokens)}` : ''}</span>
            <button type="button" disabled={loading} onClick={() => setReloadTick(v => v + 1)}>
                <Icon name="refresh"/>{loading ? '刷新中' : '刷新'}
            </button>
        </div>

        {notice && <p className="admin-notice" role="status">{notice}</p>}
        {error && <p className="admin-error-box" role="alert">{error}</p>}

        <ModelSettings revision={reloadTick}/>
        <div className="admin-grid">
            <form className="admin-panel admin-pad admin-form-stack" onSubmit={saveSettings}>
                <h2>运营开关与配额保护</h2>
                {!settingsReady && <p className="admin-subnote" role="status">
                    {loading ? '正在读取当前站点配置，读取完成前暂不可保存…' : '站点配置读取失败，请点击右上角「刷新」重试后再修改。'}
                </p>}
                <label>注册策略
                    <select disabled={busy || !settingsReady} value={regMode}
                            onChange={e => setRegMode(e.target.value as 'open' | 'invite' | 'closed')}>
                        {Object.entries(registrationLabels).map(([key, label]) =>
                            <option key={key} value={key}>{label}</option>)}
                    </select>
                </label>
                <div className="admin-form-cols">
                    <label>单用户每日 AI 上限（1–500）
                        <input type="number" min={1} max={500} required disabled={busy || !settingsReady}
                               value={userLimit} onChange={e => setUserLimit(Number(e.target.value))}/>
                    </label>
                    <label>全站每日生成次数上限（0=不限）
                        <input type="number" min={0} max={100000} required disabled={busy || !settingsReady}
                               value={globalLimit} onChange={e => setGlobalLimit(Number(e.target.value))}/>
                    </label>
                </div>
                <label>全站每日总 Token 上限（0=不限）
                    <input type="number" min={0} max={100000000} required disabled={busy || !settingsReady}
                           value={globalTokenLimit} onChange={e => setGlobalTokenLimit(Number(e.target.value))}/>
                    <small>每次调用会预留输入估算量和最大输出量，余额不足时暂停新请求，结束后按模型上报用量结算。</small>
                </label>
                <label className="admin-check">
                    <input type="checkbox" disabled={busy || !settingsReady} checked={aiPaused}
                           onChange={e => setAiPaused(e.target.checked)}/>
                    <span><strong>暂停全站 AI 生成与补译</strong>（应急开关，学习端仍可粘贴导入与做题）</span>
                </label>
                <hr className="admin-divider"/>
                <div className="admin-flex-between">
                    <h2>学习端顶部公告横幅</h2>
                    {Boolean(payload?.settings.announcement.trim()) &&
                        <span className="admin-status-badge" data-disabled={!payload?.settings.active_announcement}>
                            {payload?.settings.active_announcement ? '生效中' : '已过期'}
                        </span>}
                </div>
                {Boolean(payload?.settings.announcement.trim()) && !payload?.settings.active_announcement &&
                    <p className="admin-subnote" role="status">当前已保存的公告已超过到期时间，学习端顶部已自动隐藏该横幅。</p>}
                <label>公告内容（留空即关闭横幅，最多 300 字）
                    <textarea rows={2} maxLength={300} disabled={busy || !settingsReady}
                              placeholder="例如：今晚 23:00 进行例行维护，粘贴导入不受影响。"
                              value={announcement} onChange={e => setAnnouncement(e.target.value)}/>
                </label>
                <label>自动过期时间（可选，北京时间）
                    <input type="datetime-local" disabled={busy || !settingsReady}
                           value={expiresAt} onChange={e => setExpiresAt(e.target.value)}/>
                </label>
                <div className="admin-btn-row">
                    <button type="submit" className="admin-primary-btn" disabled={busy || loading || !settingsReady}>
                        {busy ? '保存中…' : !settingsReady && loading ? '读取配置中…' : '保存站点设置'}
                    </button>
                    {announcement && <button type="button" disabled={busy || !settingsReady} onClick={() => {
                        setAnnouncement('');
                        setExpiresAt('');
                    }}>清空公告草稿</button>}
                </div>
            </form>

            <section className="admin-panel admin-pad admin-form-stack" aria-labelledby="admin-invites-heading">
                <h2 id="admin-invites-heading">注册邀请码管理</h2>
                {invitesError && <p className="admin-error-box" role="alert">{invitesError}</p>}
                <p className="admin-subnote">当注册策略设为「仅邀请码注册」时，新用户须凭有效邀请码注册。</p>
                {createdCode && <div className="admin-secret-box">
                    <div>
                        <strong>新邀请码（仅本次完整显示）</strong>
                        <code>{createdCode}</code>
                    </div>
                    <div className="admin-btn-row">
                        <button type="button" onClick={() => void navigator.clipboard?.writeText(createdCode)}>复制
                        </button>
                        <button type="button" onClick={() => setCreatedCode(null)}>隐藏</button>
                    </div>
                </div>}
                <form className="admin-form-stack" onSubmit={createInvite}>
                    <div className="admin-form-cols">
                        <label>可用次数（1–1000）
                            <input type="number" min={1} max={1000} required value={inviteUses}
                                   onChange={e => setInviteUses(Number(e.target.value))}/>
                        </label>
                        <label>有效天数（空=长期有效）
                            <input type="number" min={1} max={365} placeholder="长期" value={inviteDays}
                                   onChange={e => setInviteDays(e.target.value)}/>
                        </label>
                    </div>
                    <div className="admin-form-cols">
                        <label>自定义编码（可选）
                            <input placeholder="留空自动生成" maxLength={40} value={customCode}
                                   onChange={e => setCustomCode(e.target.value)}/>
                        </label>
                        <label>备注（可选）
                            <input placeholder="例如：内测同学群" maxLength={80} value={inviteNote}
                                   onChange={e => setInviteNote(e.target.value)}/>
                        </label>
                    </div>
                    <button type="submit" disabled={busy}>生成新邀请码</button>
                </form>

                {invites.length > 0 ? <div className="admin-table-scroll admin-records">
                    <table className="admin-data-table">
                        <thead>
                        <tr>
                            <th>标识 / 备注</th>
                            <th>已用 / 上限</th>
                            <th>状态 / 过期</th>
                            <th>操作</th>
                        </tr>
                        </thead>
                        <tbody>
                        {invites.map(item => {
                            const expired = Boolean(item.expires_at && new Date(item.expires_at) <= new Date());
                            const exhausted = item.used_count >= item.max_uses;
                            const active = !item.revoked_at && !expired && !exhausted;
                            return <tr key={item.id}>
                                <td>
                                    <code>{item.code_hint}</code>
                                    {item.note && <div className="admin-subnote">{item.note}</div>}
                                </td>
                                <td>{item.used_count} / {item.max_uses}</td>
                                <td>
                                    <span className="admin-status-badge" data-disabled={!active}>
                                        {item.revoked_at ? '已作废' : expired ? '已过期' : exhausted ? '已用尽' : '有效'}
                                    </span>
                                    {item.expires_at &&
                                        <div className="admin-subnote">{formatDate(item.expires_at)}</div>}
                                </td>
                                <td>
                                    {!item.revoked_at ? <button type="button" disabled={busy}
                                                                onClick={() => void revokeInvite(item)}>作废</button> : '—'}
                                </td>
                            </tr>;
                        })}
                        </tbody>
                    </table>
                </div> : <p className="admin-subnote">暂无邀请码记录。</p>}
            </section>
        </div>
    </>;
}

function SystemTab() {
    const [system, setSystem] = useState<SystemPayload | null>(null);
    const [logs, setLogs] = useState<AuditLogResponse | null>(null);
    const [logPage, setLogPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [reloadTick, setReloadTick] = useState(0);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        Promise.all([
            api<SystemPayload>('/admin/system', {signal: controller.signal}),
            api<AuditLogResponse>(`/admin/audit-logs?page=${logPage}`, {signal: controller.signal}),
        ]).then(([sysData, logData]) => {
            setSystem(sysData);
            setLogs(logData);
            setError('');
        }).catch(err => {
            if (!controller.signal.aborted) setError(message(err));
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [logPage, reloadTick]);

    async function revokeOthers() {
        if (busy || !window.confirm('确认踢出除当前浏览器以外的所有活跃管理员会话？')) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const res = await api<{ deleted_count: number }>('/admin/sessions/revoke-others', {body: {}});
            setNotice(`已清理 ${res.deleted_count} 个其他管理员会话。`);
            setReloadTick(v => v + 1);
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }

    return <>
        <div className="admin-heading">
            <h1>系统与安全</h1>
            <span>{system ? `MongoDB 延迟 ${system.health.ping_ms} ms` : ''}</span>
            <button type="button" disabled={loading} onClick={() => setReloadTick(v => v + 1)}>
                <Icon name="refresh"/>{loading ? '刷新中' : '刷新'}
            </button>
        </div>

        {notice && <p className="admin-notice" role="status">{notice}</p>}
        {error && <p className="admin-error-box" role="alert">{error}</p>}

        {system && <>
            <div className="admin-stat-cards">
                <div className="admin-stat-card admin-panel">
                    <span>MongoDB 状态</span>
                    <strong>{system.health.ping_ms} ms</strong>
                    <small>库名 {system.health.database} · 状态 {system.health.mongo}</small>
                </div>
                <div className="admin-stat-card admin-panel">
                    <span>API 进程运行</span>
                    <strong>{formatUptime(system.health.uptime_seconds)}</strong>
                    <small>Node {system.health.node_version}</small>
                </div>
                <div className="admin-stat-card admin-panel">
                    <span>关键密钥与外部连接</span>
                    <strong>{system.config.token_encryption_key_ready ? '加密就绪' : '缺少加密密钥'}</strong>
                    <small>
                        模型 {modelModes[system.config.ai_mode]} ·
                        OIDC {system.config.maimemo_oidc_ready ? '已配置' : '模拟授权'}
                    </small>
                </div>
            </div>

            <section className="admin-panel admin-pad">
                <h2>最近一次数据库备份</h2>
                {system.backup.status === 'ok' ? <div className="ops-line">
                    <strong>{formatDate(system.backup.completed_at)}</strong>
                    <span>{formatBytes(system.backup.size_bytes)}</span>
                    {Date.now() - Date.parse(system.backup.completed_at) > 36 * 3600000 &&
                        <span className="admin-error-box">超过 36 小时未更新，请检查备份任务。</span>}
                </div> : <p className="admin-subnote">{system.backup.status === 'missing'
                    ? '暂无备份状态，请确认服务器已配置备份任务。' : '无法读取备份状态，请检查服务器。'}</p>}
            </section>
            <FeedbackList revision={reloadTick}/>
            <div className="admin-grid">
                <section className="admin-panel admin-pad" aria-labelledby="admin-coll-heading">
                    <h2 id="admin-coll-heading">数据库集合体量</h2>
                    <div className="admin-table-scroll">
                        <table className="admin-data-table">
                            <thead>
                            <tr>
                                <th>集合名</th>
                                <th>文档数</th>
                                <th>数据大小</th>
                                <th>存储占用</th>
                            </tr>
                            </thead>
                            <tbody>
                            {system.collections.map(col => <tr key={col.name}>
                                <td><code>{col.name}</code></td>
                                <td>{number.format(col.count)}</td>
                                <td>{formatBytes(col.size_bytes)}</td>
                                <td>{formatBytes(col.storage_bytes)}</td>
                            </tr>)}
                            </tbody>
                        </table>
                    </div>
                </section>

                <section className="admin-panel admin-pad admin-form-stack" aria-labelledby="admin-sec-heading">
                    <div className="admin-flex-between">
                        <h2 id="admin-sec-heading">安全与活跃管理员会话</h2>
                        {system.security.admin_sessions.length > 1 &&
                            <button type="button" disabled={busy} onClick={() => void revokeOthers()}>
                                踢出其他会话
                            </button>}
                    </div>
                    <ul className="admin-kv-list">
                        <li>
                            <span>TOTP 验证器绑定时间</span><strong>{formatDate(system.security.totp_enrolled_at)}</strong>
                        </li>
                        <li>
                            <span>网关后台 IP 白名单</span>
                            <strong>{system.config.admin_ip_allowlist ? <code>{system.config.admin_ip_allowlist}</code> : '未配置'}</strong>
                        </li>
                        <li>
                            <span>邮箱认证活跃限流窗口</span>
                            <strong>{system.security.rates.email_auth_windows} 个（共 {system.security.rates.email_auth_attempts} 次尝试）</strong>
                        </li>
                        <li>
                            <span>管理后台活跃限流窗口</span>
                            <strong>{system.security.rates.admin_auth_windows} 个（共 {system.security.rates.admin_auth_attempts} 次验证）</strong>
                        </li>
                        <li>
                            <span>墨墨上游近期请求桶</span>
                            <strong>{system.security.rates.upstream_token_buckets} 个（{system.security.rates.upstream_recent_calls} 次调用）</strong>
                        </li>
                    </ul>
                    <h3>活跃管理员会话（{system.security.admin_sessions.length}）</h3>
                    <ul className="admin-kv-list">
                        {system.security.admin_sessions.map(sess => <li key={sess.id_prefix}>
                            <span>
                                <code>{sess.id_prefix}</code>
                                {sess.current && <span className="admin-badge">当前会话</span>}
                            </span>
                            <span className="admin-subnote">过期于 {formatDate(sess.expires_at)}</span>
                        </li>)}
                    </ul>
                </section>
            </div>
        </>}

        <section className="admin-panel admin-mt" aria-labelledby="admin-audit-heading">
            <div className="admin-panel-head">
                <h2 id="admin-audit-heading">管理员操作审计日志</h2>
                <span className="admin-subnote">共 {number.format(logs?.total ?? 0)} 条记录</span>
            </div>
            {logs && logs.items.length > 0 ? <div className="admin-table-scroll">
                <table className="admin-data-table">
                    <thead>
                    <tr>
                        <th>时间（北京时间）</th>
                        <th>动作类型</th>
                        <th>目标摘要</th>
                        <th>附加详情</th>
                    </tr>
                    </thead>
                    <tbody>
                    {logs.items.map(item => <tr key={item.id}>
                        <td>{formatDate(item.created_at)}</td>
                        <td><strong>{auditLabels[item.action] ?? item.action}</strong></td>
                        <td><code>{item.target ?? '—'}</code></td>
                        <td className="admin-subnote">{item.details ? JSON.stringify(item.details) : '—'}</td>
                    </tr>)}
                    </tbody>
                </table>
            </div> : <p className="admin-empty">{loading ? '正在加载审计日志…' : '暂无操作审计记录。'}</p>}
            <div className="admin-pager" role="group" aria-label="审计日志分页">
                <span>第 {logPage} 页</span>
                <button type="button" disabled={logPage <= 1 || loading} onClick={() => setLogPage(p => p - 1)}>上一页
                </button>
                <button type="button" disabled={!logs?.has_more || loading}
                        onClick={() => setLogPage(p => p + 1)}>下一页
                </button>
            </div>
        </section>
    </>;
}

type AdminChallenge = {
    challenge: string;
    expires_in: number;
    setup: { qr: string; secret: string };
};

function Login({enrolled, onLogin}: { enrolled: boolean; onLogin: () => void }) {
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
                    </div> :
                    <p className="admin-instruction">打开 Google Authenticator，输入「StoryVocab」显示的 6 位验证码。</p>}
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
                    <button type="button" aria-label={visible ? '隐藏密钥' : '显示密钥'}
                            onClick={() => setVisible(!visible)}>
                        <Icon name={visible ? 'hidden' : 'eye'}/>
                    </button>
                </div>
            </>}
            {error && <p id="admin-error" className="error" role="alert">{error}</p>}
            <button className="admin-submit" type="submit" disabled={busy}>
                {busy ? '正在验证…' : setup ? '确认绑定并登录' : enrolled ? '验证并登录' : '下一步'}<Icon name="arrow"/>
            </button>
            {pending ? <div className="admin-restart">
                <button type="button" disabled={busy} onClick={() => {
                    setPending(null);
                    setError('');
                }}>返回上一步
                </button>
                <span>请在 5 分钟内完成验证</span>
            </div> : enrolled ? <p>验证码只能使用一次，刚退出时请等待新码。</p>
                : <p>首次绑定 Google Authenticator 需要管理员密钥。</p>}
        </div>
    </form>;
}

const tabs: Array<[AdminTab, string]> = [
    ['overview', '数据概览'],
    ['users', '用户管理'],
    ['papers', '题库管理'],
    ['readings', '外刊管理'],
    ['settings', '站点设置'],
    ['system', '系统与安全'],
];

export function Admin() {
    useEffect(() => {
        document.title = '管理后台 · 词境';
    }, []);
    const [session, setSession] = useState<AdminSession | null>(null);
    const [tab, setTab] = useState<AdminTab>(() => {
        const raw = new URLSearchParams(window.location.search).get('tab');
        return tabs.find(([key]) => key === raw)?.[0] ?? 'overview';
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        document.title = '管理后台 · 词境';
        const controller = new AbortController();
        void initialSession<AdminSession>('/admin/session', controller.signal).then(setSession).catch(error => {
            if (!controller.signal.aborted) setError(message(error));
        });
        return () => controller.abort();
    }, []);

    function discardReadingEdits() {
        return !document.querySelector('.edition-editor[data-dirty=true]') || confirm('外刊草稿尚未保存，确定放弃修改？');
    }

    function switchTab(next: AdminTab) {
        if (tab === next || !discardReadingEdits()) return;
        setTab(next);
        const url = new URL(window.location.href);
        if (next === 'overview') url.searchParams.delete('tab');
        else url.searchParams.set('tab', next);
        window.history.replaceState(null, '', url);
    }

    async function logout() {
        if (!discardReadingEdits()) return;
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
                <a href="/" className="brand"><BrandMark/>词境</a>
                <span>管理后台</span>
                {session?.authenticated && <nav className="admin-tabs" aria-label="管理后台视图">
                    {tabs.map(([key, label]) => <button key={key} type="button"
                                                        aria-pressed={tab === key}
                                                        onClick={() => switchTab(key)}>{label}</button>)}
                </nav>}
                <a href="/" className="admin-return">返回学习端</a>
                {session?.authenticated && <button type="button" disabled={busy} onClick={() => void logout()}>
                    <Icon name="exit"/>退出管理
                </button>}
            </div>
        </header>
        {session?.authenticated ? <main className="admin-width admin-dashboard">
            {error && <p className="error" role="alert">{error}</p>}
            {tab === 'overview' && <OverviewTab/>}
            {tab === 'users' && <UsersTab/>}
            {tab === 'papers' && <AdminPapers/>}
            {tab === 'readings' && <AdminReadings/>}
            {tab === 'settings' && <SettingsTab/>}
            {tab === 'system' && <SystemTab/>}
        </main> : <main className="admin-auth">
            {session?.enabled ? <Login enrolled={session.enrolled}
                                       onLogin={() => setSession({...session, enrolled: true, authenticated: true})}/> :
                session ? <p className="empty">管理后台尚未启用。</p> :
                    error ? <p className="error" role="alert">{error} <a href="/admin">重新连接</a></p> :
                        <p role="status">正在检查管理员会话…</p>}
        </main>}
    </div>;
}
