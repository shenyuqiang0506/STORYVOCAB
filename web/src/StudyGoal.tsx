import {useRef, useState} from 'react';
import {Icon} from './Icons';

const exams = ['英语四级', '英语六级', '考研英语一', '考研英语二', '日常英语'];
type Goal = {exam: string; date: string};

function readGoal(key: string): Goal | null {
    try {
        const saved = JSON.parse(localStorage.getItem(key) || 'null');
        if (exams.includes(saved?.exam) && (saved.date === '' ||
            (/^\d{4}-\d\d-\d\d$/.test(saved.date) && Number.isFinite(Date.parse(saved.date))))) return saved;
    } catch {
        // Storage may be blocked in a private window.
    }
    return null;
}

export function StudyGoal({owner, today}: {owner: string; today: string}) {
    const key = 'storyvocab:goal:' + owner;
    const [goal, setGoal] = useState(() => readGoal(key));
    const [error, setError] = useState('');
    const dialog = useRef<HTMLDialogElement>(null);
    const days = goal?.date ? (Date.parse(goal.date) - Date.parse(today)) / 86400000 : null;

    function save(next: Goal | null) {
        try {
            if (next) localStorage.setItem(key, JSON.stringify(next));
            else localStorage.removeItem(key);
            setGoal(next);
            dialog.current?.close();
        } catch {
            setError('当前浏览器无法保存目标，请允许网站使用本地存储后重试。');
        }
    }

    return <>
        <button type="button" className="goal-trigger" aria-haspopup="dialog" onClick={() => {
            setError('');
            dialog.current?.querySelector('form')?.reset();
            dialog.current?.showModal();
        }}>
            <Icon name="goal" size={16}/>{goal?.exam ?? '设置学习目标'}
            {days !== null && (days === 0 ? ' · 今天考试' : days > 0 ? ' · 还有 ' + days + ' 天' : ' · 已结束')}
            {goal && <Icon name="pen" size={14}/>}
        </button>
        <dialog ref={dialog} className="goal-dialog" aria-labelledby="goal-title">
            <form className="form-stack" onSubmit={event => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                save({exam: String(values.get('exam')), date: String(values.get('date'))});
            }}>
                <div className="section-head">
                    <h2 id="goal-title">学习目标</h2>
                    <button type="button" className="update-close" aria-label="关闭" onClick={() => dialog.current?.close()}>
                        <Icon name="close"/>
                    </button>
                </div>
                <label>备考方向<select name="exam" defaultValue={goal?.exam ?? exams[0]}>
                    {exams.map(exam => <option key={exam}>{exam}</option>)}
                </select></label>
                <label>考试日期（可选）<input type="date" name="date" min={today} max="9999-12-31"
                    defaultValue={goal?.date ?? ''}/></label>
                <p className="muted small">目标仅保存在本机浏览器，倒计时按北京时间计算。</p>
                {error && <p role="alert" className="error">{error}</p>}
                <div className="button-row">
                    <button className="button primary" type="submit">保存目标</button>
                    {goal && <button className="button subtle" type="button" onClick={() => save(null)}>清除目标</button>}
                </div>
            </form>
        </dialog>
    </>;
}
