import 'dart:async';
import 'dart:convert';
import 'dart:io' show SocketException;
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// 电脑端平板服务的 HTTP 客户端。设备身份走 X-LocalDm-Device 与 X-LocalDm-Secret 请求头，
/// 不靠 Cookie：杀掉 App、隔天再开还是同一台设备，认领、阅读进度与管理员凭据都在。
class TabletApi {
  TabletApi(this.base, this.device, [http.Client? client, this.secret]) : _client = client ?? http.Client();

  final Uri base;
  final String device;
  final String? secret;
  final http.Client _client;

  Map<String, String> get _headers => {
        'X-LocalDm-Device': device,
        if (secret != null && secret!.isNotEmpty) 'X-LocalDm-Secret': secret!,
      };

  static String? _memoryDevice;
  static String? _memorySecret;
  static String? _memoryAddress;

  /// 首次启动生成 32 位随机编号存在本机（网页版存在浏览器里；无痕模式禁用存储时退回内存）。
  static Future<String> deviceId() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString('device');
      if (saved != null) return saved;
      final fresh = _memoryDevice ??= _newRandomHex(32);
      await prefs.setString('device', fresh);
      return fresh;
    } catch (_) {
      return _memoryDevice ??= _newRandomHex(32);
    }
  }

  /// 首次启动生成 64 位独立随机凭据存在本机，用于防同网段仅靠设备编号冒用。
  static Future<String> deviceSecret() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString('device_secret');
      if (saved != null && saved.length >= 32) return saved;
      final fresh = _memorySecret ??= _newRandomHex(64);
      await prefs.setString('device_secret', fresh);
      return fresh;
    } catch (_) {
      return _memorySecret ??= _newRandomHex(64);
    }
  }

  static String _newRandomHex(int length) {
    final random = Random.secure();
    return List.generate(length, (_) => random.nextInt(16).toRadixString(16)).join();
  }

  static Future<String?> savedAddress() async {
    try {
      return (await SharedPreferences.getInstance()).getString('address');
    } catch (_) {
      return _memoryAddress;
    }
  }

  static Future<void> saveAddress(String address) async {
    _memoryAddress = address;
    try {
      await (await SharedPreferences.getInstance()).setString('address', address);
    } catch (_) {}
  }

  static Future<void> clearAddress() async {
    _memoryAddress = null;
    try {
      await (await SharedPreferences.getInstance()).remove('address');
    } catch (_) {}
  }

  Future<http.Response> get(String path) =>
      _client.get(base.resolve(path), headers: _headers).timeout(const Duration(seconds: 6));

  Future<http.Response> post(String path, [Object? body]) => _client
      .post(base.resolve(path),
          headers: {..._headers, if (body != null) 'content-type': 'application/json'},
          body: body == null ? null : jsonEncode(body))
      .timeout(const Duration(seconds: 6));

  Future<http.Response> postAudio(Uint8List bytes) => _client.post(base.resolve('/tablet/say/audio'),
      headers: {..._headers, 'content-type': 'audio/L16; rate=16000; channels=1'}, body: bytes)
      .timeout(const Duration(minutes: 2));

  /// 200 时返回 JSON，其余状态码返回 null；连不上抛异常，由调用方算作断线。
  Future<Map<String, dynamic>?> json(String path) async {
    final response = await get(path);
    return response.statusCode == 200 ? jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic> : null;
  }

  /// 下载一张图片的原始字节：200 且是图片才算数，其余返回 null。单张给足 30 秒，Wi-Fi 慢也能拉完。
  Future<List<int>?> imageBytes(String path) async {
    final response = await _client.get(base.resolve(path), headers: _headers).timeout(const Duration(seconds: 30));
    final type = response.headers['content-type'] ?? '';
    return response.statusCode == 200 && type.startsWith('image/') && response.bodyBytes.isNotEmpty ? response.bodyBytes : null;
  }

  ImageProvider image(String path) => NetworkImage(base.resolve(path).toString(), headers: _headers);

  void close() => _client.close();
}

/// 连不上电脑的几种原因，提示要说清是哪一种、该怎么做。
enum LinkFailure { timeout, refused, unreachable, notLocalDm, other }

/// errno 在 Android（Linux）、iOS（Darwin）、Windows 上各不相同，三套都认。
LinkFailure classifyLinkFailure(Object error) {
  if (error is TimeoutException) return LinkFailure.timeout;
  if (error is StateError) return LinkFailure.notLocalDm; // 地址能连上，但 catalog 不是 200
  if (error is SocketException) {
    final code = error.osError?.errorCode;
    if (const {111, 61, 10061}.contains(code)) return LinkFailure.refused;
    if (const {101, 113, 110, 51, 65, 60, 10051, 10065, 10060}.contains(code)) return LinkFailure.unreachable;
  }
  return LinkFailure.other;
}
