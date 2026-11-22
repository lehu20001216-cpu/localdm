import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:localdm_tablet/data/api.dart';
import 'package:localdm_tablet/data/app_state.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _SharedTable {
  bool seen = false;
  int version = 0;
  http.Response json(Object value, [int code = 200]) =>
      http.Response(jsonEncode(value), code,
          headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request req) async {
    if (req.url.path == '/tablet/catalog') {
      final roleId = req.headers['X-LocalDm-Device'] == 'a' ? 'r1' : 'r2';
      return json({
        'storyTitle': '合成对局', 'storyState': 'Ready',
        'sessionId': 'synthetic-session', 'generation': 0,
        'roles': [
          {'roleId': 'r1', 'displayName': '合成甲'},
          {'roleId': 'r2', 'displayName': '合成乙'}
        ],
        'claimedRoles': ['r1', 'r2'],
        'mine': roleId,
        'cards': [
          {'cardId': 'card-1', 'displayName': '合成卡', 'groupName': '合成组',
           'sourceOrder': 1, 'isAvailable': true, 'hasBack': true}
        ],
        'cardViews': version == 0 ? {} : {
          'card-1': {'seen': seen, 'version': version}
        }
      });
    }
    if (req.url.path == '/tablet/public') {
      return json({
        'sessionId': 'synthetic-session',
        'messages': <Object>[], 'nextSequence': 0,
        'host': {'busy': false, 'speaking': false},
        'cardViews': version == 0 ? {} : {
          'card-1': {'seen': seen, 'version': version}
        }
      });
    }
    if (req.url.path == '/tablet/ui') return http.Response('', 404);
    if (req.url.path.endsWith('/view') && req.method == 'POST') {
      final body = jsonDecode(req.body) as Map<String, dynamic>;
      if (body.containsKey('showBack')) return json({'error': 'local field leaked'}, 400);
      if (body['expectedVersion'] != version) {
        return json({'reason': 'VersionConflict', 'current': {'seen': seen, 'version': version}}, 409);
      }
      seen = body['seen'] as bool;
      version++;
      return json({'seen': seen, 'version': version});
    }
    return http.Response('', 404);
  }
}

void main() {
  testWidgets('I022 两个客户端只共享 seen，任何客户端都不被远程翻面', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final table = _SharedTable();
    Future<AppState> newDevice(String id, String role) async {
      final app = AppState();
      await tester.runAsync(app.load);
      app.stage = Stage.inGame;
      app.myRoleId = role;
      app.api = TabletApi(Uri.parse('http://pc:5188/'), id, MockClient(table.handle));
      await app.poll();
      return app;
    }

    final a = await newDevice('a', 'r1');
    final b = await newDevice('b', 'r2');
    addTearDown(a.dispose);
    addTearDown(b.dispose);

    await a.recordCardView('card-1', showBack: true);
    expect(a.cardView('card-1').showBack, isTrue);
    expect(b.cardView('card-1').showBack, isFalse);
    await a.recordCardView('card-1', seen: true);
    await b.poll();
    expect(b.cardView('card-1').seen, isTrue);
    expect(b.cardView('card-1').showBack, isFalse);

    await b.recordCardView('card-1', showBack: true);
    await a.recordCardView('card-1', showBack: false);
    await Future.wait([a.poll(), b.poll()]);
    expect(a.cardView('card-1').showBack, isFalse);
    expect(b.cardView('card-1').showBack, isTrue);
    expect(a.cardView('card-1').seen, isTrue);
    expect(b.cardView('card-1').seen, isTrue);
  });
}
