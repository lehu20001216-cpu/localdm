namespace LocalDm.Core.Hosting;

/// <summary>模型能提议的改正。提议只到确认条，执行要主持人点（ADR 0010）。</summary>
public enum CorrectionKind { RevertPhase, CorrectVote }

/// <summary>
/// 从模型回复里取出改正提议：只认单独一行、整行等于标记的写法，句子中间出现不算。
/// 取出后这一行从文字里去掉，不上屏、不进记忆、不朗读。
/// </summary>
public static class CorrectionProposal
{
    public const string RevertTag = "〔提议：回到上一环节〕";
    public const string CorrectVoteTag = "〔提议：重新录入票数〕";

    public static (string Text, CorrectionKind? Kind) Extract(string reply)
    {
        CorrectionKind? kind = null;
        var lines = new List<string>();
        foreach (var line in reply.Replace("\r\n", "\n").Split('\n'))
        {
            if (line.Trim() == RevertTag)
            {
                kind = CorrectionKind.RevertPhase;
            }
            else if (line.Trim() == CorrectVoteTag)
            {
                kind = CorrectionKind.CorrectVote;
            }
            else
            {
                lines.Add(line);
            }
        }

        return kind is null ? (reply, null) : (string.Join("\n", lines).Trim(), kind);
    }
}

/// <summary>主持人可确认的结构化提案类型。</summary>
public enum HostProposalKind
{
    RevertPhase,
    CorrectVote,
    AdvancePhase,
    ReleaseMaterial,
    StartCountdown,

    /// <summary>播放一段含剧透的音频（例如真相录音）；只能由主持人确认后播，不自动播。</summary>
    PlaySpoilerCue,

    /// <summary>把本环节某个角色的专属音频私发到该角色的平板私聊（不进电脑公放）。</summary>
    SendPrivateCue,

    /// <summary>把一张线索卡推送进指定角色的私聊（线索页本身仍对所有人开放）。</summary>
    SendPrivateClue,
}

