# 拆封特效候选清单（调研，未改代码）

调研日期 2026-11-29。方式：`gh api` 读仓库文件与许可，WebFetch 读 LottieFiles 页面。所有链接均实际打开或经 API 确认存在。

## 1. 结论

最值得走的路：**直接用 `gl-transitions` 官方的 Skia 包 `@gl-transitions/react-native-skia`**。理由：

- 仓库 `gl-transitions/gl-transitions` 自带 `packages/react-native-skia`（`<Transition name=... from to progress />`）和每个转场的 SkSL 版本，README 称 CI 用 Skia 编译并与 GLSL 原版比对。
- 依赖只有 `@shopify/react-native-skia` 2.x、`react-native-reanimated`、`gl-transitions`，都在 Expo Go 里，不需要自定义原生构建。
- 442 个转场里，按头部 `Tags` 就有现成的：烧（BurnThrough、FlameWipe、LichtenbergBurn）、冰（FrostWipe、IceFerns）、雷（LightningRift、LightningFlash）、墨（InkBleed、FoldedInk）、碎（Shatter、Vortex）、星火（Sparkler、GlintDissolve、GlitterDissolve）、烟（SmokeDissolve、Vaporize）。
- 许可：仓库 MIT；每个转场头部写明 License，442 个里 440 个是 MIT，只有 `InvertedPageCurl`（BSD 3）和 `StereoViewer`（BSD 2）不是，不用这两个就行。
- 封页作 `from`，页图作 `to`，`progress` 用 Reanimated 在约 1 秒内从 0 推到 1，就是拆封。「每次随机抽一种」只是换 `name`，进度环颜色预告对应换 `params` 里的颜色。

粒子类（B）当点缀：`react-native-fiesta` 的 `Firework`、`react-native-fast-confetti` 的金粉，叠在转场上方，最小化。Lottie（C）是兜底，我没能确认它的时长和透明背景（见第 4 节），不建议作主线。

建议的组合：一个 `Transition` 组件 + 4 到 6 个挑出来的转场名（火、冰、雷、墨、碎、金粉）+ 一组金色粒子。

## 2. 候选表

演示链接说明：gl-transitions 每个转场都有在线编辑器页 `https://gl-transitions.com/editor/<名字>`（页面返回 200，但是单页应用，我没能渲染看到画面，只确认了页面存在）。源码链接统一为 `https://github.com/gl-transitions/gl-transitions/blob/master/transitions/<名字>.glsl`（BurnThrough 这个文件我确认返回 200，其余同目录，文件名由 API 目录列表确认存在）。

许可原文：gl-transitions 仓库 LICENSE（MIT）https://github.com/gl-transitions/gl-transitions/blob/master/LICENSE ；逐转场的许可在各 .glsl 头部 `// License: MIT`，README 的 License 一节说明「每个转场在头部标明许可，除两个 BSD 外均为 MIT」。

