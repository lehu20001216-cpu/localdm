using System.IO.Compression;
using System.Text;
using System.Xml.Linq;
using LocalDm.Core.Domain;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// 勘误文档（.docx / .txt）纯文本解析器。
/// .docx 直接用 System.IO.Compression 读取 word/document.xml，不引入任何新 NuGet 依赖。
/// </summary>
public static class ErrataDocumentParser
{
    private static readonly XNamespace WordNs = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    public static ErrataDocument? TryParseFromFile(string fullPath, string relativePath)
    {
        if (string.IsNullOrWhiteSpace(fullPath) || !File.Exists(fullPath))
        {
            return null;
        }

        try
        {
            var ext = Path.GetExtension(fullPath).ToLowerInvariant();
            string? text = ext switch
            {
                ".docx" => ReadDocxFile(fullPath),
                ".txt" => ReadTxtFile(fullPath),
                _ => null,
            };

            if (string.IsNullOrWhiteSpace(text))
            {
                return null;
            }

            return new ErrataDocument
            {
                SourceRelativePath = relativePath,
                Title = Path.GetFileNameWithoutExtension(relativePath),
                PlainText = NormalizeText(text),
            };
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or UnauthorizedAccessException or System.Xml.XmlException)
        {
            return null;
        }
    }

    public static ErrataDocument? TryParseFromBytes(byte[] bytes, string relativePath)
    {
        if (bytes is null || bytes.Length == 0)
        {
            return null;
        }

        try
        {
            var ext = Path.GetExtension(relativePath).ToLowerInvariant();
            string? text = ext switch
            {
                ".docx" => ReadDocxBytes(bytes),
                ".txt" => Encoding.UTF8.GetString(bytes),
                _ => null,
            };

            if (string.IsNullOrWhiteSpace(text))
            {
                return null;
            }

            return new ErrataDocument
            {
                SourceRelativePath = relativePath,
                Title = Path.GetFileNameWithoutExtension(relativePath),
                PlainText = NormalizeText(text),
            };
        }
        catch (Exception ex) when (ex is IOException or InvalidDataException or System.Xml.XmlException)
        {
            return null;
        }
    }

    public static string ReadDocxFile(string fullPath)
    {
        using var stream = File.OpenRead(fullPath);
        return ReadDocxStream(stream);
    }

    public static string ReadDocxBytes(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes, writable: false);
        return ReadDocxStream(stream);
    }

    private static string ReadDocxStream(Stream stream)
    {
        using var archive = new ZipArchive(stream, ZipArchiveMode.Read, leaveOpen: true);
        var docEntry = archive.GetEntry("word/document.xml");
        if (docEntry is null)
        {
            return string.Empty;
        }

        using var xmlStream = docEntry.Open();
        var doc = XDocument.Load(xmlStream, LoadOptions.PreserveWhitespace);
        var body = doc.Root?.Element(WordNs + "body");
        if (body is null)
        {
            return string.Empty;
        }

        var paragraphs = new List<string>();
        foreach (var p in body.Descendants(WordNs + "p"))
        {
            var sb = new StringBuilder();
            foreach (var node in p.Descendants())
            {
                if (node.Name == WordNs + "t")
                {
                    sb.Append(node.Value);
                }
                else if (node.Name == WordNs + "tab")
                {
                    sb.Append('\t');
                }
                else if (node.Name == WordNs + "br" || node.Name == WordNs + "cr")
                {
                    sb.Append('\n');
                }
            }

            var line = sb.ToString().Trim();
            if (line.Length > 0)
            {
                paragraphs.Add(line);
            }
        }

        return string.Join("\n", paragraphs);
    }

    private static string ReadTxtFile(string fullPath) =>
        File.ReadAllText(fullPath, Encoding.UTF8);

    private static string NormalizeText(string text)
    {
        var normalized = text.TrimStart('\uFEFF')
            .Replace("\r\n", "\n", StringComparison.Ordinal)
            .Replace('\r', '\n');
        var lines = normalized.Split('\n').Select(line => line.TrimEnd());
        return string.Join("\n", lines).Trim();
    }
}