/// <summary>模型提出、必须由主持人确认后才执行的动作。</summary>
public sealed record HostProposal(
    HostProposalKind Kind,
    string? MaterialId = null,
    int? Minutes = null,
    string? CueId = null,
    string? RoleId = null,
    string? CardId = null)
{
    private const string ProposalPrefix = "〔提议：";
    private const string ReleaseMaterialPrefix = "〔提议：发放材料|id=";
    private const string CountdownPrefix = "〔提议：倒计时|分钟=";
    private const string PlayAudioPrefix = "〔提议：播音频|id=";
    private const string SendPrivateCuePrefix = "〔提议：私发音频|";
    private const string SendPrivateCluePrefix = "〔提议：私发线索|";

    /// <summary>流式预览暂扣尾部尚未闭合的括号行；完整回复仍由 <see cref="Extract"/> 判定。</summary>
    public static string ExtractPreview(string reply) => HostReplyProtocol.ExtractPreview(reply);

    /// <summary>从模型回复中提取独立成行的提案；协议行（包括非法提案）不会进入公开正文。</summary>
    public static (string Text, HostProposal? Proposal) Extract(string reply)
    {
        var lines = reply.Replace("\r\n", "\n").Split('\n');
        var keptLines = new List<string>(lines.Length);
        HostProposal? proposal = null;
        var proposalCount = 0;
        var removedProtocolLine = false;

        foreach (var line in lines)
        {
            var trimmed = line.Trim();
            if (!trimmed.StartsWith(ProposalPrefix, StringComparison.Ordinal))
            {
                keptLines.Add(line);
                continue;
            }

            var closingIndex = trimmed.IndexOf('〕');
            if (closingIndex >= 0 && closingIndex != trimmed.Length - 1)
            {
                keptLines.Add(line);
                continue;
            }

            removedProtocolLine = true;
            if (closingIndex == trimmed.Length - 1 && TryParse(trimmed, out var parsed))
            {
                proposal = parsed;
                proposalCount++;
            }
        }

        if (!removedProtocolLine)
        {
            return (reply, null);
        }

        return (string.Join("\n", keptLines).Trim(), proposalCount == 1 ? proposal : null);
    }

    internal static bool TryParse(string tag, out HostProposal proposal)
    {
        if (tag == CorrectionProposal.RevertTag)
        {
            proposal = new HostProposal(HostProposalKind.RevertPhase);
            return true;
        }

        if (tag == CorrectionProposal.CorrectVoteTag)
        {
            proposal = new HostProposal(HostProposalKind.CorrectVote);
            return true;
        }

        if (tag == "〔提议：推进环节〕")
        {
            proposal = new HostProposal(HostProposalKind.AdvancePhase);
            return true;
        }

        if (tag.StartsWith(ReleaseMaterialPrefix, StringComparison.Ordinal) && tag.EndsWith('〕'))
        {
            var materialId = tag[ReleaseMaterialPrefix.Length..^1];
            if (materialId.Length > 0 && !materialId.Any(character => char.IsWhiteSpace(character) || "|=〔〕".Contains(character)))
            {
                proposal = new HostProposal(HostProposalKind.ReleaseMaterial, MaterialId: materialId);
                return true;
            }
        }

        if (tag.StartsWith(PlayAudioPrefix, StringComparison.Ordinal) && tag.EndsWith('〕'))
        {
            var cueId = tag[PlayAudioPrefix.Length..^1];
            if (cueId.Length > 0 && !cueId.Any(character => char.IsWhiteSpace(character) || "|=〔〕".Contains(character)))
            {
                proposal = new HostProposal(HostProposalKind.PlaySpoilerCue, CueId: cueId);
                return true;
            }
        }

        // 私发：只认「角色 + 编号」两个具名字段，字段顺序不限，多写或少写都不执行。
        if (tag.StartsWith(SendPrivateCuePrefix, StringComparison.Ordinal) && tag.EndsWith('〕')
            && TryParsePrivateTarget(tag[SendPrivateCuePrefix.Length..^1], out var cueRoleId, out var privateCueId))
        {
            proposal = new HostProposal(HostProposalKind.SendPrivateCue, CueId: privateCueId, RoleId: cueRoleId);
            return true;
        }

        if (tag.StartsWith(SendPrivateCluePrefix, StringComparison.Ordinal) && tag.EndsWith('〕')
            && TryParsePrivateTarget(tag[SendPrivateCluePrefix.Length..^1], out var clueRoleId, out var cardId))
        {
            proposal = new HostProposal(HostProposalKind.SendPrivateClue, CardId: cardId, RoleId: clueRoleId);
            return true;
        }

        if (tag.StartsWith(CountdownPrefix, StringComparison.Ordinal)
            && tag.EndsWith('〕')
            && int.TryParse(tag[CountdownPrefix.Length..^1], System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var minutes)
            && minutes is >= 1 and <= 120)
        {
            proposal = new HostProposal(HostProposalKind.StartCountdown, Minutes: minutes);
            return true;
        }

        proposal = null!;
        return false;
    }

    /// <summary>解析「角色=…|id=…」：两个字段各出现一次，其余一律视为非法提议。</summary>
    private static bool TryParsePrivateTarget(string body, out string roleId, out string targetId)
    {
        roleId = string.Empty;
        targetId = string.Empty;
        foreach (var part in body.Split('|'))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0) return false;
            var key = part[..eq].Trim();
            var value = part[(eq + 1)..].Trim();
            if (value.Length == 0 || value.Any(character => char.IsWhiteSpace(character) || "|=〔〕".Contains(character)))
            {
                return false;
            }

            if (string.Equals(key, "角色", StringComparison.Ordinal)) roleId = value;
            else if (string.Equals(key, "id", StringComparison.Ordinal)) targetId = value;
            else return false;
        }

        return roleId.Length > 0 && targetId.Length > 0;
    }
}