| 编号 | 名称 | 类 | 演示 | 源码 | 许可 | Expo Go | 工作量 | 看起来什么样（来自头部 Description） | 适合 |
|---|---|---|---|---|---|---|---|---|---|
| A0 | `@gl-transitions/react-native-skia`（载体，不是特效） | A | https://gl-transitions.com | https://github.com/gl-transitions/gl-transitions/blob/master/packages/react-native-skia/src/Transition.tsx ，README https://github.com/gl-transitions/gl-transitions/blob/master/packages/react-native-skia/README.md | MIT（package.json 声明；npm 版本 2.0.0） | 能（Skia+Reanimated） | 小 | 把任一转场画在 `<Canvas>` 里，两张图 + progress | 全部 |
| A1 | BurnThrough | A | https://gl-transitions.com/editor/BurnThrough | .../transitions/BurnThrough.glsl | MIT（作者 liubailin2020） | 能 | 小 | 旧图在噪声斑块里烧穿，边缘发光（有 `burnColor` 参数，默认橙） | 火 |
| A2 | FlameWipe | A | https://gl-transitions.com/editor/FlameWipe | .../transitions/FlameWipe.glsl | MIT（gre） | 能 | 小 | 一堵火墙扫过画面，烧焦旧图，新图留余温发光 | 火 |
| A3 | LichtenbergBurn | A | https://gl-transitions.com/editor/LichtenbergBurn | .../transitions/LichtenbergBurn.glsl | MIT（gre） | 能 | 小 | 从一点出发沿蕨状分叉通道灼烧，余烬前沿发光，有 `origin` 参数 | 火、雷（蜡封从印章处裂开） |
| A4 | FrostWipe | A | https://gl-transitions.com/editor/FrostWipe | .../transitions/FrostWipe.glsl | MIT（gre） | 能 | 小 | 冰晶从边缘羽状生长，旧图变白变糊后露出新图 | 冰 |
| A5 | IceFerns | A | https://gl-transitions.com/editor/IceFerns | .../transitions/IceFerns.glsl | MIT（gre） | 能 | 小 | 冰蕨一枝枝长出并逐针生长直到连成一片 | 冰 |
| A6 | LightningRift | A | https://gl-transitions.com/editor/LightningRift | .../transitions/LightningRift.glsl | MIT（gre） | 能 | 小 | 几道分叉闪电劈开旧图，裂缝里露出新图 | 雷 |
| A7 | InkBleed | A | https://gl-transitions.com/editor/InkBleed | .../transitions/InkBleed.glsl | MIT（gre） | 能 | 小 | 新图像墨滴入水从几点晕开 | 墨 |
| A8 | Shatter | A | https://gl-transitions.com/editor/Shatter | .../transitions/Shatter.glsl | MIT（作者 lbl） | 能 | 小到中（3D 碎片，A14 上性能待测） | 旧图像玻璃从撞击点开裂，碎片飞散 | 碎裂、蜡封崩开 |
| A9 | Vortex | A | https://gl-transitions.com/editor/Vortex | .../transitions/Vortex.glsl | MIT（gre） | 能 | 小 | 旧图碎成数百小方块，被旋风沿螺旋卷走 | 流星、魔法 |
| A10 | Sparkler | A | https://gl-transitions.com/editor/Sparkler | .../transitions/Sparkler.glsl | MIT（gre） | 能 | 小 | 烟花棒在旧图上划出一笔连笔线，亮尾迹里显出新图 | 流星、金粉 |
| A11 | GlitterDissolve / GlintDissolve | A | https://gl-transitions.com/editor/GlitterDissolve | .../transitions/GlitterDissolve.glsl 与 GlintDissolve.glsl | MIT（gre） | 能 | 小 | 图变成闪亮亮片并 3D 翻转（Glitter）；亮点绽成四角星芒（Glint） | 金粉、黄铜感 |
| A12 | SmokeDissolve / Vaporize | A | https://gl-transitions.com/editor/Vaporize | .../transitions/Vaporize.glsl 与 SmokeDissolve.glsl | MIT（gre） | 能 | 小 | 旧图化为蒸汽/烟雾上升后露出新图 | 烟、蜡封蒸发 |
| A13 | GlowDissolve | A | https://gl-transitions.com/editor/GlowDissolve | .../transitions/GlowDissolve.glsl | MIT（hjm1fb） | 能 | 小 | 新图扩散，边缘带炽热发光（头部 Tags 含 dissolve、burn、glow），最接近标准「噪声阈值+边缘发光」 | 火、通用 |
| B1 | react-native-fiesta `Firework` | B | README 动图 https://user-images.githubusercontent.com/20783123/208243166-44ba12b5-1e19-407d-9a46-c4b04949c28d.gif | https://github.com/mateoguzmana/react-native-fiesta/blob/main/src/components/Firework.tsx | MIT（https://github.com/mateoguzmana/react-native-fiesta 的 LICENSE，API 确认 MIT） | 能（peer 只有 Skia+Reanimated） | 中（粒子数建议 ≤180，改成金色，改成按中心点触发） | 粒子从一点按黄金角向外迸发 | 金粉迸射叠在转场之上 |
| B2 | react-native-fast-confetti | B | README 视频 https://github.com/user-attachments/assets/306f8f64-a437-49d0-acd0-9c565d90a400 | https://github.com/AlirezaHadjar/react-native-fast-confetti/blob/main/src/CannonConfetti.tsx | MIT（API 确认） | 能，但 peer 要 reanimated ≥4.1、react-native-worklets ≥0.7（需核对 Expo Go 58 自带版本） | 小到中（可自定颜色、炮口位置） | Skia Atlas 绘制的大量碎片从炮口喷出 | 金片/纸屑迸发 |
| C1 | LottieFiles「Fire Streak Orange」 | C | https://lottiefiles.com/free-animation/fire-streak-orange-HEj0rht12V （GIF 预览 https://assets-v2.lottiefiles.com/a/d4de1946-9422-11ee-8887-2b4c060771a9/QjhNFmRetW.gif ） | 页面提供 Lottie JSON 17.1 KB 下载 | Lottie Simple License（页面写明，原文 https://lottiefiles.com/page/license ） | 能（lottie-react-native 7.5） | 小 | 640×640，橙色火焰条 | 火 |
| C2 | LottieFiles「Lightning VFX」 | C | https://lottiefiles.com/free-animation/lightning-vfx-dmRWpkG6Ql | 页面 Lottie JSON 216.6 KB | 同上 | 能 | 小 | 640×640 闪电特效 | 雷 |

