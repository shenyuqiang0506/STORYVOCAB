// 在 flutter_client 下运行 node tool/cloze_fixtures.mjs 更新与服务端对照的样本。
import {writeFileSync} from 'node:fs';
import {inferVocabularyForms, segmentText, scoreAnswers} from '../../shared/cloze.mjs';

const examples = [
    ['编号与重复', 'I recall the ART we saw. Recall it!', ['art','recall'], [' ART ', 'Recall']],
    ['弯撇号、所有格和连字符', "We can’t re-enter the artist’s studio. Can't we?", ["can't", 're-enter', 'artist'], ['can’t', '', 'artist’s']],
    ['规则词形', 'Stories, danced, running, wolves and studied.', ['story','dance','run','wolf','study'],['stories','dances','RUNNING','wolf','studied']],
    ['不规则词形', 'She went home and saw the sun.', [{word:'go', forms:['went']},{word:'see',forms:['saw']}], ['go','saw']],
    ['原形优先与冲突', 'Saw seen saws. See look.', [{word:'see',forms:['saw','seen','saws']},{word:'saw'},{word:'look',forms:['seen']}], ['seen','saw','look']],
    ['Unicode 边界与缺词', 'art2 艺art carte art́ 📚 art—ART, art-work.', ['art','missing'], ['cart','']],
    ['重复词形与非法项', 'Foo foo-bar; bar.', [{word:'foo', forms:['foo-bar','Foo-Bar','foo bar']}, {word:'bar'}],['foo-bar','BAR']],
];

const samples = examples.map(([name,text,words,answers]) => {
    const vocabulary = inferVocabularyForms([{en:text}],words.map(w => typeof w === 'string' ? {word:w} : w));
    const segments = segmentText(text,vocabulary);
    const result = scoreAnswers(vocabulary, Object.fromEntries(answers.map((a,i)=>[i+1,a])));
    return {name,text,vocabulary,segments,result};
});
writeFileSync(new URL('../test/fixtures/cloze.json', import.meta.url), JSON.stringify(samples,null,2)+'\n');
