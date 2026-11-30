# 角色本阅读与桌面摊开书本（BookView）

玩家在「角色本」页签中阅读已拆封页面，支持三页并排壁纸舞台、长按逐页拆封、全屏原稿查看，以及双指捏合展开为左右对开的桌面摊开书本视图。

## Sub-features

- `reader-role-wall`：显示当前页与总页数（如合成探针 `1 / 3`）、未拆封遮罩页。
- `book-spread-open`：进入 `BookView`，隐去顶栏与底栏胶囊，显示左右余页栈、中缝渐变、底部圆点条与「× 合上」。
- `book-spread-flip`：在书本视图中点击右页（或左页）触发 3D 双面翻页。
- `book-spread-close`：点击「× 合上」退出回三页舞台。

## How to get to it (user POV)

- 认领角色进入主界面后默认停在底部胶囊的「角色本」页签。
- 真机上双指捏合三页舞台（`scale < 0.85`）进入桌面摊开书本；在 `BookView` 中点击左右页翻页、拖拽底部圆点条快跳、点右上角「× 合上」退回。

## Driving it with verify-tablet

Preconditions:

- 已执行 `launch`。

- **真实服务端角色本进入.** 运行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-e2e --feature all`。认领 `合成角色 1` 后断言 `1 / 3` 可见，生成 `.local/verify/evidence/e2e/04-reader-role.png` 与 `.txt`。
- **桌面摊开书本翻页与合上.** 运行 `node .claude/skills/verify-tablet/scripts/verify-tablet.mjs drive-showcase --case book`：
  1. 打开 `?stage=inGame&section=book&opened=5&page=3&theme=dark`，保存 `book-wall.png`；
  2. 在展示态执行 `window.__tabletBookDebug.enter()`，等待展开动画完成，保存 `book-spread-open.png`；
  3. 点击右页区域 `(760, 360)` 翻页，保存 `book-spread-flipped.png`；
  4. 点击 `getByText('× 合上').first()` 退回三页舞台，保存 `book-closed.png`。

## Gotchas

- `ReaderScreen` 中进入 `BookView` 仅响应 `Gesture.Pinch` 手势，界面上没有鼠标可点的「展开书本」按钮；无触摸双指的桌面浏览器只能通过展示参数或 `__tabletBookDebug` 驱动 `BookView`。
- 合成探针模式初始 `openedPages = 0`（第 1 页待长按拆封），且长按拆封与 Apple Pencil `PKCanvasView`、`T3NativeImageViewer` 全屏看图等原生交互以 iPad 真机实测为准。
