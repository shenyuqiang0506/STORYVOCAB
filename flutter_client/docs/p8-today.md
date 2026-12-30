# P8 今日学习与 iOS 导航原型

P8 在现有首页加入学习目标、墨墨进度、难词和复练入口。保留手动选词、同步、导入、生成和历史记录。公网地址仍由客户端固定，Web、服务端和部署配置未改动。

## 今日学习

| 操作 | 预期行为 |
| --- | --- |
| 点首页日期旁的旗帜 | 从四级、六级、考研英语一、考研英语二、日常英语中选一项。可选考试日期，可在八个阅读兴趣中选零至三项。再次进入可移除日期或清除整个目标 |
| 查看倒计时 | 以北京时间为准。考试当天显示「今天考试」，过期显示「已结束」。编辑时不沿用过期日期。跨日刷新今日词，保留已选词和本机草稿 |
| 网页修改后下拉刷新 | 重新读取账号目标和学习数据。前台恢复也刷新会话。若编辑期间其他设备先提交，保留当前表单并提示「重新加载」。加载失败可再次重试 |
| 查看墨墨今日进度 | 只对已连接账号请求进度与难词。显示已完成词数与学习时长，缺少有效计划数时隐藏进度条。样例数据标为「模拟进度」 |
| 选择难词 | 此前七天中首次反馈为忘记或模糊，服务端已排除近期练习词。点选单词或批量加入最多十个未选词，总数不超过三十。未连接、词表为空或请求失败时仍可手动选词 |
| 完成复练 | 有闪练题时直接进入错词闪练。没有题目但有到期词时可以选词复练，无到期词时按服务端结果展示下次日期。四级掌握度按实际计数显示 |
| 重开练习 | 最近四篇可直接进入精读，全部历史保留分页和草稿恢复。返回首页刷新数据。进度、难词、复练和历史可以分别重试 |

### 接口与边界

- [目标设置](../../web/src/StudyGoal.tsx)和[账号接口](../../api/account-data.mjs)共用 `study_goal` 与 `goal_version`。保存和清除都调用 `POST /account/study-goal`，提交打开表单时的 `version` 与 `goal`。清除传 `null`。本地版本不符或服务端返回 `409 goal_changed` 时禁止覆盖，重新读取 `GET /auth/session` 后再编辑。仅存于旧网页浏览器的本地目标需要先在网页保存到账号。
- [学习台](../lib/features/study/study_desk_page.dart)沿用 `GET /study/today`、`POST /study/sync` 和 2–30 词的生成、导入限制。[今日学习区](../lib/features/study/today_panel.dart)使用 `GET /study/progress`、`GET /study/recent-difficult`、`GET /reviews` 和 `GET /generations?page=1`。闪练复用原有题目与判分流程。
- 单词学习记录和按掌握度筛选安排在 P10，考试词表及覆盖进度安排在 P11。见 [Flutter 开发规划](development-plan.md)。

## iOS 导航原型

从 `flutter_client/` 运行以下命令，将设备 ID 换成目标 iOS 模拟器或已配置签名的设备。

```sh
flutter run -d <设备ID> --dart-define=IOS_GLASS_NAV=true
```

- 原型默认关闭。移除该参数并重新构建即可恢复默认导航。应用内没有新增开关。
- [Flutter 导航](../lib/features/study/study_navigation.dart)维护选中项和页面，iOS 26 及以上通过 `UiKitView` 嵌入[原生 UITabBar](../ios/Runner/MobileBridge.swift)。首页、阅读、词库、考试、我的顺序保持一致。键盘弹出时隐藏导航，收起后恢复原选中项。「我的」允许列表滚动到导航下方，并给最后一项留出底部空间。
- Android、低版本 iOS、启用降低透明度或增强对比度的设备沿用 Flutter 导航。原生通道未响应或选中状态校验失败也会回退。正文与答题区域保持纸面底色。精读工具栏待 P14 评估。

## 验证记录

对照 Web `dfada33` 与 Flutter `0679348` 后的工作区。测试使用模拟账号、模拟数据和本机存储。设备流程按台串行运行。

```sh
flutter analyze --no-pub
flutter test --no-pub
flutter test --no-pub integration_test/practice_test.dart -d <设备ID>
flutter test --no-pub integration_test/glass_test.dart -d <iOS设备ID> --dart-define=IOS_GLASS_NAV=true
```

- 静态检查通过，159 项单元与组件测试通过。[今日学习测试](../test/today_test.dart)覆盖 360 dp、1.3 倍字号、中文日期选择、跨设备版本冲突与重试、进度独立重试、闪练交卷和键盘恢复。[学习台测试](../test/study_desk_controller_test.dart)核对跨日时旧请求不会恢复昨天的快照。
- [设备流程](../integration_test/practice_test.dart)使用默认导航，覆盖学习目标、难词复练及此前十二组回归。iPhone 17e（iOS 27.2）和 Pixel 10（Android 17，API 37）各通过 13 组。
- [原型测试](../integration_test/glass_test.dart)在 iPhone 17e 模拟器上通过。测试创建真实 UIKit 视图，调用原生选中方法，模拟选中和回退通知，核对五个入口、返回首页及恢复 Flutter 导航。已检查首页、目标设置、复练与「我的」截图。此项没有模拟手指点击原生控件。
- 调整精读返回后的刷新时机后，两端再次通过今日学习、生成和导入交卷三组流程。用 `lib/main.dart` 重新构建并安装后，两个模拟器均显示公网登录页。iOS 模拟器构建开启了原型，Android 使用默认导航。Android 调试包已通过签名和 SHA-256 校验。截图与 APK 保存在本机 `build/p8/`，不纳入 Git。

**待联调**　使用同一专用账号在网页与 App 交替修改及清除目标，核对真实墨墨今日进度、难词、复练与最近记录。保留未提交表单时从另一端更新，确认旧版本无法覆盖新版。

**待真机**　按 [iOS 设计规范](design-guidelines.md#ios-液态玻璃)验证原生触控、滚动时的材质合成、横竖屏、安全区、分享跳转、旁白、减弱动态效果、降低透明度和增强对比度，记录实际帧耗时。低版本 iOS 还需实机核对回退。
