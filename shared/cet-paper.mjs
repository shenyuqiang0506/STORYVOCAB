const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const heading = /^(?:Section\s*([ABC])(?:\s*[:：·–—-]?\s*(?:选词填空|长篇阅读(?:匹配)?|段落匹配|仔细阅读|Banked Cloze|Matching))?|(?:15\s*选\s*10\s*)?(选词填空|长篇阅读(?:匹配)?|段落匹配))[:：]?$/i;
const label = /^(?:\[([A-Z])\]|\(([A-Z])\)|([A-Z])[)）.．、])\s*(.*)$/;

// Keep a short, still-blank prompt for the mistake book, even for single-question drills.
export function bankQuestion(passage,number) {
    const token = '【'+number+'】';
    const index = passage.indexOf(token);
    const before = passage.slice(0,index).trim().split(/\s+/).slice(-6).join(' ');
    const after = passage.slice(index+token.length).trim().split(/\s+/,6).join(' ');
    return {number,stem:[before,token,after].join(' ').trim(),options:{}};
}

function bank(lines,issues) {
    const choices = {};
    const text = [];
    let inBank = false;
    for (const line of lines) {
        if (/^(?:Word Bank|备选词|词库)[:：]?$/i.test(line)) {
            inBank = true;
            continue;
        }
        if (!inBank && !label.test(line)) {
            text.push(line);
            continue;
        }
        inBank = true;
        for (const cell of line.split(/\s+(?=\[[A-Z]\]|\([A-Z]\)|[A-Z][)）.．、])/)) {
            const match = label.exec(cell);
            if (!match || !/^[a-zA-Z]+(?:[-'’][a-zA-Z]+)*$/.test(match[4])) {
                issues.push('选词填空的词库请按 [A] word 格式逐项列出。');
                continue;
            }
            const key = match[1] || match[2] || match[3];
            if (choices[key]) issues.push('词库选项 '+key+' 重复。');
            choices[key] = match[4];
        }
    }
    if (Object.keys(choices).sort().join('')!=='ABCDEFGHIJKLMNO' ||
        new Set(Object.values(choices).map(word=>word.toLowerCase().replaceAll('’',"'"))).size!==15) {
        issues.push('选词填空需要 A–O 共 15 个不同的备选词。');
    }
    const passage = text.join('\n').replace(/\$?\\underline\{(\d{1,3})\}\$?/g,'【$1】')
        .replace(/_{2,}\s*(\d{1,3})\s*_{2,}|\[(\d{1,3})\]/g,(_,a,b)=>'【'+(a||b)+'】');
    const blanks = [...passage.matchAll(/【(\d{1,3})】/g)];
    const questions = blanks.slice(0,10).map(([,n])=>bankQuestion(passage,Number(n)));
    if (/【0\d+】/.test(passage)) issues.push('选词填空的题号请去掉开头的 0。');
    if (blanks.length!==10) issues.push('选词填空需在原文中按顺序标记 10 空，如【26】。');
    return {kind:'bank',title:'选词填空 · 15 选 10',passage,choices,questions};
}

function longMatch(lines,issues) {
    const choices = {};
    const text = [];
    const questions = [];
    for (const line of lines) {
        const stem = /^(\d{1,3})[.．、)）:：](?!\d)\s*(.+)$/.exec(line);
        const mark = label.exec(line);
        if (/^\[[a-z]\]/.test(line)) issues.push('长篇阅读的段落标记请使用大写字母。');
        if (stem) {
            questions.push({number:Number(stem[1]),stem:stem[2],options:{}});
        } else if (mark) {
            const key = mark[1] || mark[2] || mark[3];
            if (questions.length || key!==alphabet[Object.keys(choices).length] || !mark[4]) {
                issues.push('长篇阅读请在题目前从 [A] 起连续标记非空段落。');
            }
            choices[key] = key;
            text.push('['+key+'] '+mark[4]);
        } else if (questions.length) {
            questions.at(-1).stem += ' '+line;
        } else if (!/^(?:Statements|题目)[:：]?$/i.test(line)) text.push(line);
    }
    if (Object.keys(choices).length<2 || questions.length!==10) {
        issues.push('长篇阅读匹配需有带字母标记的段落和 10 条带题号的陈述。');
    }
    return {kind:'longMatch',title:'长篇阅读匹配',passage:text.join('\n'),choices,questions};
}

