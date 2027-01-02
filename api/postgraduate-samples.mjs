import {firstReading, secondReading} from './postgraduate-reading.mjs';

// Original practice materials. Only the server reads the keys and editorial notes.
const letters = 'ABCDEFG';
const options = words=>words.map((word,i)=>'['+letters[i]+'] '+word);
function cloze(exam,title,text,rows) {
    let n = 0;
    const passage = text.replaceAll('___',()=> '【'+(++n)+'】');
    const source = ['完形填空',passage,...rows.map(([words],i)=>(i+1)+'. '+options(words.split('/')).join(' '))].join('\n');
    const answers = rows.map(([,key,why],i)=>(i+1)+key+' | '+why).join('\n');
    return {exam,kind:'cloze',title,source,answers,minutes:15};
}

const firstCloze = cloze('postgraduate1','档案中的沉默',
`For much of its history, a small industrial town was known for the quality of its clocks. Yet anyone who relied ___ on its surviving business records might conclude that women played almost no ___ in making them. The wage books list hundreds of men, ___ the names of women are remarkably rare. Should we take this silence as ___ of absence?

A historian decided to ___ that assumption by examining a different kind of document. Instead of asking who was ___ by the factories, she asked where the parts went when they left the workshops. Delivery notes ___ that boxes of unfinished dials were regularly sent to private homes. There, as a handful of letters ___ clear, women painted the numbers by hand. Payment was made ___ the piece and recorded under the name of the household head, ___ was usually a man.

The discovery did more than ___ a few names to a local history. It called into ___ the distinction between home and factory on which earlier accounts had been ___. Indeed, the apparent concentration of production in a single building was partly an ___ created by the way the firm kept its books.

This is not to ___ that every gap in an archive conceals a workforce. Records can disappear for any ___ of reasons. The point is that a document produced for one ___ may be poorly suited to another. Before drawing a conclusion ___ what a source leaves out, we should consider the circumstances ___ which it was created and the interests it was originally intended to ___.`,[
    ['briefly/solely/loosely/barely','B','rely solely on 表示仅依靠一种来源。后文改查送货单，指出单一史料的局限。'],
    ['role/game/trick/record','A','play a role in doing sth 表示参与某事。后面的 making them 指制作钟表。'],
    ['unless/because/once/whereas','D','一边是数百名男性，另一边是极少的女性。whereas 连接对照的事实。'],
    ['permission/payment/evidence/substitute','C','take A as evidence of B 表示把 A 当作 B 的证据。这里质疑从未提及推断不存在。'],
    ['repeat/test/hide/spread','B','历史学家换用另一类文件来检验原先的假设，test an assumption 符合研究目的。'],
    ['employed/replaced/impressed/visited','A','工资簿记录工厂雇用的人。下文转而追踪零件去向，改变了提问角度。'],
    ['requested/denied/promised/revealed','D','送货单揭示过去反复发生的事实。promised 指未来的承诺，与 were regularly sent 不合。'],
    ['held/fell/made/kept','C','make clear 在这里表示说明。插入语的主语是 a handful of letters，后文给出信中的信息。'],
    ['at/by/for/through','B','by the piece 表示按件计酬，与按时间付薪相对。by 引出计量单位。'],
    ['who/which/whose/that','A','逗号后的非限制性定语从句修饰 household head，先行词指人且关系词作主语。'],
    ['lend/owe/limit/add','D','add names to a history 表示给历史记载补上名字。more than 提示后文还有更重要的发现。'],
    ['service/question/existence/action','B','call into question 意为对既有判断提出质疑。家庭加工动摇了家庭与工厂分开的看法。'],
    ['blamed/imposed/based/spent','C','前置的 on 与 be based on 呼应。以往的叙述建立在这种划分之上。'],
    ['illusion/invention/obligation/exception','A','生产集中只是账簿造成的假象。上下文的 apparent 与 illusion 对应。'],
    ['demand/recall/deny/suggest','D','This is not to suggest that 用来限制结论的适用范围，接下来解释记录缺失还可能有别的原因。'],
    ['amount/number/degree/level','B','any number of reasons 指许多可能的原因，reasons 是复数可数名词。'],
    ['purpose/moment/witness/price','A','one 与 another 对照不同用途。为发薪制作的档案未必适合研究劳动力构成。'],
    ['into/through/from/against','C','draw a conclusion from 表示依据某事得出结论，宾语是 what 引导的从句。'],
    ['on/to/by/in','D','in the circumstances 表示在某种情形下，介词置于关系代词 which 前。'],
    ['earn/serve/charge/locate','B','serve the interests of 表示为某方的利益服务。interests 是 serve 的逻辑宾语。']
]);

