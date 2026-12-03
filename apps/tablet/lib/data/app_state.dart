import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data' as typed;
import 'dart:ui' as image_codec;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'android_ink.dart';
import 'api.dart';
import 'card_store.dart';
import 'models.dart';
import 'live_events.dart';
import 'offline_reader_cache.dart';
import 'pencil_kit.dart';
import 'reader_notes.dart';

/// App 从打开到进入本局要经过的几步。每一步都是一整屏，不在同一页里插提示。
enum Stage { connect, waitingStory, preparing, pickRole, inGame }

enum NightMode { off, dim, invert }

enum Section { book, cards, talk, handbook, scratchpad }

class _ReadingProgressIdentity {
  const _ReadingProgressIdentity({
    required this.sessionId,
    required this.generation,
    required this.roleId,
    required this.claimEpoch,
    required this.transitionEpoch,
    required this.instanceId,
  });

  static _ReadingProgressIdentity? parse(Object? raw) {
    if (raw is! Map<String, dynamic>) return null;
    final sessionId = raw['sessionId'];
    final generation = raw['generation'];
    final roleId = raw['roleId'];
    final claimEpoch = raw['claimEpoch'];
    final transitionEpoch = raw['transitionEpoch'];
    final instanceId = raw['instanceId'];
    if (sessionId is! String || generation is! int || roleId is! String ||
        claimEpoch is! int || transitionEpoch is! int || instanceId is! String) {
      return null;
    }
    return _ReadingProgressIdentity(
      sessionId: sessionId,
      generation: generation,
      roleId: roleId,
      claimEpoch: claimEpoch,
      transitionEpoch: transitionEpoch,
      instanceId: instanceId,
    );
  }

  final String sessionId;
  final int generation;
  final String roleId;
  final int claimEpoch;
  final int transitionEpoch;
  final String instanceId;

  Map<String, Object?> toJson() => {
        'sessionId': sessionId,
        'generation': generation,
        'roleId': roleId,
        'claimEpoch': claimEpoch,
        'transitionEpoch': transitionEpoch,
        'instanceId': instanceId,
      };
}

/// 离线缺失资源由现有图片错误界面显示，不访问网络或原型假图。
class _OfflineUnavailableImage extends ImageProvider<_OfflineUnavailableImage> {
  const _OfflineUnavailableImage();

  @override
  Future<_OfflineUnavailableImage> obtainKey(ImageConfiguration configuration) =>
      Future.error(StateError('资源未获得授权或未完成离线缓存。'));
}

/// App 的全部状态。连上电脑后（[api] 不为空）数据都来自 /tablet/* 接口；
/// 没连电脑时用 assets/fixtures 的假数据，给原型调试抽屉和 flutter test 用。
class AppState extends ChangeNotifier {
  static const pollEvery = Duration(seconds: 2);
  LiveEvents? _liveEvents;
  bool _liveRefreshPending = false;

  void _onLiveEvent() {
    if (_pollingForToken == _connectToken) {
      _liveRefreshPending = true;
    } else {
      unawaited(poll());
    }
  }
  List<Role> floorQueue = [];

  Future<void> changeFloor(String action) async {
    final client = api;
    if (client == null) return;
    try {
      final response = await client.post('/tablet/floor/$action');
      if (response.statusCode == 200) await refreshNow();
    } catch (_) {}
  }

  void _startPolling() {
    _poller ??= Timer.periodic(pollEvery, (_) => poll());
  }

  TabletApi? api;
  String serverAddress = ''; // 连上后记下真地址
  int rolePageCount = 12;
  int handbookPageCount = 4;
  int truthPageCount = 0;
  bool truthUnlocked = false;
  bool viewingTruthInHandbook = false;
  int truthPage = 1;
  bool isAdmin = false;
  bool speakerAll = false;
  bool hasVotedThisPhase = false;
  String? _lastVotePhaseKey;

  late Catalog catalog;
  late RoleBook book;
  late TableUi ui;
  final List<PublicMessage> messages = [];
  final ReaderNotes readerNotes = ReaderNotes();
  final AndroidInkController androidInk = AndroidInkController();
  final Map<String, CardViewState> cardViews = {};
  final Map<String, CardViewState> _lastServerCardViews = {};
  final Map<String, int> _cardViewLocalSeq = {};
  final Map<String, ({bool seen, bool? showBack})> _queuedCardViewIntents = {};
  final Map<String, Future<void>> _inFlightCardViewWorkers = {};
  int _cardViewEpoch = 0;
  int _nextSequence = 0;
  String? _sessionId;
  int? _generation;
  _ReadingProgressIdentity? _readingProgressIdentity;

  String? get sessionId => _sessionId;

  /// 原生 PencilKit 笔迹使用的本局键（含 generation，重开本局也能区分）。
  String get pencilSessionKey => '${_sessionId ?? 'prototype-session'}_${_generation ?? catalog.generation}';

  /// 原生 PencilKit 笔迹使用的角色键。
  String get pencilRoleKey => myRoleId ?? catalog.mine ?? 'prototype-role';

  /// iPad 系统 PKToolPicker 工具板可见状态。
  bool pencilToolPickerVisible = false;

  /// 草稿本页数、当前页与各页背景样式（换局时清空重置）。
  int scratchpadPageCount = 1;
  int scratchpadPage = 1;
  final Map<int, DraftPaperStyle> _scratchpadStyles = {};

  DraftPaperStyle scratchpadStyleFor(int pageNum) =>
      _scratchpadStyles[pageNum] ?? DraftPaperStyle.blank;

  /// 角色本、手册、线索右侧的草稿面板：开着没开、占屏幕多宽，每台平板各记各的。
  static const scratchPanelMin = 0.25;
  static const scratchPanelMax = 0.6;
  bool scratchPanelOpen = false;
  double scratchPanelFraction = 1 / 3;

  void toggleScratchPanel() {
    scratchPanelOpen = !scratchPanelOpen;
    unawaited(_savePref((p) => p.setBool('localdm.scratchPanelOpen', scratchPanelOpen)));
    notifyListeners();
  }

  void setScratchPanelFraction(double f) {
    final next = f.clamp(scratchPanelMin, scratchPanelMax);
    if (next == scratchPanelFraction) return;
    scratchPanelFraction = next;
    notifyListeners();
  }

  /// 拖完才存一次，拖动过程中不反复写盘。
  void saveScratchPanelFraction() =>
      unawaited(_savePref((p) => p.setDouble('localdm.scratchPanelFraction', scratchPanelFraction)));

  Future<void> _savePref(Future<bool> Function(SharedPreferences) write) async {
    try {
      await write(await SharedPreferences.getInstance());
    } catch (_) {}
  }

  void setPencilToolPickerVisible(bool visible) {
    if (pencilToolPickerVisible == visible) return;
    pencilToolPickerVisible = visible;
    unawaited(PencilKitBridge.setToolPickerVisible(visible));
    notifyListeners();
  }

  int addScratchpadPage() {
    scratchpadPageCount += 1;
    scratchpadPage = scratchpadPageCount;
    notifyListeners();
    return scratchpadPage;
  }

  void setScratchpadPage(int p) {
    final next = p.clamp(1, scratchpadPageCount);
    if (scratchpadPage == next) return;
    scratchpadPage = next;
    notifyListeners();
  }

  void setScratchpadStyle(int pageNum, DraftPaperStyle style) {
    if (_scratchpadStyles[pageNum] == style) return;
    _scratchpadStyles[pageNum] = style;
    notifyListeners();
  }

  void resetScratchpad() {
    scratchpadPageCount = 1;
    scratchpadPage = 1;
    _scratchpadStyles.clear();
  }

  /// 批注和侧边笔记只保存在本设备，严格按本局及所认领角色隔离。
  Future<void> bindReaderNotes() => readerNotes.bind(
        _sessionId ?? 'prototype-session',
        myRoleId ?? catalog.mine ?? 'prototype-role',
      );
  int get cardViewEpoch => _cardViewEpoch;
  Timer? _poller;
  int _connectToken = 0;
  int? _pollingForToken;
  bool _bookReloadPending = false;
  bool claiming = false;

