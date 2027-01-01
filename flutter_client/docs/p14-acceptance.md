# P14 双端验收

本轮范围为本地代码、样卷和专用模拟器。对照本仓库 [Web 导航](../../web/src/navigation.ts)、[页面路由](../../web/src/main.tsx)和[学习栏目](../../web/src/Platform.tsx)。Web 源码基线为 `f804420`，考试与词频页面最近变更为 `dfada33`。Flutter 基线为 `286347c` 后的工作区，包含 P11–P14。没有操作 Web 工作区或使用真实账号写入公网。

## 学习入口核对

| Web 学习入口 | Flutter 操作及差异 | 本地验证依据 |
| --- | --- | --- |
| 登录、注册、找回、账号管理 `/login`、`/account` | 登录页及「我的」。旧账号先绑定邮箱。墨墨网页授权需手动返回 App 刷新会话 | [账号流程](../test/support/account_management_flow.dart)、[授权与会话边界](p7-account.md) |
| 今日学习 `/` | 「首页」展示目标、今日词、待复习、难词和最近练习。无连接时可手动选词 | [目标冲突和进度](../test/support/today_flow.dart) |
| 选词、导入与生成 `/study/today` | 首页选词、拍照或粘贴、AI 生成。分级阅读从首页词表或「考试」进入。词表和考试方向随选择更新 | [选词与重试](../test/support/exam_study_flow.dart)、[生成任务](../test/generation_controller_test.dart) |
| 外刊 `/reading` | 「阅读」打开外刊、收藏、历史和错题。文章导入复用首页入口，双语导入也可从写作翻译进入 | [理解题和原句](../test/support/reading_p9_flow.dart) |
| 精读 `/stories/:id` 与历史 `/history` | 「首页」「我的」可看练习历史，「考试 → 最近短文」复用同一历史。按轮复盘、重练错题、反馈、删除。挖空草稿和自译稿按账号保存在本机 | [轮次和删除](../test/support/practice_history_flow.dart)、[自译草稿](../test/translation_report_p13_test.dart) |
| 词库和词典 `/vocabulary` | 「词库」查词、跨篇例句、掌握度和错词筛选、闪练。已选词可带回首页 | [词库与词典](../test/support/vocabulary_flow.dart) |
| 考试训练 `/exams` | 「考试」可切换专项、公开卷、私密卷，查看错题、词频和复练清单。私密卷的编辑、删除入口在编辑页 | [考试与私密导入](../test/support/exam_flow.dart)、[分栏和回填](../test/exam_view_test.dart) |
| 写作翻译 `/writing` | 「阅读 → 写作翻译」。按句自译、揭示译文、恢复进度。只有整段译文时整段对照 | [自译和反馈](../test/support/p13_flow.dart) |
| 学习报告 `/report` | 「我的 → 学习报告」分开显示 30 天首次反馈、今日进度和累计掌握度。高频难词可查词 | [统计和局部重试](../test/translation_report_p13_test.dart) |
| 公告与更新 | 「我的 → 更新记录」显示安装包版本和功能变化，按本机记录已读。公告取自会话 | [更新记录](p13-translation-report.md#更新记录与公告) |

## 考试与异常恢复

| 场景 | 预期行为与核对项 |
| --- | --- |
| 专项源断网 | 显示全部时分别请求四六级与考研。一个源失败时保留其余练习，点重试只重新加载失败源。按备考目标打开时只取相应来源。 |
| 考试筛选与返回 | 从考研英语二进入分级阅读时仍选中该方向。返回保留考试页，完成选词回到首页。公开卷和私密卷分别记住本页内的查询和页码，末页删除后回到有效页。 |
| 作答 | 快速连点只打开一份卷、创建一轮。限时按服务器时钟，断线后先核对上次写入，版本冲突保留本地输入并停止覆盖。客观题和写作、翻译分开计分。上下分栏、回填、改选、关闭高亮及跳题均保留作答。 |
| 私密与词频 | 保存前只预览。私密卷进入词频时请求私密来源。墨墨状态经确认后仅发送去重排序的词及词形。生词候选包括已查明未学的词，以及状态未知且词境中未达到基本掌握的词。 |
| 清单与复练 | 允许按筛选结果批量选择，已选项跨分类保留。取消移除不发送删除请求。一次选择 11 词时复练只发送前 10 个词及其试卷来源。单次清单操作最多 1000 词。 |
| 重试与权限 | 试卷、单词释义和备考词表重试时同步更新界面状态。拒绝相机仍可粘贴，通知权限被拒绝后开关保持关闭，可继续学习。权限拒绝使用模拟平台通道。 |
| 账号边界 | 临时断网保留当前报告，确认会话失效后移除受保护路由。登录另一邮箱后选词为空，原账号草稿保留。 |

## iOS 导航

[系统导航原型](../lib/features/study/study_navigation.dart)仅在启用 `IOS_GLASS_NAV` 且 [iOS 桥接](../ios/Runner/MobileBridge.swift)确认支持时使用原生五栏。日常构建仍使用 Flutter 导航。原生通道失败、低版本系统、降低透明度或增强对比度时回到 Flutter。正文、译文、试卷、表单和图表保留实色背景。

[导航测试](../integration_test/glass_test.dart)通过平台通道模拟切换五栏，核对当前项、返回首页、滚动到「退出登录」后仍可点击且位于导航上方，以及收到回退消息后只剩一套导航。模拟器无法确认真机帧耗时、材质合成和旁白触控表现。精读工具栏继续使用 Flutter，真机通过[设计规范](design-guidelines.md#原型与验收)中的可读性、辅助功能及性能对照后再评估原生实现。

## 验证记录

[专项测试](../test/acceptance_p14_test.dart)覆盖 360 dp 宽、1.3 倍字体、试卷来源与筛选、重试、重复点击、批量清单、权限和账号。其他依据见[作答接口](../test/exam_contract_test.dart)、[移动权限](../test/mobile_test.dart)和[设备流程](../test/support/p14_flow.dart)。

在 Flutter 工程目录执行，设备测试按台串行运行，使用本机模拟数据。原生导航测试需支持 iOS 26 及以上的模拟器。

```sh
node tool/exam_fixtures.mjs | dart run tool/exam_fixtures.dart
flutter analyze --no-pub
flutter test --no-pub
flutter test --no-pub integration_test/practice_test.dart -d <设备ID>
flutter test --no-pub integration_test/exam_view_test.dart -d <设备ID>
flutter test --no-pub integration_test/glass_test.dart --dart-define=IOS_GLASS_NAV=true -d <iOS设备ID>
```

| 核对项 | 本轮结果 |
| --- | --- |
| Flutter | 静态分析通过，227 项单元和组件测试通过，其中 P14 新增 9 项。 |
| 题面 | [本地样卷管道](../tool/exam_fixtures.mjs)输出 13 套专项和 3 套整卷。[Flutter 校验](../tool/exam_fixtures.dart)通过 307 题、300 道客观题答案与翻译题参考译文。 |
| iPhone 17e，iOS 27.2 | 首轮 28 组通过，补充与复测 8 组通过，其中 2 组新增，合计 30 组不同流程。另通过上下分栏、回填和答题卡定位测试，以及 iOS 原生导航专项。 |
| Pixel 10，Android 17 | 首轮 28 组通过，补充与复测 8 组通过，其中 2 组新增，合计 30 组不同流程。另通过上下分栏、回填和答题卡定位测试。 |

新增两组分别验证从考试进入最近短文、分级阅读选词并返回首页，以及批量选择、取消移除和限制复练词数。另六组复测覆盖专项局部恢复、词频状态筛选、备考目标、真题带词、限时续答与错题、私密卷和清单。模拟器运行时使用内存账号与模拟接口，未执行远端写入。测试后从 `lib/main.dart` 按默认配置重建、安装并核对两端应用路径。Android 调试包已验证签名和 SHA-256。

## 待联调与真机

- **待联调**　专用账号就绪后，在网页、Android 和 iOS 使用同一账号核对目标刷新、文章历史、试卷续答、成绩和错题订正。另用隔离账号确认私密卷不可见。核对真实墨墨授权和状态、AI 生成及补译额度、同类反馈更新。自译稿和未交卷的短文练习草稿仅在本机验证。
- **待真机**　仍需实测权限弹窗、相机、文件与听力、分享、小组件、提醒送达、旧版 iOS 回退、旁白、减弱动态效果和原生导航滚动表现。模拟器结论只覆盖已执行场景。
