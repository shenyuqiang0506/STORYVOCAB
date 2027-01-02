import {cetSamples} from './cet-samples.mjs';

// Original mock papers double as editable import examples. Listening uses a shared text-only demo.
const listening = [
    ['Questions 1 to 7', [
        'The city pool will close on Monday for repairs to its roof. The work is expected to take two weeks. During this period members can use the school pool free of charge after four in the afternoon. Take your membership card with you. A free bus will leave the library every half hour. For updates, check the city website.',
        ['What is being repaired?', 'The floor/The roof/The gate/The heating', 'B'],
        ['When will the pool close?', 'Monday/Wednesday/Friday/Sunday', 'A'],
        ['How long should the work take?', 'An afternoon/A week/A month/Two weeks', 'D'],
        ['Which facility can members use?', 'The gym/The hotel pool/The school pool/The river club', 'C'],
        ['What should members bring?', 'Cash/A membership card/A ticket/A letter', 'B'],
        ['Where does the bus leave from?', 'The station/The library/The school/The city pool', 'B'],
        ['Where will updates appear?', 'In the paper/On the bus/On the city website/At the gym', 'C']
    ]],
    ['Questions 8 to 15', [
        'Lena: I need ten photos for the history exhibition by Thursday. I have six of the old station, but none showing the shops across the road.',
        'Max: My aunt used to run the bakery there. She has a box of negatives. I can ask her tonight.',
        'Lena: Great. Could you scan them at the college tomorrow? Our scanner is broken.',
        'Max: Yes. I will send you small copies first so you can choose. My aunt would like to see her name next to the pictures.',
        ['What is Lena preparing?', 'A trip/A history exhibition/A concert/A sale', 'B'],
        ['When are the photos due?', 'Monday/Tuesday/Friday/Thursday', 'D'],
        ['How many more photos does Lena need?', 'Four/Six/Ten/Two', 'A'],
        ['What do her existing photos show?', 'A bakery/A river/The old station/The college', 'C'],
        ['Who kept the negatives?', 'Lena/Max’s aunt/Max’s teacher/A shop customer', 'B'],
        ['Where will Max scan them?', 'At home/At the station/In the bakery/At the college', 'D'],
        ['Why send small copies first?', 'To let Lena choose/To print a poster/To test a camera/To save paper', 'A'],
        ['What does the owner want?', 'Payment/A new scanner/A credit beside the photos/A ticket', 'C']
    ]],
    ['Questions 16 to 25', [
        'Six years ago, students began counting birds in the park every April. At first, they walked different routes and recorded every bird they could see. One year the count doubled. It turned out the team had spent twice as long outdoors. Now every pair follows the same path for twenty minutes, starting at sunrise. One student watches while the other takes notes. They also record the wind, because it can make birds harder to hear. If it rains heavily, the visit is postponed. The local museum keeps the records. Next year the group plans to compare the park with a nearby farm.',
        ['What is the team studying?', 'Trees/Birds/Wind speed/Visitors', 'B'],
        ['When did the project begin?', 'Two years ago/Last spring/Ten years ago/Six years ago', 'D'],
        ['In which month is the count held?', 'April/May/June/July', 'A'],
        ['Why did one count double?', 'More trees/A bigger park/A longer visit/A warmer winter', 'C'],
        ['What is fixed now?', 'The weather/The route/The number of birds/The team members', 'B'],
        ['How long is each walk?', 'Ten minutes/An hour/Twenty minutes/Half an hour', 'C'],
        ['When do the students start?', 'At sunrise/At noon/At sunset/At midnight', 'A'],
        ['What makes birds harder to hear?', 'Traffic/Visitors/Other birds/Wind', 'D'],
        ['Who stores the records?', 'The school/The museum/A farmer/The council', 'B'],
        ['Which site will be added?', 'A lake/A school/A farm/A beach', 'C']
    ]]
];

