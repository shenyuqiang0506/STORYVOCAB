import {useEffect, useRef, useState} from 'react';
import {exams, topics, validGoal, type Goal} from '../../shared/study-plan.mjs';
import {api, message, type Session} from './api';
import {Icon} from './Icons';
import {sessionOwner} from './storage';

export type GoalUpdate = {study_goal: Goal | null; goal_version: number};

// Local-only settings from the first homepage remain available until the
// learner explicitly saves them. A remote clear must never revive an old copy.
export function currentGoal(session: Session): Goal | null {
    if (session.goal_version || session.study_goal) return session.study_goal ?? null;
    try {
        const old = JSON.parse(localStorage.getItem('storyvocab:goal:' + sessionOwner(session)) ?? 'null');
        const goal = {...old, topics: []};
        return validGoal(goal) ? goal : null;
    } catch {
        return null;
    }
}

function EditGoal({session, goal, today, close, onSave}: {
    session: Session; goal: Goal | null; today: string; close: () => void; onSave: (value: GoalUpdate) => void
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [version] = useState(session.goal_version ?? 0);
    const [interests, setInterests] = useState(goal?.topics ?? []);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => { dialog.current?.showModal(); }, []);

    async function save(next: Goal | null) {
        setBusy(true);
        setError('');
        try {
            const result = await api<GoalUpdate>('/account/study-goal', {body: {goal: next, version}});
            try {
                localStorage.removeItem('storyvocab:goal:' + sessionOwner(session));
            } catch {
                // Account settings already supersede the local copy.
            }
            onSave(result);
            dialog.current?.close();
        } catch (err) {
            setError(message(err));
            setBusy(false);
        }
    }

    return <dialog ref={dialog} className="goal-dialog" aria-labelledby="goal-title" onClose={close}
                   onCancel={event => { if (busy) event.preventDefault(); }}>
        <form className="form-stack" onSubmit={event => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            void save({exam: String(values.get('exam')), date: String(values.get('date')), topics: interests});
        }}>
            <div className="section-head">
                <h2 id="goal-title">学习目标</h2>
                <button type="button" className="update-close" aria-label="关闭" disabled={busy}
                    onClick={() => dialog.current?.close()}><Icon name="close"/></button>
            </div>
            <label>备考方向<select name="exam" disabled={busy} defaultValue={goal?.exam ?? exams[0]}>
                {exams.map(exam => <option key={exam}>{exam}</option>)}
            </select></label>
            <label>考试日期（可选）<input type="date" name="date" min={today} max="9999-12-31" disabled={busy}
                defaultValue={goal?.date && goal.date >= today ? goal.date : ''}/></label>
            <fieldset className="interest-picker" disabled={busy}>
                <legend>阅读兴趣（最多 3 项）</legend>
                <div className="button-row">{topics.map(topic => {
                    const checked = interests.includes(topic);
                    return <button type="button" key={topic} aria-pressed={checked}
                        disabled={!checked && interests.length >= 3}
                        onClick={() => setInterests(checked ? interests.filter(t => t !== topic) : [...interests, topic])}>
                        {topic}
                    </button>;
                })}</div>
            </fieldset>
            <p className="muted small">保存后同步到当前账号，倒计时按北京时间计算。生成短文时会参考所选兴趣。</p>
            {error && <p role="alert" className="error">{error}</p>}
            <div className="button-row">
                <button className="button primary" type="submit" disabled={busy}>{busy ? '保存中…' : '保存目标'}</button>
                {goal && <button className="button subtle" type="button" disabled={busy}
                                 onClick={() => void save(null)}>清除目标</button>}
            </div>
        </form>
    </dialog>;
}

export function StudyGoal({session, today, onSave}: {
    session: Session; today: string; onSave: (value: GoalUpdate) => void
}) {
    const goal = currentGoal(session);
    const [open, setOpen] = useState(false);
    const days = goal?.date ? (Date.parse(goal.date) - Date.parse(today)) / 86400000 : null;
    return <>
        <button type="button" className="goal-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <Icon name="goal" size={16}/>{goal?.exam ?? '设置学习目标'}
            {days !== null && (days === 0 ? ' · 今天考试' : days > 0 ? ' · 还有 ' + days + ' 天' : ' · 已结束')}
            {goal && <Icon name="pen" size={14}/>}
        </button>
        {open && <EditGoal session={session} goal={goal} today={today} close={() => setOpen(false)} onSave={onSave}/>}
    </>;
}
