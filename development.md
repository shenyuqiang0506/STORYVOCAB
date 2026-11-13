# 词境 StoryVocab 开发文档

日期 2026-11-10 · 状态 本地开发与联调

词境使用邮箱和密码登录。用户可在账号页绑定墨墨凭证，系统使用墨墨发放的 Token
读取今日词汇和当日首次反馈。用户按「忘记」「模糊」等状态选词，生成双语短文，完成挖空练习后可查看成绩和历史，也可以导出可粘贴到墨墨记忆卡的文本。先在本机完成登录、读取和练习流程，再验证记忆卡写入。服务端部署单独决策。

本文以开发模板为产品需求，以 OpenAPI YAML 为墨墨接口依据。工作区已实现 `GET /api/health` 和 `POST /api/generate`
，以及本地登录、练习和墨墨适配层。[开发规格模板](/Users/shen/Desktop/development-template.md) · [墨墨 OpenAPI v1](/Users/shen/Desktop/document.yaml)

## 1. 交付顺序

| 阶段                        | 开发内容                                                                                                                                                                                  | 退出条件                                                                                                                                           |
|-----------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------|
| M1 本地墨墨登录、读取与练习 | 用 Docker Compose 启动 Web、API 和 MongoDB。实现墨墨跳转和回调，先用模拟授权验证。用官方 Token 同步今日首次反馈，按「忘记」和「模糊」选词。支持粘贴短文、挖空、评分、历史和 Markji 导出。 | 在本机用授权账号核对墨墨反馈、筛选和重复同步。官方回调确认后，用真实账号验收一键登录。无凭证时可用访客模式导入。重建容器后可重开短文和已提交成绩。 |
| M2 本地生成                 | 将从墨墨选出的词和手动补充的词传给 AI 生成双语短文。先接固定样例，再接实际模型。                                                                                                          | 样例模式可离线回归。配置模型后，从今日反馈选词并生成短文，覆盖校验通过后可直接进入练习。                                                           |
| M3 本地 Markji 写入         | 验证记忆卡写入，并汇总已同步的每日反馈。                                                                                                                                                  | 用明确授权的账号验证建卡和异常核对。统计显示快照覆盖日期和样本数。                                                                                 |
| M4 部署决策                 | 按使用需求决定是否启动服务器方案。                                                                                                                                                        | 本地验收记录齐备。如需上线，先通过第 8 节对应门槛。                                                                                                |

## 2. 本地 Docker 架构与启动约定

本项目管理的服务统一使用 Docker Compose 运行。Web 使用 React + Vite，API 使用 Node.js + Express，数据库使用 MongoDB
官方镜像。浏览器通过 Vite 的同源代理访问 `/api`，API 负责输入校验、评分、数据库访问和外部调用。`shared/cloze.mjs`
由前后端共享，负责分段、目标词匹配和 Markji 导出。

| Compose 服务或外部依赖 | 本地地址或配置                                                                                                                |
|------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| `web`                  | Vite 在容器内监听 `0.0.0.0:5173`。宿主机入口为 `http://127.0.0.1:5173`，`/api` 转发至 `http://api:3000`。                     |
| `api`                  | 容器内监听 `0.0.0.0:3000`，通过 Compose 网络访问。MongoDB 连接串为 `mongodb://mongo:27017/storyvocab_dev`。                   |
| `mongo`                | 本地使用 `mongo:7.0`，通过 Compose 网络访问容器端口 `27017`。命名卷 `mongo_data` 挂载到 `/data/db`。                          |
| `worker` · M3          | 执行 Markji 写入和核对任务，复用 API 镜像并使用独立启动命令。                                                                 |
| AI 模型服务            | `AI_MODE=fixture` 在 API 容器中读取预置样例。启用真实模型时由 API 读取 `AI_MODEL` 和 `AI_API_KEY`。                           |
| 墨墨开放 API           | API 容器访问 `MAIMEMO_BASE_URL`。正式授权参数由 API 管理。可选 `MAIMEMO_TOKEN` 用于本机只读联调，保存在忽略提交的 `.env` 中。 |

项目包含 `.env.example`、`compose.yaml` 和构建 Web 与 API 镜像的 Dockerfile。开发模式挂载源码以便热更新，容器使用自身安装的依赖。MongoDB
配置 `ping` 健康检查，API 就绪检查依赖 MongoDB，Web 就绪检查覆盖入口和 API 转发。启动 Docker 后，在项目根目录执行以下命令。
`.env.example` 提供无凭证默认值。

