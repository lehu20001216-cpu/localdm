import 'package:flutter/widgets.dart';

import 'card_store_stub.dart' if (dart.library.io) 'card_store_io.dart' as impl;

/// 线索卡图片的本地存档：一进游戏就把卡面存到平板上，之后看卡直接读本地，不再找电脑要。
/// 键带卡面内容哈希：电脑上重新准备过的卡哈希会变，自然重新下载。网页版不存，照旧走网络。
abstract class CardStore {
  factory CardStore() => impl.createCardStore(null);

  /// 测试用：指定存放目录。
  factory CardStore.at(String directory) => impl.createCardStore(directory);

  bool get supported;

  /// 读出已存的文件清单；只需调用一次，重复调用直接返回。
  Future<void> open();

  bool has(String key);

  /// 本地文件的 file:// 网址，给 iPad 原生画布用；没存过返回 null。
  String? fileUrl(String key);

  ImageProvider? image(String key);

  Future<void> save(String key, List<int> bytes);

  /// 删掉不在 [keys] 里的卡（换剧本、卡面重新准备后的旧文件）。
  Future<void> keepOnly(Set<String> keys);
}
