import {useEffect, useState, type FormEvent} from 'react';
import {DeepSeekRates, useTariffs, type Tariff} from './DeepSeekRates';
import {api, formatTime, message} from './api';

type Price = {model: string; input: number; output: number};
type Config = {
    allowed: string[]; model: string; thinking: string; fallback: string; prices: Price[];
    deepseek: boolean; deepseek_rates: Tariff[] | null; default_rates: Tariff[];
};
type CacheStats = {hit: number; miss: number; saved: number; estimated: boolean};
type DeepSeekUsage = {
    today: CacheStats; days_7: CacheStats; total: CacheStats;
    historical: boolean; missing_cache: boolean; unknown_calendar: boolean; custom: boolean;
    current: {period: 'peak' | 'offpeak'; calendarKnown: boolean};
};
type Charges = {today: number | null; days_7: number | null; total: number | null; unpriced: string[]; incomplete: boolean};
type Requests = {measured: number; avg_ms: number | null; failures: Record<string, number>};
export type Operations = {deepseek_usage: DeepSeekUsage; costs: Charges; requests_7d: Requests};

const failureNames: Record<string, string> = {
    timeout: '超时', network: '连接失败', rejected: '请求被拒', provider: '上游服务错误',
    cancelled: '取消', truncated: '内容截断', invalid_response: '响应异常', rate_limited: '上游限流'
};
const money = new Intl.NumberFormat('zh-CN', {
    style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2
});

export const formatCost = (amount: number | null) => amount === null ? '—' : money.format(amount);

export function CostSummary({costs, deepseek_usage: usage, requests_7d: recent}: Operations) {
    const amounts = [['今日', 'today'], ['近 7 天', 'days_7'], ['累计', 'total']] as const;
    const failures = Object.entries(recent.failures);
    return <section className="admin-panel admin-pad admin-mt">
        <div className="admin-flex-between">
            <h2>AI 参考费用</h2>
            <span className="admin-subnote">北京时间 · {usage.current.period === 'peak' ? '高峰时段' : '空闲时段'}</span>
        </div>
        <div className="admin-stat-cards">{amounts.map(([label, key]) => {
            const stats = usage[key];
            const known = stats.hit + stats.miss;
            return <div className="admin-stat-card" key={label}>
                <span>{label}{stats.estimated && ' · 估算'}</span>
                <strong>{formatCost(costs[key])}</strong>
                {known > 0 && <div className="ds-cache">
                    <span>缓存命中率 {((stats.hit / known) * 100).toFixed(1)}%</span>
                    <span>命中 {stats.hit.toLocaleString('zh-CN')} / {known.toLocaleString('zh-CN')} Token</span>
                    <span>缓存节省 {formatCost(stats.saved)}</span>
                </div>}
            </div>;
        })}</div>
        <p className="admin-subnote">按当前单价回算。DeepSeek 使用{usage.custom ? '自定义分时价' : '官方分时价'}，缓存统计仅包含已上报明细的输入。</p>
        {usage.historical && <p className="admin-subnote">历史用量缺少时段，按当日较高单价估算。无法确定日期时按高峰价估算。</p>}
        {usage.missing_cache && <p className="admin-subnote">缺少缓存明细的输入按未命中估算。</p>}
        {(usage.unknown_calendar || !usage.current.calendarKnown) &&
            <p className="admin-error-box">部分年份缺少节假日安排，暂按周一至周五和周末估算。</p>}
        {!!costs.unpriced.length && <p className="admin-subnote">缺少单价 · {costs.unpriced.join('、')}</p>}
        {!!costs.incomplete && <p className="admin-subnote">部分请求缺少输入或输出明细，实际费用可能更高。</p>}
        <div className="ops-line">
            <strong>近 7 天 · 上游请求</strong>
            <span>{recent.measured ? recent.measured + ' 次 · 平均 ' + ((recent.avg_ms ?? 0) / 1000).toFixed(2) + ' 秒' : '暂无耗时记录'}</span>
            {failures.map(([key, count]) => <span key={key}>{failureNames[key] ?? key} {count} 次</span>)}
            {recent.measured > 0 && !failures.length && <span>无失败记录</span>}
        </div>
    </section>;
}

function useResource<T>(path: string, revision: number) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        setData(null);
        setError('');
        void api<T>(path, {signal}).then(result => {
            if (!signal.aborted) setData(result);
        }).catch(err => {
            if (!signal.aborted) setError(message(err));
        });
        return () => controller.abort();
    }, [path, revision]);
    return {data, error};
}

export function ModelSettings({revision}: {revision: number}) {
    const {data, error} = useResource<Config>('/admin/models', revision);
    if (!data) return <p className="admin-subnote" role="status">{error || '正在读取模型设置…'}</p>;
    return <ModelForm initial={data}/>;
}

