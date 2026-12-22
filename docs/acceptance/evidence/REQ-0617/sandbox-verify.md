# REQ-0617（p07 看原件 · 概览）沙盒验证记录

- **代码提交**：`d362aaf793505346c36f1099a9cc788c7406f17a`
- **环境**：沙盒（Linux 容器，合成剧本数据）
- **结论**：待真机（Windows 真机实测与设计稿逐屏目视验收留给用户）

## 本项核查要点
- OverviewTab 在 introLoading 时传入 undefined，不闪烁空简介占位
- 点击角色本/线索卡/手册/真相四类统计卡片跳转至原件页对应分类
- 未完成剧本显示缺项并走 library.resume，简介确认保存失败保留草稿

## 沙盒已执行命令与结果
- `pnpm --filter localdm-pc-ui run typecheck`：PASS（0 errors）
- `pnpm --filter localdm-pc-ui run lint`：PASS（0 warnings, 0 errors）
- `pnpm --filter localdm-pc-ui run test`：PASS（全量 69 个测试文件通过，含新增 `apps/pc-ui/src/production-originals-v3.test.tsx` 6/6 与 9 个剧本库/适配器核心测试套 76/76）
- `pnpm --filter localdm-pc-ui run build`：PASS（含字体打包与产物校验）
- `dotnet /usr/lib/dotnet/sdk/10.0.115/dotnet.dll build LocalDm.slnx -p:EnableWindowsTargeting=true -p:SkipPcUiBuild=true -p:SkipPcUiCopy=true -m:1`：PASS（0 Warning(s), 0 Error(s)）
- `node scripts/check-app-source.mjs`：PASS
- `node scripts/check-e2e-antigaming.mjs`：PASS（0 violations）
- `python3 scripts/invariants/mutate.py --check`：PASS（27/27）
- 无头 Chromium（1600×860）截图核对：`/tmp/p07-overview.png`（Console/Page errors: 0）

## 未覆盖项（待 Windows 真机验证）
- Windows WPF / WebView2 真实运行时下的 `dotnet test`、PDF 原件页渲染、同源 BGM 音频流式播放与设计稿同尺寸并排目视验收。
