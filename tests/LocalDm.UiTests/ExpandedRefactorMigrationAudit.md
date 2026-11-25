# 扩展重构迁移记录（候选，尚未运行六项门禁）

## 旧测试契约的迁移
- MagpieGatewayTests 保留十二个测试方法：列表发现迁移到 CLI 登录发现；HTTP 404 迁移到登录失败；未知模型、空输出、非法 JSON、取消、用量、无终止标记和失败生成、缺用量、纯文本返回继续验证实际 CLI 适配器。旧 URL 与 CallerKey 专属行为改验旧传输已不存在、CLI 参数与环境变量隔离。
- CompositeCompositionTests / NativeCliModelSelectionTests 改验组合根不存在旧网关入口。CompositeRoutingTests / CompositeDiscoveryTests 保留明确路由、失败隔离与去重，并拒绝旧来源。
- CompositeFallbackTests / CompositeStreamingFallbackTests 改验额度失败或已输出部分文本后均不得静默换通道。
- SetupModelDiscoveryTests / SetupModelSelectionTests / SetupModelGroupingTests 保留非阻塞、过期结果隔离、保存项和未保存编辑保护；原自动选择改为明确选择，旧 URL 编辑改用保留的上下文长度配置。
- TextSubmissionTests 的旧密文测试改验迁移后不再持有密文引用、既有密文保持不变且旧凭据读写入口不存在。
- behavior_test.dart 中根据在线状态推定缓存的旧契约替换为实际持久化缓存与原型资源可访问性相互独立的契约；新增离线资源、授权、完成度及读取集成测试。
- 保留 Core 现有端口名称与历史配置字段，以免越权修改 Core；生产组合根及探针不再创建旧 HTTP 网关。旧密文文件不读取、不删除。

## 验证状态
以上为源码级迁移记录，不是运行证据。Windows WPF 和 Flutter 环境未运行；六项门禁及全部视觉不变量覆盖度均需实际验证。离线资源版本隔离已实现，跨版本磁盘全局回收与实际浏览器冷启动仍需验证。
