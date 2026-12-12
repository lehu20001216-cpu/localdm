# 绘合 Paletale PC UI 原型

日常只跑相关测试：`npm test -- src/<文件>.test.tsx`。下文的 `npm run check` 是整套检查，只在正式发布时跑。

**审批阶段：仅浏览器原型。没有连接 .NET、CLI、平板服务、真实文件或存档。**

## 本机启动（PowerShell）

从仓库根目录执行：

```powershell
git switch feat/pc-ui-rebuild-20261125
git pull --ff-only
cd apps/pc-ui
node --version
npm --version
npm ci
npm run dev
```

浏览器打开 http://127.0.0.1:4173/ 。推荐 Node 22.16.0；npm 需 >=10.9.2（包含 11.6.2），端口被占用时明确报错，不自动改端口。关闭终端服务即可退出，不会停止或修改已安装 PC 应用。

## 验收清单

- 主持台开局前：中央准备舞台、唯一开始入口；勾选模拟开局阻塞或 CLI 失败，开始按钮禁用。
- 对话：实际输入、Enter 发送、Shift+Enter 换行、模拟流式回复、停止、模拟语音、暂停/恢复；切换主题和页面保留草稿。右上原型工具可选择五种会话状态。
- 监看：零接入、多设备（长名称）、未知、失联、重连；窄屏点击实时监看打开可关闭的抽屉；只读数据。
- 设置：模型通道、超时、模拟检测失败、语音、外观、平板开关及保存反馈；宽屏对齐、窄屏堆叠。
- 库与向导：搜索、空库筛选、选择、打开、导入；五状态六区域、校验失败、返回及可选材料。所有输入均为合成数据。
- 深浅主题逐页确认；窗口缩至 640×360 CSS px 检查对话及发送按钮。此项不是 Windows 200% DPI 证据。

## 原型门禁

先安装锁定依赖和浏览器，再执行完整原型检查：

```powershell
npm ci
npx playwright install chromium
npm run check
```

check 执行 typecheck、ESLint、Vitest、生产静态构建及 Playwright（使用构建产物）。不复用已运行服务。先关闭 dev 服务。仓库范围检查另从根目录执行：

```powershell
pwsh -NoProfile -File scripts/test-pc-ui-scope.ps1
```

本次未在云端安装 npm 包或运行测试。先行测试提交为 bd18b9c3dc902e5b3a1b0c2067aa43c03898b56d，随后实现。未取得实际 RED/GREEN 运行证据。锁文件由已公开的 npm 锁定条目构造，保留版本、registry 地址和 integrity，并裁剪无关依赖；本机 npm ci 必须成功才可称为已验证的锁定安装。来源：
- samm-the-dev/react-vite-starter package-lock.json blob 9f9eea4363506db4f67bc470e22a134acfb767f8
- SEMOSS/training package-lock.json blob 3a51c7ca22102ddfaddfe0cb514f7eaf3563d23f（Playwright 1.58.2）
- Sakib62/vite-react-ts-tailwind-shadcn-router-starter-kit package-lock.json blob 9073d4e222a89eaef82200d0bff100d25f3d4b67（Radix Slot）

## 分阶段约束

原型覆盖 I03、I07–I11 的浏览器验证，并为 I05、I12–I14 提供原型侧测试，不宣称生产不变量完成。原型中浏览器无原生窗口权限，窗口控制、真实 DPI、真实语音、CLI、授权与存档等由后续生产阶段验证。现有 WPF 范围测试中旧的全分支路径白名单尚需用户批准迁移；不修改旧断言，不宣称历史六项门禁通过。生产接入前必须明确批准当前原型 HEAD，随后取得历史测试映射以及可能需要的中央 NuGet 配置修改授权。生产部署暂不执行。

共享按钮使用 shadcn/ui 的 Slot + CVA 组件模式及 Zinc 语义 Token，其他原型控件采用统一 CSS 原语及浏览器原生可访问控件。来源 https://github.com/shadcn-ui/ui （MIT）；未复制第三方品牌素材。图标使用 lucide-react。品牌标志直接复用仓库 src/LocalDm.App/Assets/app.ico，前端副本保持同一 Git blob 9ba679f6db8a00f31c547b14345605863b549e08；不依赖外部资源。第二轮统一新增轨道、输入表面、光学高光、轻阴影及边缘 Token，在原有 Zinc 主色基础上提升层次。

## New York 原语迁移与视觉验收

原语采用真实 shadcn/ui New York v4 源码及 Radix 按需包；具体来源、MIT 许可与依赖锁来源位于 src/components/primitives/。保持 MockAdapter 不变。根主题变量同时覆盖 Portal 浮层，结构边框使用 6%/10%/20% 透明度，必要控件继续使用独立高对比边框。原型无 CDN。

从 apps/pc-ui 执行（先停止 dev 服务）：

```powershell
npm ci
npx playwright install chromium
npm run check
```

完整 Playwright 测试含十张实测截图：test-results 下 visual-evidence 测试的 visual-<HEAD> 子目录及 manifest.json。仅重跑截图时执行 npm run build 与 npm run test:visual。截图来自构建后的本地 Chromium，而非 Windows 真实 DPI 证据。新增依赖锁为公开 npm 锁条目合成；云端 DNS 无法访问 npm registry，尚无安装、测试及截图结果。需本机实测。

## 剧本预览验收

单击剧本仅选择预览；概览、角色及流程使用同一只读合成投影，宽屏右侧独立滚动，完整预览使用 Dialog，850px 及以下使用 Sheet。进入主持台沿用既有 openProject 命令与准备状态门禁。缺失简介、角色资料、图片或流程信息时不补写。合成候选只在浏览器用于测试；生产接入必须在 .NET 宿主先做授权投影，绝不能将完整冻结包发给 WebView2。

完整 npm run check 包含新增预览测试；单独截图执行 npm run build 后 npm run test:visual。截图保留原五类页面深浅双主题十张，并追加角色列表、完整预览角色详情、流程各两张，共16张及 manifest.json。云端未执行 npm 或浏览器门禁，需本机运行。

## 语音与模型选择原型验收

主持输入栏右侧选择模型与思考强度，均为合成能力示例；设置页提供模拟默认值。发送时冻结 model/provider/effort，切换仅影响下一次发送，不自动跨通道回退。语音按钮演示准备、实时听写、识别、确认插入、取消与错误；波形和文字均由本地内存定时器生成，不使用真实麦克风、语音引擎或 CLI。语音选项提供 0.8–1.5 倍模拟朗读速度以及默认关闭的模拟插话。停止朗读只清除音频模拟队列，停止生成同时取消当前文本及音频；新草稿可以在朗读期间编辑。这里的播放进度是模拟时钟，不是实际音频延迟证明。

运行 npm run check（先关闭 dev 服务），包含所有既有测试以及语音模型新增单元和 E2E 测试。npm run build 后 npm run test:visual 可单独采集截图；保留既有16张并新增双主题模型选择、思考强度、听写、流式朗读各2张，总计24张。Windows 真机音频、识别、TTFA、回声及打断响应均留待批准后的生产阶段实测。
