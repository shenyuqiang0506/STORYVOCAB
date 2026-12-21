import {useState} from 'react';

type Reference = {reviewed?: boolean; id: string; title: string; level: string};
type Slot = {time: string; levels: string[]; article?: Reference; candidate?: Reference};
export type Plan = {slots: Slot[]; next_issue_ms: number; incoming: number; missing: number; collect: number};

export function ReadingPlan({plan, open, busy}: {plan: Plan; open: (id: string) => void; busy: boolean}) {
    const [expanded, setExpanded] = useState('');
    const {slots, missing, incoming} = plan;
    const scheduled = slots.filter(s => s.article).length;
    const reviewed = slots.filter(s => s.candidate?.reviewed).length;
    const groups = ['06:00','12:00','18:00'].map(hour => ({
        hour, entries: slots.filter(s => s.time.endsWith(hour))
    }));
    const current = groups.find(g => g.hour === expanded);
    return <section className="admin-panel admin-pad reading-plan">
        <div className="admin-flex-between">
            <h2>两周备稿与排期</h2>
            <span className="plan-total">已排期 {scheduled} / {slots.length} · 待发布 {reviewed} · 待审核 {slots.length - scheduled - missing - reviewed}
                {missing > 0 && <b>缺稿 {missing}</b>}</span>
        </div>
        <div className="plan-groups">{groups.map(({hour, entries}) => {
            const booked = entries.filter(s => s.article).length;
            const drafts = entries.filter(s => s.candidate).length;
            const gap = entries.length - booked - drafts;
            return <button key={hour} type="button" aria-expanded={hour === expanded}
                onClick={() => setExpanded(hour === expanded ? '' : hour)}>
                <strong>{hour}　{entries[0].levels.join(' / ')}</strong>
                <span className="plan-meter" aria-hidden="true">{entries.map(slot =>
                    <i key={slot.time} className={slot.article ? 'booked' : slot.candidate ? 'proposed' : ''}/>)}</span>
                <span>{booked} 已排 · {drafts} 备稿 · {gap ? '缺 ' + gap + ' 篇' : '备稿充足'}</span>
            </button>;
        })}</div>
        <p className="admin-subnote">北京时间 · 点击时段查看未来 14 期。审核通过后可在「已审核」中批量排期，缺稿时推荐往期精选。</p>
        {!!incoming && <p className="admin-subnote">另有 {incoming} 篇采集稿待处理，分级后再安排时段。</p>}
        {!plan.collect && <p className="admin-subnote">自动采集已暂停，出现备稿缺口后恢复。仍可手动采集。</p>}
        {current && <div className="plan-days">{current.entries.map(slot => {
            const row = slot.article || slot.candidate;
            const label = <time dateTime={slot.time + '+08:00'}>{slot.time.slice(5,10).replace('-', '/')} · {expanded}</time>;
            return row ? <button key={slot.time} type="button" disabled={busy} onClick={() => open(row.id)}>
                {label}<span>{row.title}</span><b>{slot.article ? '已排期' : row.reviewed ? '已审核' : '去审核'}</b>
            </button> : <div key={slot.time}>{label}<span>暂无备稿</span></div>;
        })}</div>}
    </section>;
}
