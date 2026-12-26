import {ObjectId} from 'mongodb';
import {cetSamples} from './cet-samples.mjs';
import {bankQuestion} from '../shared/cet-paper.mjs';
import {parsePaper, studentSections, paperSolutions} from '../shared/exam-paper.mjs';
import {inferVocabularyForms, isTargetWord, normalizeWord, segmentText} from '../shared/cloze.mjs';
import {findWord, pickDistractors} from './dictionary.mjs';
import {badInput, HttpError} from './errors.mjs';
import {ownStory} from './stories.mjs';
import {keepHistoryWrite} from './account-data.mjs';

// Published practice sets have stable identities. Bump revision when changing questions or keys.
const originals = cetSamples.map(({source,answers,title,exam,kind})=>{
    const {sections,issues} = parsePaper(source,answers);
    if (issues.length) throw new Error(title+' '+issues.join(' '));
    const suffix = exam.at(-1)+(kind==='bank'?'01':'02');
    return {_id:new ObjectId('0000000000000000000ce'+suffix),revision:1,exam,year:2026,title,kind,
        edition:'原创专项 · '+sections[0].title,published_count:10,sheet:studentSections(sections,[0]),
        keys:Object.fromEntries(sections[0].questions.map(q=>[q.number,q.answer])),
        solutions:paperSolutions(sections,[0],true,false)};
});

const owner = ({user_id,history_version})=>({user_id,history_version});
const fields = {exam:1,year:1,title:1,edition:1,kind:1,revision:1,published_count:1};

export function paperInfo({_id,exam,year,title,edition,kind,revision,published_count,published_at}) {
    return {_id,exam,year,title,edition,kind,revision,published_count,published_at};
}

export async function cetPaper(db,session,_id,revision) {
    const filter = revision===undefined ? {} : {revision};
    const original = originals.find(p=>p._id.equals(_id));
    if (original) return revision===undefined || original.revision===revision ? original : null;
    return db.collection('cet_training').findOne({_id,...owner(session),...filter});
}

export async function cetMistakes(db,session,ids) {
    const papers = await db.collection('cet_training').find({...owner(session),_id:{$in:ids}},
        {projection:{...fields,'sheet.title':1,'sheet.kind':1,'sheet.questions':1}}).toArray();
    return papers.concat(originals.filter(p=>ids.some(id=>p._id.equals(id)))
        .map(p=>({...paperInfo(p),sheet:p.sheet})));
}

// For personal exercises, compare a wrong choice with the original form using the local dictionary.
export function answerNote(paper,number,selected) {
    const note = paper.solutions?.[number];
    if (paper.exam!=='personal' || !selected || paper.keys[number]===selected) return note;
    const word = paper.sheet[0].choices[selected];
    const meaning = findWord(word)?.meaning;
    return meaning ? {...note,options:{[selected]:word+'　'+meaning}} : note;
}

function personalBank(story) {
    const vocabulary = inferVocabularyForms(story.paragraphs,story.vocabulary);
    const text = story.paragraphs.map(p=>p.en).join('\n\n');
    if (/【\d+】/.test(text)) throw badInput('原文中已有数字空格标记，请换一篇短文。');
    const segments = segmentText(text,vocabulary,{includeWords:true});
    const targets = [];
    const used = new Set();
    const excluded = new Set();
    const passage = segments.map(({text,group_id})=>{
        if (!isTargetWord(text) || text.length>60) return text;
        const normalized = normalizeWord(text);
        const seen = excluded.has(normalized);
        excluded.add(normalized);
        if (!group_id || used.has(group_id) || seen || targets.length===10) return text;
        used.add(group_id);
        const number = 26+targets.length;
        targets.push({number,text,entry:vocabulary[group_id-1]});
        return '【'+number+'】';
    }).join('');
    if (targets.length<10) throw badInput('这篇短文中实际出现的不同目标词不足 10 个，请换一篇。');
    const words = targets.map(t=>t.text);
    for (const target of targets) {
        const [word] = pickDistractors(target.text,1,{exclude:[...excluded]});
        if (word) {
            words.push(word);
            excluded.add(normalizeWord(word));
        }
        if (words.length===15) break;
    }
    if (words.length!==15) throw badInput('本地词库没有足够的备选词，请换一篇短文。');
    for (let i=words.length-1;i>0;i--) {
        const j = Math.floor(Math.random()*(i+1));
        [words[i],words[j]] = [words[j],words[i]];
    }
    const letters = 'ABCDEFGHIJKLMNO';
    const choices = Object.fromEntries(words.map((word,i)=>[letters[i],word]));
    const keys = {}, solutions = {};
    const questions = targets.map(({number,text,entry})=>{
        keys[number] = letters[words.indexOf(text)];
        const meaning = entry.meaning || findWord(entry.word)?.meaning;
        const form = text===entry.word ? '' : '，对应词条 '+entry.word;
        solutions[number] = {explanation:'原文用 '+text+form+'。'+(meaning ? '词义参考　'+meaning : '')};
        return bankQuestion(passage,number);
    });
    return {title:story.title,revision:1,edition:'选词填空 · 15 选 10',exam:'personal',year:new Date().getFullYear(),
        kind:'bank',published_count:10,sheet:[{kind:'bank',title:'选词填空 · 15 选 10',passage,choices,questions}],
        attribution:story.attribution,keys,solutions};
}

export function registerCetTraining(app,db,authorize,training) {
    const privateSets = db.collection('cet_training');
    app.get('/api/cet',authorize,async (req,res)=>{
        const recent = await privateSets.find(owner(req.session),{projection:fields}).sort({created_at:-1}).limit(10).toArray();
        const items = [...originals.map(paperInfo),...recent];
        await training.addProgress(req.session,items);
        res.json({items});
    });

    app.post('/api/generations/:id/cet',authorize,async (req,res)=>{
        const generation = await ownStory(db,req.session.user_id,req.params.id);
        const {_id,story} = generation;
        const filter = {_id,...owner(req.session)};
        if ((generation.history_version ?? 0)!==filter.history_version) throw new HttpError(404,'story_not_found','找不到这篇短文。');
        let item = await privateSets.findOne(filter,{projection:fields});
        if (!item) {
            // The first open fixes word order for drafts, grading and all later mistake reviews.
            try {
                item = await privateSets.findOneAndUpdate(filter,{$setOnInsert:{...personalBank(story),created_at:new Date()}},
                    {upsert:true,returnDocument:'after',projection:fields});
            } catch (error) {
                if (error.code!==11000) throw error;
                item = await privateSets.findOne(filter,{projection:fields});
                if (!item) throw error;
            }
            await keepHistoryWrite(db,filter.user_id,filter.history_version,'cet_training',_id);
            if (!await db.collection('generations').findOne({_id,user_id:filter.user_id},{projection:{_id:1}})) {
                await privateSets.deleteOne(filter);
                throw new HttpError(404,'story_not_found','找不到这篇短文。');
            }
        }
        await training.addProgress(req.session,[item]);
        res.json(item);
    });
}
