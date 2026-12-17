using System.IO.Compression;
using System.Text;

namespace LocalDm.Infrastructure.Import;

/// <summary>
/// Result of bounded, streaming PDF inspection.
/// </summary>
public sealed record PdfInspectionResult(
    int PageCount,
    bool IsEncrypted,
    string? ErrorCode = null,
    string? ErrorMessage = null);

/// <summary>
/// Bounded, streaming PDF page counter and upfront encryption detector.
/// Avoids reading entire PDF files into memory (no full-file <c>File.ReadAllBytes</c> or
/// Latin-1 string copies), skips large non-object binary streams directly via <c>/Length</c>,
/// decompresses <c>/ObjStm</c> object streams with bounded limits, and detects <c>/Encrypt</c>
/// entries upfront so password-protected PDFs fail fast with <see cref="PasswordProtectedErrorCode"/>.
/// </summary>
public static class PdfInspector
{
    public const string PasswordProtectedErrorCode = "PDF_PASSWORD_PROTECTED";

    public const string PasswordProtectedDefaultMessage =
        "检测到受密码保护的 PDF 文件，无法导入。请先解除 PDF 密码保护后再重试。";

    private const int ChunkSize = 64 * 1024;
    private const int TailScanBytes = 64 * 1024;
    private const int MaxDictHeaderBytes = 4096;
    private const int MaxObjectStreamCompressedBytes = 16 * 1024 * 1024;
    private const int MaxObjectStreamDecompressedBytes = 32 * 1024 * 1024;
    private const int OverlapBytes = 256;

    private static readonly byte[] StreamKeyword = "stream"u8.ToArray();
    private static readonly byte[] EndStreamKeyword = "endstream"u8.ToArray();

    public static PdfInspectionResult Inspect(string path)
    {
        FileStream stream;
        try
        {
            stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, ChunkSize);
        }
        catch (IOException)
        {
            return new PdfInspectionResult(1, IsEncrypted: false);
        }

