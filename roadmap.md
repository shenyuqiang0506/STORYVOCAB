# 词境 StoryVocab 清理与功能规划

## 2026-12-15 待修复问题

排查基于公网版本 `fca9b0141b95`。共整理 **19 项待修复缺陷**（`BUG-01` 至 `BUG-08` 为首批复现登记，`BUG-09` 至 `BUG-19` 为全仓代码审查补充），已全部完成修复并补充自动化回归测试。

### 高优先级

- [x] **BUG-01 站点配置加载中或加载失败仍可保存** · `web/src/Admin.tsx` 的 `SettingsTab`
  - 复现：站点已关闭注册、限制全站额度并暂停 AI。在首次请求尚未返回期间，或仅让邀请码列表请求失败后再点击保存，提交内容变为开放注册、全站不限额、恢复 AI，公告也被清空。
  - 验收：配置尚未成功读取时无法提交默认值。邀请码加载失败不影响已读取的配置。
- [x] **BUG-02 公告过期时间每次保存提前 8 小时** · `web/src/Admin.tsx` 的 `SettingsTab`
  - 复现：在北京时间设置 20:00 到期，重新打开表单显示 12:00。保持不变再保存，实际到期时间提前到 12:00。
  - 验收：读取和保存使用一致的时区转换，反复保存或仅修改其他设置不改变到期时刻。
- [x] **BUG-03 用户配额编辑框保留旧值** · `web/src/Admin.tsx` 的 `UserControls`
  - 复现：展开每日上限为 17 的用户，在另一窗口改为 42，点击列表刷新。表格显示 42，编辑框仍为 17，保存会覆盖新值。
  - 验收：未编辑时输入框跟随刷新。存在未保存改动时提示冲突，避免静默覆盖。
- [x] **BUG-09 后台生成完成后从历史打开或删除短文，回选词页被强跳或短暂锁表报错** · `web/src/useGenerationJob.ts`、`web/src/Study.tsx`、`web/src/Practice.tsx`、`web/src/main.tsx`
  - 复现：在选词页发起后台生成后切到「练习历史」，待完成后从历史页点进短文完成练习（或直接在历史页删除该短文），24 小时内再点「今日选词」：未删除时页面自动跳回刚做完的旧短文并清空当前草稿；已删除时整页禁用约 3 秒（连续轮询重试 `job_not_found`）并弹出「未找到生成任务」报错。
  - 验收：短文已在练习页打开或在历史页删除后，回选词页不再重复自动跳转或阻塞报错；挂载恢复遇 `job_not_found` 直接静默清理本地残留任务键。
- [x] **BUG-10 深度思考触发缺词补段或重试时被 130 秒外层超时提前截断** · `api/stories.mjs`
  - 复现：选 20–30 词开启「深度思考」生成考研阅读，`generateStory` 允许最多 2 轮调用、单轮上限 90 秒（共 180 秒），但 `registerStories` 的 `modelTask` 固定 `deadline = 130_000`。当首轮耗时 70 秒且漏 1 词进入第 2 轮补段时，满 130 秒即被中止返回 `504 model_timeout`，个人次数退回但两轮实际消耗的推理 Token 已计入全站额度。
  - 验收：后台异步生成的深度思考任务外层 `deadline` 与两轮单次超时预算匹配（如放宽至 195 秒），不再误杀进行中的第 2 轮补段请求。
- [x] **BUG-11 停用账号后在途后台生成仍继续请求模型并落库计次，且清空历史未清本地草稿** · `api/admin-users.mjs`、`api/stories.mjs`、`api/account-data.mjs`、`web/src/Account.tsx`
  - 复现：用户发起长耗时后台生成后，管理员在后台停用该账号（清空 `sessions` 并写入 `disabled_at`）；在途任务仍继续执行第 2 轮模型调用，且 `keepHistoryWrite` 仅校验 `history_version` 未校验 `disabled_at`，最终仍保存短文并扣减配额。此外用户在账号页点击「清空学习数据」后，`sessionStorage` / `localStorage` 中的选词、做题与任务草稿未清除。
  - 验收：停用账号、强制下线或清空学习数据时立即中止该用户的在途生成任务并拒绝落库；前端清空学习数据同步清理浏览器本地草稿键。

### 中优先级

- [x] **BUG-04 已登录时无法打开密码重置表单** · `web/src/main.tsx`、`web/src/Account.tsx`
  - 复现：持有邮箱登录会话时打开管理员签发的重置链接，页面直接进入账号设置；持有旧 `token`/`oidc` 会话时，`Account.tsx` 中 `{!session.mode && ...}` 也会隐藏重置表单。
  - 验收：带 `reset_token` 的链接在任意会话状态下均能展示重置密码表单。当前已登录账号与目标邮箱不一致时明确提示并正常完成重置与会话切换。
- [x] **BUG-05 逐句补译后原译文入口消失** · `web/src/Practice.tsx`
  - 复现：导入含两句英文和一段自填中文的文章，完成 AI 补译后，「查看原有段落译文」消失。
  - 验收：补译成功及刷新页面后，仍可查看用户原译文和 AI 逐句译文。
- [x] **BUG-06 迟到的练习历史覆盖新成绩** · `web/src/Practice.tsx`
  - 复现：延迟首次练习记录查询，先提交并显示新成绩，再返回旧列表。页面记录由 1 条变为 0 条。
  - 验收：按练习编号合并去重或忽略过期响应，新成绩始终保留且只出现一次。
- [x] **BUG-12 登录注册与后台限流未复用 `clientIp()`，HTTP 反代共用限流桶且 IPv6 未标准化** · `api/email-auth.mjs`、`api/admin.mjs`、`api/client-ip.mjs`
  - 复现：在 `compose.preview.yaml` 或 `TRUST_PROXY_IP=true` 的 HTTP 反代环境下（`PUBLIC_ORIGIN` 为 `http:`），`email-auth.mjs` 与 `admin.mjs` 判断 `origin.protocol === 'https:'` 为假，回退到 `web` 容器的同一个内网 `req.ip`，单一来源连续输错密码触发 `429` 会锁死所有来源；HTTPS 下也未对 IPv6 及 `::ffff:` 映射地址做归一化。
  - 验收：邮箱认证与管理后台限流统一复用 `clientIp(req, origin)`，与 `users.last_active_ip` 口径一致。