const secondCloze = cloze('postgraduate2','维修店里的一堂课',
`When a group of volunteers opened a repair café in a public library, they expected to spend most of their time fixing things. Their first visitor, ___, had a different request. She had brought in a lamp that no longer worked, but she did not want to ___ it with a volunteer and come back later. She wanted to stay and ___ how the repair was done.

Her request led the team to ___ the way the café operated. During the first month, visitors had been asked to fill ___ a form and wait outside the work area. This arrangement was ___ in one respect: experienced volunteers could work quickly without being ___. But it also meant that customers went home with a working appliance and very little ___ of what had gone wrong.

The team began to put two chairs at each table, one for the volunteer and ___ for the visitor. Before picking up a tool, the volunteer would ask the owner to ___ the problem in detail. Often a small ___ of information, such as a noise heard just before a machine stopped, helped ___ the cause. Visitors were encouraged to take ___ in simple tasks whenever it was safe to do so.

At first the number of repairs completed each Saturday ___. A conversation takes time, and explaining a step can take ___ than performing it. Within a few months, ___, some regular visitors were returning to help others. The team had to find a new way to ___ its success. It began to record how many people felt ___ enough to try a similar task at home. By that ___, the extra chair had made a considerable ___.`,[
    ['therefore/similarly/otherwise/however','D','团队原以为只需维修，第一位访客却有不同要求。句中用 however 表示转折。'],
    ['leave/lend/send/replace','A','leave sth with sb 表示把东西交给某人保管或处理。come back later 说明她不想把灯留下就走。'],
    ['forget/guess/watch/prove','C','stay 与 watch 都受 wanted to 支配。她想留下来观察维修过程。'],
    ['ignore/rethink/describe/defend','B','后文改变座位和接待流程，说明团队重新思考了运营方式。'],
    ['on/over/away/in','D','fill in a form 是填写表格的常用搭配。其他介词不能和 fill 构成这里的含义。'],
    ['efficient/confusing/dangerous/unfair','A','冒号后说志愿者能快速工作，解释原先安排在效率方面的优点。'],
    ['repaired/introduced/interrupted/rewarded','C','顾客在外等候，熟练工就能不受打扰地工作。being 后接过去分词表示被动。'],
    ['control/understanding/choice/warning','B','机器虽已修好，顾客却不了解故障原因。understanding of 表示对某事的了解。'],
    ['another/either/each/the other','D','每桌明确只有两把椅子。one … the other … 指两者中的一个和另一个。'],
    ['describe/create/solve/avoid','A','in detail 修饰描述故障的过程。还没有拿起工具，志愿者先请顾客讲述症状。'],
    ['pair/set/piece/series','C','information 为不可数名词，a piece of information 指一条信息，例子正是一次异响。'],
    ['remove/identify/repeat/escape','B','响声可以帮助找出原因。identify the cause 指识别原因，尚未进入排除故障阶段。'],
    ['part/place/time/care','A','take part in 表示参与。take place 表示发生，不能用来表示顾客参与维修。'],
    ['doubled/grew/varied/fell','D','解释步骤需要额外时间，因此最初每周六完成的维修数量下降。'],
    ['less/longer/earlier/faster','B','than 提示比较，前文强调交谈耗时，说明讲解有时比直接操作花费更长时间。'],
    ['for example/in fact/though/as a result','C','初期效率下降与后来顾客也能帮忙形成转折。though 可以放在句中作副词。'],
    ['measure/repeat/predict/advertise','A','下一句说开始记录人数，这是另选指标来衡量成效。'],
    ['lucky/polite/young/confident','D','feel confident enough to do sth 表示有足够信心做某事，正好对应学习维修的目标。'],
    ['time/entrance/standard/chance','C','that 指代刚提出的评估指标。by that standard 表示按照那项标准。'],
    ['mistake/difference/profit/promise','B','make a considerable difference 表示产生显著影响。额外的椅子代表让访客参与的做法。']
]);


function matching(exam,title,variant,body,choices,notes) {
    const source = ['新题型 · '+variant,body,...options(choices)].join('\n');
    const answers = notes.map(([key,quote,why],i)=>(41+i)+key+' | '+why+' | 依据: '+quote).join('\n');
    return {exam,kind:'matching',title,source,answers,minutes:15};
}

