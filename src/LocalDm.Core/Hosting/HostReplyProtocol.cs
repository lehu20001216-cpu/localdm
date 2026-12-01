using System.Globalization;
using LocalDm.Core.Tablet;

namespace LocalDm.Core.Hosting;

/// <summary>模型回复的协议解析结果：纯净正文、可选主持提议与富内容消息块。</summary>
public sealed record HostReplyExtraction(
    string Text,
    HostProposal? Proposal,
    IReadOnlyList<ChatMessageBlock> Blocks,
    bool HadProtocolLine);

/// <summary>
/// 模型回复控制标签的统一剥离与解析器：
/// - 支持 〔提议：...〕、〔展示线索：id=...〕、〔引用：type=...|id=...|label=...〕；
/// - 流式预览暂扣尾部未闭合 〔... 行，防止中间态泄漏到屏幕；
/// - 完整提取移除全部协议行（含畸形/非法协议行），保证正文、TTS 与记忆零泄漏。
/// </summary>
public static class HostReplyProtocol
{
    private const string ProposalPrefix = "〔提议：";
    private const string ShowCluePrefix = "〔展示线索：";
    private const string EntityLinkPrefix = "〔引用：";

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

        var cards = new List<ClueCardRef>();
        var seenCardIds = new HashSet<string>(StringComparer.Ordinal);
        var links = new List<EntityLinkChatBlock>();
        var seenLinkKeys = new HashSet<(string TargetType, string TargetId, int? Page)>();

        foreach (var line in lines)
        {
            var trimmed = line.Trim();
            var isProposal = trimmed.StartsWith(ProposalPrefix, StringComparison.Ordinal);
            var isShowClue = !isProposal && trimmed.StartsWith(ShowCluePrefix, StringComparison.Ordinal);
            var isEntityLink = !isProposal && !isShowClue && trimmed.StartsWith(EntityLinkPrefix, StringComparison.Ordinal);

            if (!isProposal && !isShowClue && !isEntityLink)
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
            removedProtocolLine);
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

    private static bool IsValidIdentifier(string value) =>
        value.Length > 0 && !value.Any(ch => char.IsWhiteSpace(ch) || "|=〔〕".Contains(ch));
}
