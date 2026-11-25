import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:flutter/widgets.dart';

import 'reader_cache_storage.dart';
import 'reader_cache_storage_stub.dart'
    if (dart.library.io) 'reader_cache_storage_io.dart'
    if (dart.library.js_interop) 'reader_cache_storage_web.dart' as platform;

/// 身份来自已确认的服务端投影；不能用当前显示页或在线状态推断缓存。
class ReaderCacheScope {
  const ReaderCacheScope({required this.server, required this.device,
    required this.package, required this.session, required this.role, required this.generation, this.revision = ''});
  final String server, device, package, session, role;
  final int generation;
  final String revision;

  static String normalizeServer(String value) {
    final uri = Uri.tryParse(value);
    if (uri == null || !uri.hasAuthority || (uri.scheme != 'http' && uri.scheme != 'https')) return value;
    // API 请求均使用绝对路径；默认端口、主机大小写与末尾斜线不构成不同服务端。
    return '${uri.origin}/';
  }

  String get authorityIdentity => jsonEncode([normalizeServer(server), device, package, session, role, generation]);
  String get identity => jsonEncode([authorityIdentity, revision]);
  ReaderCacheScope withRevision(String value) => ReaderCacheScope(server: server, device: device,
    package: package, session: session, role: role, generation: generation, revision: value);
  String key(String path) => sha256.convert(utf8.encode(jsonEncode([identity, path]))).toString();
}

/// 只加载明确授权的资源。每个资源持久化原始字节与摘要；读取时重新校验。
/// 同步 has 反映最近一次成功的完整性检查，而不是网络状态。
class OfflineReaderCache {
  OfflineReaderCache({int maxBytes = 256 * 1024 * 1024})
      : this._(platform.createReaderCacheStorage(null), maxBytes);
  OfflineReaderCache.at(String directory, {int maxBytes = 256 * 1024 * 1024})
      : this._(platform.createReaderCacheStorage(directory), maxBytes);
  OfflineReaderCache._(this._store, this.maxBytes);

  final ReaderCacheStorage _store;
  final int maxBytes;
  ReaderCacheScope? _scope;
  Set<String> _allowed = {};
  final Map<String, Uint8List> _verified = {};
  int _epoch = 0;
  bool _busy = false;
  String? lastError;
  Future<void> _snapshotOperations = Future.value();
  Future<void> _resourceOperations = Future.value();

  String _snapshotKey(String server, String device) =>
      sha256.convert(utf8.encode(jsonEncode(['authorization', ReaderCacheScope.normalizeServer(server), device]))).toString();

  /// 只在完整服务端确认后写入；与撤销操作串行，防止迟到写入恢复旧授权。
  Future<void> saveSnapshot(String server, String device, Map<String, dynamic> snapshot,
      bool Function() stillAuthorized) {
    final operation = _snapshotOperations.then((_) async {
      if (!stillAuthorized()) return;
      final bytes = Uint8List.fromList(utf8.encode(jsonEncode(snapshot)));
      await _store.write(_snapshotKey(server, device), bytes, sha256.convert(bytes).toString());
    });
    _snapshotOperations = operation.then<void>((_) {}, onError: (Object _) {});
    return operation;
  }

  Future<Map<String, dynamic>?> readSnapshot(String server, String device) async {
    await _snapshotOperations;
    final record = await _store.read(_snapshotKey(server, device));
    if (record == null || sha256.convert(record.bytes).toString() != record.digest) return null;
    final value = jsonDecode(utf8.decode(record.bytes));
    return value is Map<String, dynamic> ? value : null;
  }

  Future<void> forgetSnapshot(String server, String device) {
    final operation = _snapshotOperations.then((_) => _store.remove(_snapshotKey(server, device)));
    _snapshotOperations = operation.then<void>((_) {}, onError: (Object _) {});
    return operation;
  }

  bool get busy => _busy;
  int get total => _allowed.length;
  int get ready => _verified.length;
  int get missing => total - ready;
  bool get complete => total > 0 && missing == 0;
  int get usedBytes => _verified.values.fold(0, (sum, bytes) => sum + bytes.length);

  bool has(String path) => _allowed.contains(path) && _verified.containsKey(path);
  // 不向调用方暴露内部已验证字节的可变引用。
  Uint8List? bytes(String path) => has(path) ? Uint8List.fromList(_verified[path]!) : null;
  ImageProvider? image(String path) {
    final data = bytes(path);
    return data == null ? null : MemoryImage(data);
  }
  String? fileUrl(String path) => has(path) ? _store.fileUrl(_scope!.key(path)) : null;

