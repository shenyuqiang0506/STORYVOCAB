import {isTargetWord, lemmaCandidates, normalizeWord, readingSentences, wordMatches} from '../shared/cloze.mjs';
import {findWord} from './dictionary.mjs';

// Discard function words, option labels and boilerplate, not unfamiliar technical terms.
const ignored = new Set(('the and for but nor not are was were has had have having being been did does '+
    'this that these those what which whom who whose how why when where than then there here they them '+
    'their theirs she her hers him his our ours you your yours its itself from with without into onto '+
    'about through between among over under after before each such other more most some any all both every '+
    'can could may might shall should will would must also just very one two three four first second '+
    'directions questions question according following passage paragraph text part section choose below '+
    "isn't aren't wasn't weren't hasn't haven't don't doesn't didn't won't can't couldn't it's that's").split(' '));
const irregular = new Map(Object.entries({
    children:'child',men:'man',women:'woman',people:'person',teeth:'tooth',feet:'foot',mice:'mouse',
    went:'go',gone:'go',ran:'run',grew:'grow',grown:'grow',took:'take',taken:'take',saw:'see',seen:'see',
    made:'make',found:'find',gave:'give',given:'give',wrote:'write',written:'write',bought:'buy',
    brought:'bring',thought:'think',became:'become',built:'build',knew:'know',known:'know',said:'say',
    taught:'teach',told:'tell',kept:'keep',spent:'spend',felt:'feel',led:'lead',left:'leave',held:'hold'
}));

function headword(surface) {
    const key = surface.replace(/'s$/,'');
    if (key.length<3 || ignored.has(key)) return;
    if (irregular.has(key)) return irregular.get(key);
    // Only reduce inflections to a real dictionary entry. Avoid e.g. teacher -> teach.
    if (/(?:s|ed|ing)$/.test(key) && !/(?:ics|ous|ness)$/.test(key) &&
        !/^(news|series|species|means|evening|morning|during|something|nothing)$/.test(key)) {
        const candidates = lemmaCandidates(key);
        // A final silent e is lost in change -> changing and write -> writing.
        // Without it the dictionary may match unrelated words such as chang or writ.
        const stem = key.replace(/(?:ed|ing)$/,'');
        if (stem!==key && /(?:[aeiou][bcdfgklmnprstvz]|ng|rg|nc)$/.test(stem) &&
            !/(?:[aeiou]{2}[^aeiou]|ing)$/.test(stem)) candidates.unshift(stem+'e');
        for (const candidate of candidates) {
            if (candidate.length>=3 && findWord(candidate)?.word===candidate) return candidate;
        }
    }
    return key;
}

function snippet(line,index,length) {
    if (line.length<=300) return line;
    const start = Math.max(0,index-115);
    const end = index+length+145;
    return (start?'…':'')+line.slice(start,end)+(end<line.length?'…':'');
}

// Count each visible token once. Link a token to zero or more missed questions independently.
export function paperTerms(paper, mistakes = new Map(), keys = {}) {
    const rows = new Map();
    const lemmas = new Map();
    for (const section of paper.sheet) {
        const {kind,passage,questions,choices={}} = section;
        const missed = questions.map(q=>mistakes.get(q.number)).filter(Boolean);
        const relates = (q,key)=>q.key===key || q.selected===key || q.selections?.has(key);
        const related = key=>missed.filter(q=>relates(q,key));
        function collect(text,label,linked=[],number,context) {
            for (const {en} of readingSentences({en:text})) {
                const refs = [...linked];
                if (label==='原文') {
                    for (const q of missed) {
                        const quote = paper.solutions?.[q.number]?.evidence;
                        if (en.includes('【'+q.number+'】') || en.includes('('+q.number+')') ||
                            (quote && (en.includes(quote) || quote.includes(en)))) refs.push(q);
                    }
                }
                for (const match of wordMatches(en)) {
                    const token = match[0];
                    if (token.length<3 || token.length>60 || !isTargetWord(token)) continue;
                    const form = normalizeWord(token);
                    if (!lemmas.has(form)) lemmas.set(form,headword(form));
                    const word = lemmas.get(form);
                    if (!word || ignored.has(word)) continue;
                    if (!rows.has(word)) rows.set(word,{word,forms:new Set(),count:0,wrong:new Map(),priority:-1});
                    const row = rows.get(word);
                    row.forms.add(form);
                    row.count++;
                    for (const q of refs) row.wrong.set(q.number,q.resolved);
                    const priority = (refs.length ? 4 : 0)+(label==='原文' || context ? 2 : en.includes(' ') ? 1 : 0);
                    if (priority<=row.priority) continue;
                    row.priority = priority;
                    row.source = {section:section.title,label,number:number ?? refs[0]?.number,
                        en:context ?? snippet(en,match.index,token.length),surface:token};
                }
            }
        }

        // Matching choices are already printed in the passage. The generated prompts for
        // bank blanks and the underlined translation stems also repeat the original.
        const paragraphs = passage.split(/\n(?=\[[A-Z]\]\s)/);
        const blanks = new Map();
        for (const part of paragraphs) {
            const marker = /^\[([A-Z])\]\s/.exec(part);
            const linked = marker && (kind==='longMatch' || kind==='matching') ? related(marker[1]) : [];
            const body = part.replace(/^\[[A-Z]\]\s+/,'');
            collect(body,'原文',linked);
            if (kind==='bank' || kind==='cloze') {
                for (const {en} of readingSentences({en:body})) {
                    for (const match of en.matchAll(/【(\d+)】/g)) {
                        blanks.set(Number(match[1]),snippet(en,match.index,match[0].length));
                    }
                }
            }
        }
        function filled(q,choice) {
            return q && blanks.get(q.number)?.replace('【'+q.number+'】',()=>choice);
        }
        if (kind==='bank') {
            for (const [letter,choice] of Object.entries(choices)) {
                const refs = related(letter);
                const correct = questions.find(q=>keys[q.number]===letter);
                collect(choice,correct?'选词填空原句':'备选词',refs,correct?.number,filled(correct,choice));
            }
        }
        for (const q of questions) {
            const wrong = mistakes.get(q.number);
            const refs = wrong ? [wrong] : [];
            if (['reading','listening','longMatch'].includes(kind)) collect(q.stem,'题干',refs,q.number);
            for (const [letter,option] of Object.entries(q.options)) {
                const relevant = wrong && relates(wrong,letter);
                collect(option,'选项 '+letter,relevant?refs:[],q.number,
                    kind==='cloze' && keys[q.number]===letter ? filled(q,option) : undefined);
            }
        }
    }
    return rows;
}
