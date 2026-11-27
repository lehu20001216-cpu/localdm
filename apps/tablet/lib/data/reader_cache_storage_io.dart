import 'dart:io';
import 'dart:typed_data';

import 'package:path_provider/path_provider.dart';

import 'reader_cache_storage.dart';

ReaderCacheStorage createReaderCacheStorage(String? directory) => _FileReaderCacheStorage(directory);

class _FileReaderCacheStorage implements ReaderCacheStorage {
  _FileReaderCacheStorage(this._fixed);
  final String? _fixed;
  Directory? _root;
  Future<Directory>? _opening;

  Future<Directory> _open() => _opening ??= () async {
    final root = Directory(_fixed ?? '${(await getApplicationSupportDirectory()).path}/LocalDmReaderCache');
    await root.create(recursive: true);
    _root = root;
    return root;
  }();

  @override
  Future<ReaderCacheRecord?> read(String key) async {
    final root = await _open();
    final data = File('${root.path}/$key.bin');
    final digest = File('${root.path}/$key.sha256');
    if (!await data.exists() || !await digest.exists()) return null;
    return (bytes: await data.readAsBytes(), digest: await digest.readAsString());
  }

  @override
  Future<void> write(String key, Uint8List bytes, String digest) async {
    final root = await _open();
    final data = File('${root.path}/$key.bin');
    final hash = File('${root.path}/$key.sha256');
    // 两个文件不能同时改名：任一中断会导致读取校验失败，而不是假命中。
    final part = File('${root.path}/$key.${DateTime.now().microsecondsSinceEpoch}.part');
    final hashPart = File('${part.path}.sha');
    try {
      await part.writeAsBytes(bytes, flush: true);
      await hashPart.writeAsString(digest, flush: true);
      await part.rename(data.path);
      await hashPart.rename(hash.path);
    } finally {
      if (await part.exists()) await part.delete();
      if (await hashPart.exists()) await hashPart.delete();
    }
  }

  @override
  Future<void> remove(String key) async {
    final root = await _open();
    for (final suffix in ['bin', 'sha256']) {
      final file = File('${root.path}/$key.$suffix');
      if (await file.exists()) await file.delete();
    }
  }

  @override
  String? fileUrl(String key) {
    final root = _root;
    return root == null ? null : File('${root.path}/$key.bin').uri.toString();
  }
}
