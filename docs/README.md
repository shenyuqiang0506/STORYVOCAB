# 词境 StoryVocab 文档

产品用法与本地启动见根目录 [README.md](../README.md)。本目录集中存放开发与运维文档。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [development.md](development.md) | [客户端版本路线与验收](development.md#词境客户端开发路线)、本地架构、接口与数据、墨墨反馈与选词、后台配置、题库录入 |
| [roadmap.md](roadmap.md) | 产品与开发规划：七阶段计划、验收标准与历史决策 |
| [database-connection.md](database-connection.md) | MongoDB 连接指南：本地 / 公网、WebStorm、命令行与 SSH 隧道 |
| [flutter-client-development-plan.md](flutter-client-development-plan.md) | Android 首版的[开发里程碑](flutter-client-development-plan.md#首版里程碑)、导航、接口对接与安装验收 |
| [Flutter 工程说明](../flutter_client/README.md) | iOS 模拟器、Android 设备、公网联调、测试、构建与[界面规范](../flutter_client/docs/design-guidelines.md) |

## 开发目录结构

```
Momo/
├── api/                  # Express API 与业务逻辑（认证、额度、短文、墨墨、题库、外刊）
│   ├── reading/          # 外刊采集、加工、排期与历史
│   └── dictionary/       # ECDICT 考纲词表与构建脚本
├── web/                  # React 19 + TypeScript + Vite 学习端
│   └── src/              # 页面组件、路由、样式与主题
├── flutter_client/       # Flutter 学习端，含 Android、iOS 工程与 Dart 测试
├── shared/               # 前后端共享逻辑（挖空判分、试卷结构、学习计划）
├── test/                 # Node 内置测试（单元 + 集成）
├── deploy/               # Nginx / Caddy、systemd、备份与健康检查
├── brand/                # 品牌视觉资产
├── docs/                 # 开发文档（本目录）
├── compose.yaml          # 本地编排
├── compose.preview.yaml  # 预览环境
├── compose.public.yaml   # 公网部署
├── compose.debug.yaml    # 调试
├── Dockerfile
├── package.json
└── tsconfig.json
```

本地配置与产物（`.env`、`.env.public-admin`、`.idea/`、`node_modules/`、`web/dist/`）不入库，见 [.gitignore](../.gitignore)。
