import {useState} from 'react';
import {formatCost} from './AdminOperations';

const windows = {today: '今日', days_7: '近 7 天', total: '累计'};
type Period = keyof typeof windows;
export type ReadingCharge = {
    amount: number | null; articles: number; calls: number; unknown: number;
    hit: number; miss: number; cache_unknown: number; output: number;
    hit_cost: number; miss_cost: number; output_cost: number; saved: number;
};
export type ReadingReport = Record<Period, ReadingCharge> & {
    legacy: number; unknown_calendar: boolean; by_article: Record<string, ReadingCharge>;
};

export function ArticleCost({charge}: {charge: ReadingCharge}) {
    return <span> · {charge.calls} 次请求 · {charge.amount === null ? '费用待核对' : '约 ' + formatCost(charge.amount)}
        {charge.unknown > 0 && charge.amount !== null && '（部分）'}</span>;
}

function Breakdown({charge}: {charge: ReadingCharge}) {
    const known = charge.hit + charge.miss;
    const rows = [
        ['缓存命中', charge.hit, charge.hit_cost],
        ['未命中及未分类', charge.miss + charge.cache_unknown, charge.miss_cost],
        ['输出', charge.output, charge.output_cost]
    ] as const;
    return <>
        {charge.amount !== null && <div className="reading-cost-parts">{rows.map(([title, tokens, amount]) =>
            <div key={title}><span>{title}</span><b>{formatCost(amount)}</b>
                <small>{tokens.toLocaleString('zh-CN')} Token</small></div>)}</div>}
        <p className="admin-subnote">{charge.articles} 篇 · {charge.calls} 次请求
            {known > 0 && ' · 缓存命中率 ' + (100 * charge.hit / known).toFixed(1) + '% · 节省 ' + formatCost(charge.saved)}</p>
        {charge.cache_unknown > 0 && <p className="admin-subnote">{charge.cache_unknown.toLocaleString('zh-CN')} 个输入 Token 缺少缓存明细，按未命中估算。</p>}
        {charge.unknown > 0 && <p className="admin-subnote">{charge.unknown} 次请求缺少用量明细或单价，未计入金额。</p>}
    </>;
}

export function ReadingCosts({report}: {report: ReadingReport}) {
    const [period, setPeriod] = useState<Period>('days_7');
    return <section className="admin-panel admin-pad reading-costs">
        <div className="admin-flex-between">
            <h2>外刊加工费用</h2>
            <span className="admin-subnote">北京时间 · 人民币估算 · 已计入全站费用</span>
        </div>
        <div className="reading-periods">{(Object.keys(windows) as Period[]).map(key =>
            <button type="button" key={key} aria-pressed={key === period} onClick={() => setPeriod(key)}>
                <span>{windows[key]}</span><strong>{formatCost(report[key].amount)}</strong>
            </button>)}</div>
        <Breakdown charge={report[period]}/>
        <details><summary>统计口径</summary>
            <p>按请求发起时段和当前参考单价回算，含补分析、重试及上游报告用量的失败请求。缓存命中率仅计算有明细的输入。金额先汇总，再保留两位小数。</p>
            {report.legacy > 0 && <p>已纳入 {report.legacy} 条旧版用量。旧稿仅保留最近一次用量，早期重试可能缺失。</p>}
            {report.unknown_calendar && <p>部分年份缺少节假日安排，按星期估算。</p>}
        </details>
    </section>;
}

export function ArticleCostDetails({charge}: {charge: ReadingCharge}) {
    return <details className="reading-costs edition-credit">
        <summary>本篇累计费用<ArticleCost charge={charge}/></summary>
        <Breakdown charge={charge}/>
    </details>;
}