- [x] **BUG-13 关闭注册或仅邀请码模式下，已登录旧墨墨账号无法绑定邮箱保留历史** · `web/src/Account.tsx`、`api/email-auth.mjs`、`api/site-settings.mjs`
  - 复现：将站点设为「关闭注册」（或「仅邀请码注册」），使用旧墨墨 Token / OIDC 登录已有账号并进入 `/account` 绑定邮箱（`intent === 'upgrade'`），前端直接提示「当前站点已关闭新用户注册」，后端 `consumeRegistrationAllowance` 也会拦截或额外扣减邀请码。
  - 验收：已持有有效旧账号会话且尚未绑定邮箱的存量用户原地升级绑定邮箱时，豁免新客注册关闭拦截与邀请码消耗（或受独立开关控制）。
- [x] **BUG-14 容器编排与示例配置漏传 3 个环境变量且后台未展示 IP 白名单** · `compose.yaml`、`compose.preview.yaml`、`compose.public.yaml`、`.env.example`、`web/src/Admin.tsx`
  - 复现：在宿主机 `.env` 设置 `DAILY_GLOBAL_TOKEN_LIMIT`、`AI_PAUSED` 和 `ADMIN_ALLOWED_IPS` 启动容器，因 `compose*.yaml` 的 `api` 服务未透传这 3 项，API 进程读取不到默认限额与暂停开关，且 `/api/admin/system` 返回的 `admin_ip_allowlist` 恒为 `null`（`Admin.tsx` 也未渲染该字段）。
  - 验收：`compose*.yaml` 与 `.env.example` 完整透传并说明上述变量，管理后台「系统与安全」页正确显示网关后台 IP 白名单配置状态。
- [x] **BUG-15 生产健康巡检将「暂停 AI」维护开关与上游模型偶发错误误判为服务故障** · `deploy/check-health.sh`、`api/server.mjs`、`api/stories.mjs`
  - 复现：管理员在后台开启「暂停全站 AI 生成与补译」，任意用户点击生成或补译触发 `503 ai_paused`，API 向 `stderr` 输出 `Request failed: ai_paused`；`check-health.sh` 扫描近 5 分钟日志命中 `^Request failed:` 即上报 `ALERT StoryVocab health state: api_errors`（未配模型 `503 model_not_configured`、模型偶发缺词 `502 model_invalid_story` 同理）。
  - 验收：预期内的维护暂停与未配置提示不写入故障错误日志；健康巡检仅对真实的 API 内部异常与核心依赖故障告警。

### 低优先级

- [x] **BUG-07 按用户编号搜索只覆盖 5000 个账号** · `api/admin-users.mjs` 的 `listUsers`
  - 复现：创建 5001 个测试账号，用最新账号显示的 12 位编号查不到，邮箱和 IP 均能查到。
  - 验收：完整显示编号可检索全部账号，不受扫描条数或当前页限制。
- [x] **BUG-08 邮箱注册与检索长度限制不一致** · `api/admin-users.mjs`、`api/email-auth.mjs`
  - 复现：注册允许最长 254 个字符，后台搜索限制为 120 个字符。使用 130 个字符的合法邮箱检索返回 HTTP 400。
  - 验收：后台能按完整邮箱查到注册规则允许的长地址。
- [x] **BUG-16 手动粘贴短文无词形屈折与所有格匹配，真题原文易卡在「缺少目标词」** · `web/src/Study.tsx`、`shared/cloze.mjs`、`api/stories.mjs`
  - 复现：选入目标词 `recall` 和 `author` 后切到「粘贴短文」，粘贴包含 `recalled` 与 `author's` 的真题段落（`wordPattern` 将 `author's` 切为单次词项，且界面无 `forms` 输入或自动词形识别），页面提示缺少目标词无法导入。
  - 验收：粘贴模式下支持识别原文中的规则屈折词形与所有格 `'s`/`’s`（自动关联或确认填入目标词 `forms`），导入后挖空与评分正常联动。
- [x] **BUG-17 做题评分后原地改错按回车误自动交卷，且长单词在固定宽度填空框中被截断** · `web/src/Practice.tsx`、`web/src/styles.css`
  - 复现：提交含有 2 个以上错题的练习后，不点「仅重做错题」而直接修改第 1 个错题框并按回车：因其余错题框仍保留旧错词非空，`advance()` 判定无空框直接触发 `requestSubmit()` 交卷；此外 `input.blank` 固定 `width: 6.6em`（约 9 字符），输入 12 字母以上长词时首尾被遮挡。
  - 验收：存在其他未订正的旧错题框时按回车优先跳至下一个待改框而非直接交卷；填空输入框随已输入字符长度自适应宽度（保留最小宽度与行内换行安全）。
- [x] **BUG-18 待复练仅 1 词无补词引导、选满 30 词勾选报错滚出视口，以及后台未标示过期公告** · `web/src/Study.tsx`、`web/src/Admin.tsx`
  - 复现：`ReviewQueue` 仅 1 个到期错词时点击选入后提交按钮禁用但无「再选 1 个词即可开始」提示；选满 30 词后继续点击左侧词表未选复选框，报错仅出现在右栏最底部；后台「站点设置」回填已过期的历史公告时未展示其已失效状态。
  - 验收：仅选 1 词时给出明确补词提示；选满 30 词时禁用未选复选框或就近提示；后台公告栏明确标注「生效中 / 已过期」。
- [x] **BUG-19 间隔复习全量 `$lookup` 与后台概览冗余聚合随数据增长产生查询放大** · `api/reviews.mjs`、`api/admin.mjs`
  - 复现：每次打开选词页请求 `GET /api/reviews` 均扫描该账号全量历史 `practice_sessions` 并逐条 `$lookup` `generations`；`GET /api/admin/overview` 仍执行 `OverviewTab` 未使用的 `users` 分页查询并对 `generations` 发起 4 次独立全表聚合。
  - 验收：`practice_sessions` 冗余词表或增量维护复习状态以消除逐条 `$lookup`；后台概览移除废弃的 `users` 分页查询并将 `generations` 统计合并进单次 `$facet` 聚合。

---

## 2026-12-15 待拓展方向（零 / 低 AI 消耗优先 · 基于现有数据底座）

对照下方早期规划，第 1–4 阶段（移除 Markji、安全加固、后台四大视图、快捷选词、`forms` 词形、后台异步生成、行内接近提示、未交卷草稿恢复、粘贴匹配待复习词、`[1, 3, 7]` 错词间隔复习）均已上线。结合当前额度与数据沉淀，后续拓展按以下四大板块分批推进：

