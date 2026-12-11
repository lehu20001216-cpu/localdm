# LocalDm Windows / Android 自动更新设计（RFC）

状态：设计方案；已实现不激活的离线清单验签、版本门槛、下载哈希校验与取消恢复核心。Windows / Android 应用入口仍未注册。

## 1. 范围和现状

| 平台 | 当前发布路径 | 本 RFC 的目标 | 本轮实施范围 |
| --- | --- | --- | --- |
| Windows 安装版 | .NET 10 / WPF；`packaging/windows/Publish.ps1` + Inno Setup 6，`LocalDm.iss` 的 AppId 固定，`AppVersion=0.1.0` | 检查、下载、退出后安装、可恢复 | 离线验签/版本/下载核心；安装入口未注册 |
| Windows portable | `LocalDm-win-x64.zip` | 独立替换路径，不误运行安装器 | 离线验签/版本/下载核心；替换入口未注册 |
| Android | Flutter；`applicationId=fi.localdm.localdm_tablet`，`versionCode` 来自 pubspec | 下载 APK、校验、PackageInstaller 系统确认安装 | 离线验签/版本/下载核心；Android 入口未注册 |
| iOS / IPA | GitHub Actions 生成未签名 IPA，现有侧载方式 | **不实施**更新机制 | 原样保留 |

当前 Android `release` 仍使用 debug signingConfig；**在建立正式、稳定的签名密钥及安全保管机制前禁止向用户分发自动更新 APK**。

离线核心位于 `src/LocalDm.Core/Updates/UpdateManifestSecurity.cs`，使用经过版本锁定的 NSec.Cryptography 26.4.0 验证 Ed25519。它不包含公钥、私钥、分发地址，也没有被应用启动或安装流程调用。清单 canonical payload 固定为 `localdm-update-manifest-v1` 和字段顺序，签名不包含自身。

## 2. 版本服务与信任边界

推荐 MVP：独立、可公开读取的 HTTPS 静态版本元数据（GitHub Pages、可信对象存储或自建静态 CDN）+ 签名发布包。现有仓库是 private，客户端不能嵌入 GitHub PAT，也不能直接依赖未经授权的私有 GitHub Releases asset URL。Github Releases 可作为构建和制品管理源；对客户端提供公共的、可认证的下载入口。若后续改为公共仓库且发布制品允许公开获取，可直接使用 Releases 对应资产及独立签名元数据。

单个平台与通道的一份元数据采用如下字段（**示例值不是可用下载地址**）：

```json
{
  "platform": "windows-installer",
  "channel": "stable",
  "version": "0.2.0",
  "buildNumber": 2,
  "minimumSupportedVersion": "0.1.0",
  "downloadUrl": "https://updates.example.invalid/localdm/windows/0.2.0/setup.exe",
  "sha256": "<lowercase-hex-sha256>",
  "signature": "<base64-ed25519-signature-over-canonical-manifest>",
  "releaseNotesUrl": "https://updates.example.invalid/localdm/notes/0.2.0",
  "packageId": "localdm-windows-installer",
  "publishedAt": "2026-11-19T00:00:00Z"
}
```

客户端嵌入经过审核的 Ed25519 **公钥**，私钥由 CI 发布环境的隔离签名作业持有；使用确定的规范 JSON 或明确的签名 envelope 进行验签（不能把 `signature` 字段本身纳入待签文本）。`sha256` 校验下载字节完整性，**并不代替发布签名和平台代码签名**。建议 Windows 安装器使用 Authenticode 可信代码签名，Android 安装包使用正式 keystore；对 Windows / APK 均验证平台、产品身份和签名。密钥轮换需双钥过渡与明确有效期。清单验证通过前不得安装，下载时限制响应体大小、跟随重定向的域名、TLS 和文件名。

客户端版本比较规则：只对匹配 `platform` + `channel` 的制品执行 SemVer 比较，并以 `buildNumber` 判定同版本构建顺序；拒绝降级包、不兼容 `minimumSupportedVersion`、跨平台包、损坏包和不受信任包。为避免误解，`minimumSupportedVersion` 表示可以直接从哪个旧版本升级；低于门槛时展示手动升级说明，不静默替换。beta/预发布与 stable 相互隔离，默认 stable。错误、离线或元数据过期时使用现有程序，不阻塞启动或正常游戏。

## 3. 更新状态机

```text
Idle
  → Checking → UpToDate
             → UpdateAvailable → Downloading → Verifying → ReadyToInstall
                                                               → Deferred
                                                               → Installing → Completed
                                                                            → Failed/Recoverable
  → Failed/Offline（保留原程序、保留上次可靠检测时间）
```

所有下载可取消，下载文件存临时目录，不保留部分未校验文件作为可执行包。提供「检查中」「已是最新」「可更新」「下载中」「校验中」「等待安装」「失败」等状态。默认启动后**异步**检查，不阻塞 UI、开局或当前会话；游戏进行期间不得强制安装或结束进程，用户可以推迟到退出后更新。错误展示仅包含可公开信息和错误类别，不记录凭据、剧本正文、卡面或会话内容。更新功能不主动读取、上传 `stories/`、`.appdata/`、`.local/`。

## 4. Windows 安装版