        using (stream)
        {
            try
            {
                return InspectStream(stream);
            }
            catch (IOException)
            {
                return new PdfInspectionResult(1, IsEncrypted: false);
            }
        }
    }

    private static PdfInspectionResult InspectStream(FileStream stream)
    {
        var fileLength = stream.Length;
        if (fileLength == 0)
        {
            return new PdfInspectionResult(1, IsEncrypted: false);
        }

        // Fast-path upfront check: inspect the trailer tail (last 64 KB) for /Encrypt.
        if (TailContainsEncrypt(stream, fileLength))
        {
            return EncryptedResult();
        }

        stream.Position = 0;

        var pageObjectCount = 0;
        var maxPagesTreeCount = 0;

        // Sliding window buffer: [overlap | fresh chunk]
        var buffer = new byte[OverlapBytes + ChunkSize];
        var carried = 0;
        long bufferStartOffset = 0;

        while (true)
        {
            var read = ReadExactOrAvailable(stream, buffer, carried, ChunkSize);
            if (read == 0 && carried == 0)
            {
                break;
            }

            var total = carried + read;
            var span = buffer.AsSpan(0, total);
            var isFinalChunk = read < ChunkSize;

            // Check if a "stream" keyword appears in this window so we can handle or skip the stream body.
            var scanLimit = isFinalChunk ? total : Math.Max(0, total - OverlapBytes);
            var streamIdx = FindStreamKeyword(span, scanLimit);

            if (streamIdx >= 0)
            {
                // Analyze text before the "stream" keyword. Because the previous chunk stopped at
                // maxMatchStart = total - keep, [0..carried) has not been scanned yet, so scan from 0.
                var preSlice = span[..streamIdx];

                if (ContainsEncryptEntry(preSlice))
                {
                    return EncryptedResult();
                }

                ScanPdfMarkup(preSlice, minMatchStart: 0, ref pageObjectCount, ref maxPagesTreeCount);

                ReadOnlySpan<byte> dictSpan;
                if (streamIdx < MaxDictHeaderBytes && bufferStartOffset > 0 && stream.CanSeek)
                {
                    var headerBytes = ReadPrecedingHeader(stream, bufferStartOffset + streamIdx);
                    var dictStart = FindPrecedingDictStart(headerBytes, headerBytes.Length);
                    dictSpan = headerBytes.AsSpan(dictStart);
                }
                else
                {
                    var dictStart = FindPrecedingDictStart(span, streamIdx);
                    dictSpan = span[dictStart..streamIdx];
                }

                var isObjStm = IsObjectStreamDictionary(dictSpan);
                var declaredLength = TryParseDirectLength(dictSpan);
                var isFlate = HasFlateDecodeFilter(dictSpan);

                // Compute exact file offset right after "stream\r\n" or "stream\n".
                var afterKeyword = streamIdx + StreamKeyword.Length;
                if (afterKeyword < total && span[afterKeyword] == (byte)'\r')
                {
                    afterKeyword++;
                }
                if (afterKeyword < total && span[afterKeyword] == (byte)'\n')
                {
                    afterKeyword++;
                }

                var streamDataStartOffset = bufferStartOffset + afterKeyword;
                stream.Position = streamDataStartOffset;

                if (isObjStm)
                {
                    InspectObjectStream(stream, declaredLength, isFlate, ref pageObjectCount, ref maxPagesTreeCount);
                }
                else
                {
                    SkipStreamBody(stream, declaredLength);
                }

                // Reset sliding window after skipping/reading the stream body.
                carried = 0;
                bufferStartOffset = stream.Position;
                continue;
            }

            // No stream keyword in [0..scanLimit): scan markup in this chunk.
            var markupEnd = isFinalChunk ? total : scanLimit;
            if (ContainsEncryptEntry(span[..total]))
            {
                return EncryptedResult();
            }

            ScanPdfMarkup(span[..total], minMatchStart: 0, ref pageObjectCount, ref maxPagesTreeCount, maxMatchStart: markupEnd);

            if (isFinalChunk)
            {
                break;
            }

            // Carry tail overlap to catch tokens split across chunk boundaries.
            var keep = Math.Min(OverlapBytes, total);
            Buffer.BlockCopy(buffer, total - keep, buffer, 0, keep);
            bufferStartOffset += total - keep;
            carried = keep;
        }

        var count = pageObjectCount > 0
            ? pageObjectCount
            : (maxPagesTreeCount > 0 ? maxPagesTreeCount : 1);
        return new PdfInspectionResult(Math.Max(1, count), IsEncrypted: false);
    }

    private static PdfInspectionResult EncryptedResult() =>
        new(0, IsEncrypted: true, PasswordProtectedErrorCode, PasswordProtectedDefaultMessage);

    private static bool TailContainsEncrypt(FileStream stream, long fileLength)
    {
        var tailLength = (int)Math.Min(fileLength, TailScanBytes);
        stream.Position = fileLength - tailLength;
        var tail = new byte[tailLength];
        var read = ReadExactOrAvailable(stream, tail, 0, tailLength);
        var slice = tail.AsSpan(0, read);

        // Only inspect actual trailer dictionaries ("trailer <<...>>") or XRef stream dictionaries
        // ("/Type /XRef ... >>") in the tail so arbitrary binary stream payloads cannot false-positive.
        var lastEndStream = slice.LastIndexOf(EndStreamKeyword);
        var afterStreams = lastEndStream >= 0 ? slice[(lastEndStream + EndStreamKeyword.Length)..] : slice;
        if (ContainsEncryptEntry(afterStreams))
        {
            return true;
        }

        // For PDF 1.5+ cross-reference streams, /Encrypt lives in the /Type /XRef dictionary before "stream".
        ReadOnlySpan<byte> xrefNeedle = "/XRef"u8;
        var xrefIdx = slice.LastIndexOf(xrefNeedle);
        if (xrefIdx >= 0)
        {
            var dictStart = FindPrecedingDictStart(slice, xrefIdx, insideDictionary: true);
            var streamPos = FindStreamKeyword(slice[dictStart..], slice.Length - dictStart);
            var dictSlice = streamPos >= 0 ? slice[dictStart..(dictStart + streamPos)] : slice[dictStart..];
            if (ContainsEncryptEntry(dictSlice))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>
    /// Detects a PDF dictionary <c>/Encrypt</c> entry followed by an indirect reference (<c>N M R</c>)
    /// or inline dictionary (<c>&lt;&lt;</c>). Avoids false positives on plain text words.
    /// </summary>
    private static bool ContainsEncryptEntry(ReadOnlySpan<byte> data)
    {
        ReadOnlySpan<byte> needle = "/Encrypt"u8;
        var offset = 0;
        while (offset < data.Length)
        {
            var found = data[offset..].IndexOf(needle);
            if (found < 0)
            {
                return false;
            }

            var idx = offset + found;
            var after = idx + needle.Length;
            if (after >= data.Length)
            {
                return false;
            }

            // Next byte must be whitespace or '<' (not a letter/digit like /Encrypted).
            var next = data[after];
            if (IsAsciiLetterOrDigit(next))
            {
                offset = after;
                continue;
            }

            var cursor = SkipWhitespace(data, after);
            if (cursor + 1 < data.Length && data[cursor] == (byte)'<' && data[cursor + 1] == (byte)'<')
            {
                return true;
            }

            // Check indirect reference: <digits> <ws> <digits> <ws> R
            if (TryReadIndirectRef(data, cursor))
            {
                return true;
            }

            offset = after;
        }

        return false;
    }

    private static bool TryReadIndirectRef(ReadOnlySpan<byte> data, int index)
    {
        var p = index;
        if (p >= data.Length || !IsAsciiDigit(data[p]))
        {
            return false;
        }
        while (p < data.Length && IsAsciiDigit(data[p]))
        {
            p++;
        }

        var ws1 = p;
        p = SkipWhitespace(data, p);
        if (p == ws1 || p >= data.Length || !IsAsciiDigit(data[p]))
        {
            return false;
        }
        while (p < data.Length && IsAsciiDigit(data[p]))
        {
            p++;
        }

        var ws2 = p;
        p = SkipWhitespace(data, p);
        if (p == ws2 || p >= data.Length || data[p] != (byte)'R')
        {
            return false;
        }

        return p + 1 >= data.Length || !IsAsciiLetterOrDigit(data[p + 1]);
    }

    private static void InspectObjectStream(
        FileStream stream,
        long? declaredLength,
        bool isFlate,
        ref int pageObjectCount,
        ref int maxPagesTreeCount)
    {
        byte[] rawStream;
        if (declaredLength is { } len and >= 0 and <= MaxObjectStreamCompressedBytes)
        {
            rawStream = new byte[(int)len];
            var read = ReadExactOrAvailable(stream, rawStream, 0, rawStream.Length);
            if (read < rawStream.Length)
            {
                rawStream = rawStream[..read];
            }

            // Advance past trailing whitespace + "endstream" if present nearby.
            AdvancePastEndStream(stream);
        }
        else
        {
            rawStream = ReadStreamUntilEndStream(stream, MaxObjectStreamCompressedBytes);
        }

        if (rawStream.Length == 0)
        {
            return;
        }

        ReadOnlySpan<byte> payload = isFlate
            ? TryDecompressFlate(rawStream)
            : rawStream;

        if (payload.Length == 0)
        {
            return;
        }

        ScanPdfMarkup(payload, 0, ref pageObjectCount, ref maxPagesTreeCount);
    }

    private static byte[] TryDecompressFlate(byte[] compressed)
    {
        // Trim leading/trailing CR/LF if any slipped into an indirect-length capture.
        var start = 0;
        var end = compressed.Length;
        while (end > start && (compressed[end - 1] == (byte)'\n' || compressed[end - 1] == (byte)'\r'))
        {
            end--;
        }

        var length = end - start;
        if (length <= 0)
        {
            return [];
        }

        // 1) Standard PDF /FlateDecode uses ZLib (RFC 1950).
        if (TryDecompressWith(compressed, start, length, useZLib: true, out var zlibResult))
        {
            return zlibResult;
        }

        // 2) Fallback: raw Deflate (used by some non-compliant producers and synthetic fixtures).
        if (TryDecompressWith(compressed, start, length, useZLib: false, out var deflateResult))
        {
            return deflateResult;
        }

        return [];
    }

    private static bool TryDecompressWith(byte[] data, int start, int length, bool useZLib, out byte[] result)
    {
        try
        {
            using var input = new MemoryStream(data, start, length, writable: false);
            using Stream decompressor = useZLib
                ? new ZLibStream(input, CompressionMode.Decompress)
                : new DeflateStream(input, CompressionMode.Decompress);
            using var output = new MemoryStream();
            var chunk = new byte[16 * 1024];
            var total = 0;
            int read;
            while ((read = decompressor.Read(chunk, 0, chunk.Length)) > 0)
            {
                total += read;
                if (total > MaxObjectStreamDecompressedBytes)
                {
                    result = [];
                    return false;
                }
                output.Write(chunk, 0, read);
            }

            result = output.ToArray();
            return result.Length > 0;
        }
        catch (InvalidDataException)
        {
            result = [];
            return false;
        }
    }

    private static void SkipStreamBody(FileStream stream, long? declaredLength)
    {
        var startPos = stream.Position;
        if (declaredLength is { } len and >= 0
            && startPos <= stream.Length
            && len <= stream.Length - startPos)
        {
            stream.Position = startPos + len;
            // Verify "endstream" appears shortly after declaredLength; if so, fast-skip succeeded!
            if (AdvancePastEndStream(stream, maxProbeBytes: 64))
            {
                return;
            }

            // Declared length didn't land on endstream (e.g. malformed length); rewind and scan.
            stream.Position = startPos;
        }

        ScanUntilEndStream(stream);
    }

    private static bool AdvancePastEndStream(FileStream stream, int maxProbeBytes = 128)
    {
        var saved = stream.Position;
        var probe = new byte[maxProbeBytes];
        var read = ReadExactOrAvailable(stream, probe, 0, probe.Length);
        var idx = probe.AsSpan(0, read).IndexOf(EndStreamKeyword);
        if (idx >= 0)
        {
            stream.Position = saved + idx + EndStreamKeyword.Length;
            return true;
        }

        stream.Position = saved;
        return false;
    }

    private static void ScanUntilEndStream(FileStream stream)
    {
        var buffer = new byte[EndStreamKeyword.Length + ChunkSize];
        var carried = 0;
        while (true)
        {
            var read = stream.Read(buffer, carried, ChunkSize);
            if (read == 0)
            {
                return;
            }

            var total = carried + read;
            var idx = buffer.AsSpan(0, total).IndexOf(EndStreamKeyword);
            if (idx >= 0)
            {
                var remainingAfter = total - (idx + EndStreamKeyword.Length);
                stream.Position -= remainingAfter;
                return;
            }

            carried = Math.Min(EndStreamKeyword.Length, total);
            Buffer.BlockCopy(buffer, total - carried, buffer, 0, carried);
        }
    }

    private static byte[] ReadStreamUntilEndStream(FileStream stream, int maxBytes)
    {
        using var output = new MemoryStream();
        var buffer = new byte[EndStreamKeyword.Length + ChunkSize];
        var carried = 0;

        while (true)
        {
            var read = stream.Read(buffer, carried, ChunkSize);
            if (read == 0)
            {
                if (carried > 0 && output.Length < maxBytes)
                {
                    output.Write(buffer, 0, Math.Min(carried, maxBytes - (int)output.Length));
                }
                return output.ToArray();
            }

            var total = carried + read;
            var idx = buffer.AsSpan(0, total).IndexOf(EndStreamKeyword);
            if (idx >= 0)
            {
                if (idx > 0 && output.Length < maxBytes)
                {
                    output.Write(buffer, 0, Math.Min(idx, maxBytes - (int)output.Length));
                }
                var remainingAfter = total - (idx + EndStreamKeyword.Length);
                stream.Position -= remainingAfter;
                return output.ToArray();
            }

            var safeFlush = Math.Max(0, total - EndStreamKeyword.Length);
            if (safeFlush > 0 && output.Length < maxBytes)
            {
                output.Write(buffer, 0, Math.Min(safeFlush, maxBytes - (int)output.Length));
            }

            carried = total - safeFlush;
            Buffer.BlockCopy(buffer, safeFlush, buffer, 0, carried);
        }
    }

    private static void ScanPdfMarkup(
        ReadOnlySpan<byte> data,
        int minMatchStart,
        ref int pageObjectCount,
        ref int maxPagesTreeCount,
        int? maxMatchStart = null)
    {
        var limit = maxMatchStart ?? data.Length;
        ReadOnlySpan<byte> typeNeedle = "/Type"u8;

        var offset = Math.Max(0, minMatchStart);
        while (offset < limit)
        {
            var found = data[offset..].IndexOf(typeNeedle);
            if (found < 0)
            {
                break;
            }

            var matchStart = offset + found;
            if (matchStart >= limit)
            {
                break;
            }

            var cursor = SkipWhitespace(data, matchStart + typeNeedle.Length);
            if (cursor + 5 <= data.Length && data[cursor..].StartsWith("/Page"u8))
            {
                var afterPage = cursor + 5;
                if (afterPage >= data.Length || !IsAsciiLetter(data[afterPage]))
                {
                    pageObjectCount++;
                    offset = afterPage;
                    continue;
                }

                if (afterPage < data.Length && data[afterPage] == (byte)'s'
                    && (afterPage + 1 >= data.Length || !IsAsciiLetter(data[afterPage + 1])))
                {
                    // /Type /Pages — look for /Count <N> in the surrounding dictionary window.
                    var dictStart = Math.Max(0, matchStart - 256);
                    var dictEnd = Math.Min(data.Length, afterPage + 512);
                    if (TryParsePagesCount(data[dictStart..dictEnd], out var treeCount) && treeCount > maxPagesTreeCount)
                    {
                        maxPagesTreeCount = treeCount;
                    }

                    offset = afterPage + 1;
                    continue;
                }
            }

            offset = matchStart + typeNeedle.Length;
        }
    }

    private static bool TryParsePagesCount(ReadOnlySpan<byte> dictWindow, out int count)
    {
        ReadOnlySpan<byte> needle = "/Count"u8;
        var idx = dictWindow.IndexOf(needle);
        while (idx >= 0)
        {
            var after = idx + needle.Length;
            if (after < dictWindow.Length && !IsAsciiLetterOrDigit(dictWindow[after]))
            {
                var cursor = SkipWhitespace(dictWindow, after);
                if (TryParsePositiveInt(dictWindow, cursor, out count))
                {
                    return true;
                }
            }

            var next = dictWindow[after..].IndexOf(needle);
            idx = next >= 0 ? after + next : -1;
        }

        count = 0;
        return false;
    }

    private static int FindStreamKeyword(ReadOnlySpan<byte> span, int limit)
    {
        var searchEnd = Math.Min(span.Length, limit + StreamKeyword.Length + 2);
        var offset = 0;
        while (offset < searchEnd)
        {
            var found = span[offset..searchEnd].IndexOf(StreamKeyword);
            if (found < 0)
            {
                return -1;
            }

            var idx = offset + found;
            if (idx >= limit)
            {
                return -1;
            }

            // Must NOT be "endstream" (preceded by 'd') or part of an identifier/name.
            var validBefore = idx == 0 || !IsAsciiLetterOrDigit(span[idx - 1]);
            var after = idx + StreamKeyword.Length;
            // PDF spec §7.3.8.1: "stream" MUST be followed by CRLF or LF.
            var validAfter = (after < span.Length && span[after] == (byte)'\n')
                || (after + 1 < span.Length && span[after] == (byte)'\r' && span[after + 1] == (byte)'\n');

            if (validBefore && validAfter)
            {
                return idx;
            }

            offset = idx + 1;
        }

        return -1;
    }

    private static byte[] ReadPrecedingHeader(FileStream stream, long streamKeywordOffset)
    {
        var headerLength = (int)Math.Min(MaxDictHeaderBytes, streamKeywordOffset);
        if (headerLength <= 0)
        {
            return [];
        }

        var savedPosition = stream.Position;
        var headerBuffer = new byte[headerLength];
        try
        {
            stream.Position = streamKeywordOffset - headerLength;
            var read = ReadExactOrAvailable(stream, headerBuffer, 0, headerLength);
            return read == headerLength ? headerBuffer : headerBuffer[..read];
        }
        finally
        {
            stream.Position = savedPosition;
        }
    }

    private static int FindPrecedingDictStart(ReadOnlySpan<byte> span, int endIdx, bool insideDictionary = false)
    {
        var searchStart = Math.Max(0, endIdx - MaxDictHeaderBytes);
        var slice = span[searchStart..endIdx];
        var depth = insideDictionary ? 1 : 0;
        var seenClose = insideDictionary;

        for (var i = slice.Length - 2; i >= 0; i--)
        {
            if (slice[i] == (byte)'>' && slice[i + 1] == (byte)'>')
            {
                depth++;
                seenClose = true;
                i--;
            }
            else if (slice[i] == (byte)'<' && slice[i + 1] == (byte)'<')
            {
                if (!seenClose || depth <= 1)
                {
                    return searchStart + i;
                }

                depth--;
                i--;
            }
        }

        return searchStart;
    }

    private static bool IsObjectStreamDictionary(ReadOnlySpan<byte> dict)
    {
        ReadOnlySpan<byte> needle = "/ObjStm"u8;
        var idx = dict.IndexOf(needle);
        if (idx < 0)
        {
            return false;
        }

        var after = idx + needle.Length;
        return after >= dict.Length || !IsAsciiLetterOrDigit(dict[after]);
    }

    private static bool HasFlateDecodeFilter(ReadOnlySpan<byte> dict)
    {
        ReadOnlySpan<byte> needle = "/FlateDecode"u8;
        var idx = dict.IndexOf(needle);
        if (idx < 0)
        {
            return false;
        }

        var after = idx + needle.Length;
        return after >= dict.Length || !IsAsciiLetterOrDigit(dict[after]);
    }

    private static long? TryParseDirectLength(ReadOnlySpan<byte> dict)
    {
        ReadOnlySpan<byte> needle = "/Length"u8;
        var offset = 0;
        while (offset < dict.Length)
        {
            var found = dict[offset..].IndexOf(needle);
            if (found < 0)
            {
                return null;
            }

            var after = offset + found + needle.Length;
            if (after < dict.Length && IsAsciiLetterOrDigit(dict[after]))
            {
                offset = after;
                continue;
            }

            var cursor = SkipWhitespace(dict, after);
            if (!TryParseNonNegativeLong(dict, cursor, out var value, out var endPos))
            {
                offset = after;
                continue;
            }

            // If followed by "<ws><digits><ws>R", it's an indirect reference, not a direct length!
            if (TryReadIndirectRef(dict, cursor))
            {
                return null;
            }

            // Ensure value isn't followed by another digit/letter.
            if (endPos < dict.Length && IsAsciiLetterOrDigit(dict[endPos]))
            {
                offset = after;
                continue;
            }

            return value;
        }

        return null;
    }

    private static int ReadExactOrAvailable(Stream stream, byte[] buffer, int offset, int count)
    {
        var total = 0;
        while (total < count)
        {
            var read = stream.Read(buffer, offset + total, count - total);
            if (read == 0)
            {
                break;
            }
            total += read;
        }
        return total;
    }

    private static int SkipWhitespace(ReadOnlySpan<byte> data, int index)
    {
        while (index < data.Length && IsPdfWhitespace(data[index]))
        {
            index++;
        }
        return index;
    }

    private static bool TryParsePositiveInt(ReadOnlySpan<byte> data, int index, out int value)
    {
        value = 0;
        if (!TryParseNonNegativeLong(data, index, out var parsed, out _) || parsed <= 0 || parsed > int.MaxValue)
        {
            return false;
        }
        value = (int)parsed;
        return true;
    }

    private static bool TryParseNonNegativeLong(ReadOnlySpan<byte> data, int index, out long value, out int endPos)
    {
        value = 0;
        endPos = index;
        if (index >= data.Length || !IsAsciiDigit(data[index]))
        {
            return false;
        }

        long acc = 0;
        var p = index;
        while (p < data.Length && IsAsciiDigit(data[p]))
        {
            var digit = data[p] - (byte)'0';
            if (acc > (long.MaxValue - digit) / 10)
            {
                return false;
            }
            acc = acc * 10 + digit;
            p++;
        }

        value = acc;
        endPos = p;
        return true;
    }

    private static bool IsPdfWhitespace(byte b) =>
        b is (byte)' ' or (byte)'\t' or (byte)'\r' or (byte)'\n' or 0 or (byte)'\f';

    private static bool IsAsciiDigit(byte b) => b is >= (byte)'0' and <= (byte)'9';

    private static bool IsAsciiLetter(byte b) =>
        b is (>= (byte)'a' and <= (byte)'z') or (>= (byte)'A' and <= (byte)'Z');

    private static bool IsAsciiLetterOrDigit(byte b) => IsAsciiLetter(b) || IsAsciiDigit(b);
}
