using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using LocalDm.Core.Text;

namespace LocalDm.App.Controls;

/// <summary>
/// 把绑定字符串中的轻量行内 Markdown 渲染成 TextBlock 的 Run 序列（加粗/斜体/代码），
/// 不修改 ViewModel 与存档里的原始文本。
/// </summary>
public static class MarkdownInlineBehavior
{
    private static readonly FontFamily CodeFont = new("Consolas, Courier New");

    public static readonly DependencyProperty TextProperty = DependencyProperty.RegisterAttached(
        "Text",
        typeof(string),
        typeof(MarkdownInlineBehavior),
        new PropertyMetadata(null, OnTextChanged));

    public static string? GetText(DependencyObject element) =>
        (string?)element.GetValue(TextProperty);

    public static void SetText(DependencyObject element, string? value) =>
        element.SetValue(TextProperty, value);

    private static void OnTextChanged(DependencyObject d, DependencyPropertyChangedEventArgs e)
    {
        if (d is not TextBlock block)
        {
            return;
        }

        block.Inlines.Clear();
        var text = e.NewValue as string;
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        foreach (var span in MarkdownText.ParseSpans(text, spoken: false))
        {
            var run = new Run(span.Text);
            switch (span.Kind)
            {
                case MarkdownSpanKind.Bold:
                    run.FontWeight = FontWeights.Bold;
                    break;
                case MarkdownSpanKind.Italic:
                    run.FontStyle = FontStyles.Italic;
                    break;
                case MarkdownSpanKind.BoldItalic:
                    run.FontWeight = FontWeights.Bold;
                    run.FontStyle = FontStyles.Italic;
                    break;
                case MarkdownSpanKind.Code:
                    run.FontFamily = CodeFont;
                    break;
            }

            block.Inlines.Add(run);
        }
    }
}
