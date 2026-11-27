#:project ../../src/LocalDm.App/LocalDm.App.csproj
#:property TargetFramework=net10.0-windows10.0.26100.0
#:property UseWPF=true
#:property PublishTrimmed=false
#:property PublishAot=false

using System.IO;
using System.Text.Json;
using LocalDm.App.Demo;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;

if (args.Length < 1 || string.IsNullOrWhiteSpace(args[0]))
{
    Console.Error.WriteLine("Usage: dotnet run mkdemo.cs -- <dataRoot>");
    return 1;
}

var dataRoot = Path.GetFullPath(args[0]);
Directory.CreateDirectory(dataRoot);
var packagesDir = Path.Combine(dataRoot, "packages");
Directory.CreateDirectory(packagesDir);

// 1. 内置标准演示剧本
var baseDemo = await DemoPackage.EnsureAsync(dataRoot, default);
Console.WriteLine(baseDemo.PackageId);

// 2. 合成最坏情况演示剧本（18字标题 / 260字主持词 / 9环×8字 / 6角色×6字 / 5待发材料）
var worstSpeech = "各位玩家请注意，现在正式进入第一轮现场搜证期。本轮共开放五处可查区域，每位玩家可按顺序选择两处进行查验。已选定的区域线索卡会同步推送至各自平板，请勿将仅限个人查看的资料直接朗读给未获授权的同伴。若在时间线比对中发现钟楼守卫与码头电报记录存在前后冲突，请先记下具体时刻与证物编号，留待稍后公开情报集中讨论环节再行对质。目前待发材料共有五组，主持人会依各位口头申请逐项发放。请一号角色甲位先说明本轮打算搜查的首个地点，其余玩家可借此核对自己的手牌与已知不在场证明，如对某条时间线记录存疑也可先标出，准备完毕请立即开始搜证。";
var worstPhaseTitles = new[]
{
    "序幕开场背景宣读",
    "全员领本安静阅读",
    "首轮自我介绍陈述",
    "第一轮现场搜证期",
    "公开情报集中讨论",
    "第二轮深入搜证期",
    "终局推理对质辩论",
    "全员纸笔匿名投票",
    "真相揭秘与复盘页",
};
var worstMaterials = new[] { "现场线索甲组", "现场线索乙组", "现场线索丙组", "现场线索丁组", "现场线索戊组" };
var worstRoles = new[] { "一号角色甲位", "二号角色乙位", "三号角色丙位", "四号角色丁位", "五号角色戊位", "六号角色己位" };

var worstPhases = worstPhaseTitles.Select((title, idx) =>
{
    var num = idx + 1;
    var isSearch = num == 4;
    var isVote = num == 8;
    var isReveal = num == 9;
    var actions = isReveal
        ? new[] { PublicAction.Reveal, PublicAction.Pause }
        : isVote
            ? new[] { PublicAction.Advance, PublicAction.SubmitVoteSummary, PublicAction.Pause }
            : isSearch
                ? new[] { PublicAction.Advance, PublicAction.ReleaseMaterials, PublicAction.Pause }
                : new[] { PublicAction.Advance, PublicAction.Pause };

    return new ScriptPhase
    {
        PhaseId = $"d-w-{num}",
        Title = title,
        PublicSegmentIds = [isSearch ? "d-w-seg-speech" : isReveal ? "d-truth" : "d-intro"],
        AllowedActions = actions,
        Conditions = [$"合成条件：{title}需全员核对公开信息后推进"],
        MaterialIds = isSearch ? worstMaterials : [],
        IsVotePhase = isVote,
        IsRevealPhase = isReveal,
        SourceSpanIds = ["demo-s1"],
        Hint = isSearch ? "合成最坏情况文案：本环含 5 组待发材料与 9 环流程。" : null,
        AdvanceLabel = num < worstPhaseTitles.Length ? $"进入{worstPhaseTitles[num]}" : null,
        RevealLabel = isReveal ? "公开真相" : null,
        RequiresAllMaterials = isSearch,
        OffersOpeningSpeech = num == 1,
    };
}).ToArray();

