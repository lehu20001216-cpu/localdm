namespace LocalDm.Core.Tablet;

/// <summary>
/// 玩家发言的消息块组装：原声在最上面，然后是正文，最后是附带的线索卡。
///
/// 放在 Core 里而不是留在宿主内部，是因为平板公屏与电脑「本局记录」读的是同一批数据 ——
/// 顺序与取舍只有一处定义，两端不可能各写一套。
/// </summary>
public static class PlayerMessageBlocks
{
    public static IReadOnlyList<ChatMessageBlock>? Build(
        string? text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        PlayerAudioClip? audio = null)
    {
        var hasCards = attachedCards is { Count: > 0 };
        if (!hasCards && audio is null)
        {
            return null;
        }

        var blocks = new List<ChatMessageBlock>();
        if (audio is not null)
        {
            blocks.Add(audio.ToBlock());
        }

        if (!string.IsNullOrWhiteSpace(text))
        {
            blocks.Add(new TextChatBlock { Text = text });
        }

        if (hasCards)
        {
            blocks.Add(new ClueCardChatBlock { Cards = attachedCards! });
        }

        return blocks;
    }
}