其它在 LottieFiles 列表页看到但没逐个打开的名字（只作线索，不计入候选）：Explosion Red Particles https://lottiefiles.com/free-animation/explosion-red-particles-FKET8128ag ，Magic Particles https://lottiefiles.com/free-animation/magic-particles-eCeBtVLgNO ，Flame - Streak https://lottiefiles.com/free-animation/flame-streak-Y3x3T9TqFh 。冰、墨、魔法爆裂的 LottieFiles 搜索页是动态加载，我没拿到结果，冰碎、墨溅、火漆印破开这几类没有找到可核实的 Lottie 候选。

## 3. 许可受限 / 剔除

- gl-transitions 的 `InvertedPageCurl`（BSD 3 Clause）、`StereoViewer`（BSD 2 Clause）：不是 MIT，须保留版权声明，而且翻页和立体视图与拆封无关，不选。
- Lottie Simple License 要点（来自 https://lottiefiles.com/page/license ，FL 9.13.21）：可商用；使用时不署名也允许；展示或分发文件时必须带同一份许可条款；修改后的文件视为衍生作品，同样受该许可约束；不得附加不同条款；禁止把文件收集起来做竞争服务。放进 App 发布包属于「分发」，要附许可文本。不是剔除，只是比 MIT 麻烦，所以排在后面。
- Shadertoy 着色器：我没有收进任何一个。没有打开 Shadertoy 作者的代码头，默认许可是 CC BY-NC-SA 3.0（非商用、相同方式共享），在没有逐个核实作者另注前不可用，已因此放弃这条路线。gl-transitions 的 MIT 转场已经够用，不需要它。
- GitHub 上搜出来但未采用：`jshaker/react-native-skia-shaders`（Apache-2.0，只有 grain/mesh 渐变，不是溶解）、`the-png-dev/skia-shaders`（MIT，只看了文件名，未读内容）、`MatthewSRC/native-springs`（无许可证，剔除）、`mateoguzmana/react-native-fiesta` 本身最后更新 2024-11（作 B1 参考代码，不当依赖装）。

## 4. 没能核实的点

- `gh search repos/code` 在这个账号上返回 "User flagged as spammy"，无法用；改用不带认证的 GitHub 搜索 API，只能搜仓库，不能搜代码。所以 GitHub 上是否还有更好的 Skia 溶解着色器库，我的覆盖不全。
- gl-transitions 各转场的实际画面：编辑器页是单页应用，我没渲染，只确认了页面返回 200，没亲眼看到效果。上面「看起来什么样」是转写头部 Description，不是看画面。建议下一步在 Expo Go 里用 `<Transition>` 逐个看，再挑最终 4 到 6 个。
- gl-transitions 的 SkSL 版本是否真的随 npm 包发布、在 Skia 2.14.0 下能编译：来自 README 的说法，我只确认了 `packages/gl-transitions/sksl/index.d.ts` 存在、`@gl-transitions/react-native-skia` 在 npm 上是 2.0.0 且 MIT，没在设备上跑。A14 上 Shatter、LichtenbergBurn 这类重着色器的帧率未测。
- gl-transitions 部分转场需要额外贴图（LumaWipe、DisplacementMap），我没用到这些。
- fast-confetti 需要的 `react-native-worklets` 版本是否与 Expo Go SDK 58 自带的一致：未核对。
- Lottie 三项：C1、C2 页面没写时长、帧率、背景是否透明；JSON 下载链接页面没给直链（需在页面点下载，可能要登录，未试）。所以它们能否「约 1 秒、透明、叠在卡上」未核实。
- 仓库 `wcandillon/can-it-be-done-in-react-native`（MIT，API 确认）：我用 API 列了目录，但没找到明确的溶解、碎裂、爆炸目录（树接口没返回完整列表），所以没收进候选；`wcandillon/react-native-skia-shaders` 不存在（404）。
- 另有一个 `enzomanuelmangano/demos`（3.2k 星，许可 NOASSERTION，描述写「Exact, Rust and WebGPU」）：许可不明且技术栈不同，未采用。