const gaps = matching('postgraduate1','一条河的两份记录','段落填空',
`For nearly a century, a regional paper printed the date on which the ice on the River Bell first broke up each spring. When a team of historians put the dates on a graph, they found an abrupt change in the middle of the last century. In a single year the river seemed to have acquired an extra fortnight of winter.
(41)
Neither series showed anything resembling the dramatic shift in the newspaper figures. That discrepancy sent the historians back to the original pages, this time to read the words surrounding the dates.
(42)
The bridge and the landing were barely a mile apart. How could the location of the observer possibly account for a difference of two weeks? An engineer who had worked on the river offered an explanation.
(43)
This distinction between the two stretches of water made the change of location a plausible explanation. One difficulty remained. There was no year for which the newspaper had printed both dates, so the size of the effect could only be guessed at.
(44)
Those overlapping entries made it possible to estimate the average delay at the newer site. Once an allowance had been made for it, the sudden jump all but disappeared. A much more gradual tendency for the ice to break up earlier now became visible.
(45)
For the historians, the most valuable item in the archive was ultimately a short notice announcing the retirement of the old river correspondent. It explained why a seemingly continuous record had ceased to measure quite the same thing.`,[
    'In the earlier reports a watchman was said to have observed the first opening from the railway bridge. His successor, a boatman, described what he could see from the public landing.',
    'They therefore abandoned the project and agreed that no meaningful conclusion could ever be drawn from observations made by amateurs.',
    'The first step was to look for independent signs of such a severe change. They obtained two sets of measurements, one of air temperature and the other of snowfall, from a nearby observatory.',
    'The revised graph was published with both sets of observations and an account of the adjustment. Readers could now judge the effect of the correction for themselves.',
    'A bend below the bridge sent fast water against one bank, where the ice was easily disturbed. At the landing, by contrast, the water was sheltered and almost still.',
    'The newspaper had already introduced colour photographs. These enabled readers to identify the boats that took part in the annual summer race.',
    'A second search uncovered the daily notebooks of a ferry operator. For eleven seasons he had recorded conditions at the bridge in the morning and at the landing on his way home.'
],[
    ['C','Neither series','下一句的 neither 要回指两组数据。C 引入气温和降雪两条独立记录，用来验证突变。'],
    ['A','The bridge and the landing','后文直接说桥和码头，前面须先交代两个观测点。A 还解释了观测者为何发生变化。'],
    ['E','the two stretches of water','工程师要解释一英里内的差异。E 对比急流与静水，说明两处破冰时间可以不同。'],
    ['G','Those overlapping entries','前文缺少同一年两地的记录。G 的船夫连续十一季在两地记录，恰好提供重叠样本。'],
    ['D','the sudden jump all but disappeared','上文已有校正结果，D 说明怎样公开校正方法，承接到末段对记录来源的反思。B 的放弃研究与已有结果冲突。']
]);

const ordering = matching('postgraduate1','一座城市如何听见夜晚','段落排序',
`Reconstruct the account of a neighbourhood sound survey. The first and fourth paragraphs are given.
排序框：D 41 42 A 43 44 45`,[
    'The map produced by these walks was considerably more crowded than the official one. Yet it also contained an unexpected blank. Not a single entry came from the blocks surrounding the wholesale market, the one place in the district where work went on throughout the night.',
    'Their first attempt to do so was modest. They recruited thirty residents and asked each to walk a familiar route after ten in the evening. At every point where conversation became difficult, the walkers were to mark the spot on a paper map.',
    'Once the traders had been included, the investigators could distinguish the sound of unloading from that of the engines left running between deliveries. It was the latter, the new participants agreed, that made it hard for them to hear customers.',
    'When residents of the eastern district complained that they could no longer talk on their doorsteps at night, the council pointed to a map on which only two streets exceeded the permitted noise level. Neither street was in their neighbourhood. The residents took their problem to a planning seminar at the local university.',
    'The students at the seminar noticed that the council had placed its instruments beside major roads and had reported an average for the entire day. They wondered whether it would be possible to describe the district as it sounded to someone trying to hold a conversation after dark.',
    'The council responded to this finding with a trial rule requiring drivers to switch off while they waited. A month later the traders reported that conversation was easier, although the number of deliveries had changed very little. The original complaint had finally led to a remedy precise enough to test.',
    'To understand that omission, the students examined their list of volunteers. All thirty were asleep by the time the market opened. The obvious people to consult at that hour were the traders themselves, so the students invited them to join a second round.'
],[
    ['E','The students at the seminar','固定首段 D 以大学研讨会结尾。E 的 the seminar 接住这一信息，并提出如何描述夜间声环境的问题。'],
    ['B','these walks','B 的 do so 回指 E 的研究设想，接着交代步行调查。固定段 A 的 these walks 需要这一先行内容。'],
    ['G','that omission','A 说市场周边记录空白。G 先追查遗漏原因，再邀请商贩加入，承上启下。'],
    ['C','Once the traders had been included','商贩已加入是 G 的结果。C 区分卸货和发动机怠速两种噪声，指出需要解决的是后者。'],
    ['F','switch off while they waited','F 中的试行规定针对 C 刚识别的怠速噪声，末句回扣 D 的最初投诉，完成叙事。']
]);

