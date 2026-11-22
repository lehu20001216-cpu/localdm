import 'dart:convert';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:path_provider/path_provider.dart';

import 'card_store.dart';

CardStore createCardStore(String? directory) => _FileCardStore(directory);

class _FileCardStore implements CardStore {
  _FileCardStore(this._fixedDirectory);

  final String? _fixedDirectory;
  Directory? _dir;
  Future<void>? _opening;
  final Set<String> _present = {};

  @override
  bool get supported => true;

  // 键里可能有任何字符（卡 ID 来自剧本），文件名统一编码成 base64url。
  String _name(String key) => base64Url.encode(utf8.encode(key)).replaceAll('=', '');

  File _file(String key) => File('${_dir!.path}/${_name(key)}');

  @override
  Future<void> open() => _opening ??= () async {
        final dir = Directory(_fixedDirectory ?? '${(await getApplicationSupportDirectory()).path}/LocalDmCards');
        await dir.create(recursive: true);
        _present.clear();
        await for (final entity in dir.list()) {
          final name = entity.uri.pathSegments.last;
          if (entity is File && !name.endsWith('.part')) _present.add(name);
        }
        _dir = dir;
      }();

  @override
  bool has(String key) => _dir != null && _present.contains(_name(key));

  @override
  String? fileUrl(String key) => has(key) ? _file(key).uri.toString() : null;

  @override
  ImageProvider? image(String key) => has(key) ? FileImage(_file(key)) : null;

  @override
  Future<void> save(String key, List<int> bytes) async {
    await open();
    final file = _file(key);
    // 先写临时文件再改名：下载一半断网、App 被杀都不会留下坏图。
    final part = File('${file.path}.part');
    await part.writeAsBytes(bytes, flush: true);
    await part.rename(file.path);
    _present.add(_name(key));
  }

  @override
  Future<void> keepOnly(Set<String> keys) async {
    await open();
    final keep = keys.map(_name).toSet();
    await for (final entity in _dir!.list()) {
      final name = entity.uri.pathSegments.last;
      if (entity is File && !keep.contains(name)) {
        try {
          await entity.delete();
        } catch (_) {}
        _present.remove(name);
      }
    }
  }
}