function ModelForm({initial}: {initial: Config}) {
    const {allowed} = initial;
    const editor = useTariffs(initial.default_rates, initial.deepseek_rates);
    const [model, setModel] = useState(initial.model);
    const [thinking, setThinking] = useState(initial.thinking);
    const [fallback, setFallback] = useState(initial.fallback);
    const [prices, setPrices] = useState(() => initial.prices.map(row =>
        ({model: row.model, input: String(row.input), output: String(row.output)})));
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const flatNames = allowed.filter(name => !initial.deepseek ||
        !['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(name));
    const choices = (exclude = '') => allowed.filter(name => name !== exclude)
        .map(name => <option key={name} value={name}>{name}</option>);

    async function save(event: FormEvent) {
        event.preventDefault();
        if (busy || !window.confirm('确认应用模型和参考单价设置？新请求将使用所选模型。')) return;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await api('/admin/models', {body: {model, thinking, fallback, deepseek_rates: editor.payload, prices: prices.map(row =>
                ({model: row.model.trim(), input: Number(row.input), output: Number(row.output)}))}});
            setNotice('已保存。数据概览将按新单价估算费用。');
        } catch (err) {
            setError(message(err));
        } finally {
            setBusy(false);
        }
    }
    return <form className="admin-panel admin-pad admin-mt admin-form-stack" onSubmit={save}>
        <h2>AI 模型与参考单价</h2>
        <p className="admin-subnote">仅可选择服务器允许的模型。上游调用失败时，备用模型可接手一次重试，可能产生额外费用。</p>
        <div className="ops-models">
            <label>常规模型<select disabled={busy || !allowed.length} value={model} onChange={e => {
                setModel(e.target.value);
                if (fallback === e.target.value) setFallback('');
            }}>{!allowed.length && <option value="">未配置</option>}{choices()}</select></label>
            <label>深度思考模型<select disabled={busy} value={thinking} onChange={e => setThinking(e.target.value)}>
                <option value="">关闭深度思考</option>{choices()}
            </select></label>
            <label>备用模型<select disabled={busy} value={fallback} onChange={e => setFallback(e.target.value)}>
                <option value="">不启用</option>{choices(model)}
            </select></label>
        </div>
        {initial.deepseek && <DeepSeekRates editor={editor} busy={busy}/>}
        <div className="admin-flex-between">
            <strong>{initial.deepseek ? '其他模型单价' : '参考单价'} · 元 / 百万 Token</strong>
            <button type="button" disabled={busy || prices.length >= 100} onClick={() => setPrices([...prices, {
                model: flatNames.find(name => !prices.some(row => row.model === name)) ?? '', input: '', output: ''
            }])}>添加单价</button>
        </div>
        {initial.deepseek && <p className="admin-subnote">普通单价仅用于其他模型和非官方接口，不覆盖 Flash 与 Pro 的分时价。</p>}
        <datalist id="price-models">{flatNames.map(name => <option key={name} value={name}/>)}</datalist>
        {prices.map((row, index) => {
            function update(key: string, value: string) {
                setPrices(prices.map((entry, i) => i === index ? {...entry, [key]: value} : entry));
            }
            return <div className="ops-price" key={index}>
                <label>计价模型<input required maxLength={128} disabled={busy} list="price-models" value={row.model}
                                    placeholder="可填历史模型名" onChange={e => update('model', e.target.value)}/></label>
                {(['input', 'output'] as const).map(field => <label key={field}>{field === 'input' ? '输入' : '输出'}
                    <input required type="number" min="0" max="1000000" step="0.000001" disabled={busy}
                           value={row[field]} onChange={e => update(field, e.target.value)}/></label>)}
                <button type="button" disabled={busy} onClick={() => setPrices(prices.filter((_, i) => i !== index))}>移除</button>
            </div>;
        })}
        <div><button className="admin-primary-btn" disabled={busy}>{busy ? '保存中…' : '保存模型与单价'}</button></div>
        {notice && <p role="status" className="admin-notice">{notice}</p>}
        {error && <p role="alert" className="admin-error-box">{error}</p>}
    </form>;
}

type PagerProps = {page: number; more: boolean; change: (page: number) => void};
function Pager({page, more, change}: PagerProps) {
    if (page === 1 && !more) return null;
    return <div className="admin-pager">
        <button disabled={page === 1} onClick={() => change(page - 1)}>上一页</button>
        <span>第 {page} 页</span>
        <button disabled={!more} onClick={() => change(page + 1)}>下一页</button>
    </div>;
}

export function SharedAddresses({search, revision}: {search: (ip: string) => void; revision: number}) {
    const [page, change] = useState(1);
    const {data, error} = useResource<{items: {ip: string; count: number}[]; has_more: boolean}>(
        '/admin/users/shared-ips?page=' + page, revision);
    if (error) return <p className="admin-error-box">共享 IP 查询失败 · {error}</p>;
    if (!data || (!data.items.length && page === 1)) return null;
    return <section className="admin-panel admin-pad ops-addresses">
        <h2>多个账号共用 IP</h2>
        <p className="admin-subnote">按最近活跃 IP 统计。校园网等共享出口也会出现这种情况，点击地址查看账号。</p>
        <div className="ops-line">{data.items.map(item => <button type="button" key={item.ip} onClick={() => search(item.ip)}>
            {item.ip} · {item.count} 个账号
        </button>)}</div>
        <Pager page={page} more={data.has_more} change={change}/>
    </section>;
}

type Reports = {counts: Record<string, number>; has_more: boolean;
    items: {_id: string; title: string; category: string; note: string; updated_at: string}[]};
const categories: Record<string, string> = {translation: '译文有误', meaning: '词义不准', answer: '答案有误', other: '其他'};

export function FeedbackList({revision}: {revision: number}) {
    const [page, change] = useState(1);
    const {data, error} = useResource<Reports>('/admin/feedback?page=' + page, revision);
    return <section className="admin-panel admin-pad admin-mt">
        <h2>练习反馈</h2>
        {error && <p role="alert" className="admin-error-box">{error}</p>}
        {data && <>
            <div className="ops-line">{Object.entries(categories).map(([key, value]) =>
                <span key={key}>{value} {data.counts[key] ?? 0}</span>)}</div>
            {!data.items.length && <p className="admin-empty">暂无反馈。</p>}
            {data.items.map(row => <article key={row._id} className="ops-report">
                <small>{formatTime(row.updated_at)} · {categories[row.category]}</small>
                <strong>{row.title}</strong>
                {row.note && <p>{row.note}</p>}
            </article>)}
            <Pager page={page} more={data.has_more} change={change}/>
        </>}
    </section>;
}