  Stage stage = Stage.connect;
  String? myRoleId;
  Section section = Section.book;

  int page = 1; // 角色本当前原稿页（1 起）
  int handbookPage = 1;
  // 已按住翻开的原稿页数：后面的页盖着，只能按顺序翻开（与网页端 TabletSpikeState.OpenedPages 同规则）。
  int openedPages = 0;
  bool textMode = false;
  bool immersive = false; // 阅读时隐藏导航栏与控件
  double fontSize = 19;
  int textOffset = 0; // 文字版读到的位置：占全文的万分之几，字号变了也能回到大致同处
  double lineSpacing = 1.95;
  NightMode night = NightMode.dim;
  ThemeModePref themePref = ThemeModePref.dark;

  bool online = true;
  int reconnectAttempt = 0;
  // 测试诊断：保留上次轮询的异常，避免 catch 吞掉根因；不输出到 UI 或日志。
  @visibleForTesting
  Object? debugLastPollError;
  bool hostSpeaking = false;
  bool hostBusy = false;

  /// 最近一次没连上的原因；连上后清空。
  LinkFailure? linkFailure;

  /// 连不上时给人看的原因和做法。
  String get linkFailureText {
    final at = serverAddress;
    final ios = !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;
    return switch (linkFailure) {
      LinkFailure.timeout => '电脑 6 秒没回应（可能正忙或 Wi-Fi 不稳），正在自动重试。一直这样：看电脑上软件是否还开着。',
      LinkFailure.refused => '$at 上的平板服务没开。请确认电脑上软件开着；电脑左下角平板入口显示的地址和 $at 不一样时，点「重新扫码」。',
      LinkFailure.unreachable => ios
          ? '找不到 $at。请确认平板和电脑连同一个 Wi-Fi，并在 iPad「设置 › 隐私与安全性 › 本地网络」里打开「绘合·Paletale」。'
          : '找不到 $at。请确认平板和电脑连同一个 Wi-Fi（电脑开了热点时连电脑热点）。',
      LinkFailure.notLocalDm => '$at 不是本软件的平板服务，可能地址变了。请重新扫电脑上的二维码。',
      _ => ios
          ? '连不上 $at。请确认同一 Wi-Fi，并在 iPad「设置 › 隐私与安全性 › 本地网络」里打开「绘合·Paletale」开关，或重新扫码。'
          : '连不上 $at。请确认平板和电脑在同一 Wi-Fi，或重新扫码。',
    };
  }

  /// 线索卡本地存档与准备进度：[cardsPrepared] / [cardsToPrepare]，两者相等就是都准备好了。
  CardStore cardStore = CardStore();
  OfflineReaderCache readerCache = OfflineReaderCache();
  Map<String, dynamic>? _confirmedReaderBook;
  Map<String, dynamic>? _confirmedReaderCatalog;
  String? _readerCacheIdentity;
  String? _readerCacheRevision;
  String? _readerCardVersions;
  bool _checkingReaderCache = false;
  bool _readerAuthorizationPending = false;
  bool get readerAuthorizationPending => _readerAuthorizationPending;
  bool get readerCacheBusy => readerCache.busy || _checkingReaderCache;
  Set<String> _readerCachePaths = {};
  int _readerCacheEpoch = 0;
  bool _catalogConfirmedSinceConnect = false;
  bool _readerSnapshotRestored = false;
  bool get readerCacheAvailable => _readerCacheIdentity != null;
  bool get readerCacheCanPrepare => online && api != null && readerCacheAvailable && !_readerAuthorizationPending;
  int cardsPrepared = 0;
  int cardsToPrepare = 0;
  bool _preparingCards = false;
  Set<String> _keptCardKeys = const {};
  int unreadTalk = 0;
  bool curtain = false;
  bool nextClaimTaken = false;
  String? pendingToast;
  bool showDebug = false; // 正式版默认不出现；仅带原型网址参数（stage= 或 debug=1 且无 clean=1）时出现
  String? pendingSheet; // 原型网址参数：进来就打开 phase / reading / role 面板

  Future<void> load() async {
    Future<Map<String, dynamic>> read(String name) async =>
        jsonDecode(await rootBundle.loadString('assets/fixtures/$name.json')) as Map<String, dynamic>;
    catalog = Catalog.fromJson(await read('catalog'));
    // 合成服务没有带背面的卡；原型给三张配上假背面，好看翻面。
    for (final c in catalog.cards) {
      c.hasBack = const {'card-1', 'card-3', 'card-5'}.contains(c.cardId);
    }
    book = RoleBook.fromJson(await read('role_book'));
    ui = TableUi.fromJson(await read('ui'));
    final pub = await read('public');
    messages.addAll([for (final m in pub['messages'] as List) PublicMessage.fromJson(m)]);
    final progress = (await read('role_progress'))['settings'] as Map<String, dynamic>;
    fontSize = (progress['fontSize'] as num).toDouble();
    lineSpacing = double.parse(progress['lineSpacing'] as String);
    textMode = progress['preferText'] as bool;
    page = progress['sourcePageNumber'] as int;
    // 合成服务有一个角色已被别人占着，选角色页才有「已被认领」可看。
    catalog.claimedRoles.add('role-2');
  }