### 1. 盘活存量语料的核心特色（0 Token）

- [ ] **⭐ 一词多境（兼顾零成本「熟词生义」对比）** · `api/stories.mjs`、`api/database.mjs`、`web/src/Dictionary.tsx`
  - **实现方案**：为 `generations` 补充 `{user_id: 1, input_words: 1}` 多键索引；打开查词弹窗或单词详情时，除 ECDICT 词典释义外，聚合该词在用户所有历史短文中出现过的**当篇语境释义 `vocabulary.meaning` + 英文原句（高亮实际屈折词形）+ 单句中译 + 原文跳转链接**。不同文章中的差异化 `meaning` 天然呈现一词多义与熟词生义。
  - **验收**：点击任意练过的词可秒查历史出现过的所有原句与当篇词义，无需调用大模型。
- [ ] **⭐ 错词闪练（跨篇单句快刷 + 本地四选一热身）** · `api/reviews.mjs`、`api/stories.mjs`、`shared/cloze.mjs`、`web/src/Study.tsx`（或独立闪练视图）
  - **实现方案**：从到期复练词或历史高频错词中抽取 5–10 个目标词，利用 `readingSentences()` 与 `segmentText()` 直接从历史短文中定位包含该词的英文单句、单句中译（导入未补译文章回退至 `meaning` / 段译）及 `forms`；支持**纯本地零 AI 四选一干扰项**（从用户 `study_snapshots` 或内置 ECDICT 按同首字母、相近词长/编辑距离抽取 3 个干扰项）与**单句拼写挖空**两种模式。升级复习记录支持按词粒度写入（同步解决 `BUG-19`），闪练答对直接推进 `[1, 3, 7]` 复习阶梯。
  - **验收**：30 秒内可完成一轮跨篇单句错词抽查，提交后「今日待复练」列表与单词掌握度实时更新，全程 0 Token 消耗。
- [ ] **⭐ 四档单词掌握度（🔴 经常遗忘 / 🟠 尚不熟练 / 🟡 基本掌握 / 🟢 稳定掌握）** · `api/reviews.mjs`、`web/src/Study.tsx`
  - **实现方案**：直接复用 `reviews.mjs` 现有的 `[1, 3, 7]` 阶梯 `step` 与历史累计答错次数、正确率，在接口中返回每个已练词的掌握档位（如累计连错或 `step=0` 且错 ≥2 次为 🔴、`step=0/1` 为 🟠、`step=2` 为 🟡、完成 7 天阶梯通关为 🟢），在选词页、历史页和个人词库统一展示。
  - **验收**：不同梯队状态与颜色标识准确反映实际答题表现，重错自动降级、按期答对升级。

### 2. 选词、阅读与做题深化（0 Token 为主）

- [ ] **真题粘贴增强：自动词形匹配 + 本地阅读难度评估 + 自定义挖空** · `shared/cloze.mjs`、`api/dictionary.mjs`、`web/src/Study.tsx`、`web/src/Practice.tsx`
  - **实现方案**：
    - **自动词形匹配**：将 `lemmaCandidates` 提取至 `shared/`（含剥离 `'s`/`’s`），粘贴考研真题或外刊时自动把文中屈折词（`recalled` → `recall`）挂入目标词 `forms` 并支持待复习词屈折态自动推荐。
    - **零 AI 阅读难度评估**：粘贴原文后基于内置 ECDICT、用户历史 `study_snapshots` 已学词集合及 `Intl.Segmenter` 句长统计，实时显示总词数、预计阅读时长、生词占比与超长句数量。
    - **精读自定义挖空**：精读任意文章时支持开启「增删考点」，点击普通英文词自动从本地 ECDICT 带出默认中文释义并加入该篇 `story.vocabulary`。
  - **验收**：不配置 AI 也能顺畅粘贴真题、评估难度、自由点选生词生成挖空题。
- [ ] **易混形近词「同篇对比造句」与 `~` 文中搭配线索** · `web/src/Study.tsx`、`api/dictionary.mjs`、`api/stories.mjs`
  - **实现方案**：勾选目标词时利用编辑距离与 ECDICT 提示形近易混词（如选 `adapt` 时推荐顺带选入 `adopt`）同篇生成对比挖空；微调 AI 生成 `outputPrompt`，要求 `vocabulary.meaning` 附带不泄底的文中短语搭配（如 `缓解（搭配：~ the burden）`），0 额外调用解决近义词填串位置问题。
  - **验收**：形近词可一键成对加入准备区；新生成短文的提示区显示 `~` 搭配且不泄露原词拼写。
- [ ] **单空渐进提示、相邻字母调换识别与英文语音朗读 / 听写** · `web/src/Practice.tsx`、`web/src/Dictionary.tsx`、`shared/cloze.mjs`
  - **实现方案**：单个空格支持按需点击渐进提示（先看当篇中文释义 → 再看首字母与字母位数如 `r _ _ _ _ l`）；`closeSpelling()` 增加相邻双字母互换检测（如 `recieve` / `receive`）；基于浏览器原生 `window.speechSynthesis` 支持查词点读、精读逐句/全文连播（0.8x / 1.0x），以及在错词闪练中「听句默写目标词」。
  - **验收**：单空提示互不干扰；相邻字母调换显示「接近」且不误判得分；主流桌面/移动浏览器朗读与切页自动停播正常。
- [ ] **精读查词「顺手收词」与近 7 天墨墨难词兜底池** · `web/src/Dictionary.tsx`、`web/src/Study.tsx`、`api/study.mjs`
  - **实现方案**：查词弹窗为非目标词增加「加入待练」按钮持久化至用户待练池；当用户当日尚未打开墨墨背词导致今日列表为空时，自动提供近 7 天 `study_snapshots` 中「曾忘记/模糊但尚未在词境练过」的兜底词池，并结合墨墨 `get_study_progress` 精确标注截断状态。
  - **验收**：阅读偶遇生词可跨设备流入下篇选词；早上未背墨墨时也能直接从近期难词开练。

### 3. 学习成就感与四六级 / 考研专项进阶（零版权风险 · 0 Token 为主）

> **边界原则**：公网环境不内置受外刊/教辅版权限制的「公共历年真题题库」，也不生成容易产生逻辑争议且高耗 Token 的「整篇 5 道阅读理解推理选择题」；真题原文统一走用户个人私密粘贴导入，备考能力聚焦于**考纲词打标、体裁分级与 100% 客观的选词填空实战**。