const researchHeadings = matching('postgraduate1','重新审视研究综述','小标题匹配',
`A review of research is often treated as a window through which a reader can inspect a field without having to enter it. But a window has a frame, and the position of that frame matters. A recent attempt to bring together studies of public libraries illustrates several of the decisions that determine what the reader eventually sees.
(41) The researchers initially searched for papers containing the expression “library use”. A librarian pointed out that historians of working life often wrote about reading rooms without referring to libraries at all. When the team tried the vocabulary of those historians, it discovered a body of work that had previously escaped its attention.
(42) An impressive cluster of positive results appeared to support the introduction of Sunday opening. On closer inspection, four journal articles and a report turned out to be analyses of the same survey in a single town. Each had a legitimate point to make, but treating the five publications as five separate tests would have given that town disproportionate influence.
(43) One study defined a visit as a person passing through the entrance. Another counted only those who borrowed a book. A third recorded time spent in the building. The team resisted the temptation to combine the figures into a single measure of attendance. Instead it showed what happened to each of the three activities in turn.
(44) The original plan had excluded reports that did not give a precise estimate of change. This left out a detailed account of a branch whose staff had stopped counting visitors when queues became too long. The reviewers restored the report, explaining both what it suggested and why its findings could not be expressed as a percentage.
(45) The finished article was accompanied by a register of decisions, including a list of the studies set aside and the reason in each case. A reader who disagreed with a particular exclusion could see which conclusion depended on it and could repeat that part of the analysis on different terms.`,[
    'Let others retrace the selection process','Recognise the limits of a common scale','Replace local surveys with national ones',
    'Look beyond the language of one discipline','Give the most recent finding priority','Recover information that resists measurement',
    'Check whether apparently independent findings share a source'
],[
    ['D','the vocabulary of those historians','核心动作是借用另一学科的词汇扩大检索范围，D 概括了由此发现遗漏文献的过程。'],
    ['G','the same survey in a single town','五份出版物源于同一次调查。G 区分论文数量和独立证据数量，C 的全国调查没有出现。'],
    ['B','a single measure of attendance','三个研究的“到访”定义不同，不能强行合并为统一指标。B 的 common scale 对应 single measure。'],
    ['F','could not be expressed as a percentage','无法量化的拥挤记录仍然提供信息。restored 对应 recover，段落重点是把定性证据纳回来。'],
    ['A','a register of decisions','公开取舍及理由使读者能够重走筛选过程并重新分析。A 中 retrace 与 repeat 相呼应。']
]);

