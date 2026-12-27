// Some PDF fonts encode ordinary Han characters as look-alike radical glyphs.
// Normalize just those glyphs. Keep punctuation and the editable source intact.
const pdfRadicals = {'⻓':'长','⺠':'民','⻔':'门','⻋':'车','⻚':'页','⻅':'见','⻛':'风','⻥':'鱼','⻦':'鸟','⻢':'马'};
function normalizeGlyphs(line) {
    return line.replace(/[\u2e80-\u2fd5]/gu,c=>pdfRadicals[c] ?? c.normalize('NFKC'));
}

export function paperLines(text, lineNumbers) {
    return text.replace(/[\u200b\ufeff]/g, '').split(/\r\n?|\n/)
        .map(line => normalizeGlyphs(line.trim().replace(/^#{1,6}\s+/, '')))
        .filter((line, index) => {
            if (!line || /^(?:<!--\s*page\s*\d+\s*-->|-{3,}|\[\]:)$/i.test(line)) return false;
            lineNumbers?.push(index);
            return true;
        })
        .map(line => line.replace(/[ \t]*\$\s*\^\{(th|st|nd|rd)\}\s*\$/gi, '$1')
            .replace(/^[（(]?[４５][０-９](?=[.．、:：)）\s]|$)/,label=>label.normalize('NFKC')));
}

const clozeStart = /^Section\s+(?:I|Ⅰ|1)\s+Use of English\b/i;
const readingStart = /^Section\s+(?:II|Ⅱ|2)\s+Reading Comprehension\b/i;
const translationStart = /^Section\s*(?:III|Ⅲ|3)\s*[:：.-]?\s*Translation\b/i;
const writingStart = /^Section\s*(?:IV|Ⅳ|4)\s*[:：.-]?\s*Writing\b/i;
const subjectiveNumber = /^(?:[（(](4[6-9]|5[0-2])[）)]|(4[6-9]|5[0-2])(?:[.．、:：)）]|\s+(?=Directions)|$))\s*/i;
export const answerHeading = /^(?:.{0,75}(?:试题|真题)答案|(?:.{0,65}(?:英语\s*(?:[（(]?[一二12][）)]?|[四六]级)|CET-?[46])(?:考试)?\s*(?:试题|真题)?)?参考答案(?:及解析|与解析)?|【参考答案】|答案与解析|Answer Key)[：:]?$/i;

// The reference can span several pages. Stop on unexpected labels so that
// model essays or a second set of answers never become part of the translation.
export function englishTwoKeys(lines, issues) {
    const reference = /^(?:【参考译文】|(?:参考)?译文(?=[:：\s]|$))\s*[:：]?\s*/;
    const start = lines.findIndex(s=>translationStart.test(s) || reference.test(s) || subjectiveNumber.test(s));
    if (start<0) return {objective:lines};
    const paragraphs = [];
    let numbered = false;
    for (let line of lines.slice(start)) {
        if (!paragraphs.length && translationStart.test(line)) continue;
        if (subjectiveNumber.test(line)) {
            if (!/^[（(]?46/.test(line) || numbered || paragraphs.length) {
                issues.push('英语二只需一份第 46 题参考译文，请检查重复题号并单独保留写作范文。');
                break;
            }
            numbered = true;
            line = line.replace(subjectiveNumber,'');
        }
        if (!paragraphs.length) line = line.replace(reference,'');
        if (!line) continue;
        if (/^(?:Section\s*[\dIⅠⅡⅢⅣV]+|Part\s+[ABC]\b|【?(?:参考)?(?:范文|答案|解析)|\d{1,3}\s*[-–—:.、．]|\d{1,3}[A-G]\b)/i.test(line) ||
            reference.test(line) || answerHeading.test(line)) {
            issues.push('请将第 46 题参考译文放在客观题答案之后，另行保存范文和解析。');
            break;
        }
        paragraphs.push(line);
    }
    return {objective:lines.slice(0,start),translation:paragraphs.join('\n')};
}

export function splitExamDocument(input) {
    const lines = input.replace(/\r\n?/g, '\n').split('\n');
    const cover = lines.slice(0, 30).join(' ').normalize('NFKC').replace(/\s+/g, '');
    const subject = /英语(?:\(([一二12])\)|([一二]))/.exec(cover);
    const label = subject?.[1] ?? subject?.[2];
    let exam = label === '一' || label === '1' ? 'postgraduate1' : label ? 'postgraduate2' :
        /英语四级|CET-?4/i.test(cover) ? 'cet4' : /英语六级|CET-?6/i.test(cover) ? 'cet6' : undefined;
    const year = cover.match(/(?:19|20)\d{2}年/)?.[0].slice(0, 4);
    let index = lines.findIndex(line => answerHeading.test(normalizeGlyphs(line.replace(/^[#\s]+/, '').trim())));
    if (!exam) {
        const body = lines.slice(0,index<0 ? lines.length : index).map(s=>s.replace(/^[#\s]+/,''));
        if (body.some(s=>readingStart.test(s)) && body.some(s=>translationStart.test(s) || writingStart.test(s) ||
            /^4[78][.．]\s*Directions/i.test(s))) exam = 'postgraduate2';
    }
    if (index < 0) return {source: input, answers: '', year, exam};
    let prev = index - 1;
    while (prev >= 0 && !lines[prev].trim()) prev--;
    if (/^\s*#*\s*\d{4}\s*年.*考试\s*$/.test(lines[prev])) index = prev;
    prev = index - 1;
    while (prev >= 0 && !lines[prev].trim()) prev--;
    if (/^\s*<!--\s*page\s*\d+\s*-->/i.test(lines[prev])) index = prev;
    return {source: lines.slice(0, index).join('\n').trim(), answers: lines.slice(index).join('\n').trim(), year, exam};
}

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
const matchHeader = /^(?:Part B|新题型)\s*[·：:—-]?\s*(段落填空|段落排序|小标题匹配|多项对应)?(?:\s*[(（]\d+\s*points?[)）])?$/i;

function parseMatching(raw, issues, name, exam) {
    const ordering = /numbered boxes|correctly placed|排序框/i.test(raw);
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
        } else if (previous && !/^(?:排序框|[（(]4[1-5][）)]|4[1-5][.、．])/.test(line)) {
            choices[previous] += ' '+line;
        } else {
            previous = undefined;
            lines.push(line);
        }
    }
    if (Object.keys(choices).sort().join('')!=='ABCDEFG' || Object.values(choices).some(v=>!v.trim())) {
        issues.push('新题型请核对 [A] 至 [G] 七个非空选项。');
    }
    const body = lines.join('\n').replace(/^4([1-5])[.、．][ \t]*/gm,'(4$1) ').replace(/（(4[1-5])）/g,'($1)');
    if (!name && exam==='postgraduate2') {
        const directions = body.split('(41)',1)[0];
        const headings = /\b(?:sub[- ]?)?(?:headings?|titles?)\b/i.test(directions);
        const namedPrompts = body.match(/^\(4[1-5]\)[ \t]+[^\n.!?]{1,60}$/gm)?.length===5;
        name = !headings && (/\bmatch(?:ing)?\b/i.test(directions) || namedPrompts) ? '多项对应' : '小标题匹配';
    }
    name ??= ordering ? '段落排序' : '段落填空';
    const mode = matchTypes[name];
    const title = '新题型 · '+name;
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

// English II has a single passage to translate. Some layouts label the three
// prompts only by section/part, others use question numbers without Part A/B.
function englishTwoParts(lines, issues) {
    const numbered = lines.map(s=>{
        const match = subjectiveNumber.exec(s);
        return match && Number(match[1] ?? match[2]);
    });
    const translation = lines.findIndex(s=>translationStart.test(s));
    const writing = lines.findIndex(s=>writingStart.test(s));
    const start = translation>=0 ? translation : numbered.indexOf(46);
    const partHeader = /^Part\s+([AB])(?:\s*[(（]\d+\s*points?[)）])?$/i;
    const labels = lines.map((s,i)=>i>start && partHeader.exec(s)?.[1].toUpperCase());
    const partA = labels.indexOf('A');
    const partB = labels.indexOf('B');
    const short = partA>=0 ? partA : numbered.indexOf(47);
    const long = partB>=0 ? partB : numbered.indexOf(48);
    const stops = [start,short,long,lines.length];
    if (start<0 || short<=start || long<=short || (writing>=0 && (writing<=start || writing>=short)) ||
        lines.filter(s=>translationStart.test(s)).length>1 || lines.filter(s=>writingStart.test(s)).length>1 ||
        labels.lastIndexOf('A')!==partA || labels.lastIndexOf('B')!==partB || lines.some(s=>/^Part C$/i.test(s))) {
        issues.push('英语二整卷请按顺序列出 Section III Translation（46）、Section IV Writing 的小作文（47）和大作文（48）。');
        return {start,parts:[]};
    }
    if (numbered.some((n,i)=>n && (n>48 || i<start || (writing>=0 && i>=writing && i<short)))) {
        issues.push('英语二主观题题号应为 46、47、48，请核对题号与分区。');
    }
    const parts = [46,47,48].map((number,i)=>{
        const end = i===0 && writing>=0 ? writing : stops[i+1];
        const numbers = numbered.slice(stops[i],end).filter(Boolean);
        if (numbers.length && (numbers.length!==1 || numbers[0]!==number)) {
            issues.push('英语二第 '+number+' 题的题号重复或顺序有误。');
        }
        const body = lines.slice(stops[i],end)
            .filter(s=>!translationStart.test(s) && !partHeader.test(s))
            .map(s=>s.replace(subjectiveNumber,'').replace(/^Directions\b\s*[:：]?\s*/i,''))
            .filter(Boolean);
        if (i===0) {
            // Keep the complete source, including any inline instructions, but
            // do not accept the printed translation directions alone as a text.
            const directions = /^(?:Translate\b|Write your translation\b|\(?\d+\s*points?\)?$)/i;
            if (!body.some(s=>/[A-Za-z]/.test(s) && !directions.test(s))) {
                issues.push('第 46 题缺少待翻译的英文短文。');
            }
        } else if (!body.some(s=>!/^图示[：:]/.test(s))) issues.push('第 '+number+' 题缺少写作要求。');
        return {index:numbers.includes(number) ? numbered.indexOf(number,stops[i]) : stops[i],passage:body.join('\n')};
    });
    return {start,parts};
}

export function parseFullPaper(lines, lineNumbers, exam, parseReading, issues, imageNumbers) {
    const first = lines.findIndex(s=>clozeStart.test(s) || /^(?:考研专项\s*[·：:]?\s*)?完形填空[:：]?$/.test(s));
    const second = lines.findIndex(s=>readingStart.test(s));
    const matchIndex = lines.findIndex(s=>matchHeader.test(s));
    if (first<0 && second<0 && matchIndex<0) return null;
    // A bare Part B may be a heading in an older multiple-choice passage.
    if (first<0 && second<0 && /^Part B$/i.test(lines[matchIndex]) &&
        !lines.some(s=>/排序框|\(41\)|\[G\]/.test(s))) return null;
    const whole = lines.some(s=>/^(?:Part C$|Section\s*(?:III|IV|Ⅲ|Ⅳ|3|4)(?:\s|$))/i.test(s) ||
        subjectiveNumber.test(s) || translationStart.test(s) || writingStart.test(s));
    const englishTwo = whole && exam==='postgraduate2' ? englishTwoParts(lines,issues) : null;
    const sections = [];
    const subjective = englishTwo ? [englishTwo.start] : [
        lines.findIndex(s => /^Part C$/i.test(s)),
        lines.findIndex(s => /^51[.．]\s*Directions/i.test(s)),
        lines.findIndex(s => /^52[.．]\s*Directions/i.test(s)),
    ];
    const markers = [first, second, matchIndex, ...subjective, lines.length];
    const parts = markers.slice(0, -1).map((start, i) => {
        if (start < 0) return '';
        const end = markers.slice(i + 1).find(n => n > start);
        return lines.slice(start + 1, end).filter(s => !/^(?:Directions[:：]?|Part [AB]|Section (?:III|Ⅲ|3) Writing)$/i.test(s)).join('\n');
    });
    const [cloze, reading, matching] = parts;
    if (cloze) sections.push({...parseCloze(cloze, issues, parseReading), sourceLine: lineNumbers[first]});
    const texts = parseReading(reading.slice(Math.max(0,reading.search(/^Text\s+[1-4]\b/im))),issues);
    for (const text of texts) sections.push({...text, sourceLine: lineNumbers[lines.indexOf(text.title, second)]});
    if (matching) sections.push({...parseMatching(matching, issues, matchHeader.exec(lines[matchIndex])[1], exam), sourceLine: lineNumbers[matchIndex]});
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
    const tail = englishTwo?.parts ?? parts.slice(3).map((passage,i)=>({passage,index:markers[i+3]}));
    const [translation,short,long] = tail;
    if (translation?.passage) {
        const group = englishTwo ? {kind:'translation',title:'英译汉 · 全文翻译',passage:translation.passage,
            questions:[question(46,'将整篇英文短文译成中文。')]} : parseTranslation(translation.passage,issues);
        sections.push({...group,sourceLine:lineNumbers[translation.index]});
    }
    for (const [number, title, part] of [[englishTwo ? 47 : 51, '小作文', short], [englishTwo ? 48 : 52, '大作文', long]]) {
        const passage = part?.passage;
        if (!passage) continue;
        const needsImage = /\b(?:drawing|picture|cartoon|chart|graph)s?\b/i.test(passage) ||
            (englishTwo && /\b(?:diagram|table)s?\b|图表|!\[.*?\]\(|<img\b/i.test(passage));
        if (needsImage && !imageNumbers.includes(number) &&
            !/^图示[：:]\s*\S.+/m.test(passage)) {
            issues.push('第 ' + number + ' 题需要配图，请添加原图或补充「图示：图片内容」。');
        }
        sections.push({kind: 'writing', title, passage, questions: [question(number, title)],
            sourceLine: lineNumbers[part.index]});
    }
    const expected = englishTwo ? '20,5,5,5,5,5,1,1,1' : '20,5,5,5,5,5,5,1,1';
    if (sections.map(s => s.questions.length).join() !== expected || sections[0]?.questions[0]?.number !== 1 ||
        markers.some((start,i)=>start<0 || (i>0 && start<=markers[i-1]))) {
        issues.push('整卷结构不完整，请核对完形表格、四篇阅读、新题型、翻译和两道写作题。');
    }
    return sections;
}
