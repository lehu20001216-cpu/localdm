// 字段名与 /tablet/* 接口逐字一致（假数据就是合成服务的真实返回，见 assets/fixtures）。

class Role {
  Role.fromJson(Map<String, dynamic> j)
      : roleId = j['roleId'] as String,
        displayName = j['displayName'] as String,
        publicDescription = j['publicDescription'] as String?,
        publicImageUrl = j['publicImageUrl'] as String?;
  final String roleId;
  final String displayName;
  final String? publicDescription;
  final String? publicImageUrl;
}

class ClueCard {
  ClueCard.fromJson(Map<String, dynamic> j)
      : cardId = j['cardId'] as String,
        displayName = j['displayName'] as String,
        groupName = j['groupName'] as String,
        sourceOrder = j['sourceOrder'] as int,
        isAvailable = j['isAvailable'] as bool,
        notReadyReason = j['notReadyReason'] as String?,
        hasBack = j['hasBack'] as bool? ?? false,
        frontWidth = (j['frontWidth'] as num?)?.toInt(),
        frontHeight = (j['frontHeight'] as num?)?.toInt(),
        frontHash = j['frontHash'] as String?,
        backHash = j['backHash'] as String?;
  final String cardId;
  /// 卡面内容哈希：平板据此把卡面存到本地，电脑上卡面换了哈希也跟着变。
  final String? frontHash;
  final String? backHash;
  bool hasBack;
  final String displayName;
  final String groupName;
  final int sourceOrder;
  bool isAvailable;
  final String? notReadyReason;
  final int? frontWidth;
  final int? frontHeight;

  double? get frontAspectRatio =>
      (frontWidth != null && frontHeight != null && frontWidth! > 0 && frontHeight! > 0)
          ? frontWidth! / frontHeight!
          : null;
}

class CardViewState {
  const CardViewState({required this.seen, required this.showBack, this.version = 0});
  CardViewState.fromJson(Map<String, dynamic> j)
      : seen = j['seen'] as bool? ?? false,
        showBack = j['showBack'] as bool? ?? false,
        version = (j['version'] as num?)?.toInt() ?? 0;
  final bool seen;
  final bool showBack;
  final int version;
}

class Catalog {
  Catalog.fromJson(Map<String, dynamic> j)
      : storyTitle = j['storyTitle'] as String,
        storyState = j['storyState'] as String? ?? 'Ready',
        generation = j['generation'] as int? ?? 0,
        sessionId = j['sessionId'] as String?,
        roles = [for (final r in j['roles'] as List) Role.fromJson(r)],
        cards = [for (final c in j['cards'] as List) ClueCard.fromJson(c)],
        claimedRoles = {for (final r in j['claimedRoles'] as List) r as String},
        mine = j['mine'] as String?,
        isAdmin = j['isAdmin'] as bool? ?? false,
        hasCardViews = j['cardViews'] is Map,
        cardViews = parseCardViews(j['cardViews']);
  final String storyTitle;
  final String storyState; // None / Preparing / Ready
  final int generation;
  final String? sessionId;
  final List<Role> roles;
  final List<ClueCard> cards;
  final Set<String> claimedRoles;
  final String? mine; // 本设备持有的角色，空串是没有；旧版电脑端不带这个字段
  final bool isAdmin;
  final bool hasCardViews;
  final Map<String, CardViewState> cardViews;

  static Map<String, CardViewState> parseCardViews(Object? raw) {
    if (raw is! Map<String, dynamic>) return const {};
    return {
      for (final e in raw.entries)
        if (e.value is Map<String, dynamic>) e.key: CardViewState.fromJson(e.value as Map<String, dynamic>),
    };
  }
}

class Block {
  Block.fromJson(Map<String, dynamic> j, {String fallbackId = ''})
      : blockId = j['blockId'] as String? ?? fallbackId,
        kind = j['kind'] as String,
        text = j['text'] as String,
        sourcePageNumber = j['sourcePageNumber'] as int?;

  /// 稳定的源块 ID，供个人摘录、定位与高亮使用。
  final String blockId;
  final String kind;
  final String text;
  final int? sourcePageNumber;
}

class Chapter {
  Chapter.fromJson(Map<String, dynamic> j)
      : title = j['title'] as String,
        blocks = [
          for (final (index, b) in (j['blocks'] as List).indexed)
            Block.fromJson(
              b as Map<String, dynamic>,
              fallbackId: '${j['chapterId'] as String? ?? j['title'] as String}-block-$index',
            ),
        ];
  final String title;
  final List<Block> blocks;
}