const passages = [
    ['Passage One', [
        'A public library replaced its monthly list of popular books with a shelf of books that had not been borrowed in a year. Staff gave each book a short handwritten note explaining why they had chosen it. Within a week, half the books on the shelf had gone out on loan.',
        'The manager wondered whether the notes had made the difference. For the next month, staff put notes on only half the books and changed their positions every morning. Books with notes were borrowed more often, even from the bottom shelf. Readers told staff that a specific detail about a character or a place helped them decide whether to try an unfamiliar author.',
        ['What did the library display?', 'New arrivals/Books signed by authors/Books rarely borrowed/Popular magazines', 'C'],
        ['What happened during the first week?', 'Half the display was borrowed/Notes went missing/The shelves were moved/Authors visited', 'A'],
        ['What did the manager want to test?', 'Opening hours/The cost of a display/Book sizes/The effect of the notes', 'D'],
        ['Why change the positions?', 'To sort by date/To account for shelf location/To save space/To protect the covers', 'B'],
        ['What helped readers decide?', 'Prices/Cover colours/Details of a character or setting/Length alone', 'C']
    ]],
    ['Passage Two', [
        'When a factory fitted its machines with sensors, engineers expected to receive fewer emergency calls. Instead, their phones rang more often. Each sensor was designed to report a small change in temperature, but most changes simply reflected the normal rhythm of production.',
        'The engineers asked experienced operators to review a week of alerts. Operators noticed that a rise during a busy shift was rarely serious. A similar rise when a machine was idle deserved attention. The team adjusted the software accordingly. The number of warnings fell sharply, yet the team identified two failing motors before they stopped working.',
        'The engineers now invite an operator to every design meeting. They still collect the same measurements. What has changed is how they decide which ones matter.',
        ['What had the engineers expected?', 'Fewer emergency calls/Longer shifts/New equipment/Less production', 'A'],
        ['What did the sensors record?', 'Noise/Pressure/Speed/Temperature', 'D'],
        ['Which rise concerned the operators?', 'One at noon/One during a busy shift/One while a machine was idle/One outside the factory', 'C'],
        ['What happened after the adjustment?', 'All alerts stopped/Two problems were caught early/More motors failed/Meetings were cancelled', 'B'],
        ['What is the main lesson?', 'Context helps interpret data/Collect fewer measurements/Replace staff with sensors/Respond to every alert', 'A']
    ]]
];

const advancedPassages = [
    ['Passage One', [
        'A coastal city rewarded its contractors for every tree that survived its first summer. The policy seemed to work. Survival rates climbed, and photographs of newly planted avenues began to appear in the local press. A decade later, however, thermal images showed that the hottest streets had scarcely cooled.',
        'The contractors had done precisely what the contract encouraged. They had selected compact, drought-resistant varieties that required little attention. Most had been planted on wide verges where roots had room to spread and watering trucks could stop safely. These were also the streets that already enjoyed the shade of mature trees.',
        'A revised agreement measures how much shade pedestrians gain at noon on previously exposed routes. Because a young tree casts little shade, the city pays part of the fee on planting and the remainder in stages. The arrangement puts a premium on maintenance, an activity the previous contract had effectively treated as someone else’s concern.',
        ['Why did the original policy initially appear successful?', 'It reduced maintenance costs/It attracted private donations/More trees survived their first summer/Temperatures fell across the city', 'C'],
        ['What did the thermal images reveal?', 'A limited effect where cooling was most needed/A shortage of watering trucks/A change in the coastline/An error in counting trees', 'A'],
        ['Why were wide verges attractive to the contractors?', 'They were the hottest locations/They guaranteed public approval/They had no mature trees/They made successful planting easier', 'D'],
        ['What does the revised agreement reward?', 'The number of varieties planted/Additional shade on exposed routes/The speed of planting/Reductions in pedestrian traffic', 'B'],
        ['Why is the fee paid in stages?', 'To discourage planting in summer/To cover the cost of publicity/To give contractors a reason to care for trees as they grow/To allow residents to select new varieties', 'C']
    ]],
    ['Passage Two', [
        'During the digitisation of a regional newspaper archive, a librarian noticed that searches for a once prominent local poet returned remarkably few results. The spelling of the poet’s name had been consistent. What had varied was the quality of the paper on which the newspaper was printed.',
        'Newsprint was scarce during the years in which the poet wrote most frequently. Ink had bled through the thin sheets, and the software that converted images into text routinely confused letters on one side with those on the other. An apparently persuasive account of a writer falling out of public favour had been built on a defect in the search tool.',
        'The library now displays a sample of page images alongside the search results, including pages on which the software found no match. That may seem an odd service to offer a reader in a hurry. Yet it allows researchers to estimate what a search might have missed before deciding whether an absence is worth explaining.',
        ['What puzzled the librarian?', 'The varying spelling of a name/A scarcity of results for a well-known poet/The price of digital storage/A missing newspaper collection', 'B'],
        ['What made the software misread the pages?', 'Writing in the margins/Unfamiliar poetic forms/Frequent changes of typeface/Printing visible through the paper', 'D'],
        ['What assumption did the discovery undermine?', 'The poet had become less popular/The poet had used a pen name/The archive was privately funded/The newspaper had changed owners', 'A'],
        ['Why include images of pages with no reported match?', 'To illustrate printing techniques/To display more poems/To help readers assess missed evidence/To replace the search function', 'C'],
        ['What is the main lesson of the passage?', 'Consider how a record was processed before interpreting a gap/Digitise the newest records first/Use only sources that agree/Measure popularity by publication dates alone', 'A']
    ]]
];

