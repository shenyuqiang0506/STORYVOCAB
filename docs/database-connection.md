# 词境 MongoDB 连接指南

在 WebStorm 打开「数据库」，点击「+」→「数据源」→「MongoDB」，为本地和公网各建一个数据源。连接类型均选 `default`，按下表填写「常规」。如果底部提示缺少驱动文件，先下载，再点「测试连接」。[WebStorm 的 MongoDB 指南](https://www.jetbrains.com/help/webstorm/mongodb.html)

| 字段 | 词境本地 | 词境公网 |
| --- | --- | --- |
| 主机 | `127.0.0.1` | `127.0.0.1`（SSH 隧道入口） |
| 端口 | `27017` | `37017` |
| 数据库 | `storyvocab_dev` | `storyvocab` |
| 身份验证 | 无身份验证 | `SCRAM-SHA-256` |
| 用户名 | 留空 | `storyvocab` |
| 密码 | 留空 | 公网服务器的 `PREVIEW_MONGO_APP_PASSWORD` |
| 认证数据库 | 留空 | `storyvocab` |

## 本地连接

启动 Docker Desktop，在 Mac 的终端运行以下命令。调试配置将 MongoDB 映射到本机的 `127.0.0.1:27017`，继续使用现有的数据卷。

```sh
cd /path/to/storyvocab
docker compose -f compose.yaml -f compose.debug.yaml up -d --wait mongo
docker compose -f compose.yaml -f compose.debug.yaml port mongo 27017
```

看到 `127.0.0.1:27017` 后，用表里的「词境本地」配置测试连接。也可在同一目录进入容器自带的 MongoDB Shell。

```sh
docker compose exec mongo mongosh storyvocab_dev
```

## 公网连接

公网 MongoDB 位于公网服务器的 Docker 网络内。先在本机建立 SSH 隧道，再用 WebStorm 连接本机的 `37017`。下面的命令每次读取 MongoDB 容器当前的内部 IP，容器重建后重新执行即可。[OpenSSH 端口转发说明](https://man.openbsd.org/ssh.1#L)

在**本机终端**运行以下命令，将 `<ssh_key_path>`、`<ssh_user>` 与 `<server_host>` 替换为实际运维参数。若当前网络可直接连接 SSH，可去掉 `ProxyCommand` 那一行。

```sh
momo_db_ssh() {
  ssh -i "<ssh_key_path>" -p 22 \
    -o IdentitiesOnly=yes \
    -o HostKeyAlgorithms=ssh-ed25519 \
    "$@"
}

momo_mongo_ip=$(momo_db_ssh <ssh_user>@<server_host> \
  "docker inspect --format '{{with index .NetworkSettings.Networks \"storyvocab-public_default\"}}{{.IPAddress}}{{end}}' storyvocab-public-mongo-1")

if [ -n "$momo_mongo_ip" ]; then
  momo_db_ssh -o ExitOnForwardFailure=yes \
    -L "127.0.0.1:37017:${momo_mongo_ip}:27017" <ssh_user>@<server_host>
else
  printf '%s\n' '未取得公网 MongoDB 的容器地址，请检查 SSH 和容器状态。' >&2
fi
```

首次连接如果 SSH 要求确认主机身份，请先在服务器核对 ED25519 指纹 `SHA256:<your-server-ed25519-fingerprint>`，一致后再输入 `yes`。

看到服务器的终端提示符后，保持该窗口打开。MongoDB 密码对应服务器 `/opt/storyvocab-public/.env` 里的 `PREVIEW_MONGO_APP_PASSWORD`。忘记密码时，可在当前服务器终端查看运行中的容器使用的值。这条命令会在终端显示密码。

```sh
docker exec storyvocab-public-mongo-1 printenv PREVIEW_MONGO_APP_PASSWORD
```

把密码填入 WebStorm 的密码栏，使用表里的「词境公网」配置测试连接。由于隧道已在终端建立，WebStorm 的「SSH/SSL」页保持默认设置。如果 IDE 没有显示「认证数据库」字段，可在「常规」的 URL 栏使用 `mongodb://127.0.0.1:37017/storyvocab?authSource=storyvocab`，用户名和密码仍填各自的字段。用完后在服务器终端输入 `exit` 关闭隧道。[MongoDB 连接字符串说明](https://www.mongodb.com/docs/manual/reference/connection-string-formats/)

如果 Mac 已安装 `mongosh`，也可保持隧道窗口打开，在另一个 **Mac 终端**连接。命令会提示输入密码。[MongoDB Shell 认证说明](https://www.mongodb.com/docs/mongodb-shell/connect/)

```sh
mongosh 'mongodb://127.0.0.1:37017/storyvocab' \
  --username storyvocab --authenticationDatabase storyvocab --password
```

如果只用服务器终端查看数据库，登录 SSH 后可以直接运行容器自带的客户端，同样按提示输入密码。

```sh
docker exec -it storyvocab-public-mongo-1 mongosh storyvocab \
  --username storyvocab --authenticationDatabase storyvocab --password
```

## 确认连到了哪套库

在 `mongosh` 运行以下命令。本地应显示 `storyvocab_dev`，公网应显示 `storyvocab`。集合列表里可找到 `generations`（短文）和 `practice_sessions`（答题记录）。

```javascript
db.getName()
show collections
```

- 本地提示 `Connection refused` 时，先确认 Docker Desktop 已启动，再运行本地小节中的两条 Compose 命令。
- 公网提示 `Connection refused` 或超时时，确认隧道窗口还开着，且 WebStorm 使用的是 `127.0.0.1:37017`。容器重建后重新打开隧道。
- 公网提示 `Authentication failed` 时，核对用户名、密码和认证数据库。这里使用的是 MongoDB 应用密码，认证数据库为 `storyvocab`。
