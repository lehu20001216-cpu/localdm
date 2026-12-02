using System.Globalization;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Hosting;

/// <summary>模型回复的协议解析结果：纯净正文、可选主持提议与富内容消息块。</summary>
public sealed record HostReplyExtraction(
    string Text,
    HostProposal? Proposal,
    IReadOnlyList<ChatMessageBlock> Blocks,
    bool HadProtocolLine)
{
    /// <summary>
    /// 本轮静默写入的暗表进度（〔记进度：…〕）。
    ///
    /// 默认空集合：旧调用按四个位置参数构造的地方不用改，行为也不变。
    /// 这些更新只落库，不进正文、朗读与记忆。
    /// </summary>
    public IReadOnlyList<CheckpointProgressUpdate> ProgressUpdates { get; init; } = [];

    /// <summary>本轮回复中是否包含独立的 〔提议：…〕 行（即使格式非法被丢弃）。</summary>
    public bool HadProposalLine { get; init; }
}

/// <summary>一次暗表进度更新：哪个节点、变成什么状态。</summary>
public sealed record CheckpointProgressUpdate(string CheckpointId, CheckpointStatus Status);

/// <summary>
/// 模型回复控制标签的统一剥离与解析器：
/// - 支持 〔提议：...〕、〔展示线索：id=...〕、〔引用：type=...|id=...|label=...〕、〔记进度：id=...|state=...〕；
/// - 流式预览暂扣尾部未闭合 〔... 行，防止中间态泄漏到屏幕；
/// - 完整提取移除全部协议行（含畸形/非法协议行），保证正文、TTS 与记忆零泄漏。
/// </summary>
public static class HostReplyProtocol
{
    private const string ProposalPrefix = "〔提议：";
    private const string ShowCluePrefix = "〔展示线索：";
    private const string EntityLinkPrefix = "〔引用：";
    private const string CheckpointRecordPrefix = "〔记进度：";

    /// <summary>流式预览：暂扣尾部未闭合的括号行，并剥离已完整的控制协议行。</summary>
    public static string ExtractPreview(string reply)
    {
        if (string.IsNullOrEmpty(reply))
        {
            return string.Empty;
        }

        var lines = reply.Replace("\r\n", "\n").Split('\n');
        var trailingLine = lines[^1].TrimStart();
        if (trailingLine.StartsWith('〔') && !trailingLine.Contains('〕'))
        {
            lines = lines[..^1];
        }

        return Extract(string.Join("\n", lines)).Text;
    }

    /// <summary>从模型完整回复中提取独立成行的控制协议并剥离所有协议行。</summary>
    public static HostReplyExtraction Extract(string reply)
    {
        if (string.IsNullOrEmpty(reply))
        {
            return new HostReplyExtraction(string.Empty, null, [], false);
        }

        var lines = reply.Replace("\r\n", "\n").Split('\n');
        var keptLines = new List<string>(lines.Length);
        HostProposal? proposal = null;
        var proposalCount = 0;
        var removedProtocolLine = false;
        var hadProposalLine = false;

        var cards = new List<ClueCardRef>();
        var seenCardIds = new HashSet<string>(StringComparer.Ordinal);
        var links = new List<EntityLinkChatBlock>();
        var seenLinkKeys = new HashSet<(string TargetType, string TargetId, int? Page)>();
        var progressUpdates = new List<CheckpointProgressUpdate>();
        var progressIndexById = new Dictionary<string, int>(StringComparer.Ordinal);

        foreach (var line in lines)
        {
            var trimmed = line.Trim();
            var isProposal = trimmed.StartsWith(ProposalPrefix, StringComparison.Ordinal);
            var isShowClue = !isProposal && trimmed.StartsWith(ShowCluePrefix, StringComparison.Ordinal);
            var isEntityLink = !isProposal && !isShowClue && trimmed.StartsWith(EntityLinkPrefix, StringComparison.Ordinal);
            var isCheckpointRecord = !isProposal
                && !isShowClue
                && !isEntityLink
                && trimmed.StartsWith(CheckpointRecordPrefix, StringComparison.Ordinal);

            if (!isProposal && !isShowClue && !isEntityLink && !isCheckpointRecord)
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
            if (closingIndex != trimmed.Length - 1)
            {
                continue;
            }

            if (isProposal)
            {
                hadProposalLine = true;
                if (HostProposal.TryParse(trimmed, out var parsedProposal))
                {
                    proposal = parsedProposal;
                    proposalCount++;
                }
            }
            else if (isShowClue)
            {
                if (TryParseShowClue(trimmed, out var card) && seenCardIds.Add(card.CardId))
                {
                    cards.Add(card);
                }
            }
            else if (isEntityLink)
            {
                if (TryParseEntityLink(trimmed, out var link)
                    && seenLinkKeys.Add((link.TargetType, link.TargetId, link.Page)))
                {
                    links.Add(link);
                }
            }
            else if (isCheckpointRecord)
            {
                if (TryParseCheckpointRecord(trimmed, out var update))
                {
                    // 同一轮里同一个节点写多次，以最后一行为准：玩家可能在同一句话里
                    // 先说“走偏了”又补一句“其实已经猜到了”。
                    if (progressIndexById.TryGetValue(update.CheckpointId, out var existingIndex))
                    {
                        progressUpdates[existingIndex] = update;
                    }
                    else
                    {
                        progressIndexById[update.CheckpointId] = progressUpdates.Count;
                        progressUpdates.Add(update);
                    }
                }
            }
        }

        var blocks = new List<ChatMessageBlock>();
        if (cards.Count > 0)
        {
            blocks.Add(new ClueCardChatBlock { Cards = cards });
        }

        blocks.AddRange(links);

        var cleanedText = removedProtocolLine
            ? string.Join("\n", keptLines).Trim()
            : reply;

        return new HostReplyExtraction(
            cleanedText,
            proposalCount == 1 ? proposal : null,
            blocks,
            removedProtocolLine)
        {
            ProgressUpdates = progressUpdates,
            HadProposalLine = hadProposalLine,
        };
    }