const tasks = {
    cet4: [
        'Write an essay of 120 to 180 words on how students can make better use of a campus library.',
        '在这座城市，许多社区图书馆都设在居民步行就能到达的地方。读者可以在网上预约图书，第二天到附近的图书馆取书。\n每到周末，志愿者还会给孩子们讲故事，鼓励他们把自己喜欢的书介绍给朋友。',
        'In this city, many community libraries are within walking distance of local residents. Readers can reserve books online and pick them up at a nearby library the next day.\nOn weekends, volunteers also tell stories to children and encourage them to recommend their favourite books to friends.'
    ],
    cet6: [
        'Write an essay of 150 to 200 words discussing how practical experience can influence the way we interpret data.',
        '为了让更多人了解城市的变迁，一家博物馆邀请市民记录日常生活中的声音。市场里的叫卖声、轮船靠岸时的汽笛声，都成了这座城市记忆的一部分。\n这些录音按时间和地点整理后向公众开放。人们可以在地图上选择一条街道，比较同一地点在不同年代的声音。',
        'To help more people understand how the city has changed, a museum invited residents to record the sounds of daily life. The calls of market vendors and the whistles of ships arriving at the dock have become part of the city’s collective memory.\nThe recordings were organised by time and location and made available to the public. Visitors can select a street on a map and compare the sounds recorded there in different decades.'
    ]
};

function blocks(groups,first) {
    const lines = [], keys = [];
    let n = first;
    for (const [title,items] of groups) {
        lines.push(title);
        for (const item of items) {
            if (typeof item==='string') {
                lines.push(item);
                continue;
            }
            const [stem,options,answer] = item;
            lines.push(n+'. '+stem, options.split('/').map((s,i)=>'ABCD'[i]+') '+s).join(' '));
            keys.push(n+answer);
            n++;
        }
    }
    return {source:lines.join('\n'),answers:keys.join(' ')};
}

export function cetWholeExample(exam) {
    const [writing,chinese,english] = tasks[exam];
    const title = (exam==='cet4'?'大学英语四级':'大学英语六级')+' · 原创整卷示例';
    const listen = blocks(listening,1);
    const reading = blocks(exam==='cet6'?advancedPassages:passages,46);
    const sets = cetSamples.filter(s=>s.exam===exam);
    const source = [title,'Part I Writing (30 minutes)','Directions: '+writing,
        'Part II Listening Comprehension','听力示例提供文字材料，请根据各段内容作答。',listen.source,
        'Part III Reading Comprehension (40 minutes)',...sets.map(s=>s.source),'Section C',reading.source,
        'Part IV Translation (30 minutes)','Directions: Translate the following passage into English.',chinese].join('\n');
    const answers = [listen.answers,...sets.map(s=>s.answers),reading.answers,'参考译文：'+english].join('\n');
    return {exam,title,source,answers};
}