- [ ] **⭐ 四六级同款「15 选 10 选词填空（Banked Cloze）」模式** · `web/src/Practice.tsx`、`api/dictionary.mjs`、`shared/cloze.mjs`
  - **实现方案**：在练习页「手敲拼写挖空」旁增加「选词填空（真题模式）」切换：以文章的目标词（取文中实际出现的词形 `forms`）为基础，按需从用户近期 `study_snapshots` 或内置词库中随机补充 50% 词性/词长相近的干扰词（例如 10 空配 15 词备选池），打乱顺序展示为可点击/点选回填的词块池，支持手机端纯点选快速作答并沿用服务端评分。
  - **验收**：全程 **0 额外 AI Token**；备选词库包含文中正确词形与干扰词，点选填入、替换与提交判分在 375px 与桌面端均流畅可用。
- [ ] **「四级 / 六级 / 考研」语境分级提示词与内置考纲词表标签** · `api/stories.mjs`、`api/dictionary.mjs`、`web/src/Study.tsx`、`web/src/Dictionary.tsx`
  - **实现方案**：
    - **备考语境分级**：将生成难度/体裁升级对齐国内考纲三档——**四级（CET-4，220–280 词，校园/科普，常用从句）**、**六级（CET-6，280–350 词，社会/科技评论）**、**考研英语（350–420 词，学术观点交锋与作者态度推断）**。
    - **内置考纲纯词表（约 40KB）**：随仓库打包教育部四级、六级、考研纯单词列表标签（不含商业例句与教辅解析），在墨墨今日反馈列表与查词弹窗标注 `四级` / `六级` / `考研` 角标，支持「一键筛选今日忘记的考纲词」；同时让**未绑定墨墨的新注册用户**可直接点击「随机抽 10 个四级 / 六级 / 考研词体验练习」，解决新客冷启动。
  - **验收**：选词页与查词弹窗准确显示考纲角标并支持按考纲快筛；未连接墨墨账号可直接抽取考纲词完成生成或导入闭环。
- [ ] **个人周学习报告与年度学习热力图** · `api/study.mjs`（或 `api/reviews.mjs`）、`web/src/Study.tsx`（或个人统计页）
  - **实现方案**：纯数据库聚合本周/上周对比（阅读篇数、接触词数、稳定掌握词数、顽固错词数、答题正确率环比变化、连续打卡天数及 Top 易忘词）；按北京时间自然日聚合全年每日阅读/练习/闪练频次与正确率，渲染响应式贡献热力图（375px 窄屏支持横向滚动或按近 90 天紧凑展示）。
  - **验收**：统计口径与实际练习记录一致，空状态与跨周环比展示自然，手机端无横向撑破布局。
- [ ] **练习历史检索、成绩徽标、限时阅读与双语 Markdown 导出** · `api/stories.mjs`、`web/src/main.tsx`、`web/src/Practice.tsx`
  - **实现方案**：`/history` 支持按标题/目标词跨页搜索及来源筛选，列表附带「练习次数 + 最近/最高正确率」；练习页可选开启四六级/考研模拟倒计时（如 10 / 15 分钟限时做题），并提供「复制 / 下载双语 Markdown」归档到个人笔记或打印。
  - **验收**：历史短文可按目标词快速检索定位；导出的 Markdown 排版干净。
- [ ] **长难句「单句按需解析」（低消耗缓存化）** · `api/stories.mjs`、`api/quotas.mjs`、`web/src/Practice.tsx`
  - **实现方案**：仅在精读模式为单句提供按需点击的「语法拆解」按钮（分析主干主谓宾、从句类型与核心短语），使用独立低配额桶并将结果持久化缓存到该句字段，重复查看不重复计费。
  - **验收**：仅在用户主动点击单句时调用一次模型并落库缓存，失败自动退回配额。

### 4. 管理后台与账号运维增强

- [ ] **AI 费用折算、周/月活统计与同 IP 多账号提醒** · `api/admin.mjs`、`api/admin-settings.mjs`、`api/admin-users.mjs`、`web/src/Admin.tsx`
  - **实现方案**：后台支持为各模型配置每百万输入/输出 Token 参考单价，结合 `daily_quotas` 已有分项用量自动折算每日/近 7 天/累计费用，并汇总近期 AI 请求耗时与失败原因计数；概览页补充 7d（WAU）/ 30d（MAU）去重活跃数；用户页聚合 `last_active_ip` 计数 `> 1` 的共享 IP 提醒卡片（仅辅助排查异常刷号，不自动误封校园网共享出口）。
  - **验收**：配置单价后费用折算准确；同 IP 多账号提醒支持一键带入 IP 筛选查看明细。
- [ ] **安全的模型名切换、备份状态查看、用户反馈与账号自助改密** · `api/admin-settings.mjs`、`api/admin-system.mjs`、`api/email-auth.mjs`、`web/src/Admin.tsx`、`web/src/Account.tsx`
  - **实现方案**：
    - **安全模型名切换**：后台仅允许动态切换同提供商下的普通模型名/思考模型名/备用模型名，**严禁在网页后台开放修改 `AI_BASE_URL` 或读写 `AI_API_KEY`**（防止单因素会话泄露引发 SSRF 或密钥外泄）。
    - **备份状态与用户反馈**：「系统与安全」页只读展示备份目录下的最新备份时间与文件大小；练习页提供轻量「报错 / 反馈」（如译文有误、词义不准）供后台汇总查看。
    - **邮箱自助改密**：已登录邮箱用户在 `Account.tsx` 校验当前密码修改新密码并清理其他设备 `sessions`，同时提供服务端重置密码 CLI 脚本。
  - **验收**：后台无法修改上游 Base URL 或读取密钥；用户自助改密后其他会话立即失效。

### 建议五批开发顺序

