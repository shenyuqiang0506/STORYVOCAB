import {answerNote} from './cet-training.mjs';
import {trainingMistakes} from './training-papers.mjs';
import {badInput, HttpError} from './errors.mjs';

export function subset(sheet, numbers) {
    const selected = new Set(numbers);
    return sheet.map(section => ({
        ...section, questions:section.questions.filter(q=>selected.has(q.number))
    })).filter(section=>section.questions.length);
}

// Derive each question's history from immutable submissions. Blanks never change its state.
// This also covers timeout grading and repeated submit requests without a second write.
export async function mistakeHistory(db, owner, {includeSubmitted=false}={}) {
    const groups = new Map();
    const fields = {paper_id:1,revision:1,run:1,focus:1,numbers:1,submitted_at:1,'score.keys':1,responses:1};
    for (const drill of [false,true]) {
        const collection = db.collection(drill ? 'paper_drills' : 'paper_attempts');
        for await (const row of collection.find(owner,{projection:fields})) {
            const id = row.paper_id + ':' + row.revision;
            if (!groups.has(id)) groups.set(id, {
                paper_id:row.paper_id, revision:row.revision, run:0, active:false, training:false, questions:new Map()
            });
            const group = groups.get(id);
            if (drill && row.run>group.run) {
                group.run = row.run;
                group.active = !row.submitted_at;
            }
            if (!row.submitted_at) {
                if (!drill) group.training = true;
                continue;
            }
            if (!drill && includeSubmitted) {
                Object.assign(group.submittedKeys ??= {},row.score.keys);
                if (!row.focus) group.whole=true;
                else for (const n of row.numbers) (group.submittedNumbers ??= new Set()).add(n);
            }
            const order = row.submitted_at.toISOString() + row._id;
            for (const [n,key] of Object.entries(row.score.keys)) {
                const selected = row.responses[n];
                if (!selected) continue;
                const number = Number(n);
                const entry = group.questions.get(number) ?? {number,wrong_count:0,latest:'',lastError:''};
                if (order>entry.latest) {
                    entry.resolved = selected===key;
                    entry.latest = order;
                }
                if (selected!==key) {
                    entry.wrong_count++;
                    if (includeSubmitted) (entry.selections ??= new Set()).add(selected);
                    if (order>entry.lastError) Object.assign(entry,{lastError:order,selected,key,wrong_at:row.submitted_at});
                }
                group.questions.set(number,entry);
            }
        }
    }
    for (const [id, group] of groups) {
        for (const [n,q] of group.questions) if (!q.wrong_count) group.questions.delete(n);
        if (!group.questions.size && !group.submittedKeys) groups.delete(id);
    }
    return groups;
}

export async function mistakeBook(db, owner, published) {
    const groups = await mistakeHistory(db,owner);
    if (!groups.size) return [];
    const projection = {title:1, year:1, exam:1, edition:1, revision:1, 'sheet.title':1, 'sheet.kind':1,
        'sheet.questions.number':1, 'sheet.questions.stem':1};
    const items = [];
    const ids = [...groups.values()].map(g=>g.paper_id);
    const [papers,extra] = await Promise.all([
        db.collection('exam_papers').find({...published,_id:{$in:ids}},{projection}).toArray(),
        trainingMistakes(db,owner,ids)
    ]);
    for (const {sheet,...paper} of [...papers,...extra]) {
        const group = groups.get(paper._id+':'+paper.revision);
        if (!group) continue;
        const {active,run,training} = group;
        const questions = [];
        for (const section of sheet) {
            for (const {number,stem} of section.questions) {
                const entry = group.questions.get(number);
                if (!entry) continue;
                const {wrong_count,wrong_at,resolved} = entry;
                questions.push({number,stem,section:section.title,kind:section.kind,wrong_count,wrong_at,resolved});
            }
        }
        if (questions.length) items.push({...paper,active,run,training,questions,
            latest:Math.max(...questions.map(q=>+q.wrong_at))});
    }
    return items.sort((a,b)=>b.latest-a.latest);
}

export async function selectMistakes(db, owner, numbers) {
    if (!Array.isArray(numbers) || !numbers.length || numbers.length>150 ||
        numbers.some(n=>!Number.isInteger(n)) || new Set(numbers).size!==numbers.length) {
        throw badInput('请勾选要复练的错题。');
    }
    const group = (await mistakeHistory(db,owner)).values().next().value;
    if (!group || numbers.some(n=>!group.questions.has(n))) throw badInput('只能复练自己在当前版本答错过的题。');
    if (group.training) throw new HttpError(409,'paper_active','请先完成这份试卷正在进行的作答。');
    return Object.fromEntries(numbers.map(n=>[n,group.questions.get(n).key]));
}

export async function reviewMistake(db, owner, paper, number) {
    const group = (await mistakeHistory(db,owner)).values().next().value;
    const item = group?.questions.get(number);
    if (!item) throw new HttpError(404,'mistake_missing','找不到这道错题，请返回错题本。');
    if (group.active || group.training) throw new HttpError(409,'paper_active','请先交卷，再查看错题解析。');
    const {selected,key,wrong_count,resolved} = item;
    return {number,selected,key,wrong_count,resolved,solution:answerNote(paper,number,selected)};
}
