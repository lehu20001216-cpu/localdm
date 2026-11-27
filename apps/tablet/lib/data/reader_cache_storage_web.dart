import 'dart:async';
import 'dart:convert';
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

import 'reader_cache_storage.dart';

ReaderCacheStorage createReaderCacheStorage(String? directory) => _BrowserReaderCacheStorage();

/// IndexedDB 原子事务持久化；不使用解码图片缓存或 localStorage 存放整本原图。
class _BrowserReaderCacheStorage implements ReaderCacheStorage {
  Future<web.IDBDatabase>? _opening;
  static const _name = 'localdm-reader-cache';
  static const _store = 'resources';

  Future<web.IDBDatabase> _open() => _opening ??= () {
    final done = Completer<web.IDBDatabase>();
    final request = web.window.indexedDB.open(_name, 1);
    request.onupgradeneeded = ((web.Event _) {
      final db = request.result as web.IDBDatabase;
      if (!db.objectStoreNames.contains(_store)) db.createObjectStore(_store);
    }).toJS;
    request.onsuccess = ((web.Event _) {
      if (!done.isCompleted) done.complete(request.result as web.IDBDatabase);
    }).toJS;
    request.onerror = ((web.Event _) {
      if (!done.isCompleted) done.completeError(StateError('IndexedDB open failed'));
    }).toJS;
    request.onblocked = ((web.Event _) {
      if (!done.isCompleted) done.completeError(StateError('IndexedDB blocked'));
    }).toJS;
    return done.future;
  }();

  Future<JSAny?> _run(String mode, web.IDBRequest Function(web.IDBObjectStore) action) async {
    final db = await _open();
    final tx = db.transaction(_store.toJS, mode);
    final done = Completer<JSAny?>();
    final request = action(tx.objectStore(_store));
    tx.oncomplete = ((web.Event _) {
      if (!done.isCompleted) done.complete(request.result);
    }).toJS;
    tx.onabort = ((web.Event _) {
      if (!done.isCompleted) done.completeError(StateError('IndexedDB transaction aborted'));
    }).toJS;
    tx.onerror = ((web.Event _) {
      if (!done.isCompleted) done.completeError(StateError('IndexedDB transaction failed'));
    }).toJS;
    return done.future;
  }

  @override
  Future<ReaderCacheRecord?> read(String key) async {
    final result = await _run('readonly', (store) => store.get(key.toJS));
    final value = result?.dartify();
    if (value is! String) return null;
    final separator = value.indexOf(':');
    if (separator < 0) return null;
    return (digest: value.substring(0, separator), bytes: base64Decode(value.substring(separator + 1)));
  }

  @override
  Future<void> write(String key, Uint8List bytes, String digest) async {
    await _run('readwrite', (store) => store.put('$digest:${base64Encode(bytes)}'.toJS, key.toJS));
  }

  @override
  Future<void> remove(String key) async {
    await _run('readwrite', (store) => store.delete(key.toJS));
  }

  @override
  String? fileUrl(String key) => null;
}
