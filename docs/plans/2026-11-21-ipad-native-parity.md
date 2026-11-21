# iPad 原生画布行为对照（2026-11-21）

对照基准：`efac076~1`（改 PencilKit 之前的 Flutter 写法）vs `cadc6f2`（iPad 原生分支）。
测试在 `apps/tablet/test/ipad_native_parity_test.dart`，用例名以 `#编号` 开头，`[Flutter]` / `[iPad 原生]` 各跑一遍（`debugForceIOSPencilKit`，非 iOS 宿主上用只认手指的假画布）。笔迹缩放比例在 `ios/RunnerTests/RunnerTests.swift`，云端打包时跑。标「真机」的只能在 iPad 上验。

| # | 行为 | 旧位置（efac076~1） | iPad 原生分支（cadc6f2） | 状态 | 测试名 |
|---|---|---|---|---|---|
| 1 | 横屏双页：手指单击某页 → 全屏看这一页 | reader.dart:229 `GestureDetector(onTap: _openViewer)` | reader.dart:256-285 去掉单击，改成右上角按钮 | 丢失 → 修复 1 | |
| 2 | 横屏：右页右上角按钮落在右侧翻页区，点它先翻页、再被 `_edgeJustTurned` 挡掉全屏 | — | reader.dart:274-282 + 368-385 | 新 bug → 修复 3 删按钮 | |
| 3 | 竖屏单页：单击切换收起/显示控件 | reader.dart:283 `_ZoomablePage(onTap: toggleImmersive)` | reader.dart:350-355 原生页不包 `_ZoomablePage`，单击无反应 | 丢失 → 修复 2 | |
| 4 | 竖屏单页：双击放大/还原 | reader.dart:399-400 `onDoubleTap` | 原生 UIScrollView 只有双指缩放，没有双击 | 丢失 → Q15 原生双击放大（只认手指） | 真机 |
| 5 | 页边 18% 轻点翻页 | reader.dart:302 `Listener`（不分手指/笔） | reader.dart:376 同，笔点标点也会翻页 | 隐患 → 修复 4 只认手指 | |
| 6 | 预加载相邻页图片 | reader.dart:187 `precacheImage` | reader.dart:207 还在，但原生画布不用 Flutter 缓存，自己重新下载 | 名存实亡 → 修复 9 | |
| 7 | 断网时只显示缓存窗口内的页，其余给占位 | reader.dart:228 `available: app.pageCached(p)` | 原生页没有这个参数；取图超时 10 秒后空白 | 丢失 → 修复 9 顺带 | |
| 8 | 全屏大图：手指单击无动作、双击放大 | reader.dart:466 `_ZoomablePage(onTap: (){})` | reader.dart:555-569 原生页 | 双击放大丢失 → Q15 同 #4 | |
| 9 | 全屏大图：下滑关闭 | reader.dart:436 外层 `onVerticalDrag` | 外层还在；原生视图只抢笔，手指下滑应仍可关闭 | 推测正常，真机验 | |
| 10 | 线索卡大图：单击 → 放大查看 | cards.dart:369 `onTap: onOpenViewer` | cards.dart:367-405 改成「放大查看」按钮 | 丢失 → 修复 3 改回单击 | |
| 11 | 线索卡大图：长按翻到背面（带翻转动画） | cards.dart:370 `onLongPress: _toggle` | 只剩「翻到背面」按钮，没有长按、没有动画 | 丢失 → Q16 原生长按 + 动画期间换 Flutter 图片翻转 | `#10 #11 线索卡` |
| 12 | 线索卡卡面预加载背面 | cards.dart:301 `precacheImage(back)` | cards.dart:306 还在，原生不用 | 名存实亡 → 修复 9 | |
| 13 | 角色本未翻开页盖着、长按翻开下一页 | 服务器 OpenPage 只认下一页 + 原图 403 | eb5f2e2 服务器全开，盖页永不出现 | 丢失 → 修复 5 | |
| 14 | 笔工具栏开关 | — | `PencilKitToolbar` 首个按钮（顶栏第二行）；一翻页顶栏自动收起（reader.dart onPageChanged → `toggleImmersive(true)`），按钮就点不到；原生隐藏只作用于一个画布（`PencilCanvasPlugin.swift:239-245`），双页/相邻页的其他画布仍挂着工具栏 | 新 bug → 修复 7 | |
| 15 | 页面尺寸变了，笔迹跟着缩放 | Flutter 墨迹按比例存 | `PencilCanvasPlugin.swift:561-567` 只改画布框，笔迹坐标不变；拉草稿面板、转屏、分屏、**同一页在阅读页和全屏大图之间**都会错位 | 新 bug → 修复 8 | |
| 16 | 夜间滤镜 | `_Page(night:)` | 原生已接 `nightMode`（swift:510、676） | 正常 | |
| 17 | 草稿本 | — | 新功能，只在原生分支 | — | |

## B. 落在左右翻页区里的按钮

翻页区在 `Stack` 里位于 `PageView` 之上、`_ReaderChrome` 和沉浸菜单按钮之下，`HitTestBehavior.translucent`。
- 在它**下面**的按钮会被它一起收到点击：右页右上角「全屏看这一页」（#2）。CoverPage 的长按拆封在边缘区快点也会翻页（长按不受影响）。
- 在它**上面**的按钮（顶栏、底栏、沉浸模式左上角菜单 reader.dart:388）先命中，Stack 不再往下传，**不会**误翻页。之前推测的「菜单按钮误翻页」不成立，用测试锁住。

## E. 断网

原生取图 `URLRequest(timeoutInterval: 10)`，加上服务器 `no-store`，断网时任何没在原生内存里的页都是空白；Flutter 分支对缓存窗口内的页仍能显示。

## F. 缓存头

`TabletWebHost.cs:82-84`：所有 `/tablet/*` 响应都加 `Cache-Control: no-store`，图片也在内。原生 `URLSession` 的 `.returnCacheDataElseLoad` 因此永远不命中，每次打开卡片/翻页都重新下载。（实测 curl 被本机钩子拦截，结论来自代码。）

## 其他

- 云端 `tablet-ipa.yml` 只跑 `flutter test`，没跑 `xcodebuild test`；RunnerTests 要进云端需改工作流。
- 线索卡 iPad 分支有一行说明文字「Apple Pencil 可直接在卡面书写…」，违反「不加多余说明」的界面规则。
