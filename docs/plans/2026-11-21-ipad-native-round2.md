# 方案 · 2026-11-21 · iPad 原生画布第二轮（用户已定，全部按推荐）

接 81020ed。真机实测后用户报的问题，原因已从代码查明（标「推测」的未在真机确认）。

## A. 全屏大图写完，双栏页笔迹不同步（Q1–Q3）
- 原因：原生画布只在创建时（`PencilCanvasPlugin.swift` init 里 `loadSavedDrawing()`）和 pageKey 变化时读存储。全屏大图是 `opaque: false` 盖在阅读页上（`reader.dart` `_openViewer`），下面双栏页的画布一直活着、拿着旧笔迹；转屏重建才重读。
- 风险：关全屏后在双栏页再写一笔，会把「旧笔迹+新笔」整页存回，**覆盖掉全屏里写的**。线索卡详情 ↔ 放大同一 pageKey，同样问题。
- 定：每写一笔，`PencilCanvasManager` 把存储坐标的笔迹广播给所有同 (session, role, pageKey) 的活画布，各自按自己的 `drawingScale` 换算后替换。撤销只管本画布写的笔画（同步时清别的画布的撤销栈）。已丢的不追查。

## B. 线索卡竖屏点开仍要慢慢加载（Q4）
- 原因：81020ed 的「先垫 Flutter 缓存图」没生效——卡墙缩略图是 `ResizeImage(width: 480)`，放大用 `pageImage`（decodeWidth），缓存键不同，垫底图也要现下载。测试只断言了有 Image，没断言命中缓存。
- 定：进「线索」页后台预加载全部卡正反面（`precacheImage(pageImage(...))`），并把字节送进原生 `PencilImageCache`。验收：录屏点开到卡面出现无可见空白（具体毫秒等真机录屏后定）。

## C. 放大后双指不能缩放（Q5–Q6）
- 原因：`CardViewer` 外层 `GestureDetector(onVerticalDrag…)`（`cards.dart` 约 541 行）在手势竞争里抢走手指，原生 UIScrollView 收不到。角色本 `PageViewer` 外层同样结构（推测同病）。
- 定：iPad 上去掉 Flutter 外层下滑手势，改原生识别：未放大时单指下拖关闭（原生回调 Flutter 关页面）；放大后单指平移、双指缩放。线索卡放大和角色本全屏一起改。

## D. 线索卡翻面结束「从左移到右」卡顿（Q7–Q8）
- 推测原因：翻面结束销毁/重建原生画布；新画布用 `contentInset` 居中但没同步 `contentOffset`，头一两帧贴左。验证：240fps 慢动作录翻面。
- 定：翻面复用同一原生画布（updateConfig 换 pageKey/图片），不重建；原生居中改为直接摆 `contentContainer` 位置；原生画布摆好图后发 `onReady`，之前一直显示 Flutter 图、之后再露出原生。角色本翻页、打开全屏大图也走「摆好再显示」。

## 测试
- 在 `apps/tablet/test/ipad_native_parity_test.dart` 补用例（假画布能模拟的：同步广播触发、预加载调用、外层无下滑手势、onReady 前占位可见）；纯计算进 `ios/RunnerTests`。先在 81020ed 上确认失败。
- 其余真机验：按 HANDOFF 清单。