**近期推荐：保留 Inno Setup + 独立 Updater.exe。** 当前安装器 `PrivilegesRequired=lowest`，但允许权限覆盖，更新器应检查目标安装位置与既有安装权限，不越权提升。当前 `LocalDm.iss` 的 AppId 必须保持不变；版本由统一构建步骤注入，消除 `AppVersion=0.1.0` 硬编码导致的显示与发布不一致。

工作流：

1. 主应用只检查并下载新 Inno Setup 安装器，验证清单签名、SHA-256、Authenticode 与版本；不能在下载阶段替换执行文件。
2. 用户确认更新且当前没有进行中的游戏后，启动受限的独立更新辅助进程，传递**固定校验过的绝对文件路径**和主进程 PID，禁止任意命令参数注入。
3. 辅助进程等待主进程退出，再使用对应权限和已审核的 Inno Setup 参数（例如在获得用户同意和满足安装器策略后使用 `/VERYSILENT /NORESTART`）安装；不能假定任何情况下都无需 UAC 或系统确认。
4. 保留安装前版本记录和必要的程序备份。安装结束后验证目标程序存在、版本正确并能启动；失败时保留旧版本或使用明确的已校验回滚包恢复，反馈诊断状态。
5. `%LOCALAPPDATA%\LocalDm` 的 settings.json、secrets、SQLite 会话、剧本包及用户数据不进入更新覆盖范围。安装失败、回滚和卸载默认不清理这些内容。

**Windows portable：** 不允许向 portable ZIP 路径执行安装版 Inno Setup。下载 ZIP 后验证，待程序完全关闭后由独立更新器替换 portable 程序目录；升级前备份旧程序并排除用户数据目录，失败可恢复。若 portable 位于只读路径，展示需要用户手工迁移的明确提示，不冒险覆盖。

**Velopack 备选：** 具备打包及增量分发优势，但会改变既有 Inno Setup 安装生命周期、发布流水线和升级迁移策略。只有验证旧安装用户原地升级、桌面快捷方式/AppId 保留、portable 迁移、数据隔离和回滚后，才考虑迁移。首版不引入第二套并存更新管理器。

## 5. Android APK

**推荐：Flutter 服务层 + Android 平台通道 + PackageInstaller。**

1. Flutter 检测 APK 通道元数据，比较版本；下载 HTTPS APK 到应用专用缓存目录，流式 SHA-256 验证，必要时核实 APK packageId、签名证书摘要和 versionCode。
2. `applicationId` 必须保持 `fi.localdm.localdm_tablet`，`versionCode` 严格递增，正式 APK 必须使用连续的正式 signing key。当前 debug 签名构建与正式签名不兼容时，不能冒称支持原地更新，必须给出合法迁移说明。
3. 通过受限 FileProvider content URI 或 PackageInstaller Session 向 Android 安装器提交已经校验的 APK；按目标 Android SDK 要求配置权限与 Intent flags，检查 `REQUEST_INSTALL_PACKAGES` 及未知来源安装授权。未经系统或用户批准不得安装；普通非设备所有者应用不能无提示静默升级。
4. PackageInstaller 返回成功、用户取消、无授权、签名冲突、存储空间不足和解析失败时，分别反馈；取消/失败保留旧应用，清理临时文件，不能删除 App 内私有数据。若应用已卸载后安装，不能承诺原有数据仍在。
5. 状态与主应用使用同一状态机，但 Android 安装的最终结果以系统返回及重启后的版本检测为准，不能仅凭启动安装 Intent 宣告成功。

只在 Android 构建中注册安装更新入口。**iOS 不实施** OTA、TestFlight、itms-services 或应用内自动更新服务；保持现有 `.github/workflows/tablet-ipa.yml` 行为。

## 6. 分阶段落地与验收

- 阶段 A：公开可信元数据发布与签名验证；定义 platform/channel/version/buildNumber 等字段、错误分类、降级/篡改测试，CI 统一设置 Windows AppVersion、Flutter versionName/versionCode。
- 阶段 B：Windows 安装版 + portable 的下载、退出后更新辅助进程、校验、安装、恢复测试。必测 Windows x64 实际安装、进程退出失败、安装中断和用户数据不变。
- 阶段 C：Android 正式签名与证书管理，Flutter 更新服务 + PackageInstaller 插件/原生通道；在 Android 设备验证升级、取消、签名不匹配、版本倒退和未知来源授权。
- 阶段 D：用户界面状态、延期安装、更新日志、失败日志、发布与回滚 runbook，接入 GitHub Actions 构建验证。

测试策略：纯逻辑使用 xUnit / flutter_test；系统签名、安装与原地升级必须在实际 Windows/Android 环境执行。保持项目现有质量门槛：`dotnet build LocalDm.slnx`、`dotnet test tests/LocalDm.Tests`、`dotnet test tests/LocalDm.UiTests`、`flutter analyze`、`flutter test`。不删除、不跳过测试。所有提交信息用中文，生产更新产物不包含本地私有数据或真实剧本内容。

> 决策：本请求仅交付更新架构文档，不在软件中注册 Windows/Android 自动更新入口。用户批准本 RFC 并准备有效发布签名及公开分发端点后，按阶段另行实施。iOS 更新永久排除本次范围。
