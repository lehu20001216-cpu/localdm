import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:localdm_tablet/data/models.dart';
import 'package:localdm_tablet/main.dart';
import 'package:localdm_tablet/screens/reader.dart';
import 'package:localdm_tablet/screens/sheets.dart';
import 'package:localdm_tablet/screens/talk.dart';

void main() {
  testWidgets('admin sees speaker toggle and non-admin does not', (tester) async {
    final app = AppState();
    await tester.runAsync(() => app.load());
    app.stage = Stage.inGame;
    app.isAdmin = false;

    await tester.pumpWidget(AppScope(
      state: app,
      child: MaterialApp(home: Scaffold(body: const TalkScreen())),
    ));
    expect(find.text('全体发言'), findsNothing);

    app.isAdmin = true;
    app.notifyListeners();
    await tester.pump();
    expect(find.text('全体发言'), findsOneWidget);
    expect(find.text('本人发言'), findsOneWidget);
  });

  testWidgets('phase sheet renders flow actions and anonymous vote without partial tally', (tester) async {
    final app = AppState();
    await tester.runAsync(() => app.load());
    app.stage = Stage.inGame;
    app.isAdmin = true;
    app.ui = TableUi.fromJson({
      'phaseTitle': '投票',
      'phaseIndex': 4,
      'phaseCount': 5,
      'hint': '每人一票',
      'phases': [
        {'title': '阅本', 'status': 'Done'},
        {'title': '投票', 'status': 'Current'},
      ],
      'controls': [
        {'kind': 'RevertPhase', 'label': '退回上一环', 'visible': true, 'enabled': true},
        {'kind': 'Reveal', 'label': '公开真相', 'visible': true, 'enabled': true},
        {'kind': 'Complete', 'label': '结束本局', 'visible': true, 'enabled': true},
      ],
      'controlsNote': '可在平板或电脑上操作',
      'pendingMaterialCount': 0,
      'releasedMaterialCount': 1,
      'previousPhaseTitle': '讨论',
      'voteProgress': {
        'submittedCount': 2,
        'requiredCount': 5,
        'canVote': true,
        'roles': ['角色一', '角色二'],
      },
    });

    await tester.pumpWidget(AppScope(
      state: app,
      child: MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (ctx) => FilledButton(
              onPressed: () => showPhaseSheet(ctx),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    ));

    await tester.tap(find.text('打开'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.text('匿名投票（已投 2 / 5）'), findsOneWidget);
    expect(find.text('退回上一环'), findsOneWidget);
    expect(find.text('公开真相'), findsOneWidget);

    app.isAdmin = false;
    app.notifyListeners();
    await tester.pump();
    expect(find.text('退回上一环'), findsNothing);
    expect(find.text('公开真相'), findsNothing);
    expect(find.text('匿名投票（已投 2 / 5）'), findsOneWidget);
    app.isAdmin = true;
    app.notifyListeners();
    await tester.pump();

    await tester.tap(find.text('退回上一环'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.textContaining('确认退回到上一环节'), findsOneWidget);
    await tester.tap(find.text('取消').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('公开真相'));
    await tester.tap(find.text('公开真相'));
    await tester.pumpAndSettle();
    expect(find.textContaining('确认公开全部真相'), findsOneWidget);
    await tester.tap(find.text('取消').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('结束本局'));
    await tester.tap(find.text('结束本局'));
    await tester.pumpAndSettle();
    expect(find.textContaining('确认结束推进并进入复盘'), findsOneWidget);
  });

  testWidgets('handbook splits public flow and truth review toggle after unlock', (tester) async {
    final app = AppState();
    await tester.runAsync(() => app.load());
    app.handbookPageCount = 2;
    app.truthUnlocked = false;
    app.truthPageCount = 0;

    await tester.pumpWidget(AppScope(
      state: app,
      child: const MaterialApp(home: Scaffold(body: HandbookReader())),
    ));
    await tester.pump();
    expect(find.text('公开流程'), findsNothing);

    app.truthUnlocked = true;
    app.truthPageCount = 3;
    app.notifyListeners();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('公开流程'), findsOneWidget);
    expect(find.text('真相复盘'), findsOneWidget);
  });

  test('two vote phases with same title allow distinct ballots via voteRoundId', () {
    final ui1 = TableUi.fromJson({
      'sessionId': 's1',
      'contentGeneration': 1,
      'phaseId': 'vote-1',
      'revision': 5,
      'voteRoundId': 's1:vote-1:5',
      'phaseTitle': '投票',
      'phaseIndex': 3,
      'phaseCount': 5,
      'phases': [],
      'controlsNote': '可在平板或电脑上操作',
      'pendingMaterialCount': 0,
      'releasedMaterialCount': 0,
    });
    final ui2 = TableUi.fromJson({
      'sessionId': 's1',
      'contentGeneration': 1,
      'phaseId': 'vote-2',
      'revision': 9,
      'voteRoundId': 's1:vote-2:9',
      'phaseTitle': '投票',
      'phaseIndex': 4,
      'phaseCount': 5,
      'phases': [],
      'controlsNote': '可在平板或电脑上操作',
      'pendingMaterialCount': 0,
      'releasedMaterialCount': 0,
    });

    expect(ui1.phaseTitle, ui2.phaseTitle);
    expect(ui1.voteRoundId, isNot(ui2.voteRoundId));
  });

  testWidgets('pause/resume keeps voted state when voteRoundId is stable and resets on new round', (tester) async {
    var revision = 2;
    var voteRoundId = 's1:vote:1';
    final state = AppState();
    await tester.runAsync(() => state.load());
    final catalogJson = {
      'storyTitle': '测试剧本',
      'storyState': 'Ready',
      'generation': 1,
      'sessionId': 's1',
      'mine': 'r1',
      'claimedRoles': ['r1'],
      'roles': [{'roleId': 'r1', 'displayName': '角色1'}],
      'cards': [],
    };
    state.catalog = Catalog.fromJson(catalogJson);
    http.Response jsonResp(Object data) => http.Response.bytes(
          utf8.encode(jsonEncode(data)),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
    state.api = TabletApi(
      Uri.parse('http://127.0.0.1:1'),
      'dev-1',
      MockClient((req) async {
        if (req.url.path == '/tablet/catalog') {
          return jsonResp(catalogJson);
        }
        if (req.url.path == '/tablet/vote') {
          return jsonResp({'ok': true, 'alreadyVoted': false});
        }
        if (req.url.path == '/tablet/public') {
          return jsonResp({
            'sessionId': 's1',
            'messages': [],
            'nextSequence': 0,
            'host': {'busy': false, 'speaking': false},
          });
        }
        if (req.url.path == '/tablet/ui') {
          return jsonResp({
            'sessionId': 's1',
            'contentGeneration': 1,
            'phaseId': 'vote',
            'revision': revision,
            'voteRoundId': voteRoundId,
            'phaseTitle': '投票',
            'phaseIndex': 1,
            'phaseCount': 2,
            'phases': [],
            'controls': [
              {'kind': 'SubmitVote', 'label': '投票', 'visible': true, 'enabled': true},
            ],
            'controlsNote': '可在平板或电脑上操作',
            'pendingMaterialCount': 0,
            'releasedMaterialCount': 0,
            'messages': [],
            'nextSequence': 0,
          });
        }
        return jsonResp({});
      }),
    );
    state.stage = Stage.inGame;
    state.myRoleId = 'r1';
    await tester.runAsync(() => state.poll());

    final voted = await tester.runAsync(() => state.submitVote('r2'));
    expect(voted?.ok, isTrue);
    expect(state.hasVotedThisPhase, isTrue);

    // 暂停再恢复：revision 变为 4，但 voteRoundId 仍为 s1:vote:1 -> 已投状态保持
    revision = 4;
    await tester.runAsync(() => state.poll());
    expect(state.hasVotedThisPhase, isTrue);

    // 退出后重新进入投票：voteRoundId 变为 s1:vote:2 -> 恢复可投
    voteRoundId = 's1:vote:2';
    revision = 6;
    await tester.runAsync(() => state.poll());
    expect(state.ui.voteRoundId, 's1:vote:2');
    expect(state.hasVotedThisPhase, isFalse);
  });

  test('TabletApi persists device secret locally and sends both headers', () async {
    SharedPreferences.setMockInitialValues({});
    final first = await TabletApi.deviceSecret();
    final second = await TabletApi.deviceSecret();
    expect(first.length, 64);
    expect(RegExp(r'^[0-9a-f]{64}$').hasMatch(first), isTrue);
    expect(second, first);

    Map<String, String>? capturedHeaders;
    final api = TabletApi(
      Uri.parse('http://127.0.0.1:5188'),
      'device-0123456789abcdef',
      MockClient((req) async {
        capturedHeaders = req.headers;
        return http.Response('{}', 200);
      }),
      first,
    );
    await api.get('/tablet/catalog');
    expect(capturedHeaders?['X-LocalDm-Device'], 'device-0123456789abcdef');
    expect(capturedHeaders?['X-LocalDm-Secret'], first);
  });
}
