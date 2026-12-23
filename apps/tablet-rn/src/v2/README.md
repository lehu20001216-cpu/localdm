# 第二版平板界面

这里是已经定好的外观：布局、字号、颜色、动效、手势和各种状态都在。接线的人只负责把真数据和真功能接进来。

## 接线规矩

1. 不改 `src/v2` 里的外观。新建 `src/screens/` 下的容器组件，从 `useAppState()` 取数，拼成下面的 props。
2. 外观不对、缺状态、props 不够用，停下来说明，由设计这边改。不要自己补样式。
3. 标「要新开发」的没有现成数据，先传 `null`。不要拿别的图顶替。
4. 原有的 `testID` 和读屏文字已保留，换掉旧屏时让旧测试继续通过。对不上的列在最后一节。
5. 颜色和动效时长只在 `theme.tsx`。目前只有 `__tests__/v2GridAndPalette.test.ts` 查 `APP_COLORS` / `COLORS` 引用，颜色字面量和时长没有自动检查。
6. 整个应用外面包一层 `V2Provider`：`dark` 取 `app.night`，`glass` 取设置里的玻璃档位，系统开了「降低透明度」传 `solid`，`reduced` 取 `useAppReducedMotion()`。

## 选角：`PickView`（已搬到 `src/v3/Pick.tsx`）

| props | 接哪里 |
|---|---|
| `title` | `app.catalog.storyTitle` |
| `roles[].id / name / intro` | `roleId` / `displayName` / `publicDescription ?? ''` |
| `roles[].face` | `seatImageSource(app.api, role.seatImage)`；整本有一个人没头像就全部传 `null`，统一显示名字首字 |
| `roles[].page` | `resolveImageSource(roleIntroImageSource(app, roleId, publicImageUrl))` |
| `roles[].art` | **要新开发**：裁好的人物大图，协议里还没有。先传 `null`，画面只有大字和底光 |
| `roles[].state` | 有 `seatTakeoverToken` 且在线、没有退回提示为 `takeover`；`!app.ownsOrFree(id)` 为 `taken`；其余 `free` |
| `roles[].owner` | `devices` 里对应平板的 `label`，没有就「已被认领」 |
| `selectedId` | 入座后 `app.myRoleId`，否则本地选中的，再否则 `app.releasedRoleId`、第一个空位 |
| `onSelect` | 换选中，同时清掉错误和 `releasedSeatNotice`，放 `tap` 音效 |
| `phase` | 请求在途或 `app.claiming` 为 `claiming`；`waitingSeats` 为 `joined`，全员已认领为 `full`；`inGame` 为 `preparing`；其余 `pick` |
| `joined` / `admins` | `claimedRoles` 里的人数 / `adminCaption(app.catalog.devices)` |
| `holdMs` | `dur('sF.holdClaim')` |
| `onHoldStart / onHoldCancel` | `app.startSeatHold(id)` 加 `down` 音效 / `app.stopSeatHold()` |
| `onClaim` | 旧屏 `submit(role)`，含在途锁、换电脑时丢弃结果、成功震动和 `done` 音效、最后 `stopSeatHold()` |
| `onTakeover` | `submit(role, token)`。确认框已经问过，提交前再核对一次 token 没变 |
| `onContinue` | `app.continueFromSeats()` |
| `error / onDismissError` | 旧屏的 `error` |
| `released / onPickAgain` | `app.releasedSeatNotice` / `app.setReleasedNotice(null)` |
| `offline / onRetry` | `!app.online && app.api` 时的 `app.linkFailureText` / `app.refreshNow()` |
| `onChangePc` | `app.disconnect()` |
| `onSeat / onSettings` | 打开 `RoleSeatModal` / `ReadingSettingsModal`（`src/v2-pages/`） |

按住计时、切到后台取消、没按满退回，都在 `HoldDial` 里。断线时要取消按住：`onHoldCancel` 之外，容器在 `onClaim` 里照旧检查 `app.online`。

## 线索：`CluesView`

