// Normalize only for preview. The original page markers, layout and OCR remain editable.
export function paperLines(text, lineNumbers) {
    return text.replace(/[\u200b\ufeff]/g, '').split(/\r\n?|\n/)
        .map(line => line.trim().replace(/^#{1,6}\s+/, ''))
        .filter((line, index) => {
            if (!line || /^(?:<!--\s*page\s*\d+\s*-->|-{3,}|\[\]:)$/i.test(line)) return false;
            lineNumbers?.push(index);
            return true;
        })
        .map(line => line.replace(/[ \t]*\$\s*\^\{(th|st|nd|rd)\}\s*\$/gi, '$1'));
}

export function splitExamDocument(input) {
    const lines = input.replace(/\r\n?/g, '\n').split('\n');
    const cover = lines.slice(0, 30).join(' ').replace(/\s+/g, '');
    const subject = /英语[（(]?([一二])[）)]?/.exec(cover)?.[1];
    const exam = subject === '一' ? 'postgraduate1' : subject === '二' ? 'postgraduate2' :
        /英语四级|CET-?4/i.test(cover) ? 'cet4' : /英语六级|CET-?6/i.test(cover) ? 'cet6' : undefined;
    const year = cover.match(/(?:19|20)\d{2}年/)?.[0].slice(0, 4);
    let index = lines.findIndex(line => /^(?:.{0,75}试题答案|参考答案|答案与解析)[：:]?$/.test(line.replace(/^[#\s]+/, '').trim()));
    if (index < 0) return {source: input, answers: '', year, exam};
    let prev = index - 1;
    while (prev >= 0 && !lines[prev].trim()) prev--;
    if (/^\s*#*\s*\d{4}\s*年.*考试\s*$/.test(lines[prev])) index = prev;
    prev = index - 1;
    while (prev >= 0 && !lines[prev].trim()) prev--;
    if (/^\s*<!--\s*page\s*\d+\s*-->/i.test(lines[prev])) index = prev;
    return {source: lines.slice(0, index).join('\n').trim(), answers: lines.slice(index).join('\n').trim(), year, exam};
}

const clozeStart = /^Section\s+(?:I|Ⅰ|1)\s+Use of English\b/i;
const readingStart = /^Section\s+(?:II|Ⅱ|2)\s+Reading Comprehension\b/i;
const question = (number, stem) => ({number, stem, options: {}});
const range = (start, length) => Array.from({length}, (_, i) => start + i);

function parseCloze(raw, issues, parseReading) {
    const table = /<table\b/i.test(raw);
    const first = table ? raw.search(/<table\b/i) : raw.search(/^\d{1,3}[.．、)）:：]\s*(?=\[A\]|\(A\)|A[.．、)）])/m);
    const passage = (first<0 ? raw : raw.slice(0,first)).trim()
        .replace(/\$?\s*\\underline\{(\d+)\}\s*\$?/g, ' 【$1】')
        .replace(/_{2,}\s*(\d{1,2})\s*_{2,}|\[(\d{1,2})\]/g,(_,a,b)=>'【'+(a||b)+'】');
    const questions = [];
    if (!table && first>=0) {
        for (const group of parseReading(raw.slice(first),issues)) {
            for (const item of group.questions) {
                if (item.stem) issues.push('请核对完形第 '+item.number+' 题的选项。');
                questions.push({...item,stem:'第 '+item.number+' 空'});
            }
        }
    }
    // Extract only text from table cells. Never mount imported HTML or fetch embedded assets.
    for (const row of raw.split(/<tr\b[^>]*>/i).slice(1)) {
        const cells = row.split(/<td\b[^>]*>/i).slice(1).map(cell => cell.split(/<\/td>/i)[0].replace(/<[^>]*>/g, '').trim());
        const number = Number(cells.shift()?.match(/^(\d{1,3})[.．、]?$/)?.[1]);
        if (!number || cells.length !== 4) {
            issues.push('完形填空的表格应每行包含题号和四个选项。');
            continue;
        }
        const item = question(number, '第 ' + number + ' 空');
        for (const cell of cells) {
            const choice = /^\[([A-D])\]\s*(.+)$/s.exec(cell);
            if (choice) item.options[choice[1]] = choice[2];
        }
        questions.push(item);
    }
    if (questions.length!==20 || questions.some((q,i)=>q.number!==i+1)) {
        issues.push('完形填空需按 1–20 题依次列出四个选项。');
    }
    const blanks = [...passage.matchAll(/【(\d+)】/g)].map(m => Number(m[1]));
    const missing = range(1, 20).filter(n => !blanks.includes(n));
    if (missing.length) issues.push('完形第 ' + missing.join('、') + ' 空缺少明确标记，请核对后用【题号】标出。');
    else if (blanks.length!==20 || /【0\d+】/.test(passage) || blanks.some((n, i) => n !== i + 1)) issues.push('完形填空的空号重复或顺序有误。');
    return {kind: 'cloze', title: '完形填空', passage, questions};
}

const matchTypes = {段落填空:'gap',段落排序:'order',小标题匹配:'heading',多项对应:'correspondence'};
const matchHeader = /^(?:Part B|新题型)\s*[·：:—-]?\s*(段落填空|段落排序|小标题匹配|多项对应)?$/i;

function parseMatching(raw, issues, name) {
    const ordering = /numbered boxes|correctly placed|排序框/i.test(raw);
    const mode = matchTypes[name] ?? (ordering ? 'order' : 'gap');
    const title = '新题型 · '+(name ?? (ordering ? '段落排序' : '段落填空'));
    const choices = {};
    const lines = [];
    let previous;
    for (const line of raw.split('\n')) {
        const option = /^(?:\[([A-Z])\]|\(([A-Z])\)|([A-Z])[.、)）])\s*(.*)$/.exec(line);
        if (option) {
            const k = option[1] || option[2] || option[3];
            if (Object.hasOwn(choices,k)) issues.push('新题型选项 '+k+' 重复。');
            choices[k] = option[4];
            previous = k;
        } else if (previous && !/^(?:排序框|[（(]4[1-5][）)]|4[1-5][.、])/.test(line)) {
            choices[previous] += ' '+line;
        } else {
            previous = undefined;
            lines.push(line);
        }
    }
    if (Object.keys(choices).sort().join('')!=='ABCDEFG' || Object.values(choices).some(v=>!v.trim())) {
        issues.push('新题型请核对 [A] 至 [G] 七个非空选项。');
    }
    const body = lines.join('\n').replace(/^4([1-5])[.、．]\s*/gm,'(4$1) ').replace(/（(4[1-5])）/g,'($1)');
    const passage = [body,...Object.entries(choices).map(([key,text])=>'['+key+'] '+text)].filter(Boolean).join('\n');
    const numbers = range(41,5);
    const order = [];
    if (mode==='order') {
        const frames = lines.filter(line=>/^排序框[：:]/.test(line));
        const tokens = frames[0]?.slice(4).trim().split(/[\s→,，>\-]+/) ?? [];
        const fixed = tokens.filter(s=>/^[A-G]$/.test(s));
        const supplied = [...raw.matchAll(/paragraph\s+([A-G])\s+has been correctly placed/gi)].map(m=>m[1].toUpperCase());
        if (frames.length!==1 || fixed.length<1 || fixed.length>2 || new Set(fixed).size!==fixed.length ||
            supplied.some(s=>!fixed.includes(s)) || tokens.filter(s=>!fixed.includes(s)).join()!==numbers.join()) {
            issues.push('第 41–45 题请按原卷补一行「排序框：」，用空格隔开题号和已给字母。');
        }
        order.push(...tokens.map(v=>fixed.includes(v)?v:Number(v)));
    } else {
        const markers = [...body.matchAll(/\((4[1-5])\)/g)].map(m=>+m[1]);
        if (markers.join()!==numbers.join() || ordering) issues.push('请核对新题型原文中的 (41) 至 (45) 题号及题型。');
    }
    const questions = numbers.map(n=>{
        if (mode!=='correspondence') return question(n,'第 '+n+' 空');
        const stem = body.split('('+n+')')[1]?.split('\n')[0].trim();
        return question(n,stem ?? '');
    });
    return {kind:'matching',title,mode,passage,choices,questions,...(mode==='order' && {order})};
}

function parseTranslation(passage, issues) {
    const markers = [...passage.matchAll(/[（(](4[6-9]|50)[）)]/g)];
    let incomplete = false;
    const questions = markers.map((match, i) => {
        const fragment = passage.slice(match.index + match[0].length, markers[i + 1]?.index);
        const target = fragment.match(/^\s*<u>(.+?)<\/u>/is)?.[1].trim();
        if (!target) incomplete = true;
        return question(+match[1], target || '翻译原文中对应的划线部分');
    });
    if (incomplete) {
        issues.push('第 46–50 题请核对划线范围，在题号后用 <u>原句</u> 标出。');
    }
    return {kind: 'translation', title: '英译汉', passage: passage.replace(/<\/?u>/gi, ''), questions};
}

export function parseFullPaper(lines, lineNumbers, exam, parseReading, issues, imageNumbers) {
    const first = lines.findIndex(s=>clozeStart.test(s) || /^(?:考研专项\s*[·：:]?\s*)?完形填空[:：]?$/.test(s));
    const second = lines.findIndex(s=>readingStart.test(s));
    const matchIndex = lines.findIndex(s=>matchHeader.test(s));
    if (first<0 && second<0 && matchIndex<0) return null;
    // A bare Part B may be a heading in an older multiple-choice passage.
    if (first<0 && second<0 && /^Part B$/i.test(lines[matchIndex]) &&
        !lines.some(s=>/排序框|\(41\)|\[G\]/.test(s))) return null;
    const whole = lines.some(s=>/^(?:Part C$|Section\s+(?:III|IV|Ⅲ|Ⅳ|3|4)\b|(?:46|47|48|51|52)[.．]\s*Directions)/i.test(s));
    if (whole && exam==='postgraduate2') {
        issues.push('英语二请单独导入第 1–45 题客观题，暂不支持翻译与写作整卷校对。');
        return [];
    }
    const sections = [];
    const markers = [
        first, second, matchIndex,
        lines.findIndex(s => /^Part C$/i.test(s)),
        lines.findIndex(s => /^51[.．]\s*Directions/i.test(s)),
        lines.findIndex(s => /^52[.．]\s*Directions/i.test(s)),
        lines.length
    ];
    const parts = markers.slice(0, -1).map((start, i) => {
        if (start < 0) return '';
        const end = markers.slice(i + 1).find(n => n > start);
        return lines.slice(start + 1, end).filter(s => !/^(?:Directions[:：]?|Part [AB]|Section (?:III|Ⅲ|3) Writing)$/i.test(s)).join('\n');
    });
    const [cloze, reading, matching, translation, short, long] = parts;
    if (cloze) sections.push({...parseCloze(cloze, issues, parseReading), sourceLine: lineNumbers[first]});
    const texts = parseReading(reading.slice(Math.max(0,reading.search(/^Text\s+[1-4]\b/im))),issues);
    for (const text of texts) sections.push({...text, sourceLine: lineNumbers[lines.indexOf(text.title, second)]});
    if (matching) sections.push({...parseMatching(matching, issues, matchHeader.exec(lines[matchIndex])[1]), sourceLine: lineNumbers[markers[2]]});
    if (!whole) {
        const indices = [first,second,matchIndex].filter(i=>i>=0);
        const priorReading = second<0 && matchIndex>=0 && lines.slice(0,matchIndex).some(s=>/^Text\s+\d+$/i.test(s));
        const incomplete = indices.some((n,i)=>i>0 && n<=indices[i-1]) ||
            (first>=0 && !cloze) || (matchIndex>=0 && !matching) || priorReading ||
            (second>=0 && (!texts.length || texts.length>4 || texts.some(s=>s.questions.length!==5))) ||
            (first>=0 && second>=0 && (texts.length!==4 || matchIndex<0));
        if (incomplete) issues.push('请核对专项题型及顺序。合卷应包含 20 空完形、四篇阅读和 5 道新题型。');
        return sections;
    }
    if (translation) sections.push({...parseTranslation(translation, issues), sourceLine: lineNumbers[markers[3]]});
    for (const [number, title, passage] of [[51, '小作文', short], [52, '大作文', long]]) {
        if (!passage) continue;
        if (/\b(?:drawing|picture|cartoon|chart|graph)\b/i.test(passage) && !imageNumbers.includes(number) &&
            !/^图示[：:]\s*\S.+/m.test(passage)) {
            issues.push('第 ' + number + ' 题需要配图，请添加原图或补充「图示：图片内容」。');
        }
        sections.push({kind: 'writing', title, passage, questions: [question(number, title)],
            sourceLine: lineNumbers[markers[number === 51 ? 4 : 5]]});
    }
    if (sections.map(s => s.questions.length).join() !== '20,5,5,5,5,5,5,1,1' || sections[0]?.questions[0]?.number !== 1) {
        issues.push('整卷结构不完整，请核对完形表格、四篇阅读、新题型、翻译和两道写作题。');
    }
    return sections;
}
