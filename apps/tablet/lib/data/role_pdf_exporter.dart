import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_state.dart';
import 'pencil_kit.dart';

/// 角色本导出 PDF：收集本角色全部原稿页图片字节（按原顺序，不带笔迹、不含线索卡），
/// 经 MethodChannel 交给 iOS 原生 UIGraphicsPDFRenderer 生成并用 UIActivityViewController 分享。
class RolePdfExporter {
  RolePdfExporter._();

  static const MethodChannel _channel = MethodChannel('localdm/pdf_export');

  static String fileNameFor(AppState app) {
    final raw = (app.myRole?.displayName ?? app.myRoleId ?? '角色').trim();
    final safe = raw.isEmpty ? '角色' : raw;
    return '$safe-角色本.pdf';
  }

  /// 拉取本角色全部原稿页字节并触发原生 PDF 生成与分享；返回导出结果说明。
  static Future<({bool ok, String message})> export(AppState app) async {
    if (!isIOSPencilKitSupported) {
      return (ok: false, message: '导出 PDF 仅在 iPad 上可用');
    }
    final count = app.rolePageCount;
    if (count <= 0) {
      return (ok: false, message: '当前角色本没有可导出的原稿页');
    }

    final pages = <Uint8List>[];
    final api = app.api;
    for (var n = 1; n <= count; n++) {
      if (api != null) {
        final resp = await api.get('/tablet/role/source/$n');
        if (resp.statusCode != 200 || resp.bodyBytes.isEmpty) {
          return (ok: false, message: '读取第 $n 页原稿失败（状态 ${resp.statusCode}）');
        }
        pages.add(resp.bodyBytes);
      } else {
        try {
          final data = await rootBundle.load('assets/fake/role_$n.jpg');
          pages.add(data.buffer.asUint8List());
        } catch (_) {
          return (ok: false, message: '读取第 $n 页原稿失败');
        }
      }
    }

    final fileName = fileNameFor(app);
    try {
      await _channel.invokeMethod<String>('exportRolePdf', {
        'fileName': fileName,
        'pages': pages,
      });
      return (ok: true, message: '已生成 $fileName（共 $count 页）');
    } on PlatformException catch (e) {
      return (ok: false, message: '导出 PDF 失败：${e.message ?? e.code}');
    } on MissingPluginException {
      return (ok: false, message: '当前平台未启用 PDF 导出');
    }
  }
}

/// 角色本顶栏「导出 PDF」按钮（仅 iOS 且有原稿页时显示）。
class ExportRolePdfButton extends StatefulWidget {
  const ExportRolePdfButton({super.key, required this.app});

  final AppState app;

  @override
  State<ExportRolePdfButton> createState() => _ExportRolePdfButtonState();
}

class _ExportRolePdfButtonState extends State<ExportRolePdfButton> {
  bool _exporting = false;

  Future<void> _run() async {
    if (_exporting) return;
    setState(() => _exporting = true);
    try {
      final res = await RolePdfExporter.export(widget.app);
      if (!mounted) return;
      ScaffoldMessenger.maybeOf(context)
        ?..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(res.message)));
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!isIOSPencilKitSupported || widget.app.rolePageCount <= 0) {
      return const SizedBox.shrink();
    }
    return TextButton.icon(
      onPressed: _exporting ? null : _run,
      icon: _exporting
          ? const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.picture_as_pdf_outlined, size: 20),
      label: Text(_exporting ? '正在生成…' : '导出 PDF'),
    );
  }
}