| 批次 | 内容范围 | 核心收益与资源考量 |
| --- | --- | --- |
| **第一批（修 Bug 与止损）** | 高优 `BUG-01..03`、`BUG-09..11` + 中低优 `BUG-04..08`、`BUG-12..19`（可先高后低分两次提交） | 消除后台误覆盖配置、历史返回幽灵强跳、深度思考 130s 截断白耗 Token、停用账号落库与限流口径问题 |
| **第二批（零 AI 核心王牌）** | **错词闪练** + **一词多境（含熟词生义）** + **四档单词掌握度** + **真题粘贴自动词形匹配** | 共用同一套按词掌握状态与 `input_words` 索引改造，**0 Token 消耗**盘活全部存量短文与错题 |
| **第三批（四六级/考研备考与听读）** | **15 选 10 选词填空模式** + **四级/六级/考研分级与考纲词标签（含新客抽词冷启动）** + **Web Speech 朗读/听写** + **单空渐进提示 / 易混词对比 / 查词收词** | 零版权风险、零额外 Token 打中四六级与考研备考场景，并打通未绑墨墨新用户的首篇体验 |
| **第四批（成就感与精读进阶）** | **周学习报告 & 年度热力图** + **历史检索 / Markdown 导出 / 自助改密** + **本地阅读难度评估 & 自定义挖空 / 限时阅读 / 单句按需解析** | 补齐长周期学习正反馈，按需缓存控制单句解析额度消耗 |
| **第五批（后台运营与可观测）** | **AI 费用折算 & 请求耗时统计** + **同 IP 多账号提醒 & WAU/MAU** + **安全模型名切换 / 备份状态 / 反馈中心** | 完善公网多人长期运营的成本账本、风控提醒与日常运维闭环 |

---

以下为 2026-12-15 的原始分阶段规划留档，第 1–4 阶段主体已实施，后续修复与迭代优先参考上方清单。

---

## 一、彻底移除墨墨记忆卡（Markji）

后续将连同 **Markji 异步写卡队列** 与 **「导出 Markji 文本」** 功能一并彻底删除，使词境聚焦于「墨墨每日反馈选词 → 语境精读 → 挖空巩固」。

> 移除后，原有与 Markji 写卡相关的孤立任务（删除短文未清理 `jobs`）、多卡拆分轮询/顺序不稳定、`compose.public.yaml` 中 `worker` 镜像依赖等问题将自然消除，不再单独修复。

### 1.1 清理清单

| 类别 | 涉及文件 | 计划变更 |
| --- | --- | --- |
| 整文件删除 | `api/cards.mjs`、`api/worker.mjs` | 直接删除文件，移除卡片目标查询、拆分队列与后台写卡 Worker |
| 共享核心 | `shared/cloze.mjs`、`shared/cloze.d.mts` | 移除 `toMarkji` 导出函数及对应类型声明 |
| 后端入口 | `api/server.mjs` | 移除 `registerCards` 导入与路由挂载 |
| 后端认证与会话 | `api/auth.mjs` | 移除 `markjiGrammarVersion`、`getStoredToken` 的 `markji` 分支、用户查询投影中的 `markji_revision` / `markji_token_cipher` / `markji_disconnected`，以及 `/api/auth/session` 返回的 `can_disconnect_markji` / `can_browse_cards` / `can_write` |
| 账号数据管理 | `api/account-data.mjs` | 移除 `/api/account/disconnect` 的 `service === 'markji'` 分支；`/api/account/history/clear` 中的 `historyCollections` 可移除 `jobs` 或暂留以清理旧数据 |
| 墨墨接口适配 | `api/maimemo.mjs` | 移除 `markjiGrammarVersion`、`markjiErrorCode`、Markji 5 小时独立限流分类及 `/api/v1/markji/` 写卡错误分支 |
| 配额与数据库 | `api/quotas.mjs`、`api/database.mjs` | 移除 `markji` 配额上限与文案分支；移除 `jobs` 集合的两个索引定义 |
| 前端练习页 | `web/src/Practice.tsx` | 移除 `MarkjiPanel`、`jobLabels`/`jobStatus`、「导出到记忆卡」卡片区块、相关状态（`exportText`/`copied`）以及 `canBrowseCards`/`canWrite` props |
| 前端账号与路由 | `web/src/Account.tsx`、`web/src/main.tsx`、`web/src/api.ts` | 移除「移除记忆卡凭证」按钮与相关提示文案；移除 `Session` 中的 `can_disconnect_markji`/`can_browse_cards`/`can_write` 及 `CardTarget`/`Job` 类型 |
| 前端样式 | `web/src/styles.css` | 移除 `.markji-panel` 相关 CSS 规则 |
| 脚本与配置 | `package.json`、`.env.example`、`compose.yaml`、`compose.preview.yaml`、`compose.public.yaml` | 移除 `worker` npm 脚本、Compose 中的 `worker` 服务定义，以及 `MARKJI_WRITE_ENABLED`、`MARKJI_GRAMMAR_VERSION` 环境变量 |
| 自动化测试 | `test/core.test.mjs`、`test/email-auth.integration.test.mjs` | 移除 `toMarkji`、Markji 响应解析/写卡拒收/长卡拆分、记忆卡解绑及 `markji` 日配额相关测试用例 |
| 项目文档 | `README.md`、`development.md` | 更新功能简介，移除 M3 Markji 写卡流程、API 契约与环境变量说明 |

### 1.2 存量数据库清理建议（可选）

代码上线并确认不再运行 `worker` 后，可在目标环境的 MongoDB 中手动清理遗留集合与字段：

```javascript
db.jobs.drop();
db.users.updateMany({}, {
  $unset: {
    markji_token_cipher: '',
    markji_disconnected: '',
    markji_revision: ''
  }
});
```

---

## 二、现有问题修复与安全 / 部署优化

### 2.1 业务逻辑与交互体验

1. **无 AI 模式下手动粘贴的多句段落译文无法直接查看，且补译共用生成配额**
   - **现状问题**：导入短文时若英文段落包含 2 句以上且填写了中文译文，`readingSentences` 会因句数不一致将每句的 `zh` 置空；而 `web/src/Practice.tsx` 仅在 `translationErrors[index]` 存在时才渲染「查看原有段落译文」。在未配置 AI 模型或 `AI_MODE=fixture` 时，用户必须先点击遮罩触发一次 503 报错才能看到自己粘贴的译文。此外，`POST /api/generations/:id/paragraphs/:index/translate` 在 `api/stories.mjs` 中直接占用 `generation` 日配额（20 次/天），展开多段译文会快速消耗生成次数。
   - **涉及位置**：`web/src/Practice.tsx`、`api/stories.mjs`、`api/quotas.mjs`
   - **修改方案**：
     - 当段落已有 `paragraph.zh` 时，精读视图在未配置 AI 时直接展示「查看原段落译文」（或在触发补译前即可展开），无需先报错。
     - 将逐句补译拆为独立配额桶（如 `translation`）或明确与 AI 短文生成区分计费与提示。