    public static ActionCardChatBlock ToActionCardBlock(HostProposal proposal)
    {
        ArgumentNullException.ThrowIfNull(proposal);
        return proposal.Kind switch
        {
            HostProposalKind.RevertPhase => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.RevertPhase),
                Label = "回到上一环节",
            },
            HostProposalKind.CorrectVote => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.CorrectVote),
                Label = "重新录入票数",
            },
            HostProposalKind.AdvancePhase => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.AdvancePhase),
                Label = "推进环节",
            },
            HostProposalKind.ReleaseMaterial => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.ReleaseMaterial),
                Label = $"发放材料 {proposal.MaterialId}",
                MaterialId = proposal.MaterialId,
            },
            HostProposalKind.StartCountdown => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.StartCountdown),
                Label = $"开始 {proposal.Minutes} 分钟倒计时",
                Minutes = proposal.Minutes,
            },
            HostProposalKind.PlaySpoilerCue => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.PlaySpoilerCue),
                Label = $"播放音频 {proposal.CueId}",
                // 音频编号走现有的 materialId 字段传下去：界面按 ProposalKind 区分用途，
                // 不为一个还没落地的动作扩协议。
                MaterialId = proposal.CueId,
            },
            HostProposalKind.SendPrivateCue => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.SendPrivateCue),
                Label = $"私发给 {proposal.RoleId}：音频 {proposal.CueId}",
                MaterialId = proposal.CueId,
            },
            HostProposalKind.SendPrivateClue => new ActionCardChatBlock
            {
                ProposalKind = nameof(HostProposalKind.SendPrivateClue),
                Label = $"私发给 {proposal.RoleId}：线索 {proposal.CardId}",
                MaterialId = proposal.CardId,
            },
            _ => new ActionCardChatBlock
            {
                ProposalKind = proposal.Kind.ToString(),
                Label = proposal.Kind.ToString(),
            },
        };
    }

    private static bool TryParseShowClue(string tag, out ClueCardRef card)
    {
        card = null!;
        if (!tag.StartsWith(ShowCluePrefix, StringComparison.Ordinal) || !tag.EndsWith('〕'))
        {
            return false;
        }

        var body = tag[ShowCluePrefix.Length..^1];
        if (string.IsNullOrWhiteSpace(body))
        {
            return false;
        }

        string? cardId = null;
        string? side = null;
        foreach (var part in body.Split('|'))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0)
            {
                return false;
            }

            var key = part[..eq].Trim();
            var value = part[(eq + 1)..].Trim();
            if (string.Equals(key, "id", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsValidIdentifier(value))
                {
                    return false;
                }

                cardId = value;
            }
            else if (string.Equals(key, "side", StringComparison.OrdinalIgnoreCase))
            {
                if (string.Equals(value, "front", StringComparison.OrdinalIgnoreCase))
                {
                    side = "front";
                }
                else if (string.Equals(value, "back", StringComparison.OrdinalIgnoreCase))
                {
                    side = "back";
                }
                else
                {
                    return false;
                }
            }
            else
            {
                return false;
            }
        }

        if (cardId is null)
        {
            return false;
        }

        card = new ClueCardRef
        {
            CardId = cardId,
            Label = cardId,
            Side = side,
        };
        return true;
    }

    private static bool TryParseEntityLink(string tag, out EntityLinkChatBlock link)
    {
        link = null!;
        if (!tag.StartsWith(EntityLinkPrefix, StringComparison.Ordinal) || !tag.EndsWith('〕'))
        {
            return false;
        }

        var body = tag[EntityLinkPrefix.Length..^1];
        if (string.IsNullOrWhiteSpace(body))
        {
            return false;
        }

        string? targetType = null;
        string? targetId = null;
        string? label = null;
        int? page = null;

        foreach (var part in body.Split('|'))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0)
            {
                return false;
            }

            var key = part[..eq].Trim();
            var value = part[(eq + 1)..].Trim();
            if (string.Equals(key, "type", StringComparison.OrdinalIgnoreCase))
            {
                targetType = value.ToLowerInvariant() switch
                {
                    "card" => "card",
                    "role" or "role_page" => "role_page",
                    "manual" or "manual_page" => "manual_page",
                    _ => null,
                };
                if (targetType is null)
                {
                    return false;
                }
            }
            else if (string.Equals(key, "id", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsValidIdentifier(value))
                {
                    return false;
                }

                targetId = value;
            }
            else if (string.Equals(key, "label", StringComparison.OrdinalIgnoreCase))
            {
                if (value.Length == 0 || value.IndexOfAny(['〔', '〕']) >= 0)
                {
                    return false;
                }

                label = value;
            }
            else if (string.Equals(key, "page", StringComparison.OrdinalIgnoreCase))
            {
                if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var parsedPage) || parsedPage < 1)
                {
                    return false;
                }

                page = parsedPage;
            }
            else
            {
                return false;
            }
        }

        if (targetType is null || targetId is null)
        {
            return false;
        }

        if (label is null)
        {
            if (targetType != "card")
            {
                return false;
            }

            label = targetId;
        }

        link = new EntityLinkChatBlock
        {
            TargetType = targetType,
            TargetId = targetId,
            Label = label,
            Page = page,
        };
        return true;
    }

    private static bool TryParseCheckpointRecord(string tag, out CheckpointProgressUpdate update)
    {
        update = null!;
        if (!tag.StartsWith(CheckpointRecordPrefix, StringComparison.Ordinal) || !tag.EndsWith('〕'))
        {
            return false;
        }

        var body = tag[CheckpointRecordPrefix.Length..^1];
        if (string.IsNullOrWhiteSpace(body))
        {
            return false;
        }

        string? checkpointId = null;
        CheckpointStatus? status = null;
        foreach (var part in body.Split('|'))
        {
            var eq = part.IndexOf('=');
            if (eq <= 0)
            {
                return false;
            }

            var key = part[..eq].Trim();
            var value = part[(eq + 1)..].Trim();
            if (string.Equals(key, "id", StringComparison.OrdinalIgnoreCase))
            {
                if (!IsValidIdentifier(value))
                {
                    return false;
                }

                checkpointId = value;
            }
            else if (string.Equals(key, "state", StringComparison.OrdinalIgnoreCase))
            {
                status = value.ToLowerInvariant() switch
                {
                    "untouched" => CheckpointStatus.Untouched,
                    "off_track" => CheckpointStatus.OffTrack,
                    "solved" => CheckpointStatus.Solved,
                    _ => null,
                };
                if (status is null)
                {
                    return false;
                }
            }
            else
            {
                return false;
            }
        }

        if (checkpointId is null || status is null)
        {
            return false;
        }

        update = new CheckpointProgressUpdate(checkpointId, status.Value);
        return true;
    }

    private static bool IsValidIdentifier(string value) =>
        value.Length > 0 && !value.Any(ch => char.IsWhiteSpace(ch) || "|=〔〕".Contains(ch));
}