  /// 真机启动时恢复草稿面板的开关和宽度。
  Future<void> loadLocalPrefs() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      scratchPanelOpen = prefs.getBool('localdm.scratchPanelOpen') ?? false;
      scratchPanelFraction = (prefs.getDouble('localdm.scratchPanelFraction') ?? scratchPanelFraction)
          .clamp(scratchPanelMin, scratchPanelMax);
    } catch (_) {}
  }

  /// 原型专用：网页版用网址参数直达某一屏，例如 ?stage=inGame&section=cards&page=3。
  void applyLink(Map<String, String> q) {
    stage = Stage.values.where((s) => s.name == q['stage']).firstOrNull ?? stage;
    section = Section.values.where((s) => s.name == q['section']).firstOrNull ?? section;
    night = NightMode.values.where((s) => s.name == q['night']).firstOrNull ?? night;
    themePref = ThemeModePref.values.where((s) => s.name == q['theme']).firstOrNull ?? themePref;
    page = int.tryParse(q['page'] ?? '') ?? page;
    textMode = q['text'] == '1' || (q['text'] == null && textMode);
    immersive = q['immersive'] == '1';
    online = q['offline'] != '1';
    hostSpeaking = q['speaking'] == '1';
    pendingSheet = q['sheet'];
    showDebug = (q.containsKey('stage') || q['debug'] == '1') && q['clean'] != '1';
    if (showDebug && serverAddress.isEmpty) serverAddress = '192.168.1.23:5188';
    if (q['unread'] != null) unreadTalk = int.parse(q['unread']!);
    openedPages = int.tryParse(q['opened'] ?? '') ?? page;
    if (stage == Stage.inGame) {
      myRoleId = 'role-3';
      catalog.claimedRoles.add('role-3');
    }
  }

  Role? get myRole => catalog.roles.where((r) => r.roleId == myRoleId).firstOrNull;

  /// 把扫码或手输的地址整理成 `host:port`（没带端口时默认补 5188，忽略后面的路径）。
  static String normalizeAddress(String raw) {
    final s = raw.trim();
    if (s.isEmpty) return '';
    final withScheme = s.contains('://') ? s : 'http://$s';
    final uri = Uri.tryParse(withScheme);
    if (uri == null || uri.host.isEmpty) return '';
    final host = uri.host.contains(':') ? '[${uri.host}]' : uri.host;
    final port = uri.hasPort ? uri.port : 5188;
    return '$host:$port';
  }

  /// 连上电脑：地址存在本机，之后每 2 秒问一次电脑现在是什么状态。
  Future<void> connect(String address) async {
    final trimmed = normalizeAddress(address);
    if (trimmed.isEmpty) return;
    final token = ++_connectToken;
    _readerAuthorizationPending = false;
    _resetReaderAuthorization(forget: false);
    _catalogConfirmedSinceConnect = false;
    _liveEvents?.close();
    _liveEvents = null;
    _liveRefreshPending = false;
    floorQueue = [];
    _poller?.cancel();
    _poller = null;
    api?.close();
    api = null;

    // 同步切到等待页：让网页版首帧直接画等待页，不挂载扫码框触发相机权限弹窗。
    serverAddress = trimmed;
    showDebug = false;
    page = 1;
    handbookPage = 1;
    openedPages = 0;
    myRoleId = null;
    _bookReloadPending = false;
    ui = TableUi.waiting();
    messages.clear();
    _resetCardViews();
    _nextSequence = 0;
    _sessionId = null;
    _generation = null;
    online = false; // 第一次问到电脑之前不说「已连上」
    reconnectAttempt = 0;
    stage = Stage.waitingStory;
    notifyListeners();

    final deviceId = await TabletApi.deviceId();
    if (token != _connectToken) return;
    final deviceSecret = await TabletApi.deviceSecret();
    if (token != _connectToken) return;
    await TabletApi.saveAddress(trimmed);
    if (token != _connectToken) return;

    api = TabletApi(Uri.parse('http://$trimmed/'), deviceId, null, deviceSecret);
    await poll();
    if (token != _connectToken) return;
    if (!online && !_catalogConfirmedSinceConnect && linkFailure != LinkFailure.notLocalDm) {
      await _restoreReaderSnapshot(api!, token);
    }
    if (token != _connectToken) return;
    _poller?.cancel();
    _startPolling();
    final client = api!;
    _liveEvents = LiveEvents(client.base, client.device, () {
      _poller?.cancel();
      _poller = null;
    }, _startPolling, _onLiveEvent, client.secret)..start();
  }

  /// 断开当前电脑，回到扫码/输地址页。
  Future<void> disconnect() async {
    _liveEvents?.close();
    _liveEvents = null;
    _readerAuthorizationPending = false;
    _resetReaderAuthorization();
    ++_connectToken;
    _poller?.cancel();
    _poller = null;
    api?.close();
    api = null;
    await TabletApi.clearAddress();
    myRoleId = null;
    unawaited(readerNotes.bind(null, null));
    openedPages = 0;
    page = 1;
    handbookPage = 1;
    _resetCardViews();
    _bookReloadPending = false;
    online = true;
    reconnectAttempt = 0;
    stage = Stage.connect;
    notifyListeners();
  }

  /// 切回前台时主动刷新一次。
  Future<void> refreshNow() => poll();

  @override
  void dispose() {
    _liveEvents?.close();
    _liveEvents = null;
    _resetReaderAuthorization(forget: false);
    ++_connectToken;
    _poller?.cancel();
    _poller = null;
    api?.close();
    api = null;
    readerNotes.dispose();
    androidInk.dispose();
    super.dispose();
  }

  @visibleForTesting
  Future<void> poll() async {
    final api = this.api;
    final token = _connectToken;
    if (api == null || _pollingForToken == token) return;
    _pollingForToken = token;
    try {
      final cat = await api.json('/tablet/catalog');
      // 等回来时可能已换了电脑或断开：旧连接的结果不能写进新状态。
      if (token != _connectToken || !identical(api, this.api)) return;
      if (cat == null) throw StateError('catalog');
      _catalogConfirmedSinceConnect = true;
      final wasOffline = !online;
      if (wasOffline && _readerCacheIdentity != null) {
        _readerAuthorizationPending = true;
        // 已重新接触服务端：旧的离线授权不再作为当前授权。先撤销可见性，
        // 再等待完整角色书与版本确认，防止中途失败时回退到旧资源。
        ++_readerCacheEpoch;
        readerCache.invalidate();
        _checkingReaderCache = true;
        notifyListeners();
        try {
          await readerCache.forgetSnapshot(api.base.toString(), api.device);
        } finally {
          if (token == _connectToken && identical(api, this.api)) _checkingReaderCache = false;
        }
        if (token != _connectToken || !identical(api, this.api)) return;
      }
      final previousTitle = catalog.storyTitle;
      final previousGen = _generation;
      catalog = Catalog.fromJson(cat);
      _confirmedReaderCatalog = cat;
      _generation = catalog.generation;
      final genChanged = previousGen != null && previousGen != catalog.generation;
      if (genChanged) {
        _resetReaderAuthorization();
        _confirmedReaderCatalog = cat;
        // 重新开始本局沿用同一个存档 ID、序号从 1 重数：只看 sessionId 认不出来，旧对话和读取位置要在这里清掉。
        messages.clear();
        _resetCardViews();
        _nextSequence = 0;
        unreadTalk = 0;
        hasVotedThisPhase = false;
        _lastVotePhaseKey = null;
        if (catalog.sessionId != null) {
          _sessionId = catalog.sessionId!.isEmpty ? null : catalog.sessionId;
        }
        resetScratchpad();
        unawaited(PencilKitBridge.clearSession(keepSessionKey: pencilSessionKey));
        androidInk.clearOtherSessions(pencilSessionKey);
      } else {
        _syncSessionId(catalog.sessionId);
      }
      _mergeCardViews(catalog.cardViews, authoritative: catalog.hasCardViews);
      if (catalog.storyState == 'None') {
        _leaveRole(Stage.waitingStory);
      } else if (catalog.storyState == 'Preparing') {
        _leaveRole(Stage.preparing);
      } else if (stage == Stage.waitingStory || stage == Stage.preparing || previousTitle != catalog.storyTitle || genChanged || _bookReloadPending || _readerSnapshotRestored || (wasOffline && _confirmedReaderBook != null)) {
        // 电脑上换了剧本、重新开始本局、或刚准备好：认领还在（App 重启）就直接回到阅读页，否则回选角色页。
        _bookReloadPending = true;
        final loaded = await _loadBook(api);
        if (token != _connectToken || !identical(api, this.api)) return;
        _bookReloadPending = false;
        if (loaded) {
          stage = Stage.inGame;
        } else {
          _leaveRole(Stage.pickRole);
        }
      } else if (stage == Stage.inGame && (catalog.mine == null ? !catalog.claimedRoles.contains(myRoleId) : catalog.mine != myRoleId)) {
        _leaveRole(Stage.pickRole); // 电脑上释放了这个角色，或已被别的设备认走
      }
      if (token != _connectToken || !identical(api, this.api)) return;
      isAdmin = catalog.isAdmin;
      if (!isAdmin) speakerAll = false;
      if (stage == Stage.inGame) {
        await _pollTable(api);
        if (token != _connectToken || !identical(api, this.api)) return;
        await _flushQueuedCardViews(api);
      }
      if (token != _connectToken || !identical(api, this.api)) return;
      unawaited(_prepareCards(api));
      linkFailure = null;
      reconnectAttempt = 0;
      debugLastPollError = null;
      if (!online) {
        online = true;
      }
      if (stage == Stage.inGame) {
        await _syncReaderCache(api, forceRefresh: wasOffline || _readerSnapshotRestored);
      }
      if (token != _connectToken || !identical(api, this.api)) return;
      _readerSnapshotRestored = false;
      _readerAuthorizationPending = false;
      notifyListeners();
    } catch (error) {
      if (token != _connectToken || !identical(api, this.api)) return; // 旧连接出错与新连接无关
      debugLastPollError = error;
      linkFailure = classifyLinkFailure(error);
      reconnectAttempt++;
      if (online && reconnectAttempt >= 3) {
        online = false;
        readerCache.cancel();
      }
      notifyListeners();
      // 连续失败时丢弃可能失效的 keep-alive 连接；下一轮 poll 使用新客户端。
      if (reconnectAttempt >= 2 && reconnectAttempt % 3 == 2 && serverAddress.isNotEmpty && identical(api, this.api)) {
        this.api = TabletApi(api.base, api.device, null, api.secret);
        api.close();
        ++_connectToken; // 旧网络请求结果不得覆盖重建后的状态。
      }
    } finally {
      if (_pollingForToken == token) _pollingForToken = null;
      if (_liveRefreshPending && token == _connectToken) {
        _liveRefreshPending = false;
        unawaited(poll());
      }
    }
  }

  bool _syncSessionId(String? incomingSessionId) {
    if (incomingSessionId == null) return false;
    if (incomingSessionId.isEmpty) {
      if (_sessionId != null) {
        _resetReaderAuthorization();
        _resetCardViews();
        _sessionId = null;
        messages.clear();
        unreadTalk = 0;
        _nextSequence = 0;
        return true;
      }
      return false;
    }
    if (_sessionId == incomingSessionId) return false;
    // 切局先立即隐藏上一局角色笔记，异步再加载新身份。
    unawaited(readerNotes.bind(null, null));
    final switchedFromKnown = _sessionId != null;
    if (switchedFromKnown) {
      _resetReaderAuthorization();
      _resetCardViews();
    }
    final resetMessages = switchedFromKnown || _nextSequence != 0;
    _sessionId = incomingSessionId;
    if (switchedFromKnown) {
      resetScratchpad();
      unawaited(PencilKitBridge.clearSession(keepSessionKey: pencilSessionKey));
      androidInk.clearOtherSessions(pencilSessionKey);
    }
    if (resetMessages) {
      messages.clear();
      unreadTalk = 0;
      _nextSequence = 0;
      return true;
    }
    return false;
  }

  Future<void> _pollTable(TabletApi api) async {
    // 公共消息与桌面 UI 并行读取，缩短一次完整轮询占用的连接时长。
    final results = await Future.wait([
      api.json('/tablet/public?after=$_nextSequence'),
      api.json('/tablet/ui'),
      api.json('/tablet/floor'),
    ]);
    final pub = results[0];
    if (!identical(api, this.api)) return;
    final floor = results[2];
    if (floor != null && floor['queue'] is List) {
      final roles = {for (final role in catalog.roles) role.roleId: role};
      floorQueue = [for (final entry in floor['queue'] as List) if (roles[(entry as Map)['roleId']] != null) roles[entry['roleId']]!];
    }
    if (pub != null) {
      final resetNeeded = _syncSessionId(pub['sessionId'] as String?);
      _mergeCardViews(Catalog.parseCardViews(pub['cardViews']), authoritative: pub['cardViews'] is Map);
      if (!resetNeeded) {
        final fresh = [for (final m in pub['messages'] as List) PublicMessage.fromJson(m)];
        messages.addAll(fresh);
        if (fresh.isNotEmpty && section != Section.talk) unreadTalk += fresh.length;
        _nextSequence = pub['nextSequence'] as int;
      }
      final host = pub['host'] as Map<String, dynamic>;
      hostBusy = host['busy'] as bool;
      hostSpeaking = host['speaking'] as bool;
    }
    final table = results[1];
    if (!identical(api, this.api)) return;
    ui = table != null ? TableUi.fromJson(table) : TableUi.waiting();
    final voteKey = '${ui.contentGeneration}::${ui.sessionId}::${ui.voteRoundId ?? '${ui.phaseId}:${ui.revision}'}';
    if (_lastVotePhaseKey != voteKey) {
      hasVotedThisPhase = false;
    }
    if (ui.reviewUnlocked && !truthUnlocked) {
      _bookReloadPending = true;
    }
  }

  void _leaveRole(Stage next) {
    if (stage == Stage.connect) return;
    _readerAuthorizationPending = false;
    _resetReaderAuthorization();
    myRoleId = null;
    _readingProgressIdentity = null;
    openedPages = 0;
    page = 1;
    handbookPage = 1;
    textOffset = 0;
    _bookReloadPending = false;
    _resetCardViews();
    ui = TableUi.waiting();
    stage = next;
  }

  /// 取本人角色本和阅读进度；没认领（404）返回 false。
  Future<bool> _loadBook(TabletApi api) async {
    _readingProgressIdentity = null;
    final j = await api.json('/tablet/role/book');
    if (j == null || !identical(api, this.api)) return false;
    book = RoleBook.fromJson(j);
    myRoleId = j['roleId'] as String;
    unawaited(bindReaderNotes());
    rolePageCount = j['sourcePageCount'] as int;
    handbookPageCount = (j['publicHandbookPageCount'] as int?) ?? (j['handbookPageCount'] as int? ?? 0);
    truthUnlocked = j['truthUnlocked'] as bool? ?? false;
    truthPageCount = truthUnlocked ? ((j['truthPageCount'] as int?) ?? 0) : 0;
    if (!truthUnlocked || truthPageCount == 0) {
      viewingTruthInHandbook = false;
    }
    handbookPage = handbookPage.clamp(1, handbookPageCount < 1 ? 1 : handbookPageCount);
    truthPage = truthPage.clamp(1, truthPageCount < 1 ? 1 : truthPageCount);
    openedPages = j['openedPages'] as int;
    if (handbookPageCount == 0 && truthPageCount == 0 && section == Section.handbook) {
      section = Section.book;
    }
    final progress = await api.json('/tablet/role/progress');
    final settings = progress?['settings'] as Map<String, dynamic>?;
    if (!identical(api, this.api)) return false;
    final progressIdentity = _ReadingProgressIdentity.parse(progress?['identity']);
    _readingProgressIdentity = progressIdentity != null &&
            progressIdentity.roleId == myRoleId &&
            progressIdentity.sessionId == (_sessionId ?? '') &&
            progressIdentity.generation == _generation
        ? progressIdentity
        : null;
    textOffset = (progress?['characterOffset'] as num?)?.toInt() ?? 0;
    if (settings != null) {
      fontSize = (settings['fontSize'] as num).toDouble();
      lineSpacing = double.tryParse(settings['lineSpacing'] as String) ?? lineSpacing;
      textMode = rolePageCount == 0 ? true : (settings['preferText'] as bool);
      page = (settings['sourcePageNumber'] as int).clamp(1, rolePageCount < 1 ? 1 : rolePageCount);
      if (page > 1 && !textMode) pendingToast = '已回到第 $page 页，上次读到这里';
    } else if (rolePageCount == 0) {
      textMode = true;
    }
    _confirmedReaderBook = j;
    return true;
  }

  /// 原稿页、卡面的图片：连着电脑走接口，原型走打包进 App 的假图。
  /// 不同剧本、角色、局的原稿共用同一路径，Flutter 按网址缓存解码后的图，所以网址带上这三样，换了就不会拿到旧图。
  /// 线索卡卡面：本地存过就读本地文件，否则照旧走网络。
  ImageProvider cardImage(String cardId, String side) {
    if (_readerAuthorizationPending) return const _OfflineUnavailableImage();
    if (api != null && !online) {
      final path = '/tablet/cards/${Uri.encodeComponent(cardId)}/$side';
      return readerCache.image(path) ?? const _OfflineUnavailableImage();
    }
    final key = _cardKey(cardId, side);
    return (key == null ? null : cardStore.image(key)) ?? image('/tablet/cards/${Uri.encodeComponent(cardId)}/$side', 'assets/fake/${cardId}_$side.jpg');
  }

  /// iPad 原生画布用：卡面本地文件的 file:// 网址；不是卡面或还没存就返回 null。
  String? localCardUrl(String apiPath) {
    if (_readerAuthorizationPending) return null;
    if (api != null && !online) return readerCache.fileUrl(apiPath);
    final m = RegExp(r'^/tablet/cards/([^/]+)/(front|back)$').firstMatch(apiPath);
    if (m == null) return null;
    final key = _cardKey(Uri.decodeComponent(m.group(1)!), m.group(2)!);
    return key == null ? null : cardStore.fileUrl(key);
  }

  String? _cardKey(String cardId, String side) {
    final card = catalog.cards.where((c) => c.cardId == cardId).firstOrNull;
    final hash = side == 'back' ? card?.backHash : card?.frontHash;
    return hash == null ? null : '$cardId|$side|$hash';
  }

  /// 把全部已放出的卡面存到平板上：每批 3 张，失败的下次轮询再补。只有一个在跑。
  Future<void> _prepareCards(TabletApi api) async {
    if (_preparingCards || !cardStore.supported) return;
    _preparingCards = true;
    try {
      await cardStore.open();
      final all = <String>{};
      final missing = <(String, String)>[];
      var total = 0;
      for (final card in catalog.cards) {
        for (final side in ['front', if (card.hasBack) 'back']) {
          final key = _cardKey(card.cardId, side);
          if (key == null) continue;
          all.add(key);
          if (!card.isAvailable) continue;
          total++;
          if (!cardStore.has(key)) missing.add((key, '/tablet/cards/${Uri.encodeComponent(card.cardId)}/$side'));
        }
      }
      // 电脑换剧本、材料准备中时目录会短暂为空：空的不清理，免得把存好的卡全删了。
      if (all.isNotEmpty && !setEquals(all, _keptCardKeys)) {
        await cardStore.keepOnly(all);
        _keptCardKeys = all;
      }
      cardsToPrepare = total;
      cardsPrepared = total - missing.length;
      notifyListeners();
      for (var i = 0; i < missing.length; i += 3) {
        await Future.wait(missing.skip(i).take(3).map((item) async {
          try {
            final bytes = await api.imageBytes(item.$2);
            if (bytes == null) return;
            await cardStore.save(item.$1, bytes);
            cardsPrepared++;
          } catch (_) {}
        }));
        if (!identical(api, this.api)) return;
        notifyListeners();
      }
    } catch (_) {
      // 存储出错不影响看卡：照旧走网络。
    } finally {
      _preparingCards = false;
    }
  }

  ImageProvider image(String apiPath, String fakeAsset) {
    final client = api;
    if (client == null) return AssetImage(fakeAsset);
    if (!online) return readerCache.image(apiPath) ?? const _OfflineUnavailableImage();
    return client.image('$apiPath?v=${Uri.encodeQueryComponent('${catalog.storyTitle}|${catalog.generation}|${catalog.sessionId ?? _sessionId}|$myRoleId')}');
  }

  void go(Stage s) {
    stage = s;
    notifyListeners();
    // 原型没有真电脑：等待页几秒后自己往下走，模拟主持人开了剧本、材料准备好。
    final next = {Stage.waitingStory: Stage.preparing, Stage.preparing: Stage.pickRole}[s];
    if (next != null && showDebug && api == null) {
      Timer(const Duration(seconds: 3), () {
        if (stage == s) go(next);
      });
    }
  }

  /// POST /tablet/claim：成功返回 null，否则返回给玩家看的原因。
  /// 网络断在半路时电脑可能已经记下认领：这个角色在选角页仍可点（见 [ownsOrFree]），再点一次就进得去。
  Future<String?> claim(String roleId) async {
    if (claiming) return null;
    claiming = true;
    notifyListeners();
    try {
      final api = this.api;
      if (api != null) {
        try {
          final response = await api.post('/tablet/claim?roleId=${Uri.encodeQueryComponent(roleId)}');
          if (!identical(api, this.api)) return null;
          if (response.statusCode == 409) {
            catalog.claimedRoles.add(roleId);
            notifyListeners();
            return '刚被别人选走了，换一个吧';
          }
          if (response.statusCode != 200 || !await _loadBook(api)) {
            if (!identical(api, this.api)) return null;
            return '没选上，请再点一次';
          }
          if (!identical(api, this.api)) return null;
          stage = Stage.inGame;
          notifyListeners();
          return null;
        } catch (_) {
          if (!identical(api, this.api)) return null;
          return '没连上电脑，请再点一次';
        }
      }
      await Future<void>.delayed(const Duration(milliseconds: 450));
      if (this.api != null) return null;
      if (nextClaimTaken || catalog.claimedRoles.contains(roleId)) {
        nextClaimTaken = false;
        catalog.claimedRoles.add(roleId);
        notifyListeners();
        return '刚被别人选走了，换一个吧';
      }
      catalog.claimedRoles.add(roleId);
      myRoleId = roleId;
      unawaited(bindReaderNotes());
      openedPages = 0;
      stage = Stage.inGame;
      notifyListeners();
      return null;
    } finally {
      claiming = false;
      notifyListeners();
    }
  }

  /// 选角页上能点的角色：没人认领，或电脑记着就是本设备的。
  bool ownsOrFree(String roleId) => !catalog.claimedRoles.contains(roleId) || catalog.mine == roleId;

  /// POST /tablet/say：频次、字数、主持忙等规则都由电脑判（ADR 0007），这里只把电脑给的文案带回去。
  Future<({bool ok, String message})> say(String text, {bool asAll = false}) async {
    final api = this.api;
    if (api == null) {
      messages.add(PublicMessage(messages.length + 1, 'Player', 'PlayerSpeech', text));
      notifyListeners();
      return (ok: true, message: '已发送');
    }
    try {
      final response = await api.post('/tablet/say', {
        'text': text,
        if (asAll && isAdmin) 'speakerMode': 'all',
      });
      final j = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      final ok = j['ok'] == true;
      if (ok) {
        hostBusy = true; // 下一轮轮询前就把发送键灰掉，免得连点
        notifyListeners();
      }
      return (ok: ok, message: j['message'] as String? ?? '没发出去，请再试一次');
    } catch (_) {
      return (ok: false, message: '没连上电脑，请稍后再发');
    }
  }

  Future<({bool ok, String message})> executeFlow(
    String kind, {
    String? sessionId,
    int? contentGeneration,
    String? phaseId,
    int? expectedRevision,
  }) async {
    final api = this.api;
    if (api == null) return (ok: false, message: '未连上电脑');
    try {
      final opId = 'flow-${DateTime.now().microsecondsSinceEpoch}';
      final response = await api.post('/tablet/flow', {
        'kind': kind,
        'operationId': opId,
        'sessionId': sessionId ?? ui.sessionId,
        'contentGeneration': contentGeneration ?? ui.contentGeneration,
        'phaseId': phaseId ?? ui.phaseId,
        'expectedRevision': expectedRevision ?? ui.revision,
      });
      final j = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      final ok = j['ok'] == true;
      if (ok) await refreshNow();
      return (ok: ok, message: j['message'] as String? ?? '操作失败');
    } catch (_) {
      return (ok: false, message: '没连上电脑，请稍后再试');
    }
  }

  Future<({bool ok, String message})> submitVote(String targetRoleId) async {
    final api = this.api;
    if (api == null) return (ok: false, message: '未连上电脑');
    try {
      final roundKey = '${ui.contentGeneration}::${ui.sessionId}::${ui.voteRoundId ?? '${ui.phaseId}:${ui.revision}'}';
      final opId = 'vote-${myRoleId ?? 'me'}-$roundKey-${DateTime.now().microsecondsSinceEpoch}';
      final response = await api.post('/tablet/vote', {
        'targetRoleId': targetRoleId,
        'operationId': opId,
        'sessionId': ui.sessionId,
        'contentGeneration': ui.contentGeneration,
        'phaseId': ui.phaseId,
        'expectedRevision': ui.revision,
        if (ui.voteRoundId != null) 'voteRoundId': ui.voteRoundId,
      });
      final j = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      final ok = j['ok'] == true;
      if (ok) {
        hasVotedThisPhase = true;
        _lastVotePhaseKey = roundKey;
        notifyListeners();
        await refreshNow();
        final sub = j['submittedCount'] ?? 0;
        final req = j['requiredCount'] ?? 0;
        return (ok: true, message: j['completed'] == true ? '全员已投完，正在汇总' : '已匿名投票（$sub/$req）');
      }
      return (ok: false, message: j['message'] as String? ?? '投票失败');
    } catch (_) {
      return (ok: false, message: '没连上电脑，请稍后再试');
    }
  }

  void setSpeakerAll(bool value) {
    if (!isAdmin) return;
    speakerAll = value;
    notifyListeners();
  }

  void setViewingTruthInHandbook(bool value) {
    if (!truthUnlocked || truthPageCount == 0) {
      viewingTruthInHandbook = false;
    } else {
      viewingTruthInHandbook = value;
    }
    notifyListeners();
  }

  void setTruthPage(int p) {
    truthPage = p.clamp(1, truthPageCount < 1 ? 1 : truthPageCount);
    notifyListeners();
  }

  void stopSpeaking() => api?.post('/tablet/say/stop').ignore();

  void release() {
    _resetReaderAuthorization();
    api?.post('/tablet/release').ignore();
    catalog.claimedRoles.remove(myRoleId);
    myRoleId = null;
    unawaited(readerNotes.bind(null, null));
    page = 1;
    handbookPage = 1;
    openedPages = 0;
    textOffset = 0;
    section = Section.book;
    immersive = false;
    curtain = false;
    _bookReloadPending = false;
    messages.clear();
    _resetCardViews();
    _nextSequence = 0;
    resetScratchpad();
    unreadTalk = 0;
    hostBusy = false;
    hostSpeaking = false;
    ui = TableUi.waiting();
    stage = Stage.pickRole;
    notifyListeners();
  }

  void select(Section s) {
    section = s;
    immersive = false;
    if (s == Section.talk) unreadTalk = 0;
    notifyListeners();
  }

  void setPage(int p) {
    page = p.clamp(1, rolePageCount < 1 ? 1 : rolePageCount);
    _saveProgress();
    notifyListeners();
  }

  /// 阅读进度存到电脑上：杀掉 App 再开，从 /tablet/role/progress 取回。
  void _saveProgress() {
    final api = this.api;
    final identity = _readingProgressIdentity;
    if (api == null || identity == null || identity.roleId != myRoleId ||
        identity.sessionId != (_sessionId ?? '') || identity.generation != _generation) {
      return;
    }
    api.post('/tablet/role/progress', {
      'characterOffset': textOffset,
      'fontSize': fontSize.round(),
      'lineSpacing': lineSpacing.toString(),
      'focusMode': false,
      'preferText': textMode,
      'sourcePageNumber': page,
      'identity': identity.toJson(),
    }).ignore();
  }

  void saveTextOffset(int v) {
    textOffset = v;
    _saveProgress();
  }

  void updateReading(VoidCallback change) {
    change();
    _saveProgress();
    notifyListeners();
  }

  /// 按住翻开：只有下一页能翻，返回是否翻开。
  bool openPage(int p) {
    final client = api;
    if (client != null && !online) return false; // 离线不能扩大最后一次确认的授权。
    if (p != openedPages + 1) return false;
    openedPages = p;
    final role = myRoleId;
    final generation = _generation;
    if (client != null) {
      // 电脑只认「下一页」：请求丢了或被拒，就退回电脑记的页数，否则后面每页都会被拒。
      // 回来时已换了电脑、角色或局，就不动新的进度。
      client.post('/tablet/role/open/$p').then<int?>((r) {
        if (r.statusCode == 200) {
          unawaited(_refreshBookAfterOpen(client, role, generation));
          return null;
        }
        return (jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>)['openedPages'] as int?;
      }).catchError((Object _) => p - 1).then((back) {
        if (back == null || !identical(client, api) || myRoleId != role || _generation != generation || openedPages < p) return;
        openedPages = back;
        notifyListeners();
      });
    }
    notifyListeners();
    return true;
  }

  Future<void> _refreshBookAfterOpen(TabletApi api, String? role, int? generation) async {
    try {
      final j = await api.json('/tablet/role/book');
      if (j == null || !identical(api, this.api) || myRoleId != role || _generation != generation) return;
      book = RoleBook.fromJson(j);
      _confirmedReaderBook = j;
      await _syncReaderCache(api);
      if (!identical(api, this.api)) return;
      notifyListeners();
    } catch (_) {}
  }

  void setHandbookPage(int p) {
    handbookPage = p.clamp(1, handbookPageCount < 1 ? 1 : handbookPageCount);
    notifyListeners();
  }

  void toggleImmersive([bool? value]) {
    final next = value ?? !immersive;
    // 收起控件时笔工具栏跟着收起（开关按钮也藏起来了），恢复时回到之前的状态。
    if (next != immersive && pencilToolPickerVisible) unawaited(PencilKitBridge.setToolPickerVisible(!next));
    immersive = next;
    notifyListeners();
  }

  void update(VoidCallback change) {
    change();
    notifyListeners();
  }

  void addHostMessage(String text) {
    messages.add(PublicMessage(messages.length + 1, 'Host', 'HostReply', text));
    if (section != Section.talk) unreadTalk++;
    notifyListeners();
  }

  /// 模拟杀掉 App 再打开：阅读位置从电脑端进度接口取回。
  void simulateRelaunch() {
    stage = Stage.inGame;
    section = Section.book;
    immersive = false;
    pendingToast = '已回到第 $page 页，上次读到这里';
    notifyListeners();
  }

  void setOnline(bool value) {
    online = value;
    if (!value) readerCache.cancel();
    reconnectAttempt = value ? 0 : 1;
    notifyListeners();
  }

  CardViewState cardView(String cardId) =>
      cardViews[cardId] ?? const CardViewState(seen: false, showBack: false);

  void _resetCardViews() {
    _cardViewEpoch++;
    cardViews.clear();
    _lastServerCardViews.clear();
    _cardViewLocalSeq.clear();
    _queuedCardViewIntents.clear();
    _inFlightCardViewWorkers.clear();
  }

  bool _isCardViewBusy(String cardId) =>
      _inFlightCardViewWorkers.containsKey(cardId) || _queuedCardViewIntents.containsKey(cardId);

  void _mergeCardViews(Map<String, CardViewState> incoming, {required bool authoritative}) {
    if (!authoritative) return;
    for (final entry in incoming.entries) {
      _lastServerCardViews[entry.key] = entry.value;
      if (_isCardViewBusy(entry.key)) continue;
      cardViews[entry.key] = CardViewState(
        seen: entry.value.seen,
        showBack: cardViews[entry.key]?.showBack ?? false,
        version: entry.value.version,
      );
    }
    for (final existingId in _lastServerCardViews.keys.toList()) {
      if (!incoming.containsKey(existingId)) {
        _lastServerCardViews.remove(existingId);
      }
    }
    for (final existingId in cardViews.keys.toList()) {
      if (!incoming.containsKey(existingId) && !_isCardViewBusy(existingId)) {
        final local = cardViews[existingId];
        if (local?.showBack == true) {
          cardViews[existingId] = const CardViewState(seen: false, showBack: true);
        } else {
          cardViews.remove(existingId);
        }
      }
    }
  }

  /// 记录线索卡的已看与正反面状态；已看过为全手动切换（可取消），无网络原型保留在内存，连电脑时按卡串行排队提交并校验版本与对局。
  Future<void> recordCardView(String cardId, {bool? seen, bool? showBack}) async {
    final card = catalog.cards.where((c) => c.cardId == cardId).firstOrNull;
    if (card == null || !card.isAvailable) return;
    final prev = cardView(cardId);
    final next = CardViewState(
      seen: seen ?? prev.seen,
      showBack: card.hasBack && (showBack ?? prev.showBack),
      version: prev.version,
    );
    if (next.seen == prev.seen && next.showBack == prev.showBack) return;

    cardViews[cardId] = next;
    // 仅 seen 写入能使旧的在途 seen 意图失效；本地翻面不得冲掉断线重试队列。
    if (next.seen != prev.seen) {
      _cardViewLocalSeq[cardId] = (_cardViewLocalSeq[cardId] ?? 0) + 1;
    }
    notifyListeners();

    // 仅共享 seen：showBack 的改变完全在本地生效，不产生网络请求。
    if (seen == null || seen == prev.seen) return;
    final api = this.api;
    if (api == null) return;

    _queuedCardViewIntents[cardId] = (seen: seen, showBack: null);

    final worker = _ensureCardViewWorker(api, cardId);
    if (worker != null) {
      await worker;
    }
  }

  /// 手动切换一张线索卡的「已看过 / 未看过」状态。
  Future<void> toggleCardSeen(String cardId) =>
      recordCardView(cardId, seen: !cardView(cardId).seen);

  Future<void>? _ensureCardViewWorker(TabletApi api, String cardId) {
    if (!_queuedCardViewIntents.containsKey(cardId)) return null;
    final sessionId = _sessionId;
    final generation = _generation;
    if (sessionId == null || sessionId.isEmpty || generation == null) {
      return null;
    }
    final existing = _inFlightCardViewWorkers[cardId];
    if (existing != null) return existing;
    late final Future<void> worker;
    worker = _drainCardViewQueue(api, cardId, () => worker);
    _inFlightCardViewWorkers[cardId] = worker;
    return worker;
  }

  Future<void> _flushQueuedCardViews(TabletApi api) async {
    if (_queuedCardViewIntents.isEmpty || stage != Stage.inGame) return;
    final workers = <Future<void>>[];
    for (final cardId in _queuedCardViewIntents.keys.toList()) {
      final worker = _ensureCardViewWorker(api, cardId);
      if (worker != null) workers.add(worker);
    }
    if (workers.isNotEmpty) {
      await Future.wait(workers);
    }
  }

  Future<void> _drainCardViewQueue(TabletApi api, String cardId, Future<void> Function() self) async {
    final epoch = _cardViewEpoch;
    final generation = _generation;
    final sessionId = _sessionId;
    if (sessionId == null || sessionId.isEmpty || generation == null) {
      if (identical(_inFlightCardViewWorkers[cardId], self())) {
        _inFlightCardViewWorkers.remove(cardId);
      }
      return;
    }
    void restorePending(({bool seen, bool? showBack}) intent, int dispatchedSeq) {
      // 网络传输替换后仍要保留本局最新意图；旧局或更早的本地操作不可重放。
      if (_cardViewEpoch != epoch || _generation != generation || _sessionId != sessionId) return;
      if ((_cardViewLocalSeq[cardId] ?? 0) != dispatchedSeq) return;
      _queuedCardViewIntents.putIfAbsent(cardId, () => intent);
    }

    try {
      while (true) {
        final intent = _queuedCardViewIntents.remove(cardId);
        if (intent == null) break;
        if (!identical(api, this.api) || _cardViewEpoch != epoch || _generation != generation || _sessionId != sessionId) {
          break;
        }

        final dispatchedSeq = _cardViewLocalSeq[cardId] ?? 0;
        final knownServer = _lastServerCardViews[cardId];
        var expectedVersion = knownServer?.version ?? 0;

        for (var attempt = 0; attempt < 2; attempt++) {
          late final http.Response response;
          try {
            response = await api.post('/tablet/cards/${Uri.encodeComponent(cardId)}/view', {
              'seen': intent.seen,
              'expectedVersion': expectedVersion,
              'sessionId': sessionId,
              'generation': generation,
            });
          } catch (_) {
            // 新连接替换旧连接时也保留当前对局最新的待提交已看意图。
            restorePending(intent, dispatchedSeq);
            return;
          }

          if (!identical(api, this.api) || _cardViewEpoch != epoch || _generation != generation || _sessionId != sessionId) {
            restorePending(intent, dispatchedSeq);
            return;
          }

          if (response.statusCode == 200) {
            Map<String, dynamic>? okBody;
            try {
              final decoded = jsonDecode(utf8.decode(response.bodyBytes));
              if (decoded is Map<String, dynamic>) okBody = decoded;
            } catch (_) {}
            if (okBody == null) {
              await _syncAuthoritativeCardViews(api, epoch, generation, sessionId);
              break;
            }
            final serverState = CardViewState.fromJson(okBody);
            _lastServerCardViews[cardId] = serverState;
            final stillLatest = (_cardViewLocalSeq[cardId] ?? 0) == dispatchedSeq && !_queuedCardViewIntents.containsKey(cardId);
            if (stillLatest) {
              cardViews[cardId] = CardViewState(
                seen: serverState.seen,
                showBack: cardViews[cardId]?.showBack ?? false,
                version: serverState.version,
              );
              notifyListeners();
            } else {
              final cur = cardViews[cardId];
              if (cur != null && serverState.version > cur.version) {
                cardViews[cardId] = CardViewState(seen: cur.seen, showBack: cur.showBack, version: serverState.version);
              }
            }
            break;
          }

          Map<String, dynamic>? errBody;
          try {
            final decoded = jsonDecode(utf8.decode(response.bodyBytes));
            if (decoded is Map<String, dynamic>) errBody = decoded;
          } catch (_) {}

          if (attempt == 0 && response.statusCode == 409 && errBody?['reason'] == 'VersionConflict' && errBody?['current'] is Map<String, dynamic>) {
            final serverCur = CardViewState.fromJson(errBody!['current'] as Map<String, dynamic>);
            _lastServerCardViews[cardId] = serverCur;
            if (serverCur.seen == intent.seen) {
              if ((_cardViewLocalSeq[cardId] ?? 0) == dispatchedSeq && !_queuedCardViewIntents.containsKey(cardId)) {
                cardViews[cardId] = CardViewState(
                  seen: serverCur.seen,
                  showBack: cardViews[cardId]?.showBack ?? false,
                  version: serverCur.version,
                );
                notifyListeners();
              }
              break;
            }
            expectedVersion = serverCur.version;
            continue;
          }

          // F-009：服务端拒绝写入后回滚本地未确认乐观状态，并拉取权威快照对齐。
          if ((_cardViewLocalSeq[cardId] ?? 0) == dispatchedSeq && !_queuedCardViewIntents.containsKey(cardId)) {
            final rollback = _lastServerCardViews[cardId];
            if (rollback != null) {
              cardViews[cardId] = CardViewState(
                seen: rollback.seen,
                showBack: cardViews[cardId]?.showBack ?? false,
                version: rollback.version,
              );
            } else {
              cardViews.remove(cardId);
            }
            notifyListeners();
          }
          await _syncAuthoritativeCardViews(api, epoch, generation, sessionId);
          break;
        }
      }
    } finally {
      if (identical(_inFlightCardViewWorkers[cardId], self())) {
        _inFlightCardViewWorkers.remove(cardId);
      }
    }
  }

  Future<void> _syncAuthoritativeCardViews(TabletApi api, int epoch, int? generation, String? sessionId) async {
    try {
      final pub = await api.json('/tablet/public?after=$_nextSequence');
      if (pub == null || !identical(api, this.api) || _cardViewEpoch != epoch || _generation != generation || _sessionId != sessionId) {
        return;
      }
      _mergeCardViews(Catalog.parseCardViews(pub['cardViews']), authoritative: pub['cardViews'] is Map);
      notifyListeners();
    } catch (_) {}
  }

  String _readerPagePath(int p, String kind) => '/tablet/$kind/source/$p';

  /// 已验证的持久化资源与在线可访问性是不同的状态。
  bool pageCached(int p, {String kind = 'role'}) => readerCache.has(_readerPagePath(p, kind));
  bool pageAvailable(int p, {String kind = 'role'}) =>
      p > 0 && !_readerAuthorizationPending && (api == null || online || pageCached(p, kind: kind));

  String? localReaderUrl(String path) => online || _readerAuthorizationPending ? null : readerCache.fileUrl(path);

  void _resetReaderAuthorization({bool forget = true}) {
    ++_readerCacheEpoch;
    readerCache.invalidate();
    _readerCacheIdentity = null;
    _readerCacheRevision = null;
    _readerCardVersions = null;
    _checkingReaderCache = false;
    _readerCachePaths = {};
    _confirmedReaderBook = null;
    _confirmedReaderCatalog = null;
    _readerSnapshotRestored = false;
    final current = api;
    if (forget && current != null) {
      unawaited(readerCache.forgetSnapshot(current.base.toString(), current.device).catchError((Object _) {}));
    }
  }

  ReaderCacheScope? _readerScope(TabletApi client, Catalog cat, Map<String, dynamic> roleBook) {
    final session = cat.sessionId;
    final role = roleBook['roleId'] as String?;
    if (cat.storyState != 'Ready' || session == null || session.isEmpty ||
        role == null || role.isEmpty || cat.storyTitle != roleBook['storyTitle'] ||
        (cat.mine == null ? !cat.claimedRoles.contains(role) : cat.mine != role)) {
      return null;
    }
    return ReaderCacheScope(server: client.base.toString(), device: client.device,
        package: cat.storyTitle, session: session, role: role, generation: cat.generation);
  }

  Set<String> _authorizedReaderPaths(Catalog cat, Map<String, dynamic> roleBook) {
    final source = (roleBook['sourcePageCount'] as int? ?? 0).clamp(0, 100000);
    final opened = (roleBook['openedPages'] as int? ?? 0).clamp(0, source);
    final handbook = (roleBook['publicHandbookPageCount'] as int? ??
        roleBook['handbookPageCount'] as int? ?? 0).clamp(0, 100000);
    final review = roleBook['truthUnlocked'] == true
        ? (roleBook['truthPageCount'] as int? ?? 0).clamp(0, 100000) : 0;
    return {
      for (var i = 1; i <= opened; i++) '/tablet/role/source/$i',
      for (var i = 1; i <= handbook; i++) '/tablet/handbook/source/$i',
      for (var i = 1; i <= review; i++) '/tablet/truth/source/$i',
      for (final card in cat.cards.where((card) => card.isAvailable))
        for (final side in ['front', if (card.hasBack) 'back'])
          '/tablet/cards/${Uri.encodeComponent(card.cardId)}/$side',
    };
  }

  String _newReaderRevision() {
    final random = math.Random.secure();
    return List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join();
  }

  String _cardVersions(Catalog cat) {
    final cards = cat.cards.where((c) => c.isAvailable).toList()
      ..sort((a, b) => a.cardId.compareTo(b.cardId));
    return jsonEncode([for (final c in cards) [c.cardId, c.frontHash, c.backHash, c.hasBack]]);
  }

  Future<void> _syncReaderCache(TabletApi client, {bool forceRefresh = false}) async {
    final roleBook = _confirmedReaderBook;
    final catJson = _confirmedReaderCatalog;
    if (roleBook == null || catJson == null || !identical(api, client) || stage != Stage.inGame) return;
    final cat = Catalog.fromJson(catJson);
    final authority = _readerScope(client, cat, roleBook);
    if (authority == null || authority.role != myRoleId || authority.session != _sessionId ||
        authority.generation != _generation) {
      _resetReaderAuthorization();
      return;
    }
    final paths = _authorizedReaderPaths(cat, roleBook);
    final versions = _cardVersions(cat);
    final sameIdentity = _readerCacheIdentity == authority.authorityIdentity;
    final sameVersions = _readerCardVersions == versions;
    if (sameIdentity && sameVersions && !forceRefresh && setEquals(paths, _readerCachePaths)) return;
    final reuse = sameIdentity && sameVersions && !forceRefresh &&
        _readerCacheRevision != null && _readerCachePaths.every(paths.contains);
    // 重新确认时创建独立版本空间，避免相同会话及进程代数复用旧磁盘资源。
    final revision = reuse ? _readerCacheRevision! : _newReaderRevision();
    final scope = authority.withRevision(revision);
    final epoch = ++_readerCacheEpoch;
    _readerCacheIdentity = authority.authorityIdentity;
    _readerCacheRevision = revision;
    _readerCardVersions = versions;
    _readerCachePaths = paths;
    bool current() => identical(api, client) && epoch == _readerCacheEpoch &&
        myRoleId == scope.role && _sessionId == scope.session && _generation == scope.generation;
    // 重新联网须重新验证资源，不能只靠可能重置的服务端 generation 判断跨重启版本。
    _checkingReaderCache = true;
    try { await readerCache.activate(scope, paths, reuse: reuse); }
    finally { if (epoch == _readerCacheEpoch) _checkingReaderCache = false; }
    if (!current()) return;
    try {
      await readerCache.saveSnapshot(scope.server, scope.device, {
        'identity': scope.identity, 'revision': revision, 'catalog': catJson, 'book': roleBook,
        'page': page, 'textMode': textMode,
      }, current);
    } catch (_) {
      // 缓存不可用不能让在线阅读或轮询失败。
    }
  }

  Future<void> _restoreReaderSnapshot(TabletApi client, int token) async {
    try {
      final saved = await readerCache.readSnapshot(client.base.toString(), client.device);
      if (saved == null || token != _connectToken || !identical(api, client) ||
          _catalogConfirmedSinceConnect) {
        return;
      }
      final catJson = saved['catalog'] as Map<String, dynamic>;
      final roleBook = saved['book'] as Map<String, dynamic>;
      final cat = Catalog.fromJson(catJson);
      final authority = _readerScope(client, cat, roleBook);
      final revision = saved['revision'] as String?;
      if (authority == null || revision == null || revision.isEmpty) return;
      final scope = authority.withRevision(revision);
      if (saved['identity'] != scope.identity) return;
      final paths = _authorizedReaderPaths(cat, roleBook);
      final epoch = ++_readerCacheEpoch;
      await readerCache.activate(scope, paths);
      if (token != _connectToken || epoch != _readerCacheEpoch || !identical(api, client)) return;
      catalog = cat;
      book = RoleBook.fromJson(roleBook);
      _confirmedReaderCatalog = catJson;
      _confirmedReaderBook = roleBook;
      _readerCacheIdentity = scope.authorityIdentity;
      _readerCacheRevision = revision;
      _readerCardVersions = _cardVersions(cat);
      _readerCachePaths = paths;
      _sessionId = scope.session;
      _generation = scope.generation;
      myRoleId = scope.role;
      rolePageCount = roleBook['sourcePageCount'] as int;
      openedPages = roleBook['openedPages'] as int;
      handbookPageCount = roleBook['publicHandbookPageCount'] as int? ?? roleBook['handbookPageCount'] as int? ?? 0;
      truthUnlocked = roleBook['truthUnlocked'] == true;
      truthPageCount = truthUnlocked ? roleBook['truthPageCount'] as int? ?? 0 : 0;
      page = (saved['page'] as int? ?? 1).clamp(1, rolePageCount < 1 ? 1 : rolePageCount);
      textMode = rolePageCount == 0 || saved['textMode'] == true;
      isAdmin = false;
      speakerAll = false;
      section = Section.book;
      stage = Stage.inGame;
      online = false;
      _readerSnapshotRestored = true;
      unawaited(bindReaderNotes());
      notifyListeners();
    } catch (_) {
      // 无法验证快照时保持等待连接页，不显示任何旧资源。
      if (token == _connectToken && identical(api, client)) _resetReaderAuthorization(forget: false);
    }
  }

  Future<void> prepareReaderCache() async {
    final client = api;
    if (client == null || !readerCacheCanPrepare || readerCacheBusy) return;
    final epoch = _readerCacheEpoch;
    bool current() => identical(api, client) && epoch == _readerCacheEpoch && online;
    _checkingReaderCache = true;
    notifyListeners();
    try { await readerCache.recheck(); }
    finally { if (epoch == _readerCacheEpoch) _checkingReaderCache = false; }
    if (!current()) return;
    final work = readerCache.prepare((path) async {
      if (!current() || !_readerCachePaths.contains(path)) return null;
      final bytes = await client.imageBytes(path);
      if (bytes == null || !current() || !_readerCachePaths.contains(path)) return null;
      final data = typed.Uint8List.fromList(bytes);
      // HTTP 200 仍可能返回破损图片，必须先能真实解码。
      final codec = await image_codec.instantiateImageCodec(data, targetWidth: 1, targetHeight: 1);
      try {
        final frame = await codec.getNextFrame();
        frame.image.dispose();
      } finally { codec.dispose(); }
      return current() ? data : null;
    }, onProgress: () { if (current()) notifyListeners(); });
    notifyListeners();
    await work;
    if (current()) notifyListeners();
  }

  void cancelReaderCache() {
    ++_readerCacheEpoch;
    _checkingReaderCache = false;
    readerCache.cancel();
    notifyListeners();
  }

  Future<void> clearReaderCache() async {
    final epoch = _readerCacheEpoch;
    await readerCache.clear();
    if (epoch == _readerCacheEpoch) notifyListeners();
  }
}

enum ThemeModePref { system, light, dark }