| props | 接哪里 |
|---|---|
| `clues` | `orderCards(catalog.cards)` 里 `isAvailable` 的。`orderCards` 在 `CardStage.tsx`，换屏时搬到 `utils/` |
| `clue.order / ratio / backRatio` | `sourceOrder` / `cardFaceAspectRatio(card, false)` / `cardFaceAspectRatio(card, true)` |
| `clue.showBack / seen` | `app.cardView(id)` |
| `clue.opened` | `app.hasInspectedCard(id)`。和 `seen` 是两回事：`opened` 管筛选和进度，`seen` 只由「标为已看过」改 |
| `clue.fresh` | 旧屏的 `newlyArrivedIds` 且 `!seen` |
| `groups` | 按全部卡分组，`paused` 是整组都不 `isAvailable` |
| `groupName / matches` | `groupLabel` / `matchesClue(card, query, opened)` |
| `image(id, side, size)` | `thumb` 用 `cardThumbImageSource`，`full` 用 `cardImageSource`，再过 `resolveImageSource`。取不到传 `null`。要 `useCallback` |
| `layout / onLayout` | 偏好 `localdm.cardLayout`，旧值 `wall` 对应 `fan` |
| `onFlip` | `app.recordCardView(id, { showBack: !showBack })` 加震动 |
| `onToggleSeen` | `app.toggleCardSeen(id)` |
| `onShown` | `app.inspectCard(id, 'cards')`。图面真的露出来才会调 |
| `onViewer(open)` | `app.setCardViewerOpen(open)`；打开时记下 `immersive` 再 `toggleImmersive(true)`，关闭时还原；卸载时也传 `false`。要 `useCallback` |
| `scope` | `comparisonScope(app)`（在 `CardStage.tsx`，一并搬走） |
| `openId / onOpened` | `app.pendingFocusCardId` / `app.clearPendingFocusCard()` |
| `toast` | 「主持人发来 N 张线索」，2.8 秒后清空，同时放 `land` 音效和震动 |

`frame` 是顶栏和底部导航，字段说明写在 `Frame.tsx` 的 `FrameProps`，数据来自 `Shell`。以后每一页共用。

单面卡没翻开时只画卡背，不会去要正面图，接线时不要绕过 `faceSide`。

从空手牌到第一批线索，旧屏会停满 2.5 秒再发牌。这个等待留在容器里：等待期间 `clues` 传空数组。

## 和旧屏不一样的地方

| 旧屏 | 新界面 |
|---|---|
| 「选择线索分类」菜单 | 没有了。扇形下方的组名横条，加「全部铺开」按组排 |
| 菜单里的「ALL」 | 「全部铺开」 |
| 卡片右下角的编号 | 放大后写在顶上，缩略图只在读屏文字里有 |
| 每组已翻开的比例 | 选中组名的下划线亮到多少；完整数字在读屏文字里 |
| 搜索先点按钮再出输入框 | 输入框一直在 |
| 放大后左右换张到整本相册 | 从扇形点开只在本组里换，从铺开点开在全部里换 |
| 人物介绍图取不出来时写「封面暂时无法显示」 | 只剩文字介绍 |
| 人齐时头像闪一下 | 字变成「人齐了」并换成金色 |
| `cards-groups`、`cards-filter-组名`、`cards-search-btn`、`grid-number-*`、`grid-seen-mark-*`、`focus-seen-mark-*`、`filter-count-roll`、`scene-card-*`、`seat-retry` | 对应的控件没有了，旧测试要跟着改。`scene-card-*` 统一成 `grid-card-*` |

## 和设计稿不一样的地方

- 竖版「按住」：稿子里金色圆被另一条样式推到了圆环外面，这里放回圆环中间。
- 「没选上」时右上角没有「我的座位」：这时还没入座，稿子多画了一个。
- 选中组名的下划线：稿子整条亮，这里只亮到已翻开的比例，保留旧屏的进度。
- 「十五」的笔画比稿子细一档。

## 看样例

样例里是真实剧本，只放在主目录的 `.local`，不进仓库。

- iPad：在 `apps/tablet-rn` 下跑 `node scripts/v2-demo.mjs <样例目录>`，用 Expo Go 打开终端里的地址。「设置」键切日夜。
- 电脑：后面加 `--web`，开 `http://localhost:8091/?page=clues`。
- 和设计稿并排截图：`node scripts/v2-shots.mjs <第二版-平板全部.html> <输出目录>`。