2. **旧 AI 短文 `sentences` 与补译结果的 Markdown 加粗清理遗漏**
   - **现状问题**：`ownStory`（`api/stories.mjs`）读取历史 AI 短文时只对段落级 `en`/`zh` 调用了 `plainModelParagraph`，未对 `paragraph.sentences` 逐句去除 `**...**`；`translateReadingParagraph` 的系统提示词未约束禁用 Markdown，且返回结果未经过去粗体处理。
   - **涉及位置**：`api/stories.mjs`
   - **修改方案**：在 `ownStory` 读取 AI 记录时同步清理 `paragraph.sentences` 中的每一句；在 `translateReadingParagraph` 提示词中禁止 Markdown 加粗，并对译文执行 `plainModelParagraph` 清理。

3. **选词页短语复选框交互优化**
   - **现状问题**：今日词汇中对不满足 `isTargetWord`（如多词短语）的词条已禁用查词按钮，但复选框仍可勾选；勾选后错误提示出现在右栏表单底部，长列表或手机端很难察觉。
   - **涉及位置**：`web/src/Study.tsx`
   - **修改方案**：对 `!isTargetWord(item.spelling)` 直接禁用复选框，并在行内标注提示（如「仅支持单个英文词」）。

4. **账号页解绑状态同步与退出模拟词表**
   - **现状问题**：在 `web/src/Account.tsx` 点击「解绑墨墨背单词」后，仅更新了页面局部状态，顶部导航栏仍显示「已连接墨墨」直到手动刷新；此外用户启用「模拟墨墨词表」（`fixture`）后，页面缺少退出模拟词表回到普通邮箱状态的入口。
   - **涉及位置**：`web/src/Account.tsx`、`api/account-data.mjs`
   - **修改方案**：解绑成功后刷新会话状态或重新拉取 `/api/auth/session`；允许处于 `fixture` 模式的邮箱账号在账号管理中解除模拟状态。

5. **选词状态防丢失与长耗时生成体验**
   - **现状问题**：`web/src/main.tsx` 使用原生跳转刷新页面，切去「练习历史」或「账号」再返回会导致已选目标词与粘贴草稿丢失；开启 DeepSeek 深度思考或触发补段时耗时较长，按钮仅显示静态等待文案，用户易误判卡死并刷新。
   - **涉及位置**：`web/src/Study.tsx`
   - **修改方案**：将已选目标词暂存到 `sessionStorage`（按用户或当天日期隔离）；AI 生成请求期间展示已耗时计时提示，并支持用户主动取消。

6. **内置词典增加轻量词形还原 fallback**
   - **现状问题**：`api/dictionary.mjs` 仅支持精确小写匹配 `entries.json.gz`，精读点击普通英文词的规则复数、过去式、`-ing` 或比较级时可能未命中。
   - **涉及位置**：`api/dictionary.mjs`
   - **修改方案**：精确查词未命中时，按常见后缀规则（`s`/`es`/`ies`/`ed`/`ied`/`ing`/`er`/`est` 及双写辅音还原）依次尝试回查 ECDICT，命中时返回对应词条。

7. **公网提示文案去「本机化」**
   - **现状问题**：多处后端错误与前端提示仍写死「本机服务」「本机 Web 地址」「本机 .env」，在公网域名环境下容易引起误解。
   - **涉及位置**：`api/server.mjs`、`api/auth.mjs`、`web/src/main.tsx`、`web/src/api.ts`
   - **修改方案**：统一改为「词境服务」「词境 Web 地址」「服务端暂不可用」等中性文案。

### 2.2 安全、性能与部署配置

1. **公网开放注册与付费 AI 额度保护**
   - **现状问题**：`api/email-auth.mjs` 允许任意访客自由注册多个邮箱账号，每个新账号每日均享有 20 次 AI 生成额度，仅限制单 IP 15 分钟内注册 12 次，公网暴露付费模型 API 时存在被刷额度风险。
   - **涉及位置**：`api/email-auth.mjs`、`api/quotas.mjs`、`.env.example`
   - **修改方案**：增加可选环境变量控制注册策略（如 `REGISTRATION_MODE` 支持关闭注册或校验邀请码），并补充全站每日 AI 调用总上限作为兜底保护（具体后台动态配置界面见第四节）。

2. **管理后台公网单因素 TOTP 的全局限流 DoS 风险**
   - **现状问题**：`api/admin-totp.mjs` 为防分布式爆破 6 位动态码，设置了全站共享的 `admin-otp` 限流（每 5 分钟 10 次）。公网部署下恶意请求高频尝试登录即可持续触发 429，导致真实管理员无法登录。
   - **涉及位置**：`api/admin-totp.mjs`、`deploy/Caddyfile`
   - **修改方案**：公网网关（Caddy）对 `/admin` 与 `/api/admin/*` 增加来源 IP 白名单或前置访问控制，或仅通过 SSH 隧道访问管理后台。

3. **敏感运维信息脱敏与仓库卫生**
   - **现状问题**：工作区未跟踪的 `database-connection.md` 包含真实公网服务器地址、本机私钥路径与主机指纹；`development.md` 仍包含本地绝对路径；`.gitignore` 未忽略 `.DS_Store`。
   - **涉及位置**：`database-connection.md`、`development.md`、`.gitignore`
   - **修改方案**：在 `.gitignore` 添加 `.DS_Store`；文档中的真实服务器地址、用户名、私钥路径及本地绝对路径替换为占位符后再纳入版本管理。

4. **公网 Nginx 缓存策略与 Caddy 安全响应头**
   - **现状问题**：`deploy/public.nginx.conf` 未对 `index.html` 与带哈希的 `/assets/` 区分缓存头，前端更新后浏览器可能缓存旧 HTML 导致资源请求失败；`deploy/Caddyfile` 缺少防点击劫持响应头。
   - **涉及位置**：`deploy/public.nginx.conf`、`deploy/Caddyfile`
   - **修改方案**：Nginx 为 `index.html` 设置 `Cache-Control: no-cache`，为 `/assets/` 设置长效不可变缓存；Caddy 增加 `X-Frame-Options DENY`（或 `Content-Security-Policy: frame-ancestors 'none'`）。

