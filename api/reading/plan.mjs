import {studyDate} from '../study.mjs';

const day = 86400000;
const bands = [
    {hour:'06', levels:['四级']},
    {hour:'12', levels:['六级']},
    {hour:'18', levels:['考研','雅思']}
];

function issues(now) {
    const today = studyDate(now);
    return bands.map(({hour,levels}) => {
        const todayAt = Date.parse(today + 'T' + hour + ':00:00+08:00');
        const first = todayAt > +now ? todayAt : todayAt + day;
        return {first, hour, levels};
    });
}

export function nextIssueDelay(now) {
    return Math.min(...issues(now).map(issue => issue.first)) - now.getTime();
}

const reference = row => ({id:row.id, title:row.title, level:row.level, reviewed:row.state === 'reviewed'});

// The next fourteen occurrences of each issue, including the remaining slots today.
export async function readingPlan(db, ready, now = new Date()) {
    const articles = db.collection('reading_articles');
    const slots = issues(now).flatMap(({first, hour, levels}) => Array.from({length:14}, (_, i) => ({
        time: studyDate(new Date(first + i * day)) + 'T' + hour + ':00', levels
    }))).sort((a,b) => a.time.localeCompare(b.time));
    const times = slots.map(slot => new Date(slot.time + ':00+08:00'));
    const booked = await articles.find({state:'approved',publish_at:{$in:times}},
        {projection:{id:1,title:1,level:1,publish_at:1}}).toArray();
    const byTime = new Map(booked.map(row => [+row.publish_at,reference(row)]));
    slots.forEach((slot,i) => {slot.article = byTime.get(+times[i]);});
    const drafts = articles.find({state:{$in:['reviewed','draft']},level:{$in:bands.flatMap(b => b.levels)},
        'ai.status':{$nin:['queued','running','failed']}}, {projection:{words:0,quota_receipts:0}})
        .sort({state:-1,updated_at:1,_id:1});
    let missing = slots.length - byTime.size;
    for await (const row of drafts) {
        if (!missing) break;
        const next = slots.find(s => !s.article && !s.candidate && s.levels.includes(row.level));
        if (next && ready(row)) {
            next.candidate = reference(row);
            missing--;
        }
    }
    return {slots, next_issue_ms:nextIssueDelay(now)};
}

// Use the learner's existing ranked, live-only list. A rerun never changes publication or progress.
export function featureIssue(items, articles, now) {
    const {first, hour, levels} = issues(now).sort((a,b) => b.first - a.first)[0];
    const scheduled = articles.find(row => +row.publish_at === first - day);
    const selected = items.find(item => item.id === scheduled?.id)
        ?? items.find(item => levels.includes(item.level) && !item.storyId)
        ?? items.find(item => !item.storyId)
        ?? items.find(item => levels.includes(item.level))
        ?? items[0];
    if (selected) selected.issue = {hour, repeat:!scheduled};
}
