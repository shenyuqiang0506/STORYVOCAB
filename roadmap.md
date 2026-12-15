# 词境 StoryVocab 清理与功能规划

日期 2026-12-15 · 状态 规划草案（尚未实施）

本文档记录后续阶段的代码清理范围、现有问题修复与安全加固项、管理后台升级方案，以及新功能演进路线。当前仅作规划留档，尚未对代码或配置做实际改动。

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
