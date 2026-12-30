# 词境 Flutter 学习端

本目录是可直接打开的 Flutter 工程，入口为 [lib/main.dart](lib/main.dart)。客户端源码和测试取自本机独立仓库 `Momo-flutter` 的 `ad683c1`，由 Momo 仓库管理。两份代码不会自动同步。

当前支持邮箱登录与注册、恢复会话、同步和筛选今日词、手动选词、AI 生成短文、粘贴双语短文和恢复草稿。生成或导入成功后直接进入精读页。点击高亮单词可查看释义和文中词形，点「显示译文」可查看中文。选择「开始挖空练习」后可提交答案、逐题复盘或再练一次。

未交卷时可从首页右上角或「我的 → 练习历史」重新打开文章，点「继续挖空练习」恢复本机答案。断线重试沿用同一提交编号，改动答案后使用新编号。提交成功后清除该篇的作答草稿。

## V2.0 考试训练

- **考试**　底部「考试」可选四六级、考研英语一和英语二的专项、公开卷或私密卷。点筛选图标选择考试，公开卷和私密卷还可按年份、卷名或卷别查找。在精读页，有至少 10 个目标词时可尝试「选词填空 · 15 选 10」。
- **续答与交卷**　可自由练习或限时 1–240 分钟。点答题进度打开答题卡。重新打开同一份卷子可加载服务器已保存的答案、篇章和剩余时间。计时在离开后继续。交卷后从成绩页查看逐题解析和参考译文。
- **私密导入**　「考试 → 私密卷 → 导入私密卷」支持粘贴、读取文本、按题号附图和预览。确认保存后才上传到本人的题库。可保存草稿，或校验通过后直接练习。听力使用本机音频。
- **错题与词汇**　「错题本」按卷勾选订正。交卷后可在「真题词频」查看单词和出处，加入复练清单。「词库」右上角的列表播放图标也能打开清单。

具体的文件格式、设备要求、同步规则与验收记录见 [V2.0 考试训练](docs/v2-exams.md)。

## V1.5 阅读与词汇

- **阅读**　「每日外刊」优先展示本期选读。可按在读、收藏、已读和个人导入筛选。打开文章后，点「看译文」只展开一句，点右上角可切换整篇译文。有解析的句子下方显示「长难句」。只有模型可用时才提供「补译本段」，确认后可能消耗账号额度。
- **原句收藏**　在英文原文中点词，查看文中义、词典释义和其他文章中的例句。点「收藏单词和原句」存入个人词库。列表上的书签只收藏文章。
- **词库**　勾选 1–10 个有原句的词，点「原句复练」。也可直接点「错词闪练」复习系统选出的词。结果由服务端判定。词条右侧的书签可取消该词的全部原句收藏，练习成绩保留。
- **学习报告**　从「我的」查看近 30 天首次反馈、同步覆盖天数和难词。每个词的记录天数单独显示。
- **墨墨操作**　已连接本人墨墨账号时，在词库或外刊、导入文章末尾选择单词，预览加入学习规划、提前复习或写入云词本的范围。只有点「确认写入」才提交。结果不确定时点「核对结果」，避免重复写入。今日学习尚未初始化时会保留当前选择。

功能边界、接口及验收结果见 [V1.5 阅读与词汇](docs/v1.5-reading.md)。

## 批量选词

已连接墨墨的账号可在「今日词」点「批量选词」，全选忘记词，或取前 15、30 个待复习词。批量操作遵循当前筛选，即使切到「全部」也只选忘记、模糊的词。有近期记录时可勾选「跳过近 7 天已选用的词」，之后仍能手动补选。

同一单词只计一次。前 15、30 个按去重后的待复习顺序计算，再排除已选词，按钮旁显示实际可添加数量。累计最多 30 个，已有选词和释义保留。

## 我的与练习历史

「我的」显示登录邮箱、墨墨连接方式、服务端公告（如有）和本机安装版本。历史按每页 20 条加载，可下拉刷新或点右上角刷新。追加失败时重试原页，刷新失败时保留已加载的列表。返回列表后可继续浏览原位置。

- 回到前台会重新检查登录状态。断网时保留输入，确认登录失效后返回登录页。
- 退出时清除本机 Cookie 和会话标签。若无法确认服务器是否收到退出请求，登录页会提示。
- 默认按账号保留选词、粘贴内容、生成任务编号和未交卷答案。使用共享设备时，退出前可勾选「清除本机草稿」。只清除当前账号在此设备的草稿，已保存的短文和成绩仍在服务端。清除生成进度不会取消服务器上的任务，之后可从历史查看已保存的结果。

## AI 短文

选好 2–30 个词后点「AI 生成」，选择难度和风格。已有的兴趣主题会随请求提交。模型支持时可打开「深度思考」。样例模式只接受服务端指定的词组，AI 暂停或不可用时可直接粘贴导入。

