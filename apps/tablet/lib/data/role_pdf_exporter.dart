import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

import 'android_ink.dart';
import 'app_state.dart';
import 'pencil_kit.dart';

class RolePdfExporter {
  RolePdfExporter._();

  static const MethodChannel _channel = MethodChannel('localdm/pdf_export');
  static const int androidChunkSize = 256 * 1024; // 256KB，远低于 Android Binder 1MB 上限

  static bool get isSupported => isIOSPencilKitSupported || isAndroidInkSupported;

  static String fileNameFor(AppState app) {
    final raw = (app.myRole?.displayName ?? app.myRoleId ?? '角色').trim();
    final safe = raw.isEmpty ? '角色' : raw;
    return '$safe-角色本.pdf';
  }

  static Future<({bool ok, String message})> export(AppState app) async {
    if (!isSupported) {
      return (ok: false, message: '导出 PDF 仅在 iPad 或安卓平板上可用');
    }
    final count = app.rolePageCount;
    if (count <= 0) {
      return (ok: false, message: '当前角色本没有可导出的原稿页');
    }

    final fileName = fileNameFor(app);

    if (isAndroidInkSupported && !isIOSPencilKitSupported) {
      return _exportAndroidChunked(app, count, fileName);
    }

    final pages = <Uint8List>[];
    for (var n = 1; n <= count; n++) {
      final loaded = await _fetchPageBytes(app, n);
      if (loaded.bytes == null) {
        return (ok: false, message: loaded.error ?? '读取第 $n 页原稿失败');
      }
      pages.add(loaded.bytes!);
    }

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

  static Future<({bool ok, String message})> _exportAndroidChunked(
    AppState app,
    int count,
    String fileName,
  ) async {
    try {
      final exportId = await _channel.invokeMethod<String>('beginRolePdfExport', {
        'fileName': fileName,
      });
      if (exportId == null || exportId.isEmpty) {
        return (ok: false, message: '初始化 PDF 导出失败');
      }

      for (var n = 1; n <= count; n++) {
        final loaded = await _fetchPageBytes(app, n);
        if (loaded.bytes == null) {
          return (ok: false, message: loaded.error ?? '读取第 $n 页原稿失败');
        }
        final bytes = loaded.bytes!;
        var offset = 0;
        var chunkIndex = 0;
        while (offset < bytes.length) {
          final end = (offset + androidChunkSize).clamp(0, bytes.length);
          final slice = Uint8List.sublistView(bytes, offset, end);
          await _channel.invokeMethod<void>('appendRolePdfPageChunk', {
            'exportId': exportId,
            'pageIndex': n,
            'chunkIndex': chunkIndex,
            'bytes': slice,
            'isLast': end >= bytes.length,
          });
          offset = end;
          chunkIndex++;
        }
      }

      await _channel.invokeMethod<String>('finishRolePdfExport', {
        'exportId': exportId,
        'fileName': fileName,
        'pageCount': count,
      });
      return (ok: true, message: '已生成 $fileName（共 $count 页）');
    } on PlatformException catch (e) {
      return (ok: false, message: '导出 PDF 失败：${e.message ?? e.code}');
    } on MissingPluginException {
      return (ok: false, message: '当前平台未启用 PDF 导出');
    }
  }

  static Future<({Uint8List? bytes, String? error})> _fetchPageBytes(AppState app, int n) async {
    final api = app.api;
    if (api != null) {
      final http.Response resp;
      try {
        resp = await api.get('/tablet/role/source/$n');
      } catch (_) {
        return (bytes: null, error: '读取第 $n 页原稿失败：连不上电脑');
      }
      if (resp.statusCode != 200 || resp.bodyBytes.isEmpty) {
        return (bytes: null, error: '读取第 $n 页原稿失败（状态 ${resp.statusCode}）');
      }
      return (bytes: resp.bodyBytes, error: null);
    }
    try {
      final data = await rootBundle.load('assets/fake/role_$n.jpg');
      return (bytes: data.buffer.asUint8List(), error: null);
    } catch (_) {
      return (bytes: null, error: '读取第 $n 页原稿失败');
    }
  }
}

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
    if (!RolePdfExporter.isSupported || widget.app.rolePageCount <= 0) {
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