export function parseCetPaper(lines,lineNumbers,parseReading,issues) {
    const marks = [];
    lines.forEach((line,index)=>{
        const match = heading.exec(line);
        if (match) marks.push({index,type:match[1]?.toUpperCase() ?? (match[2]==='选词填空'?'A':'B')});
    });
    // A plain Section A/B header is also common in older multiple-choice imports.
    const cet = marks.some(({index,type},i)=>{
        if (type==='C') return false;
        if (!/^Section\s*[AB][:：]?$/i.test(lines[index])) return true;
        const block = lines.slice(index+1,marks[i+1]?.index);
        if (type==='A') return block.some(s=>/【\d+】|_{2,}\s*\d+|\[\d+\]|\\underline\{\d+\}|^Word Bank/i.test(s));
        const firstQuestion = block.findIndex(s=>/^\d+[.．、)）:：]/.test(s));
        return block.slice(0,firstQuestion<0 ? block.length : firstQuestion).some(s=>label.test(s));
    });
    if (!cet) return null;
    return marks.flatMap(({index,type},i)=>{
        const block = lines.slice(index+1,marks[i+1]?.index);
        if (type==='C') {
            const start = block.findIndex(s=>/^Passage\s+(?:One|1|I)\b/i.test(s));
            const texts = parseReading(block.slice(Math.max(0,start)).join('\n'),issues);
            return texts.map(s=>({...s,sourceLine:lineNumbers[lines.indexOf(s.title,index+1)] ?? lineNumbers[index]}));
        }
        const section = type==='A' ? bank(block,issues) : longMatch(block,issues);
        return {...section,sourceLine:lineNumbers[index]};
    });
}

// The printed objective numbers stay 1–55. Give the two unnumbered tasks
// stable keys, even when only selected sections are published.
const cetWriting = 56;
export const cetTranslation = 57;
const parts = [
    /^Part\s*(?:I|1)\s*[:.、-]?\s*(?:Writing\b|写作)/i,
    /^Part\s*(?:II|2)\s*[:.、-]?\s*(?:Listening(?:\s+Comprehension)?\b|听力)/i,
    /^Part\s*(?:III|3)\s*[:.、-]?\s*(?:Reading(?:\s+Comprehension)?\b|阅读)/i,
    /^Part\s*(?:IV|4)\s*[:.、-]?\s*(?:Translation\b|翻译|汉译英)/i
];
function partNumber(line) {
    if (!/^Part/i.test(line)) return 0;
    const normalized = line.normalize('NFKC');
    return parts.findIndex(pattern=>pattern.test(normalized))+1;
}

function joinPartHeadings(lines) {
    // Keep the original line offsets for the administrator's source locator.
    const joined = [...lines];
    for (let i=0; i<joined.length-1; i++) {
        if (!/^Part\s*(?:I{1,3}|IV|[ⅠⅡⅢⅣ1-4])$/i.test(joined[i])) continue;
        const title = joined[i]+' '+joined[i+1];
        if (!partNumber(title)) continue;
        joined[i] = title;
        joined[i+1] = '';
    }
    return joined;
}

function listeningSection(block,parseReading,issues) {
    const questions = [];
    const instructions = [];
    // Split at the directions for the next recording so they cannot become
    // part of option D of the preceding question.
    const groups = block.join('\n').replace(/^(\d{1,2}[.．、])(?=\[A\]|\(A\)|A[.)）．])/gm,'$1 ')
        .split(/\n(?=(?:Section\s+[ABC]\b|Directions\s*[:：]|Questions?\s+\d+\b))/i);
    for (const group of groups) {
        for (const {passage,questions:items} of parseReading(group,issues)) {
            if (passage) instructions.push(passage);
            for (const item of items) questions.push({...item,stem:item.stem || '根据录音选择正确答案。'});
        }
    }
    if (questions.length!==25 || questions.some((q,i)=>q.number!==i+1)) {
        issues.push('听力应完整列出第 1–25 题。没有听力材料时，请移除整个 Part II 及其答案。');
    }
    return {kind:'listening',title:'听力理解',passage:instructions.join('\n') || '请根据录音作答。',questions};
}

