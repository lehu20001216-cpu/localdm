import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:record/record.dart';
import '../data/api.dart';

class HoldToTalk extends StatefulWidget {
  const HoldToTalk({super.key, required this.api, required this.onText, this.enabled = true});
  final TabletApi? api;
  final ValueChanged<String> onText;
  final bool enabled;
  @override
  State<HoldToTalk> createState() => _HoldToTalkState();
}

class _HoldToTalkState extends State<HoldToTalk> {
  final _recorder = AudioRecorder();
  final _bytes = BytesBuilder();
  StreamSubscription<Uint8List>? _subscription;
  bool _held = false;
  bool _busy = false;
  bool _recording = false;

  Future<void> _start() async {
    if (!widget.enabled || _busy || widget.api == null) return;
    _held = true;
    setState(() => _busy = true);
    try {
      if (!await _recorder.hasPermission()) throw StateError('请允许使用麦克风。');
      if (!_held || !mounted) return;
      _bytes.clear();
      final stream = await _recorder.startStream(const RecordConfig(encoder: AudioEncoder.pcm16bits, sampleRate: 16000, numChannels: 1));
      _subscription = stream.listen(_bytes.add);
      _recording = true;
      if (mounted) setState(() {});
      if (!_held) await _stop();
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('录音失败：$e')));
    } finally {
      if (!_recording && mounted) setState(() => _busy = false);
    }
  }

  Future<void> _stop() async {
    _held = false;
    if (!_recording) return;
    _recording = false;
    if (mounted) setState(() {});
    try {
      await _recorder.stop();
      unawaited(_subscription?.cancel());
      _subscription = null;
      final pcm = _bytes.takeBytes();
      if (pcm.isEmpty) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('未录到声音，请按住后再说话')));
        return;
      }
      final response = await widget.api!.postAudio(pcm);
      if (response.statusCode != 200) throw StateError('识别失败（${response.statusCode}）');
      final result = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      final recognized = (result['text'] as String? ?? '').trim();
      if (recognized.isEmpty) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('未识别到有效语音')));
        return;
      }
      if (mounted) widget.onText(recognized);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('语音识别失败：$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() { _held = false; _subscription?.cancel(); _recorder.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) => GestureDetector(
    onLongPressStart: widget.enabled ? (_) => _start() : null,
    onLongPressEnd: widget.enabled ? (_) => _stop() : null,
    onLongPressCancel: widget.enabled ? _stop : null,
    child: Chip(label: Text(_recording ? '松开发送识别' : _busy ? '正在识别' : '按住说话')),
  );
}
