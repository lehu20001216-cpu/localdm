# iPad 修补移植清单 · 2026-12-13

> 历史快照：内容停在 2026-12-13，不再更新，文中的路径、文件名和状态可能已过时。

目标是现有 D:\2\dev\dm。以下相对路径从 apps/tablet-rn 算起。隔离目录仅作已验证差异来源，不用其 HEAD 作为补丁基线；两个目录都保留了各自未提交内容。绝不复制整树、暂存、清理、提交或打 IPA。

## 第 1 批：方向与接管
- 已逐一比较两边真实文件，核对 SHA-256、逐块 git apply --check 再应用，完成后核对暂存项未变。方向小包 11 文件 12 块：app.json 两键、README.md 的 open_every_modal、src/utils/{modalOrientations,readerLayout}.ts、__tests__/modalOrientations.test.ts、src/components/RoleSheet.tsx、src/screens/{BookTransition,ConnectScreen,DownloadScreen,LobbyScreen,WaitingScreen}.tsx。方向常量和测试在目标原本就是未跟踪文件，不是空文件。
- 再经确认，ReaderScreen:112、Shell:154 仅 winW < winH；TalkScreen:194–195、WhisperScreen:150/259 仅补 height 并比较宽高。已应用四文件共六行。CardStage:114 为线索负责人所有，必须用窗口宽高，不能回填隔离树其他片段。
- 接管另有负责人；核对后端 TabletEventStream、TabletSpikeState、TabletWebHost、SeatTakeoverTests 已一致。不重放 models、RolePickScreen、seatArrival、uiUxA11yAndSafeArea 及 appState 的接管/释放逻辑。
- appState.ts 尚需分开处理阅读进度：仅 TabletTaskIdentity、ReadingProgressSync + readProgress、原 _readingProgressIdentity 字段/重置、poll 里 previousProgress 捕获及 flush、读本时 restoreProgress、save/restore/flushReadingProgress。配 pollAndResilience.test.ts。不要触碰设备、翻卡上报和补报。等并行人确认后，从当前文件逐段合并。

## 第 4 批：手写、撤销、批注 PDF
- 可移植的新文件（确认仍不存在）：src/utils/readerDrag.ts、modules/localdm-pencil-kit/ios/PageInk.swift、__tests__/{readerDrag.test.ts,fallbackInkTransactions.test.tsx,rolePdfInk.test.ts}。手势表见本目录 IPAD-GESTURES-20261213.md。
- 以一组移植：src/components/{NativePencilCanvas,PensBar,StylusInkOverlay}.tsx、src/data/readerNotes.ts、src/screens/BookView.tsx、__tests__/roleReaderAllModesInk.test.tsx。ReaderScreen.tsx 只取阅读、未拆页与手势/笔迹差异（跳过已改方向），不接管任何卡片、回合或新入口。
- 批注导出：src/data/{androidRolePdf,nativeBridge,nativeBridge.web,rolePdfExport,rolePdfTask}.ts 及 __tests__/{androidRolePdf.test.ts,rolePdfTask.test.ts,viewerAndShellSettings.test.tsx}。Shell.tsx 仅 pdfWithInk、pdfOpened、身份、显式分享按钮及进度块；跳过方向和主导航。保留原稿默认行为。
- LocalDmPencilKitModule.swift 同时涉及历史/笔迹、drawingForPdf + renderRolePdfPage 和夜读先显原图。PageInk.swift 与原生模块一起审；夜读两块（原 799/805）单独标注第 5 批，不能只移一半读写链。真机编译、第二指取消与撤销时间序列未验。

## 第 5 批：聊天与流畅度
- src/components/ChatFollow.tsx 为新增。TalkScreen.tsx 只合并 useChatFollow、列表/回到最新、问主持人入口与相关布局；WhisperScreen.tsx 只合并跟随与回到最新。按当前文件保留长按头像、附件、消息渲染、三入口真实记录和线索跳转。配 talkMentionBar.test.tsx 与 whisperUi.test.tsx。
- src/components/unseal/NumeralFill.tsx 仅删除整页闪光两行。它与夜读暂显原图是代码可见来源，不代表真机录屏已归因。卡片反光、缩小动画、CardScene/Stage 与记录补报完全留给线索负责人。
- 未验证发布版帧率、设备系统菜单、旋转、PencilKit、系统分享和触感。不得由模拟测试推断通过。未确认回合映射前不猜页码。

## 冲突与验证
1. 先协调写入范围，重读目标非暂存、暂存与未跟踪现状以及双方文件哈希。已一致即跳过；目标新增/发生变化须重新比对，不能用反向差异删掉其新逻辑。
2. 只在审过的旧文本与上下文唯一匹配时生成最小补丁。新文件限定目标不存在。任何冲突都停该块，再按当前上下文移植；不得强制覆盖或改写暂存区。
3. 应用前后复核逐路径差异、内容哈希和 git ls-files --stage；git diff --check 不包含未跟踪文件，另查。每批仅跑对应 Jest 文件的 ios 与 android；修改共享状态时补跑关联协议回归，最后复核类型。
