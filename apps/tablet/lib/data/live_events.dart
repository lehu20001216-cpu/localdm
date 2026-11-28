import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;

/// 独立连接，断开时通知调用方启用轮询；重新连接沿用事件编号。
class LiveEvents {
  LiveEvents(this.base, this.device, this.onConnected, this.onDisconnected, this.onEvent, [this.secret]);
  final Uri base;
  final String device;
  final String? secret;
  final void Function() onConnected;
  final void Function() onDisconnected;
  final void Function() onEvent;
  bool _closed = false;
  String? _lastId;
  http.Client? _client;

  void start() => unawaited(_run());
  void close() { _closed = true; _client?.close(); }

  Future<void> _run() async {
    while (!_closed) {
      final client = http.Client();
      _client = client;
      try {
        final request = http.Request('GET', base.resolve('/tablet/events'));
        request.headers['X-LocalDm-Device'] = device;
        if (secret != null && secret!.isNotEmpty) request.headers['X-LocalDm-Secret'] = secret!;
        if (_lastId != null) request.headers['Last-Event-ID'] = _lastId!;
        final response = await client.send(request).timeout(const Duration(seconds: 6));
        if (response.statusCode != 200) throw StateError('events ${response.statusCode}');
        if (_closed) break;
        onConnected();
        onEvent();
        var event = false;
        String? nextId;
        await for (final line in response.stream.transform(utf8.decoder).transform(const LineSplitter()).timeout(const Duration(seconds: 40))) {
          if (line.startsWith('id:')) nextId = line.substring(3).trim();
          if (line.startsWith('event:') || line.startsWith('data:')) event = true;
          if (line.isEmpty && event) { event = false; _lastId = nextId; onEvent(); }
        }
      } catch (_) {
        // 连接中断后启用轮询并重新尝试。
      } finally {
        client.close();
        if (!_closed) onDisconnected();
      }
      if (!_closed) await Future<void>.delayed(const Duration(seconds: 2));
    }
  }
}
