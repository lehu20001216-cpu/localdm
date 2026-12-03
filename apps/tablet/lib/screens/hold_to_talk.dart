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
  static const _maximumRecordingDuration = Duration(seconds: 59);
  static const _maximumPcmBytes = 59 * 16000 * 2;

  final _recorder = AudioRecorder();
  final _bytes = BytesBuilder();
  StreamSubscription<Uint8List>? _subscription;
  Timer? _maximumDurationTimer;
  Completer<void>? _startCompletion;
  TabletApi? _recordingApi;
  bool _held = false;
  bool _busy = false;
  bool _recording = false;
  bool _acceptingAudio = false;

  Future<void> _start() async {
    if (!widget.enabled || _busy || widget.api == null) return;
    _held = true;
    final startCompletion = Completer<void>();
    _startCompletion = startCompletion;
    setState(() => _busy = true);
    try {
      if (!await _recorder.hasPermission()) throw StateError('请允许使用麦克风。');
      if (!_held || !mounted) return;
      _bytes.clear();
      _recordingApi = widget.api;
      final stream = await _recorder.startStream(const RecordConfig(encoder: AudioEncoder.pcm16bits, sampleRate: 16000, numChannels: 1));
      if (!_held || !mounted) {
        await _recorder.stop();
        return;
      }
      _recording = true;
      _acceptingAudio = true;
      _subscription = stream.listen(_captureAudio);
      _maximumDurationTimer = Timer(_maximumRecordingDuration, () {
        unawaited(_stop(maximumDurationReached: true));
      });
      if (mounted) setState(() {});
      if (!_held) await _stop(submit: false, canceled: true);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('录音失败：$e')));
    } finally {
      if (identical(_startCompletion, startCompletion)) _startCompletion = null;
      startCompletion.complete();
      if (!_recording && mounted) setState(() => _busy = false);
    }
  }

  void _captureAudio(Uint8List chunk) {
    if (!_acceptingAudio) return;
    final remaining = _maximumPcmBytes - _bytes.length;
    final byteCount = chunk.length < remaining ? chunk.length : remaining;
    if (byteCount > 0) _bytes.add(byteCount == chunk.length ? chunk : chunk.sublist(0, byteCount));
    if (byteCount < chunk.length || _bytes.length >= _maximumPcmBytes) {
      _acceptingAudio = false;
      unawaited(_stop(maximumDurationReached: true));
    }
  }

  Future<void> _stop({bool submit = true, bool maximumDurationReached = false, bool canceled = false}) async {
    _held = false;
    _maximumDurationTimer?.cancel();
    _maximumDurationTimer = null;
    if (!_recording) return;
    _recording = false;
    final api = _recordingApi;
    _recordingApi = null;
    if (!submit) {
      _acceptingAudio = false;
      _bytes.clear();
    }
    if (mounted) setState(() {});
    try {
      try {
        await _recorder.stop();
      } finally {
        _acceptingAudio = false;
        await _subscription?.cancel();
        _subscription = null;
      }
      if (maximumDurationReached && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('录音已达 59 秒上限，已自动停录并开始识别')));
      }
      if (!submit) {
        if (canceled && mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('录音已取消')));
        return;
      }
      final pcm = _bytes.takeBytes();
      if (!mounted || api == null || !identical(widget.api, api)) return;
      if (pcm.isEmpty) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('未录到声音，请按住后再说话')));
        return;
      }
      final validPcm = pcm.length.isEven ? pcm : pcm.sublist(0, pcm.length - 1);
      if (validPcm.isEmpty) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('未录到完整语音片段，请按住后再说话')));
        return;
      }
      final response = await api.postAudio(validPcm);
      if (response.statusCode != 200) throw StateError('识别失败（${response.statusCode}）');
      final result = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      final recognized = (result['text'] as String? ?? '').trim();
      if (recognized.isEmpty) {
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('未识别到有效语音')));
        return;
      }
      if (mounted && identical(widget.api, api)) widget.onText(recognized);
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('语音识别失败：$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  void dispose() {
    _held = false;
    _maximumDurationTimer?.cancel();
    _maximumDurationTimer = null;
    _acceptingAudio = false;
    final startCompletion = _startCompletion?.future;
    final wasRecording = _recording;
    _recording = false;
    _recordingApi = null;
    _bytes.clear();
    final subscription = _subscription;
    _subscription = null;
    unawaited(() async {
      await subscription?.cancel();
      if (startCompletion != null) await startCompletion;
      if (wasRecording) await _recorder.stop();
      await _recorder.dispose();
    }());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => GestureDetector(
    onLongPressStart: widget.enabled ? (_) => _start() : null,
    onLongPressEnd: widget.enabled ? (_) => _stop() : null,
    onLongPressCancel: widget.enabled ? () => unawaited(_stop(submit: false, canceled: true)) : null,
    child: Chip(label: Text(_recording ? '松开发送识别' : _busy ? '正在识别' : '按住说话')),
  );
}