class RoleBook {
  RoleBook.fromJson(Map<String, dynamic> j)
      : storyTitle = j['storyTitle'] as String,
        chapters = [for (final c in j['chapters'] as List) Chapter.fromJson(c)];
  final String storyTitle;
  final List<Chapter> chapters;
}

class PublicMessage {
  PublicMessage.fromJson(Map<String, dynamic> j)
      : sequence = j['sequence'] as int,
        author = j['author'] as String,
        kind = j['kind'] as String,
        text = j['text'] as String,
        createdAt = DateTime.parse(j['createdAt'] as String);
  PublicMessage(this.sequence, this.author, this.kind, this.text) : createdAt = DateTime.now();
  final int sequence;
  final String author; // Host / Player / System
  final String kind; // HostReply / PlayerSpeech / FlowEvent
  final String text;
  final DateTime createdAt;
}

class PhaseItem {
  PhaseItem.fromJson(Map<String, dynamic> j)
      : title = j['title'] as String,
        status = j['status'] as String;
  final String title;
  final String status; // Done / Current / Upcoming
}

class UiControl {
  UiControl.fromJson(Map<String, dynamic> j)
      : kind = j['kind'] as String,
        label = j['label'] as String,
        visible = j['visible'] as bool? ?? false,
        enabled = j['enabled'] as bool? ?? false;
  final String kind;
  final String label;
  final bool visible;
  final bool enabled;
}

class VoteProgress {
  VoteProgress.fromJson(Map<String, dynamic> j)
      : submittedCount = (j['submittedCount'] as num?)?.toInt() ?? 0,
        requiredCount = (j['requiredCount'] as num?)?.toInt() ?? 0,
        canVote = j['canVote'] as bool? ?? false,
        roles = [for (final r in (j['roles'] as List? ?? const [])) r as String];
  final int submittedCount;
  final int requiredCount;
  final bool canVote;
  final List<String> roles;
}

class TableUi {
  TableUi.fromJson(Map<String, dynamic> j)
      : sessionId = j['sessionId'] as String? ?? '',
        contentGeneration = (j['contentGeneration'] as num?)?.toInt() ?? 0,
        phaseId = j['phaseId'] as String? ?? '',
        revision = (j['revision'] as num?)?.toInt() ?? 0,
        voteRoundId = j['voteRoundId'] as String?,
        phaseTitle = j['phaseTitle'] as String,
        phaseIndex = j['phaseIndex'] as int,
        phaseCount = j['phaseCount'] as int,
        hint = j['hint'] as String?,
        phases = [for (final p in j['phases'] as List) PhaseItem.fromJson(p)],
        controls = [for (final c in (j['controls'] as List? ?? const [])) UiControl.fromJson(c as Map<String, dynamic>)],
        controlsNote = j['controlsNote'] as String,
        pendingMaterialCount = j['pendingMaterialCount'] as int,
        releasedMaterialCount = j['releasedMaterialCount'] as int,
        previousPhaseTitle = j['previousPhaseTitle'] as String?,
        voteProgress = j['voteProgress'] is Map<String, dynamic>
            ? VoteProgress.fromJson(j['voteProgress'] as Map<String, dynamic>)
            : null,
        reviewUnlocked = j['reviewUnlocked'] as bool? ?? false,
        reviewPageCount = (j['reviewPageCount'] as num?)?.toInt() ?? 0;

  TableUi.waiting()
      : sessionId = '',
        contentGeneration = 0,
        phaseId = '',
        revision = 0,
        voteRoundId = null,
        phaseTitle = '等待开局',
        phaseIndex = 0,
        phaseCount = 1,
        hint = '全员选好角色后，由主持人在电脑上点击「开始这一局」。',
        phases = const [],
        controls = const [],
        controlsNote = '可在平板或电脑上操作',
        pendingMaterialCount = 0,
        releasedMaterialCount = 0,
        previousPhaseTitle = null,
        voteProgress = null,
        reviewUnlocked = false,
        reviewPageCount = 0;

  final String sessionId;
  final int contentGeneration;
  final String phaseId;
  final int revision;
  final String? voteRoundId;
  final String phaseTitle;
  final int phaseIndex;
  final int phaseCount;
  final String? hint;
  final List<PhaseItem> phases;
  final List<UiControl> controls;
  final String controlsNote;
  final int pendingMaterialCount;
  final int releasedMaterialCount;
  final String? previousPhaseTitle;
  final VoteProgress? voteProgress;
  final bool reviewUnlocked;
  final int reviewPageCount;
}