export function parseCetWhole(input,lineNumbers,parseReading,issues,imageNumbers) {
    const lines = joinPartHeadings(input);
    const markers = [];
    lines.forEach((line,index)=>{
        const part = partNumber(line);
        if (part) markers.push({part,index});
    });
    // Part III by itself is also used for the existing reading-only importer.
    if (!markers.some(m=>m.part!==3)) return null;
    if (!['1234','134'].includes(markers.map(m=>m.part).join(''))) {
        issues.push('四六级整卷请依次保留 Part I Writing、Part II Listening、Part III Reading 和 Part IV Translation。无听力卷可省略 Part II。');
        return [];
    }
    const sections = [];
    for (const [i,{part,index}] of markers.entries()) {
        const end = markers[i+1]?.index;
        const start = lines[index+1]==='' ? index+2 : index+1;
        const block = lines.slice(start,end);
        const sourceLine = lineNumbers[index];
        if (part===2) {
            if ((!block.length && /[(（](?:略|省略|omitted)[)）]/i.test(lines[index])) ||
                (block.length===1 && /^[(（]?(?:听力)?(?:略|省略|未收录|omitted)[)）]?[。.]?$/i.test(block[0]))) continue;
            sections.push({...listeningSection(block,parseReading,issues),sourceLine});
            continue;
        }
        if (part===3) {
            const reading = parseCetPaper(block,lineNumbers.slice(start,end),parseReading,issues) ?? [];
            const expected = [['bank',26,10],['longMatch',36,10],['reading',46,5],['reading',51,5]];
            if (reading.length!==expected.length || expected.some(([kind,first,count],j)=>{
                const section = reading[j];
                return (section.kind ?? 'reading')!==kind || section.questions.length!==count ||
                    section.questions.some((q,k)=>q.number!==first+k);
            })) issues.push('四六级阅读需按顺序包含选词填空 26–35、长篇匹配 36–45 和两篇仔细阅读 46–50、51–55。');
            sections.push(...reading);
            continue;
        }
        const writing = part===1;
        const number = writing ? cetWriting : cetTranslation;
        const passage = block.join('\n').replace(/^Directions\s*[:：]?\s*/i,'').trim();
        if (block.some(s=>heading.test(s) || /^\d{1,2}[.．、)]\s*(?:\[A\]|\(A\)|A[).．])/.test(s) ||
            /^\d{1,2}\s*[-–—至]\s*\d{1,2}\s*[:：.]?\s*[A-O][A-O\s]+$/i.test(s))) {
            issues.push('主观题中混入了选择题或答案，请检查各部分标题和答案页。');
        }
        if (writing) {
            if (!passage || /^(?:\(?\d+\s*minutes?\)?)$/i.test(passage)) issues.push('Part I 缺少写作要求。');
            if (/\b(?:drawing|picture|cartoon|chart|graph|diagram|table)s?\b|图表|!\[.*?\]\(|<img\b/i.test(passage) &&
                !imageNumbers.includes(number) && !/^图示[：:]\s*\S.+/m.test(passage)) {
                issues.push('写作题需要配图，请添加写作原图或补充「图示：图片内容」。');
            }
        } else if (!/\p{Script=Han}/u.test(passage)) issues.push('Part IV 缺少待翻译的中文段落。');
        sections.push({kind:writing?'writing':'translation',title:writing?'写作':'汉译英',passage,sourceLine,
            questions:[{number,label:writing?'写作':'翻译',stem:writing?'按要求撰写英文短文。':'将中文段落译成英文。',options:{}}]});
    }
    return sections;
}

export function cetKeys(lines,issues) {
    const objective = [], paragraphs = [];
    const reference = /^(?:【参考译文】|(?:参考)?译文(?=[:：\s]|$)|(?:Reference|Sample) Translation\b)\s*[:：]?\s*/i;
    const number = /^(?:57[.．、:：)）]|[（(]57[)）])\s*/;
    let translation = false, essay = false;
    for (let line of joinPartHeadings(lines)) {
        if (!line) continue;
        const part = partNumber(line);
        if (!translation && part) {
            // A labelled sample essay remains in the private original only.
            essay = part===1;
            translation = part===4;
            continue;
        }
        if (essay) continue;
        if (reference.test(line) || number.test(line)) {
            if (paragraphs.length) {
                issues.push('请只保留一份汉译英参考译文。');
                break;
            }
            translation = true;
            line = line.replace(number,'').replace(reference,'');
            if (!line) continue;
        }
        if (!translation) {
            if (!heading.test(line) && !/^Passage\s+(?:One|Two|[12])$/i.test(line)) objective.push(line);
        } else {
            if (part || /[|｜]|(?:解析|范文|答案)\s*[:：]|^(?:【?(?:参考)?(?:范文|答案|解析)|Section\s+[ABC]\b|(?:Sample|Model)\s+(?:Essay|Answer)|\d{1,3}\s*[-–—:.、．]|\d{1,3}[A-O]\b)/i.test(line)) {
                issues.push('汉译英参考译文中混有其他答案或范文，请分开保存。');
                break;
            }
            paragraphs.push(line);
        }
    }
    return {objective,translation:paragraphs.join('\n')};
}
