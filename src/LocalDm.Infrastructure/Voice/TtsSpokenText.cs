using LocalDm.Core.Text;

namespace LocalDm.Infrastructure.Voice;

/// <summary>朗读前把对话里的 Markdown 标记清洗成纯口语文字，不改动界面展示和聊天存档原串。</summary>
public static class TtsSpokenText
{
    public static string Normalize(string? text) => MarkdownText.ToPlainText(text);
}
