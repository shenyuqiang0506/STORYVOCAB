# 词境 StoryVocab

词境是一个在本机运行的英语词汇练习工具。它读取墨墨背单词的当日首次反馈，让你优先挑选「忘记」和「模糊」的词，生成或导入双语短文，再用挖空练习巩固。

## 本地启动

启动 Docker Desktop 后，在项目根目录运行以下命令。Web、API 和 MongoDB 都由 Docker Compose 启动。

```sh
test -f .env || cp .env.example .env
docker compose up -d --build --wait
```

打开 [本地词境](http://127.0.0.1:5173)，用邮箱和密码注册或登录。进入「账号」后可连接墨墨，也可选择「使用模拟墨墨词表」开始样例练习。未配置真实模型时，连接墨墨后可直接用所选词粘贴短文。登录后即使未连接墨墨，也可以手动添加目标词并粘贴原文。练习支持原文、中英对照、挖空、词义提示、评分和历史。

短文和练习成绩保存在 MongoDB。更换墨墨 Token 后，用同一邮箱登录仍能查看历史。使用旧墨墨账号的用户可用原方式进入，再点「绑定邮箱」。原访客在浏览器凭据仍有效时，可在同一浏览器注册新邮箱账号，勾选保留原有练习记录。在「练习历史」中可以逐条删除短文和相关成绩。

真实墨墨 Token 已通过本机联调。配置好 `.env` 中的 `TOKEN_ENCRYPTION_KEY` 后，可在「账号」页提交从墨墨官方获取的
Token，读取真实的今日词汇。真实 OIDC 登录和模型生成的配置及验收状态见 [开发文档](development.md)。

在「今日学习」设置考试目标、日期和阅读兴趣。保存后可在其他设备登录同一账号查看，旧版设备上的目标需要重新保存一次。选择四级、六级或考研后，首页会展示已练词数和复习建议。选词页可以按考试筛选墨墨反馈，也可以从 [ECDICT 参考词表](api/dictionary/README.md) 随机抽 10 词，无需连接墨墨。

在「AI 生成」的「风格」中选择四级、六级或考研英语阅读，可生成带逐段中译和目标词释义的阅读文章。使用 DeepSeek 官方 API 时，可开启「深度思考」切换至 `deepseek-v4-pro`。两个选项可以搭配使用。[DeepSeek 思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)

## 管理后台

管理员首次绑定或重置后重新绑定时需要管理员密钥。绑定后只使用 Google Authenticator 的 6 位动态码登录，属于单因素验证。登录后可查看用户列表、当前 AI 模型和各模型已保存的短文数量。后台只有一个管理员身份，每个数据库绑定一个验证器，不影响学习账号。

在「用户管理」中可输入完整 IPv4 或 IPv6 地址检索账号。点击某行的「管理」可在该行下方调整配额、管理会话，或点「查同 IP」查看最近使用同一地址的账号。每个账号只保留最近一次通过身份验证时的来源 IP，旧记录会在用户下次登录或访问时更新。校园网等共享网络可能让多人使用同一出口 IP。

1. 在 `.env` 中设置 `ADMIN_ACCESS_KEY` 和 `TOKEN_ENCRYPTION_KEY`。缺少哪一项就单独运行一次 `openssl rand -hex 32` 生成，两个值要不同。保留并备份已有的加密密钥，它也用于解密墨墨凭证。`ADMIN_ACCESS_KEY` 留空时后台关闭。
2. 运行 `docker compose up -d --build --wait`，打开 [本机管理后台](http://127.0.0.1:5173/admin)，输入管理员密钥。公网环境请通过 HTTPS 访问。首次上线后立即绑定，首次通过管理员密钥并确认动态码的设备将完成绑定。
3. 在 Google Authenticator 中点「+」扫码，或展开手动设置并选择「基于时间」。输入 StoryVocab 的 6 位动态码，点击「确认绑定并登录」。不要分享二维码或设置密钥。若 5 分钟内未完成，请重新开始并使用新二维码。
4. 退出管理或 8 小时会话过期后，直接输入动态码即可登录。每个动态码只能成功使用一次，刚用过时请等待下一轮刷新（每 30 秒一次）。

### 更换或遗失验证器

若无法从旧设备迁移，请由服务器管理员在目标环境中执行重置。下面是本机 Compose 命令，公网部署请在对应的 API 容器中执行同一条 Node 命令。

```sh
docker compose exec api node api/reset-admin-totp.mjs --confirm
```

重置会使旧绑定、正在进行的验证和后台会话立即失效。请立即重新登录并绑定新设备。若怀疑管理员密钥已泄露，请先更换 `ADMIN_ACCESS_KEY` 并重建 API 容器。单独更换管理员密钥不会解除已有绑定。

## 调试与测试

用 WebStorm 打开项目目录。需要调试后端时，使用下面的命令启动，连接 `127.0.0.1:9229`，并将容器路径 `/app` 映射到项目根目录。

```sh
docker compose -f compose.yaml -f compose.debug.yaml up -d --build --wait
```

同一调试配置允许 WebStorm 的 MongoDB 数据源通过 `mongodb://127.0.0.1:27017/storyvocab_dev` 连接。身份验证选择「无身份验证」。
本地与公网数据库的 WebStorm、命令行和 SSH 隧道设置见 [MongoDB 连接指南](database-connection.md)。

```sh
docker compose exec api npm test
docker compose exec web npm run build
```

`docker compose down` 会停止服务并保留 MongoDB 命名卷。`.env` 存放本机配置和凭证，由 Git
忽略。新环境的配置项以 [.env.example](.env.example) 为准。
