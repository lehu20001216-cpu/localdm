# 派活：安卓版对齐 iPad（feat/tablet-rn-android）

派给远端 GPT，2026-11-29 14:39，基于 main `5e1d23d`。审查结果与归因见 `docs/agent-brief-template.md` 的来由。

```text
任务：让安卓平板 App 在功能和界面上尽量与现在的 iPad 版一模一样。一次性做完，中途不用等我确认，最后由我在本机统一构建、测试和审查。
仓库 kyrieove/localdm，main 分支（HEAD 5e1d23d 或更新）。你的环境不能编译和运行，构建、安装和测试由我在 Windows 本机做。

## 方向（我已决定）
用 iPad 版同一套代码 apps/tablet-rn（Expo SDK 58 / React Native）直接出 Android APK。
旧的 Flutter 版 apps/tablet 不改，只参考它在安卓上的网络和权限配置（docs/decisions/0012 第 22 行）。

## 已定规则（不可改）
- 角色本日常阅读逐页长按拆封；PDF 导出全部页。
- 所有平板都能看全部线索卡、组织者手册、真相。
- 平板与电脑之间的协议不变，第一批整改的任务身份校验（taskIdentity.ts、resyncRequired、STALE_SESSION）在安卓上同样生效。
- iPad 的行为和现有测试不能变。安卓专属的逻辑放进 Platform 分支或 .android.tsx 文件。
- 手写笔草稿在安卓上这一版可以做得简单：能用笔写、不崩溃即可，不追求 PencilKit 的效果。

## 界面对照基准
apps/tablet-rn/docs/shots/ 下有 34 张截图：17 个界面 × 日间/夜间，1180×820（等于 iPad Air 4 横屏），由当前 main 拍摄。
生成方式见 apps/tablet-rn/scripts/shots.mjs：用 App.tsx 里 applyWebQueryShowcase 的网页演示入口按网址参数进入各界面。
安卓版逐个界面向这套图看齐。
注意：
- 这些是浏览器渲染图，不是真机截图；液态玻璃、原生看图器、笔盒的真机质感不在图里，以源码中的 iOS 实现为准。
- 线索网格模式、拆封特效、壁纸没有对应截图，以源码为准。

## 要做的事（全部做完再交）
1. 盘点：读完 apps/tablet-rn，列出每一项 iOS 专属能力。
   - 必须覆盖：src 里所有 Platform.OS 分支；3 个只有 ios/ 实现的原生模块（localdm-pencil-kit、localdm-image-viewer、localdm-role-pdf-export）；expo-glass-effect 液态玻璃；expo-symbols 图标；BlurView；haptics。
   - 每个 expo 模块在安卓上是否支持，引用 Expo SDK 58 官方文档原文，不凭记忆。
   - 拿不准的，按你推荐的做法直接实现，在盘点表里标「待确认」并写明理由，不停下来问。
2. 构建配置：app.json 加 android 配置（包名、横屏、权限），用 expo-build-properties 放行局域网明文 HTTP；能用 npx expo prebuild --platform android 和 Gradle assembleRelease 出包。
3. 玻璃：安卓用 expo-blur 的 experimentalBlurMethod，或半透明渐变兜底，集中在 GlassSurface。
4. 图标：在 AppIcon 里建一张 SF Symbol 到安卓图标的对照表，所有图标都要有对应，不能出现空白。
5. 手写笔草稿：安卓用 react-native-skia 做一个简单画布。
6. 看图器：安卓用现有的 RN 手势看图器回落，保留 F-015 的身份校验。
7. PDF 导出：安卓走 expo-print 加系统分享，保留 F-006 的身份校验与全页导出。
8. 安卓特有：硬件返回键的行为（各界面分别是返回、关闭面板还是不响应）；沉浸式全屏与常亮；键盘弹出时输入框不被挡；中文字体换成安卓系统字体后的折行与截断。
9. 测试：让 jest 在 iOS 和安卓两个平台都跑（jest-expo 的 android 预设，或模拟 Platform.OS），现有测试两个平台都要过；为每个安卓专属分支补测试。

## 因为你没法编译，写代码时必须做到
- 每用一个已有的类型、函数、组件、expo 接口，先在仓库或 node_modules 的类型定义里查到它，核对名字和参数，不凭记忆写。
- 新增依赖要写进 package.json，版本与 Expo SDK 58 匹配（以 expo 的 bundledNativeModules 为准）。
- 改了共享组件或函数签名，grep 全部调用方和测试一并改完。

## 验证（由我执行，你在交付说明里列成清单）
- 构建：我在本机用项目 .tools 下的 JDK 和 Android SDK 出 APK，用 scripts/android-install.ps1 -ApkPath 装到安卓平板。
- 回归：tsc 无报错；jest 在 iOS 和安卓两个平台全过；iPad 用 Expo Go 载入后行为不变。
- 外观：我把安卓平板的截图和 docs/shots 逐个界面对照，我判定一致才算过。
- 流畅度：用 adb shell dumpsys gfxinfo 测拆封特效和线索横滑的掉帧。先在安卓上测出基线，再列验收标准给我确认，不要预先写数字。
- 联机：安卓和 iPad 同时连同一台电脑玩一局，换局、发言、拆封、录音都正常。

## 交付方式
- 新分支 feat/tablet-rn-android，每项一个提交，提交信息用中文，结尾写「未编译」。不合并，不推 main。
- 不写任何剧本正文、卡面或真相内容。
- 全部写完后一次性告诉我：
  1. 分支名和 HEAD SHA；
  2. 盘点表（iOS 现在怎么做（文件:行）→ 安卓怎么做 → 差异类别：完全一致 / 尽量一致 / 只能近似 → 是否「待确认」）；
  3. 每个提交的 SHA 与改动文件；
  4. 你最没把握会编译失败或行为出错的 3 处；
  5. 验证清单。
```