5. **管理后台聚合索引与深度思考超时余量**
   - **现状问题**：`/api/admin/overview` 对 `generations` 按 `{source: 'ai', model: ...}` 聚合目前缺少专用索引；`deep_thinking` 开启 `deepseek-v4-pro` 生成长词表考研阅读时，50 秒超时余量偏紧。
   - **涉及位置**：`api/database.mjs`、`api/stories.mjs`、`deploy/public.nginx.conf`
   - **修改方案**：为 `generations` 增加部分索引 `{model: 1}`（`partialFilterExpression: {source: 'ai'}`）；适当放宽深度思考单次模型请求超时，并确保与 Nginx `proxy_read_timeout`（当前 `110s`）匹配。

---

## 三、规划新功能

### 3.1 选词与复习闭环

1. **一键智能选词与近期已练标记**
   - **功能目标**：减少每天在词表里逐个勾选的操作成本，避免反复练习同一批词。
   - **核心逻辑**：在今日反馈栏提供「全选忘记词」「选前 15 / 30 个待复习词」「清空已选」快捷按钮；查询最近 3–7 天 `generations.input_words`，在列表上给近期练过的词打上「近期已练」角标。
   - **涉及模块**：`web/src/Study.tsx`、`api/study.mjs`（或 `api/stories.mjs`）

2. **挖空错题复练与错词再生成**
   - **功能目标**：打通「测出薄弱词 → 换一篇新短文巩固」的学习闭环。
   - **核心逻辑**：评分后支持「仅清空错题空格」原地重做；同时提供「用错词生成新短文」按钮，自动带着本轮答错的词跳转到选词页直接进入准备区。
   - **涉及模块**：`web/src/Practice.tsx`、`web/src/Study.tsx`

3. **目标词词形变化支持（`forms`）**
   - **功能目标**：对齐 `development.md` 预留方案，提升英文短文的语言自然度并降低 20–30 词生成时的缺词重试率。
   - **核心逻辑**：AI 返回 `vocabulary[{word, meaning, forms?}]` 时保存显式词形映射；`shared/cloze.mjs` 的 `segmentText`、`missingWords` 与 `scoreAnswers` 统一按组识别原形及声明的 `forms`（做题时可接受原形或文中对应词形，或明确提示目标词形）。
   - **涉及模块**：`shared/cloze.mjs`、`shared/cloze.d.mts`、`api/stories.mjs`、`web/src/Practice.tsx`

### 3.2 精读与做题体验

1. **英文语音朗读（单词 + 逐句 / 全文）**
   - **功能目标**：强化听觉记忆与跟读体验。
   - **核心逻辑**：基于浏览器原生 Web Speech API（`window.speechSynthesis`）实现零后端成本朗读，支持查词弹窗点读单词、精读模式逐句点击朗读与全文连续播放/暂停。
   - **涉及模块**：`web/src/Practice.tsx`、`web/src/Dictionary.tsx`

2. **空格级渐进提示**
   - **功能目标**：避免直接展示全部中文释义，提供更利于主动回忆的提示阶梯。
   - **核心逻辑**：保留「显示全部提示」开关的同时，为每个空格增加局部提示交互：首次点击提示该词中文释义，再次点击给出首字母与字母数（例如 `r _ _ _ _ l`）。
   - **涉及模块**：`web/src/Practice.tsx`

3. **精读查词顺手收词**
   - **功能目标**：将精读时偶遇的生词纳入后续练习。
   - **核心逻辑**：在 `web/src/Dictionary.tsx` 弹窗中为非当前短文目标词增加「加入待练词表」操作（可暂存到待练列表并在选词页一键导入）。
   - **涉及模块**：`web/src/Dictionary.tsx`、`web/src/Study.tsx`

4. **练习历史搜索与成绩概览**
   - **功能目标**：短文数量增长后方便快速定位，并直观判断哪些文章需要二刷。
   - **核心逻辑**：`/history` 增加按标题或目标词关键字检索；后端聚合每篇短文的最近/最高正确率与练习次数并在列表展示。
   - **涉及模块**：`api/stories.mjs`、`web/src/main.tsx`

### 3.3 个人复盘与账号自助

1. **词境练习错词与正确率统计**
   - **功能目标**：与墨墨「首次反馈统计」互补，聚焦用户在词境挖空练习中的真实薄弱词。
   - **核心逻辑**：聚合 `practice_sessions` 统计累计练习篇数、平均正确率及历史高频答错词榜单，在选词页或历史页展示。
   - **涉及模块**：`api/study.mjs`（或 `api/stories.mjs`）、`web/src/Study.tsx`

2. **通用 Markdown / 打印友好导出**
   - **功能目标**：在移除专用 Markji 文本导出后，保留将双语阅读材料沉淀到个人笔记或打印复习的能力。
   - **核心逻辑**：在练习页提供轻量的「复制 / 下载 Markdown」按钮，输出标题、英文段落、逐段/逐句中文译文及目标词表。
   - **涉及模块**：`web/src/Practice.tsx`（或纯前端格式化工具函数）

3. **账号修改密码与服务端重置脚本**
   - **功能目标**：补齐邮箱账号的基础生命周期管理。
   - **核心逻辑**：登录后支持在账号页校验旧密码并修改新密码（修改后清理旧 `sessions`）；新增类似 `api/reset-admin-totp.mjs` 的 CLI 脚本用于服务端管理员重置指定邮箱密码（后台生成一次性重置口令见第四节）。
   - **涉及模块**：`api/email-auth.mjs`、`web/src/Account.tsx`、新增 `api/reset-user-password.mjs`

---

## 四、管理后台全面升级

整体界面延续 `web/src/admin.css` 的绿色克制风格，采用 **4 个 Tab 视图**（`数据概览` / `用户管理` / `站点设置` / `系统与安全`），所有接口统一归口于 `/api/admin/*` 并受现有 TOTP 管理员会话保护；后端按职责拆分模块（如 `api/admin-settings.mjs`、`api/admin-users.mjs`），避免 `api/admin.mjs` 过长。

### 4.1 数据看板增强（基于现有集合）

1. **Token 消耗与成本监控**
   - 直接聚合 `generations.usage`（`prompt_tokens`、`completion_tokens`、`total_tokens`），展示今日、近 7 天及累计 Token 消耗总量。
   - 按模型拆分总消耗与单篇平均消耗，标注缺少 `usage` 字段的历史记录数量。