var worstPkg = baseDemo with
{
    PackageId = "pkg-demo-worst",
    Title = "合成演示剧目：雾夜钟楼长标题排版验证",
    PlayerCount = 6,
    Roles = worstRoles.Select(r => new RoleIndex
    {
        RoleId = r,
        PrivateMaterialRef = $"synthetic://{r}",
        SourceSpanIds = ["demo-s1"],
    }).ToArray(),
    Phases = worstPhases,
    Materials = worstMaterials.Select(m => new Material
    {
        MaterialId = m,
        Label = m,
        SourceSpanIds = ["demo-s2"],
    }).ToArray(),
    Tablet = TabletManifest.Empty,
    Segments =
    [
        ..baseDemo.Segments,
        new CanonicalSegment
        {
            SegmentId = "d-w-seg-speech",
            OriginalText = worstSpeech,
            SourceSpanIds = ["demo-s2"],
            Visibility = SegmentVisibility.Public,
        },
    ],
};

var jsonOpts = new JsonSerializerOptions { WriteIndented = true };
await File.WriteAllTextAsync(Path.Combine(packagesDir, "pkg-demo-worst-1.json"), JsonSerializer.Serialize(worstPkg, jsonOpts));

// 3. 补足 4 本合成演示剧本用于海报墙排版展示（不含任何真实剧本）
var extraDemos = new[]
{
    baseDemo with { PackageId = "pkg-demo-isle", Title = "合成示范：孤岛灯塔五人局", PlayerCount = 5 },
    baseDemo with { PackageId = "pkg-demo-rain", Title = "合成示范：古宅雨夜六人局", PlayerCount = 6 },
};
foreach (var extra in extraDemos)
{
    await File.WriteAllTextAsync(
        Path.Combine(packagesDir, $"{extra.PackageId}-1.json"),
        JsonSerializer.Serialize(extra, jsonOpts));
}

// 4. 预置进行中的合成演示存档与公开对话记录，确保打开主持台后主字幕直接显示 259 字长文案
using var store = new SessionStore(SessionStore.DefaultDatabasePath(dataRoot));
await store.InitializeAsync(default);
await store.RegisterPackageAsync(worstPkg, default);
var worstSessionId = $"session-{worstPkg.PackageId}";
await store.SaveSessionAsync(new Session
{
    SessionId = worstSessionId,
    PackageId = worstPkg.PackageId,
    PackageVersion = worstPkg.Version,
    ManifestHash = worstPkg.ManifestHash,
    State = SessionState.Playing,
    CurrentPhaseId = "d-w-4",
    Revision = 1,
    ReleasedMaterialIds = [],
}, default);

var t0 = DateTimeOffset.UtcNow.AddMinutes(-3);
await store.AppendPublicMessageAsync(new PublicMessage
{
    SessionId = worstSessionId,
    MessageId = "demo-worst-1",
    Author = PublicMessageAuthor.Host,
    Kind = PublicMessageKind.HostReply,
    Text = "全员已完成自我介绍与第一轮线索分配准备。",
    CreatedAt = t0,
}, default);
await store.AppendPublicMessageAsync(new PublicMessage
{
    SessionId = worstSessionId,
    MessageId = "demo-worst-2",
    Author = PublicMessageAuthor.Player,
    Kind = PublicMessageKind.PlayerSpeech,
    Text = "请问本轮每名玩家最多可以申请查看几处现场线索？",
    CreatedAt = t0.AddSeconds(10),
}, default);
await store.AppendPublicMessageAsync(new PublicMessage
{
    SessionId = worstSessionId,
    MessageId = "demo-worst-3",
    Author = PublicMessageAuthor.Host,
    Kind = PublicMessageKind.HostReply,
    Text = worstSpeech,
    CreatedAt = t0.AddSeconds(20),
}, default);

Console.WriteLine(worstPkg.PackageId);
return 0;