```sh
cp -n .env.example .env
docker compose up -d --build --wait
```

用 `docker compose logs -f web api mongo` 查看日志，用 `docker compose exec mongo mongosh` 进入数据库容器。
`docker compose down` 停止服务并保留命名卷。`GET /api/health` 在 MongoDB 可用时返回 200，数据库不可用时返回
503。它只检查本地依赖。API 从服务端会话解析用户 ID，限制可信 Host 和 Origin。访客会话拥有独立的数据范围。浏览器以纯文本渲染短文和释义，模型及用户输入中的
HTML 按原样显示。

本机 Docker Desktop 的 Linux 内核为 `7.0.12-linuxkit`。MongoDB 8.0 在该内核上触发启动保护，因此本地使用官方兼容矩阵支持的
MongoDB 7.0。[MongoDB 内核兼容性说明](https://jira.mongodb.org/browse/SERVER-125742)

打开 `http://127.0.0.1:5173`，注册后在账号页选择「使用模拟墨墨词表」，回到选词页点击「选入样例词」，可用 `art` 和 `recall` 开始样例练习。访客可直接粘贴短文并练习。

### WebStorm 调试

用 WebStorm 打开项目根目录。前端可从 `web/src` 调试，使用本地浏览器的开发者工具或连接 WebStorm 的 JavaScript
调试器。需要在后端打断点时，使用调试覆盖配置启动容器。

```sh
docker compose -f compose.yaml -f compose.debug.yaml up -d --build --wait
```

在 WebStorm 创建 Node.js 远程调试配置，连接 `127.0.0.1:9229`，将容器路径 `/app` 映射到项目根目录。源码保存后，Web 热更新，API
自动重启。恢复普通启动时使用 `docker compose up -d --build --wait`。

调试配置也会把 MongoDB 端口绑定到本机回环地址。WebStorm 数据源使用 `mongodb://127.0.0.1:27017/storyvocab_dev`
，身份验证选择「无身份验证」。

用 `docker compose exec api npm test` 运行核心测试，用 `docker compose exec web npm run build` 检查前端类型和构建。
邮箱账号集成测试使用本机 MongoDB 中临时创建的数据库和模拟墨墨服务，测试完成后删除临时数据库。

```sh
docker compose run --rm --no-deps -T -e TEST_MONGODB_URI=mongodb://mongo:27017 api npm test
```

### 邮箱账号与旧历史

邮箱去除首尾空白并统一为小写，密码用带随机盐的 scrypt 派生值保存。邮箱作为登录名，当前版本使用密码验证，尚未接入邮件验证或密码找回。

从旧墨墨会话或已恢复的访客会话点击「绑定邮箱」，会给现有用户添加邮箱登录凭证。短文、成绩和快照沿用同一个用户 ID。绑定完成后，旧会话和旧的 Token 登录不能再访问已绑定的历史。没有有效旧会话时，需先用仍有效的原凭证进入旧账号，再绑定尚未注册的邮箱。目前不合并不同账号的历史。

### 墨墨授权与回跳

1. 用户在账号页点击「前往墨墨授权」。`GET /api/auth/maimemo/start` 创建短时、一次性的授权事务，将 `state`
   与当前浏览器会话绑定，再把浏览器重定向到墨墨官方授权页。
2. 用户在墨墨页面完成登录和授权。词境向墨墨登记的本地回调候选为 `http://127.0.0.1:5173/api/auth/maimemo/callback`，通过
   Vite 转发到 API。正式使用前确认墨墨是否接受此地址及协议。
3. 回调校验并消费 `state`，由后端交换授权码并保存 Token。OIDC 校验包括 PKCE，以及 ID Token 的签名、签发方、受众、有效期和 `nonce`。返回时须保持发起授权时的邮箱会话，凭证保存到该账号。
4. 成功后跳转到 `/study/today` 并开始刷新今日反馈。用户取消、回调过期或换取凭证失败时，页面提供重试。会话
   Cookie 使用 `HttpOnly` 和 `SameSite=Lax`，HTTPS 环境启用 `Secure`。墨墨 Token 保存在后端，浏览器跳转和应用日志均排除
   Token。

官方 Token 获取页会跳到墨墨的 OIDC 授权服务，回调地址指向墨墨自己的 Token 页面。公开发现文档提供授权和换 Token
端点。词境需要独立注册的客户端、获批的 scope 和已登记的回调地址。取得这些配置后，在 `.env` 填入 `MAIMEMO_OIDC_CLIENT_ID`
、按注册要求配置 `MAIMEMO_OIDC_CLIENT_SECRET` 和 `MAIMEMO_OIDC_TOKEN_AUTH_METHOD`，并用 `MAIMEMO_OIDC_SCOPE`
指定获批的产品权限。词境会请求 `openid profile` 用于账号识别，并用新凭证试读今日词汇，成功后才更新账号的墨墨连接。未配置客户端时使用模拟授权。联调时也可打开官方 Token 页面，取得 Token
后手动返回词境，提交 Token
验证今日词汇读取权限。[墨墨 Token 获取页](https://open.maimemo.com/open/api/v1/tokens/openapi) · [墨墨 OIDC 发现文档](https://accounts.maimemo.com/oidc/.well-known/openid-configuration)

公网接入在[墨墨开放平台](https://open.maimemo.com/app)创建「后端应用」，应用名填「词境」，主页填 `https://momo.nifawh.xyz/`，回调填 `https://momo.nifawh.xyz/api/auth/maimemo/callback`。申请学习数据权限 `open.memo.study`，以审核结果为准。审核通过后将客户端凭证填入服务器的 `.env`，重建公网 API 后从邮箱账号的「账号设置」发起授权。[墨墨开放平台接入说明](https://memodocs.maimemo.com/docs/open/)

真实 Token 通过 `TOKEN_ENCRYPTION_KEY` 在后端加密保存。联调前生成 32 字节随机密钥并以 64 位十六进制填入本机 `.env`，然后重建
API 容器。账号页验证新 Token 的今日词汇读取权限后更新凭证，原邮箱账号及其历史继续可用。凭证过期时，从账号页重新连接墨墨。

```sh
docker compose exec api node -p "require('node:crypto').randomBytes(32).toString('hex')"
docker compose up -d --wait api web
```

## 3. 短文、挖空与评分

### 输入和生成

- 选词页默认展示墨墨今日反馈。用户可在当前反馈筛选中按拼写搜索、勾选或手动补词。已选词用于粘贴短文练习或生成短文。
- 导入时提交标题（可省略）、英文段落、可选中文及目标词。英文和中文按段落序号配对。英文仍可练习，缺译段落显示「暂无译文」，多出的中文保留在译文区。导入允许缺少释义，提示区显示「暂无释义」。
- 目标词去除首尾空白，用统一的匹配规则去重，保留首次输入顺序。去重后须有 2–15
  个目标词。首期接受单个英文词，包含词内连字符或撇号的形式也可输入。导入或生成时，每个目标词都须在英文原文至少完整出现一次。导入页在提交前显示匹配数、缺词和译文段数差异。服务端保存前仍校验原文覆盖。
- 模型返回 `title`、`paragraphs[{en, zh}]` 和 `vocabulary[{word, meaning}]`。每段中英文字段均有内容，每个词有中文释义。服务端校验
  JSON 结构、目标词集合和英文覆盖，并按用户输入顺序整理词表。保存或读取 AI 短文时去掉中英文段落里的 Markdown 加粗标记，手动导入保留原文。解析失败、截断或缺词时最多再生成一次。仍失败时保留选词，返回可重新提交的错误。词义准确性通过样例人工验收。
- M2 通过服务端适配器切换样例和真实模型。样例模式支持 `art` 和 `recall`
  。连接真实墨墨账号但尚未配置模型时，选词页默认打开「粘贴短文」，切换短文来源时保留所选词。真实模型配置 `AI_MODE=compatible`、
  `AI_BASE_URL`、`AI_MODEL` 和 `AI_API_KEY`，使用兼容 `chat/completions` 的 JSON 输出接口。调用只发送生成所需的词、难度和风格。
- 「考研英语阅读」使用独立提示词，按所选难度生成约 300–400 词的原创阅读文章，保留逐段中译和语境释义。使用 DeepSeek 官方 API 时，「深度思考」开启后调用 `deepseek-v4-pro` 的思考模式，关闭后使用 `AI_MODEL` 并关闭思考。两种模式都可以选择考研风格。[DeepSeek 思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)

### 统一匹配规则

`segmentText` 输出普通文本片段和目标词片段。目标词片段携带原文和 `group_id`。按词表顺序从 1
编号，同一词跨段重复出现也用同一个组号。英文词按完整词匹配并忽略大小写，匹配时将词内弯撇号视同直撇号，显示和导出保留原字形。连字符或撇号连接的两侧字母属于同一个词。比如
`art` 匹配 `Art,`，`partial` 和 `art-house` 保持原样。首期按原形精确匹配。后续如需接受词形变化，由显式 `forms` 表统一扩展匹配和评分。

| 网页交互   | 行为                                                                                                                         |
|------------|------------------------------------------------------------------------------------------------------------------------------|
| 原文       | 显示完整英文，高亮目标词，保留原文标点和段落。                                                                               |
| 挖空       | 同组空格共用一个答案。输入一处，其他位置同步。                                                                               |
| 中英对照   | 按段显示原文和中文。切换视图后保留当前答案。                                                                                 |
| 提示与答案 | 提示仅显示中文释义。点击查看答案可展示原文。重新练习可清空本轮状态。                                                         |
| 检查       | 服务端按组评分。答案去除首尾空白后使用统一的匹配规则，空答案计错。同组出现多次只计一题。返回每组结果、正确数、总数和正确率。 |
| 手机宽度   | 在 375px 视口中可点选输入框、提交和切换模式，页面无横向溢出。                                                                |

### Markji 文本导出

`toMarkji` 消费同一组文本片段，把命中的词写为 `[F#编号#原文词]`。普通文本的 `[` 和 `]` 写成 `\[` 和 `\]`
，保留段落换行。只转义原文，生成的外层标签直接输出。首期导出英文正文，供用户复制或保存为 UTF-8 文本。遇到独占一行的 `---`
，或原文有紧邻方括号的反斜杠时，提示用户调整对应位置，保留原短文和网页练习。M3 用实际客户端核对转义和渲染。

```text
词表顺序：art, recall
英文原文：Art helps me recall the [scene]. I recall the details.
Markji： [F#1#Art] helps me [F#2#recall] the \[scene\]. I [F#2#recall] the details.
```

## 4. 本地 REST 接口和数据

| 阶段 | 接口                                                       | 契约                                                                                                                          |
|------|------------------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------------|
| M1   | `GET /api/health`                                          | 返回本地 API 与数据库状态。                                                                                                   |
| M1   | `GET /api/auth/session` · `POST /api/auth/guest`           | 查看当前会话和生成模式，或在同一浏览器恢复访客身份。 |
| M1   | `POST /api/auth/email/register` · `POST /api/auth/email/login` | 用邮箱和密码建立会话。注册时可用 `keep_history: true` 保留当前有效旧会话的历史。 |
| M1   | `GET /api/auth/maimemo/start`                              | 创建一次性授权事务并跳转官方授权页。正式地址待墨墨确认。                                                                      |
| M1   | `GET /api/auth/maimemo/callback`                           | 校验授权结果，建立词境会话，重定向至选词页或登录页。                                                                          |
| M1   | `POST /api/auth/maimemo/token`                             | 用仍有效的原 Token 进入尚未绑定邮箱的旧账号。 |
| M1   | `POST /api/account/maimemo/token`                          | 验证并更新已登录邮箱账号的墨墨凭证。 |
| M1   | `POST /api/auth/logout`                                    | 结束当前词境会话。                                                                                                            |
| M1   | `GET /api/study/today`                                     | 读取北京时间当天的本地快照，返回日期、词汇及反馈、最近成功同步时间、同步状态和可能截断标记。                                  |
| M1   | `POST /api/study/sync`                                     | 首次进入选词页或点击刷新时触发墨墨读取。同一用户的并发刷新合并为一次，2 秒内重复刷新复用刚保存的快照。                        |
| M1   | `POST /api/stories/import`                                 | 接收可选 `title`、`en_paragraphs[]`、可选 `zh_paragraphs[]` 和 `vocabulary[{word, meaning?}]`。校验后保存，返回 `id` 和短文。 |
| M1   | `GET /api/generations?page=1`                              | 按创建时间和 ID 倒序返回当前用户的短文摘要，包含导入和生成记录。                                                              |
| M1   | `GET /api/generations/:id`                                 | 返回当前用户的短文。                                                                                                          |
| M1   | `POST /api/generations/:id/delete`                         | 删除当前用户的短文及相关练习成绩，可重试。 |
| M1   | `POST /api/generations/:id/practice`                       | 接收 `attempt_id` 和按组填写的 `answers`，由服务端重新评分并保存。                                                            |
| M1   | `GET /api/generations/:id/practice`                        | 查询当前用户该短文的练习记录和成绩。                                                                                          |
| M2   | `POST /api/generate`                                       | 接收 `words` 及可选 `level`、`style`、`deep_thinking`。校验和保存成功后返回 `id` 和短文。 |
| M3   | `POST /api/cards/create` · `GET /api/jobs/:id`             | 提交已授权的 Markji 写入任务，以及查询写入或核对状态。                                                                        |
| M3   | `POST /api/cards/connect`                                  | 验证当前账号提供的记忆卡 Token 能读取自建牌组，再单独加密保存。                                                               |
| M3   | `GET /api/cards/targets` · `GET /api/generations/:id/jobs` | 读取自建牌组与章节，以及短文的历史任务。                                                                                      |
| M3   | `POST /api/jobs/:id/retry`                                 | 用户核对远端章节后重试原任务。                                                                                                |
| M3   | `GET /api/stats/forget?days=30`                            | 返回已同步快照的首次反馈分布与难词排序，附样本数和覆盖日期。                                                                  |

API 以 `code`、`message`、可选 `details` 表示错误。参数无效返回 400，找不到短文或当前用户无权访问返回
404。模型或墨墨依赖不可用时返回可理解的错误，网页保留已有输入。练习重试沿用同一 `attempt_id` 和提交内容，返回已保存结果。修改答案后再次检查使用新
ID。同一 ID 配不同答案时返回 409。

| 集合                     | 字段与约束                                                                                                                                                                                |
|--------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `users` · M1/M3          | 固定的本地 `_id`、`settings`、`created_at`，以及邮箱账号的唯一 `email`、`password_salt` 和 `password_hash`。墨墨背单词和记忆卡 Token 分开加密保存。 |
| `generations` · M1/M2    | `user_id`、`source`（`import` 或 `ai`）、`input_words`、`story`、`created_at`。生成记录附 `model`、`prompt_version` 和可用的 `usage`。建立历史查询索引 `{user_id, created_at, _id}`。     |
| `practice_sessions` · M1 | `user_id`、`generation_id`、`attempt_id`、`answer_items`、`correct_count`、`total_count`、`checked_at`。唯一键 `{user_id, generation_id, attempt_id}`。                                   |
| `study_snapshots` · M1   | 按 `{user_id, study_date}` 唯一保存当天词汇、同步时间和截断标记。词项按 `voc_id` 去重，保留拼写、学习顺序、首次反馈及新学和完成状态。用一次写入替换快照，避免出现一半旧数据、一半新数据。 |
| `jobs` · M3              | 唯一幂等键作为文档 ID。任务内同时保存卡片内容指纹、目标章节、语法版本、状态、锁、重试时间和远端卡片 ID。状态和写入结果在同一文档更新。任务参数和日志均排除凭证。                          |

短文详情、练习和任务查询均带服务端解析的 `user_id`。练习引用的是保存后的短文版本。同步日志和提示词版本先随对应模块保存，需要独立查询或管理时再拆出集合。
`study_events` 等逐次事件表等到上游提供相应数据再建。

## 5. 墨墨每日反馈与选词

随附 YAML 的生产基址为 `https://open.maimemo.com/open`，测试基址为 `https://open-dev.maimemo.com/open`。实际路径是在基址后拼接
`/api/v1/...`。词境 API 用后端持有的 Token 发送 `Authorization: Bearer <token>`。本机联调也可从墨墨背单词 App 的「我的 →
更多设置 → 实验功能 → 开放 API」获取 Token。[墨墨 OpenAPI v1](/Users/shen/Desktop/document.yaml:1)

| 上游请求                                      | 开发约定                                                                                                                                                                                                                                                             |
|-----------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `POST /api/v1/memo/study/get_today_items`     | 今日反馈的主数据源。请求 `limit: 1000`，保留所有完成和新学状态，在本地按反馈筛选。实际接口返回 `data.today_items`，同时兼容 OpenAPI 所示的顶层 `today_items`。将 `voc_spelling` 映射到 `spelling`，保存学习顺序、`is_new`、`is_finished` 和可空的 `first_response`。 |
| `POST /api/v1/memo/study/get_study_progress`  | 可辅助展示进度和判断本次读取是否可能截断。当日 App 尚未初始化时，总数可能不准确。                                                                                                                                                                                    |
| `POST /api/v1/memo/study/query_study_records` | 留给后续的学习状态或计划功能。`last_response` 是最近一次反馈，日期可能早于今天。今日反馈始终以 `first_response` 为准。                                                                                                                                               |

学习数据为公测接口，依赖 App 开启自动同步，今日词汇还依赖当天初始化。进入选词页时先展示当天缓存，再请求刷新。刷新失败时标注上次成功同步时间并保留当天缓存。没有当天缓存时展示同步状态并提供手动输入。按北京时间记录
`study_date`，用 UTC 保存同步时间。同一用户的同步串行执行，以唯一键
upsert。若请求跨越北京时间午夜，重新取数以确认快照所属日期。达到上限时标记可能不完整。以前日期的快照用于历史统计。

选词页默认先展示 `FORGET`（忘记），再展示 `VAGUE`（模糊）。同状态内按墨墨学习顺序排列。用户可切到全部今日词汇，查看 `FAMILIAR`
（认识）、`WELL_FAMILIAR`（熟知）、`CANCEL_WELL_FAMILIAR`（取消熟知）或「未反馈」。`is_finished` 和 `is_new` 各自展示，反馈缺失时仍显示「未反馈」。

日报按有已知反馈的唯一词项计算各类别占比，缺失样本单独统计。难词列表按历史已同步快照的忘记与模糊天数排序并显示样本天数。网页作答独立统计。学习快照只支撑日反馈统计，真实遗忘曲线需要逐次复习记录。

按文档设置请求节流，适用窗口同时满足 10 秒 20 次、60 秒 40 次，以及背单词 5 小时 2000 次或记忆卡 5 小时 8000
次。只读请求遇限流、超时或可恢复的服务端错误时有界退避，有 `Retry-After`
时遵从。联调确认凭证权限、真实响应字段、公测数据可用性和限流响应。[学习接口](/Users/shen/Desktop/document.yaml:2589) · [学习数据结构](/Users/shen/Desktop/document.yaml:3863)

## 6. Markji 写入与核对

文本导出在 M1 交付。M3 写入前需要授权凭证、可写的自建牌组与章节，以及验证过的语法版本。先用牌组列表和章节查询让用户选择目标。建卡使用
`POST /api/v1/markji/decks/{deck}/chapters/{chapter}/cards`，请求体包含与路径一致的 `deck` 和 `chapter`、`card.content`
和整数 `card.grammar_version`，可选 `order`。公网默认使用语法版本 `3`，可通过 `MARKJI_GRAMMAR_VERSION` 覆盖。成功后保存响应中的
`card.id`。[墨墨官方 OpenAPI](https://open.maimemo.com/api_bundle.yaml) · [版本 3 实测记录](https://markji.discourse.group/t/topic/1136/2)

短文页的「墨墨记忆卡」面板可以连接记忆卡 Token 并浏览自建牌组与章节。只读验证通过后，后端将记忆卡 Token 与背单词 Token
分开加密保存。当前背单词 Token 读取记忆卡牌组时返回 403，可在墨墨记忆卡网页版的「开放 API」获取相应
Token。[墨墨记忆卡官方说明](https://memodocs.maimemo.com/docs/markji-help-261027)

确认语法版本和写入权限后，在 `.env` 设置 `MARKJI_WRITE_ENABLED=true` 和 `MARKJI_GRAMMAR_VERSION`，再执行
`docker compose --profile markji up -d --build --wait` 启动本地任务容器。公网 Compose 使用同一 API 镜像运行独立的 `worker` 服务，默认启用写卡。将公网 `.env` 中的 `MARKJI_WRITE_ENABLED` 设为 `false` 可关闭写卡。

在短文页展开「墨墨记忆卡」，填写记忆卡 Token，选择自建牌组及章节，再点「提交写卡任务」。页面自动更新任务状态，成功后显示远端卡片 ID。真实端验收需用授权的测试章节提交一张短文卡，在墨墨确认挖空和卡片数量。

对相同短文、卡片类型和目标章节使用同一幂等键。先原子登记本地任务，再由单一任务领取者写入。任务状态为 `pending`、`running`、
`succeeded`、`needs_reconcile` 或 `failed`。重复提交返回同一任务。发出建卡请求前记录目标章节的卡片 ID
和内容指纹。若超时、连接中断，或进程中断后无法判断请求结果，任务进入 `needs_reconcile`。领取锁过期后同样先核对，避免自动重新发出创建请求。

核对可通过 `GET /api/v1/markji/decks/{deck}/chapters/{chapter}?with_cards=true` 查询章节卡片，对比新增卡片
ID、内容和语法版本。已知卡片 ID
时可直接查卡片详情。能确认对应卡片时标记成功。其余情况保留待核对状态，由用户查验后决定是否重试原任务。当前契约未声明远端幂等键，也未给出读写一致性保证。[章节查询](/Users/shen/Desktop/document.yaml:1142) · [卡片查询](/Users/shen/Desktop/document.yaml:1326)

## 7. 本地验收清单

本机已通过 Docker 健康检查、桌面与 375px Chrome 流程、模拟授权回跳、重复评分、访客隔离，以及容器重建后的数据保留验证。已用真实墨墨
Token 验证今日词汇读取和页面展示。已用 DeepSeek `deepseek-flash`
和示例词验证目标词覆盖、双语段落、词义和保存后的重开。写卡任务已用模拟上游验证响应丢失和进程中断后的核对。真实墨墨 OIDC
回调和写卡需配置各自的凭证后验收。[DeepSeek 接口文档](https://api-docs.deepseek.com/)

- [ ] M1 在只有 Docker 和 Compose 的宿主机上用一条 Compose 命令构建并启动应用。浏览器能打开 Web、通过同源 `/api`
  访问健康接口，默认配置仅发布 Web 的回环端口。执行 `docker compose down` 后重启，验证 MongoDB 数据保留。
- [ ] M1 用模拟授权验证登录跳转、回跳选词页、退出和重新登录。覆盖用户取消、`state` 错误、过期或重复回调，以及换 Token
  失败。墨墨确认契约后用真实账号复验整条链路。
- [ ] M1 用授权账号读取墨墨今日词汇，对照当日首次反馈。确认默认优先显示「忘记」「模糊」，可查看全部状态并补词。重复刷新当天词汇不产生重复记录。
- [ ] M1 覆盖缺少反馈、缺少凭证、App 未初始化、限流、上游错误和北京时间跨日。当天缓存标明同步时间，次日只显示新日期的快照。
- [ ] 不配置 AI 或墨墨凭证，粘贴短文和目标词，完成原文、挖空、中英对照、提示、检查、查看答案和重新作答。以两段英文、一段中文验证缺译处理。
- [ ] 用第 3 节样例验证大小写、词边界、标点、同组联动、正整数编号及方括号转义。覆盖首尾引号、撇号、连字符、普通反斜杠和独占一行的
  `---`。使用 Markji 客户端粘贴样例并核对呈现。
- [ ] 重启 API 与数据库后重开短文和练习记录。模拟双击和网络重试，确认同一练习 ID 只保存一条成绩。模拟数据库不可用后恢复，确认错误时输入仍在。
- [ ] 模拟缺词、非 JSON 和截断响应，确认最多重试一次。用实际模型生成一篇短文，核对每个词的覆盖、中文释义和段落对应关系。
- [ ] 用 Chrome 或 Safari 检查桌面和 375px 手机视口，包括键盘作答、点击输入框和视图切换。
- [ ] M3 核对每日反馈统计分母。用测试章节验证重复提交、建卡响应丢失和进程中断后的核对流程。

## 8. 何时考虑服务器

完成 M1 和 M2 后，依据实际需求决定是否部署。单人单机使用可继续保留本地模式。出现跨设备访问、多人使用或定时同步需求时，再选择服务器。M3
的验证可从本机访问上游完成，测试用的数据和凭证与日常账号隔离。

### SSH 私有内测

在装有 Docker Engine 28 或更新版本和 Compose 的服务器上，用 `compose.preview.yaml` 启动内测。Web 使用静态构建，MongoDB
使用独立数据卷和应用账号，入口绑定服务器的 `127.0.0.1:15173`。内测使用独立的会话 Cookie
名，与本地词境分开登录。[Docker 端口发布说明](https://docs.docker.com/engine/network/port-publishing/#publishing-ports)

将已审核的 Git 版本放在服务器的独立目录。在该目录第一次启动前生成新的 `.env`，MongoDB
密码使用十六进制以便直接用于连接字符串。已有数据卷继续使用对应的凭证和加密密钥。

```sh
if [ ! -e .env ]; then
  umask 077
  {
    printf 'PREVIEW_MONGO_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'PREVIEW_MONGO_APP_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'TOKEN_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)"
  } > .env
fi
docker compose -f compose.preview.yaml up -d --build --wait
```

默认使用样例模型，可在内测 `.env` 中配置独立的 DeepSeek 凭证后启用真实生成。真实墨墨词汇可在内测页面通过 Token
连接，真实写卡开关保持关闭。通过以下隧道在本机打开 `http://127.0.0.1:15173`。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:15173:127.0.0.1:15173 user@server
```

### 公网开放

公网内测在独立目录生成一份新的 `.env`，沿用上节的凭证变量，另加 `STORYVOCAB_SITE`。将其设为公网 IPv4 或指向本机的域名，只填主机名或
IP。宿主机的 TCP 80 和 443 由 Caddy 发布，API、MongoDB 和静态 Web 走容器网络。Caddy 自动签发和续订短期 HTTPS 证书。TLS
证书和数据库分别使用持久卷。[Let's Encrypt IP 地址证书](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)

从公网 IP 切换到域名时，先添加指向服务器公网 IP 的 A 记录，再把新域名填入 `STORYVOCAB_SITE`。将旧 IP 填入 `STORYVOCAB_LEGACY_SITE` 后，访问旧 IP 会通过 HTTPS 跳转到新域名的同一路径。首次访问新域名时需要重新登录。

```sh
docker compose -f compose.preview.yaml -f compose.public.yaml up -d --build --wait
```

公网内测使用独立的数据库和登录会话，默认运行样例模型。网关为 API 设置按来源和全站的请求速率限制。面向更多用户开放前，按下表验收真实集成。启用墨墨
OIDC 时，将回调地址登记为站点的 HTTPS 地址。

| 门槛       | 对外开放前的验收                                                                                                                                                                              |
|------------|-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| 身份与权限 | 所有用户请求绑定服务端认证会话。验证两账号间的历史、同步、成绩和任务隔离。提供删除本地数据、解绑及删除本地保存凭证的入口。如启用 OIDC，验证回调地址、`state`、`nonce`、PKCE、签名和过期处理。 |
| 凭证与流量 | HTTPS，生产凭证由服务端加密或密钥服务保管，日志脱敏。分别限制每用户生成和写入配额。                                                                                                           |
| 数据与运维 | 开发和生产分库。完成备份恢复演练、健康和错误监控，以及发布回滚演练。                                                                                                                          |
| 对外承诺   | 仅开放已联调的功能。若部署墨墨同步或写入，附上权限、真实响应、限流和远端核对的实测结果。                                                                                                      |

### 账号自助管理与配额

邮箱用户可在「账号设置 → 管理连接与学习数据」分别解绑墨墨背单词、移除记忆卡凭证，或清空词境里的短文、成绩、词汇快照和写卡任务。清空需要确认，之后仍可用原邮箱登录和开始新练习。备份中的记录随备份保留期轮换。

AI 生成每账号每天 20 次，Markji 实际写卡尝试每账号每天 10 次。北京时间零点重置，生成失败的上游尝试计入当日额度。Markji 重复提交沿用原任务，核对远端卡片不计入写入额度。

### 公网备份、恢复与告警

服务器使用 `storyvocab-backup.timer` 在北京时间每天 03:30 生成压缩 MongoDB 归档，保存在 `/opt/storyvocab-public/backups`，超过 14 天的归档随每日备份清理。归档含学习数据和加密凭证，目录仅供服务器管理员访问。恢复原账号的加密 Token 需要原来的 `TOKEN_ENCRYPTION_KEY`。

恢复演练用隔离的 MongoDB 容器运行 `mongorestore --archive --gzip`，再比对集合数量、记录和索引。日常备份在应用运行中执行，跨集合写入期间的归档可能存在时间差。需要同一时点的归档时，先停止写入再备份。备份当前保存在同一服务器。[MongoDB 备份工具](https://www.mongodb.com/docs/database-tools/mongodump/) · [MongoDB 恢复工具](https://www.mongodb.com/docs/database-tools/mongorestore/)

`storyvocab-health.timer` 每分钟检查公网健康接口和最近 5 分钟的 API 错误，状态变化写入服务器日志。可用以下命令查看运行和告警。

```sh
systemctl list-timers 'storyvocab-*'
journalctl -u storyvocab-backup.service -u storyvocab-health.service -n 80 --no-pager
```
