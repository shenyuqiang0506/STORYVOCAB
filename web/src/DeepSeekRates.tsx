import {useState} from 'react';

type Period = 'peak' | 'offpeak';
type PriceColumn = 'hit' | 'miss' | 'output';
export type Tariff = {model: string; period: Period} & Record<PriceColumn, number>;
type Draft = {model: string; period: Period} & Record<PriceColumn, string>;
const columns = ['hit', 'miss', 'output'] as const;
const labels = {hit: '输入命中', miss: '输入未命中', output: '输出'};
const draft = (rates: Tariff[]): Draft[] => rates.map(row => ({
    model: row.model, period: row.period, hit: String(row.hit), miss: String(row.miss), output: String(row.output)
}));

export function useTariffs(defaults: Tariff[], overrides: Tariff[] | null) {
    const [rows, setRows] = useState(() => draft(overrides ?? defaults));
    const [custom, setCustom] = useState(Boolean(overrides));
    function reset() {
        setRows(draft(defaults));
        setCustom(false);
    }
    function change(index: number, field: PriceColumn, value: string) {
        setRows(previous => previous.map((row, i) => i === index ? {...row, [field]: value} : row));
    }
    const payload = custom ? rows.map(row => ({
        ...row, hit: Number(row.hit), miss: Number(row.miss), output: Number(row.output)
    })) : null;
    return {rows, custom, reset, change, enable: () => setCustom(true), payload};
}

export function DeepSeekRates({editor, busy}: {editor: ReturnType<typeof useTariffs>; busy: boolean}) {
    const {custom, rows, reset, change, enable} = editor;
    return <section className="ds-pricing">
        <div className="admin-flex-between">
            <strong>DeepSeek · {custom ? '自定义分时价' : '官方分时价'}</strong>
            <button type="button" disabled={busy} onClick={custom ? reset : enable}>
                {custom ? '恢复官方价' : '手动调价'}
            </button>
        </div>
        <p className="admin-subnote">北京时间（UTC+8）周一至周五 09:00–12:00、14:00–18:00 为高峰，周末和节假日全天按空闲价估算。</p>
        <div className="ds-rates">{rows.map((row, index) => {
            const model = row.model === 'deepseek-flash' ? 'Flash' : 'Pro';
            const period = row.period === 'peak' ? '高峰' : '空闲';
            return <div className="ds-rate" key={row.model + row.period}>
                <strong>{model} · {period}</strong>
                {columns.map(field => <label key={field}>{labels[field]}
                    {custom ? <input aria-label={model + period + labels[field]} type="number" min="0" max="1000000"
                        disabled={busy} required step="0.000001" value={row[field]}
                        onChange={e => change(index, field, e.target.value)}/> : <b>¥{row[field]}</b>}
                </label>)}
            </div>;
        })}</div>
        <p className="admin-subnote">单位为元 / 百万 Token。内置价格核对于 2026-12-17，按当前单价回算历史费用。
            <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noreferrer">核对官方价格 ↗</a></p>
    </section>;
}