  /// 先撤销旧的内存可见性，再异步恢复新身份下的真实文件。
  /// 在线重新确认授权或版本时可禁用复用，待服务器重新下载确认。
  Future<void> activate(ReaderCacheScope scope, Set<String> allowed, {bool reuse = true}) async {
    final epoch = ++_epoch;
    _scope = scope;
    _allowed = Set.unmodifiable(allowed);
    _verified.clear();
    _busy = false;
    lastError = null;
    if (!reuse) return;
    _busy = true;
    try {
      // 清理、持久化与恢复须保持顺序；不得读取尚未完成删除的旧资源。
      await _resourceOperations;
      if (epoch != _epoch) return;
      for (final path in _allowed) {
        try {
          final record = await _store.read(scope.key(path));
          if (epoch != _epoch) return;
          if (record != null && record.bytes.isNotEmpty &&
              sha256.convert(record.bytes).toString() == record.digest &&
              usedBytes + record.bytes.length <= maxBytes) {
            _verified[path] = record.bytes;
          }
        } catch (_) {
          if (epoch != _epoch) return;
          lastError = '离线缓存读取失败，请重新准备。';
        }
      }
    } finally {
      if (epoch == _epoch) _busy = false;
    }
  }

  Future<void> recheck() async {
    final scope = _scope;
    if (scope == null || busy) return;
    final epoch = _epoch;
    final allowed = Set<String>.of(_allowed);
    await _resourceOperations;
    if (epoch != _epoch || !identical(scope, _scope)) return;
    await activate(scope, allowed);
  }

  void invalidate() {
    ++_epoch;
    _scope = null;
    _allowed = {};
    _verified.clear();
    _busy = false;
    lastError = null;
  }

  void cancel() {
    ++_epoch;
    _busy = false;
  }

  /// 失败和取消只影响未完成资源；不把部分成功当作完整准备。
  Future<void> prepare(Future<Uint8List?> Function(String path) fetch, {void Function()? onProgress}) async {
    final scope = _scope;
    if (scope == null || _busy) return;
    final epoch = ++_epoch;
    final paths = List<String>.of(_allowed);
    _busy = true;
    lastError = null;
    try {
      for (final path in paths) {
        if (epoch != _epoch) return;
        if (has(path)) continue;
        try {
          final data = await fetch(path);
          if (epoch != _epoch) return;
          if (data == null || data.isEmpty) {
            lastError = '部分资源未下载成功，可以重试。';
            continue;
          }
          if (usedBytes + data.length > maxBytes) {
            lastError = '当前离线缓存配额不足，请清理后重试。';
            continue;
          }
          final digest = sha256.convert(data).toString();
          final write = _resourceOperations.then((_) async {
            if (epoch == _epoch) await _store.write(scope.key(path), data, digest);
          });
          _resourceOperations = write.then<void>((_) {}, onError: (Object _) {});
          await write;
          if (epoch != _epoch) return;
          final persisted = await _store.read(scope.key(path));
          if (epoch != _epoch) return;
          if (persisted == null || persisted.digest != digest ||
              sha256.convert(persisted.bytes).toString() != digest) {
            lastError = '资源写入后校验失败，请重试。';
            continue;
          }
          _verified[path] = persisted.bytes;
        } catch (_) {
          if (epoch != _epoch) return;
          lastError = '离线资源写入失败，请检查存储空间或重试。';
        } finally {
          if (epoch == _epoch) onProgress?.call();
        }
      }
    } finally {
      if (epoch == _epoch) {
        _busy = false;
        onProgress?.call();
      }
    }
  }

  Future<void> clear() async {
    final scope = _scope;
    final paths = List<String>.of(_allowed);
    cancel();
    _verified.clear();
    lastError = null;
    if (scope == null) return;
    final epoch = _epoch;
    final cleanup = _resourceOperations.then((_) async {
      for (final path in paths) {
        try {
          await _store.remove(scope.key(path));
        } catch (_) {
          if (epoch == _epoch) lastError = '部分离线文件未能清理。';
        }
      }
    });
    _resourceOperations = cleanup.then<void>((_) {}, onError: (Object _) {});
    await cleanup;
  }
}