const practicalHeadings = matching('postgraduate2','让社区花园度过暑假','小标题匹配',
`When our school opened its garden, the students did most of the planting in spring. Our first summer holiday taught us that a garden needs a plan for the weeks when the classrooms are empty. Here is what we now do before the last day of term.
(41) A request for someone to “look after the garden” attracted few replies. Parents were more willing to help when we explained that a visit involved checking three beds, filling two water containers and writing a short note. We timed the work ourselves and put the figure, twenty minutes, on the sign-up sheet.
(42) In our first year almost everyone chose the first week of July. We now put a calendar by the school gate. Volunteers can see which dates are already taken before adding their names. A member of staff checks it each Friday and sends a reminder about any days that are still empty.
(43) The person who comes on Wednesday needs to know what happened on Monday. We keep a notebook in a box beside the gate. A line about a leaking hose or a bed that was watered after rain can save the next visitor a surprising amount of work.
(44) A family may have to change its holiday plans at short notice. Each volunteer therefore exchanges phone numbers with another family on the list. If neither can come, a caretaker has agreed to step in. We have needed that last arrangement only twice, but both times were during very hot weather.
(45) In September we invite the summer helpers to walk round the garden with the new class. Children show them the vegetables that survived the hottest weeks and give each family a small bag to take home. Several parents who came to the first of these walks offered to help again the following year.`,[
    'Record what the next person needs to know','Grow only vegetables that need little water','Arrange cover for unexpected absences',
    'Show volunteers the results of their work','Leave every decision to the caretaker','Spell out the size of the commitment','Spread the visits across the holiday'
],[
    ['F','twenty minutes','列出三项工作并给出用时，让家长知道要投入多少精力。commitment 指时间和任务负担。'],
    ['G','any days that are still empty','首周过于集中，日历和提醒是为填补无人值班的日期。G 概括分散排班的目的。'],
    ['A','the next visitor','笔记本把周一的情况传给周三来的人，A 准确点出记录的使用者。'],
    ['C','If neither can come','家庭之间互相替班，最后才由管理员补位。cover 在这里指替班，E 的 every 夸大了管理员的作用。'],
    ['D','the vegetables that survived','带家长看蔬菜并分享收获，让志愿者亲眼看到劳动成果。最后一句说明这种做法还鼓励再次参与。']
]);

const correspondences = matching('postgraduate2','五位读者谈电子借阅','多项对应',
`A town library is considering changes to its digital lending service. Five readers were asked what would make the biggest difference to them. Match each reader with the view that best expresses their main concern.
(41) Anna Patel
I like the fact that I can download a novel at midnight. What I cannot do is tell whether the book that is due back on Thursday will disappear at the beginning or the end of that day. I once lost the last chapter on a train journey. A line giving the exact hour would have saved me a good deal of frustration.
(42) Ben Cole
My daughter and I share a tablet. The books themselves are easy to find, but the suggestions she sees are based on my interest in garden design. I would like each family member to have a separate space on the same device. Buying a second tablet seems an expensive way to solve a problem with a list.
(43) Clara Li
The waiting list for a new title looks long, so I sometimes reserve three books at once. Then they all arrive on a Monday and I know I will only finish one. It would help if I could let the next person take a book while keeping my place near the front of the queue.
(44) David Green
When a friend recommends a writer, I look for a recording first. The catalogue shows the name of the person reading the book, but that tells me very little. Even half a minute of the opening page would let me decide whether I could listen to that voice for ten hours.
(45) Eva Brooks
The instructions are clear enough when I am sitting at home. On the bus I often lose my connection before I have worked out why a book will not open. I wish I could save the help pages on my phone in the same way that I save a novel.`,[
    'Readers should be able to hear a sample before borrowing.','The library should buy more copies of popular titles.',
    'Advice on using the service should be available offline.','Readers should be able to postpone a loan without losing their priority.',
    'Return deadlines should specify the time as well as the date.','All members of a household should receive the same recommendations.',
    'A shared device should allow individual reading profiles.'
],[
    ['E','the exact hour','Anna 认可夜间下载，抱怨的是归还截止时刻不清楚。E 同时提到日期和时间。'],
    ['G','a separate space on the same device','Ben 要在同一设备上区分家人偏好。F 主张共享推荐，意思相反。'],
    ['D','keeping my place near the front','Clara 想暂时让位并保留优先顺序。B 的增加副本看似针对排队，解决不了同时到书的困扰。'],
    ['A','half a minute of the opening page','David 想事先听一小段来判断能否适应朗读者的声音，这就是试听样本。'],
    ['C','save the help pages on my phone','Eva 遇到断网时打不开帮助页，要求离线也能阅读说明。']
]);

export const postgraduateSamples = [firstCloze,firstReading,gaps,ordering,researchHeadings,secondCloze,secondReading,practicalHeadings,correspondences];