- 离开生成页后可从学习台查看进度或打开短文。保存前可取消，取消后保留选词、设置和导入草稿。
- 应用切回前台或重启时查询原任务。断网时会有限次重连，之后可点「重新连接」。查不到任务时先查看历史，确认没有保存后再返回选词。
- 设备集成测试使用模拟回执。公网实测会写入账号历史并可能消耗 AI 额度。

## 运行

开发环境使用 Flutter 3.50.4 和 Dart 3.14.4。Android 和 iOS 均固定连接 [词境公网](https://momo.nifawh.xyz)，调试版和发布版共用[同一地址](lib/core/network/base_url.dart)。无需本地 Docker 或端口转发。从 Momo 根目录运行以下命令。

```sh
cd flutter_client
flutter pub get
flutter doctor
```

连接失败时可检查[公网服务状态](https://momo.nifawh.xyz/api/health)，然后在 App 内重试。升级时仅保留原先明确连接该公网地址的会话。其他用户需要重新登录，本地测试环境的草稿不会带入公网账号。

### iOS 模拟器

在 Mac 安装完整 Xcode 和 iOS 模拟器运行时。在 `flutter_client/` 执行以下命令，最后一行使用 `flutter devices` 列出的模拟器名称或 ID。

```sh
flutter emulators --launch apple_ios_simulator
flutter devices
flutter run -d "iPhone 18 Pro"
```

若 IDE 提示找不到 `Simulator.app`，请检查以下两项。

- `xcode-select -p` 应指向完整 Xcode。若显示 `/Library/Developer/CommandLineTools`，在 Xcode 的 Settings → Locations → Command Line Tools 选择已安装的 Xcode，重启 IDE。
- 本机 Xcode 27.2 使用 DeviceHub 管理模拟器。用 `xcrun simctl list devices available` 查看设备，可执行 `xcrun simctl boot "iPhone 18 Pro"` 启动关机状态的设备，再打开 DeviceHub。若列表为空，在 Xcode 的 Settings → Components 安装 iOS 运行时。

模拟器调试无需开发者签名。使用真机时，打开 `ios/Runner.xcworkspace`，在 Runner 的 Signing & Capabilities 中配置自己的 Team 和可用的 Bundle ID。

### Android

准备一台已授权 USB 调试的 Android 设备或启动模拟器，确保 Android SDK 的 `adb` 在 PATH 中。

```sh
flutter devices
flutter run
```

从旧版升级后，如果 Android 增量构建提示缺少 `drawable/launch_background`，请先在 `flutter_client/android/` 下执行 `./gradlew :app:mergeDebugResources --rerun`，再回到 `flutter_client/` 构建。该命令让 Gradle 重新合并启动资源。

## 验证

在本目录执行下列命令。单元和组件测试无需运行后端。

```sh
flutter analyze
flutter test
flutter build ios --simulator --debug
flutter build apk --debug
```

挖空规则变化时，运行 `node tool/cloze_fixtures.mjs`，对照 [Node 规则](../shared/cloze.mjs)检查生成的测试样本后再执行 `flutter test`。

在专用模拟器上执行八组流程测试，覆盖考试续答与错题复练、私密导入与真题词汇、外刊收藏与原句复练、墨墨预览与核对、批量选词、账号与历史分页、AI 生成与取消、导入与练习复盘。设备 ID 替换为 `flutter devices` 中的值。测试使用内存账号和模拟接口，不会写入公网。两端共享测试构建目录，逐台运行。测试结束后用上面的构建命令重新生成正常应用。

```sh
flutter test integration_test/practice_test.dart -d <设备ID>
```

iOS 模拟器产物位于 `build/ios/iphonesimulator/Runner.app`。Android 调试包生成在 `build/app/outputs/flutter-apk/app-debug.apk`。Android 应用 ID 为 `com.storyvocab.storyvocab_flutter`，与原独立工程相同，两者安装在同一设备时共用应用身份。

### 安装调试包

将交付的 `app-debug.apk` 与 `app-debug.apk.sha256` 放在同一目录，在该目录校验文件，再将 APK 安装到指定测试设备。调试包和校验文件由本机构建，未纳入 Git。重新构建后应重新计算摘要。

```sh
shasum -a 256 -c app-debug.apk.sha256
adb devices
adb -s <设备ID> install app-debug.apk
```

安装提示签名不一致时，先确认设备是否装过另一套签名的同名应用。换用全新模拟器可保留旧设备的草稿。考试训练调试包在 `build/v20/`，阅读与词汇调试包在 `build/v15/`，早期版本的校验信息见 [P6 验收记录](docs/p6-acceptance.md)。

**App 内的操作会写入线上数据。** 联调时使用专用测试账号，可手动添加 `art` 和 `recall`，填写标题，粘贴 `I recall the art we saw.` 并导入。精读后开始练习，原文的第一空应标为 2，第二空标为 1。先答对两个词，再重练并只答对一个，核对成绩依次为 2/2 和 1/2。用同一账号登录公网 Web 可核对记录。

详见[开发计划](../docs/flutter-client-development-plan.md)和[界面设计规范](docs/design-guidelines.md)。