2. **近 7 / 30 天活跃与使用趋势**
   - 每日新增用户数、每日活跃用户数（按当日生成、练习或同步行为去重）。
   - 每日短文数量趋势（区分 **AI 生成 vs 手动导入**、**普通模式 vs 深度思考**）。
   - 每日挖空练习提交次数与整体平均正确率。

3. **内容偏好分布**
   - 按 `style`（如考研英语阅读、生活故事等）、`level`（初级 / 中级 / 高级）统计短文分布，并展示平均目标词数量。

### 4.2 用户列表增强与精细管理

1. **列表字段与完整邮箱展示**
   - 每行展示**完整邮箱**（用于精准定位具体用户）、脱敏用户编号、账户类型、墨墨连接状态（Token / OIDC / 模拟 / 未连接）、累计短文数、累计练习次数、今日已用 AI 额度、最近活跃时间、账号状态（正常 / 已停用）与创建时间。
   - 由于后台直接展示完整邮箱，公网部署时需同步落实第 2.2 节中对 `/admin` 与 `/api/admin/*` 的网关层访问限制。

2. **服务端跨页检索与筛选**
   - 替代当前仅在前端过滤本页编号的方式，支持服务端按邮箱/编号关键字检索，并可按账户类型、墨墨连接状态与账号状态组合筛选及分页。

3. **用户精细操作（均需二次确认并记录审计日志）**
   - **额度管理**：重置指定用户当日已用 AI 配额，或单独设置该用户的自定义每日生成上限（覆盖全局默认值）。
   - **强制下线**：清空该用户全部活跃 `sessions`，使其立即退出登录。
   - **停用 / 恢复账号**：停用后拒绝该账号登录并清理现有会话，防止异常账号持续消耗上游接口额度；可随时恢复。
   - **一次性重置密码口令**：为指定邮箱用户生成短时有效、单次消费的重置口令/链接（替代手敲服务端 CLI）。

### 4.3 站点动态配置与运营开关

新增 `site_settings` 集合（单文档动态配置），服务端优先读取数据库配置、缺失时回退 `.env` 环境变量默认值，无需重启容器即可生效：

1. **注册策略与邀请码管理**
   - 后台一键切换注册模式：**开放注册 / 仅邀请码注册 / 关闭注册**。
   - 配套 `invite_codes` 集合，支持在后台生成新邀请码、设置可用次数上限与有效期、查看已使用次数及随时作废。

2. **AI 额度与维护开关**
   - 动态调整单用户每日 AI 生成上限、全站每日 AI 总调用次数或总 Token 上限。
   - 一键开启「暂停 AI 生成」应急开关（暂停后学习端自动保留粘贴短文导入与已有短文练习）。

3. **站点公告横幅**
   - 配置学习端顶部轻量横幅公告（如维护预告、更新说明），支持设置自动过期时间及随时关闭。

### 4.4 系统健康与安全审计

1. **运行健康与数据体量**
   - 实时展示 MongoDB `ping` 延迟、主要集合（`users`、`generations`、`practice_sessions`、`study_snapshots` 等）文档数与数据体积。
   - 展示当前 AI 模型配置状态（常规模型、深度思考模型）及墨墨 OIDC / 加密密钥就绪情况。

2. **安全与限流观测**
   - 汇总最近 24 小时的登录失败与限流触发记录（来自 `email_auth_rates`、`admin_auth_rates`、`upstream_rates`）。
   - 展示当前 TOTP 验证器的绑定时间与所有活跃管理员会话，支持一键「踢出其他管理员会话」。

3. **操作审计日志**
   - 新增 `admin_audit_logs` 集合，自动记录管理员登录、登出、修改站点开关、生成/作废邀请码、停用/恢复用户、调整用户配额及签发密码重置口令等操作的时间、动作类型与目标摘要，并在「系统与安全」页分页查阅。

### 4.5 涉及的数据模型与索引补充

| 集合 / 对象 | 计划新增字段或用途 | 索引与约束建议 |
| --- | --- | --- |
| `users` | 增加 `disabled_at`、`daily_generation_limit`、`last_active_at` | 现有 `{email: 1}`、按最近活跃排序索引（视查询需要） |
| `site_settings` | 单文档保存注册模式、AI 全局/单人限额、维护开关、公告内容与过期时间 | 单固定 `_id`（如 `'default'`） |
| `invite_codes` | 邀请码哈希/标识、可用次数、已用次数、过期时间、作废时间 | `{expires_at: 1}`、唯一编码约束 |
| `admin_audit_logs` | 管理员操作类型、目标摘要、附加详情、`created_at` | `{created_at: -1}`（可按需设置 TTL 保留期） |
| `generations` / `practice_sessions` | 支撑看板按日趋势、Token 与正确率统计 | `generations` 补 `{created_at: -1}` 与 `{model: 1}`（`source: 'ai'`）；`practice_sessions` 补 `{checked_at: -1}` |

---

## 五、建议实施顺序与验收标准

| 阶段 | 主要内容 | 验收与验证 |
| --- | --- | --- |
| **Phase 1：移除 Markji** | 清理 `api/cards.mjs`、`api/worker.mjs`、`toMarkji`、前端记忆卡面板及导出、Compose `worker` 服务、测试与文档 | `npm test` 与 `npm run build` 全部通过；仓库中无残留 `markji`/`toMarkji` 业务引用 |
| **Phase 2：修复与加固** | 无 AI 译文查看与补译独立配额、旧短文去粗体、注册/管理员限流防护、Nginx/Caddy 安全头、选词交互与防丢失、词形还原查词 | 核心单测与集成测试通过；确认无 AI 环境下多句译文可读、公网注册与缓存策略生效 |
| **Phase 3：管理后台升级** | 4 个后台 Tab 视图、Token 与趋势看板、完整邮箱跨页检索与用户管控、动态站点配置与邀请码、系统健康与审计日志 | 管理后台集成测试通过（含停用账号拦截、动态开关与配额生效、审计日志写入）；375px 与桌面端布局无溢出 |
| **Phase 4：学习闭环功能** | 一键智能选词与近期已练标记、错题重做与错词再生成、目标词 `forms` 词形变化支持 | `shared/cloze.mjs` 词形覆盖与评分单测通过；375px 与桌面端端到端选词—练习—复练流程走通 |
| **Phase 5：听读与复盘增强** | Web Speech 朗读、渐进提示、查词收词、历史搜索与成绩概览、Markdown 导出、改密与重置脚本 | `npm run build` 无 TS 错误；各交互在 Chrome/Safari 桌面端与移动端正常可用 |