// The original English II mock also serves as an editable example for imports.
export function englishTwoExample() {
    const source = [
        '# 英语（二）',
        secondCloze.source.replace('完形填空','## Section I Use of English'),
        '## Section II Reading Comprehension','### Part A',secondReading.source,
        correspondences.source.replace('新题型 ·','### Part B'),
        '## Section III Translation','46. Directions: Translate the following text into Chinese.',
        'On the first Saturday of every month, a small crowd gathers outside the railway station in my town. Nobody is waiting for a train. They have come to walk down streets they already know, in the company of someone who sees them differently.',
        'Last month our guide was a retired postman. He stopped at a row of nearly identical houses and asked us to find the oldest one. We looked at the roofs and windows. He pointed to a narrow path that ran behind the houses. It once led to a farm, he explained, and the farmhouse still stood at the end of it, hidden behind a new front wall.',
        'I had passed that wall twice a day for years. Now, whenever I take a familiar route, I wonder what else I have learned to overlook.',
        '## Section IV Writing','### Part A','47. Directions:',
        'An exchange student, Sam, wants to explore your town. Write an email of about 100 words to',
        '1) invite Sam on a guided walk, and','2) explain where to meet and what to bring.',
        'Sign your email as Li Ming.',
        '### Part B','48. Directions:',
        'Write an essay of about 150 words in which you describe the chart below and discuss possible reasons for the changes.',
        '图示：某校学生上学方式占比（2021 年 / 2026 年）。步行 20% / 30%，骑车 25% / 35%，公共交通 40% / 25%，其他 15% / 10%。'
    ].join('\n');
    const answers = [
        secondCloze.answers,secondReading.answers,correspondences.answers,
        '## Section III Translation',
        '46. 每月的第一个星期六，我们镇的火车站外都会聚起一小群人。没有人在等火车。他们想找个看问题的角度与自己不同的人作伴，一起走走那些早已熟悉的街道。',
        '上个月，给我们带路的是一位退休邮递员。他在一排几乎一模一样的房子前停下，让我们找出其中最古老的一栋。我们打量着屋顶和窗户。他却指了指屋后的一条小路。他说，这条路从前通往一座农场，那座农舍至今还在路的尽头，只是被一面新砌的前墙挡住了。',
        '多年来，我每天都从那面墙前经过两次。如今，每当走在熟悉的路上，我都会想，还有什么是我看惯了却没留意的呢？'
    ].join('\n');
    return {exam:'postgraduate2',title:'考研英语二 · 原创整卷示例',source,answers};
}

// Reuse the existing English I exercises in a complete paper with original Part C and writing tasks.
export function englishOneExample() {
    const lines = [
        ['A seed library lends packets of seeds to gardeners who agree to return a small share of what they grow.',
            '种子图书馆把一包包种子借给园艺爱好者，借用者同意把自己收获的一小部分种子还回来。'],
        ['What makes this arrangement unusual is that the item returned need not be identical to the one borrowed.',
            '这种安排的特别之处在于，归还的东西不必与借走的完全相同。'],
        ['As gardeners save seeds from plants that survive a dry summer, the collection gradually adapts to local conditions.',
            '随着园艺爱好者从熬过干旱夏季的植株上留种，馆藏种子也逐渐适应了当地的环境。'],
        ['Without a record of where each plant grew, however, it is hard to tell whether its success was due to its variety or to a sheltered spot.',
            '不过，如果没有每株植物生长地点的记录，就很难判断它长得好究竟是因为品种优良，还是因为生长环境有遮蔽。'],
        ['The notes that accompany a packet can therefore be as valuable to the next borrower as the seeds themselves.',
            '因此，对下一位借用者来说，随附的笔记可能与种子本身同样宝贵。']
    ];
    const source = [
        '# 英语（一）', firstCloze.source.replace('完形填空','## Section I Use of English'),
        '## Section II Reading Comprehension','### Part A',firstReading.source,
        gaps.source.replace('新题型 ·','### Part B'), '### Part C',
        ...lines.map(([en],i)=>'('+(46+i)+') <u>'+en+'</u>'),
        '## Section III Writing','### Part A','51. Directions:',
        'Write a notice of about 100 words inviting students to a seed exchange. Explain when and where it will be held and what participants should bring. Sign it as Li Ming.',
        '### Part B','52. Directions:',
        'Write an essay of 160 to 200 words. Describe the drawing, explain its message and give an example from your own experience.',
        '图示：两位学生在花园里交换种子。一位把种子装进信封，另一位在信封上画出种植步骤。图下写着“分享经验”。'
    ].join('\n');
    const answers = [firstCloze.answers,firstReading.answers,gaps.answers,
        ...lines.map(([,zh],i)=>(46+i)+'. '+zh)].join('\n');
    return {exam:'postgraduate1',title:'考研英语一 · 原创整卷示例',source,answers};
}
