using System.Diagnostics;
using System.Globalization;
using System.Text;
using NAudio.Wave;
using NAudio.Wave.SampleProviders;
using SherpaOnnx;

return EvalCli.Run(args);

internal static class EvalCli
{
    public static int Run(string[] args)
    {
        Console.OutputEncoding = Encoding.UTF8;

        if (args.Contains("--list-devices"))
        {
            ListDevices();
            return 0;
        }

        string? wavDir = null;
        string? modelDir = null;
        string modelType = "auto";
        string? hotwords = null;
        string hotwordsMode = "config";
        string? hotwordsFile = null;
        float hotwordsScore = 1.5f;
        string? vadModel = null;
        float vadSilence = 0.7f;
        float vadThreshold = 0.5f;
        float gainDb = 0f;
        int threads = 4;

        for (int i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--dir" when i + 1 < args.Length:
                    wavDir = args[++i];
                    break;
                case "--model-dir" when i + 1 < args.Length:
                    modelDir = args[++i];
                    break;
                case "--model-type" when i + 1 < args.Length:
                    modelType = args[++i].ToLowerInvariant();
                    break;
                case "--hotwords" when i + 1 < args.Length:
                    hotwords = args[++i];
                    break;
                case "--hotwords-mode" when i + 1 < args.Length:
                    hotwordsMode = args[++i].ToLowerInvariant();
                    break;
                case "--hotwords-file" when i + 1 < args.Length:
                    hotwordsFile = args[++i];
                    break;
                case "--hotwords-score" when i + 1 < args.Length:
                    hotwordsScore = float.Parse(args[++i], CultureInfo.InvariantCulture);
                    break;
                case "--vad-model" when i + 1 < args.Length:
                    vadModel = args[++i];
                    break;
                case "--vad-silence" when i + 1 < args.Length:
                    vadSilence = float.Parse(args[++i], CultureInfo.InvariantCulture);
                    break;
                case "--vad-threshold" when i + 1 < args.Length:
                    vadThreshold = float.Parse(args[++i], CultureInfo.InvariantCulture);
                    break;
                case "--gain-db" when i + 1 < args.Length:
                    gainDb = float.Parse(args[++i], CultureInfo.InvariantCulture);
                    break;
                case "--threads" when i + 1 < args.Length:
                    threads = int.Parse(args[++i], CultureInfo.InvariantCulture);
                    break;
                case "--help" or "-h":
                    PrintUsage();
                    return 0;
                default:
                    if (!args[i].StartsWith('-') && wavDir is null)
                    {
                        wavDir = args[i];
                    }
                    break;
            }
        }

        if (string.IsNullOrWhiteSpace(wavDir) || !Directory.Exists(wavDir))
        {
            PrintUsage();
            Console.Error.WriteLine($"错误：找不到 wav 目录：{wavDir}");
            return 2;
        }

        modelDir ??= Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "LocalDm",
            "models",
            "qwen3-asr-0.6b-int8");

        if (!Directory.Exists(modelDir))
        {
            Console.Error.WriteLine($"错误：找不到模型目录：{modelDir}");
            return 2;
        }

        if (modelType == "auto")
        {
            modelType = DetectModelType(modelDir);
        }

        var wavFiles = Directory.EnumerateFiles(wavDir, "*.wav", SearchOption.TopDirectoryOnly)
            .OrderBy(p => p, StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (wavFiles.Count == 0)
        {
            Console.Error.WriteLine($"错误：目录中没有 .wav 文件：{wavDir}");
            return 2;
        }

        var initHotwords = hotwordsMode == "config" ? hotwords : null;
        var recognizerConfig = BuildRecognizerConfig(modelDir, modelType, initHotwords, hotwordsFile, hotwordsScore, threads);
        var loadSw = Stopwatch.StartNew();
        using var recognizer = new OfflineRecognizer(recognizerConfig);
        loadSw.Stop();

        if (hotwordsMode == "setconfig" && !string.IsNullOrWhiteSpace(hotwords))
        {
            var updated = BuildRecognizerConfig(modelDir, modelType, hotwords, hotwordsFile, hotwordsScore, threads);
            recognizer.SetConfig(updated);
        }

        VoiceActivityDetector? vad = null;
        if (!string.IsNullOrWhiteSpace(vadModel))
        {
            var vadCfg = new VadModelConfig();
            vadCfg.SileroVad.Model = vadModel;
            vadCfg.SileroVad.Threshold = vadThreshold;
            vadCfg.SileroVad.MinSilenceDuration = vadSilence;
            vadCfg.SileroVad.MinSpeechDuration = 0.25f;
            vadCfg.SileroVad.MaxSpeechDuration = 20.0f;
            vadCfg.SileroVad.WindowSize = 512;
            vadCfg.SampleRate = 16000;
            vadCfg.NumThreads = 1;
            vadCfg.Provider = "cpu";
            vad = new VoiceActivityDetector(vadCfg, 60.0f);
        }

        try
        {
            Console.WriteLine($"模型: {modelType} ({modelDir}) | 加载: {loadSw.ElapsedMilliseconds}ms | VAD: {(vad is null ? "关" : vadModel)}");
            if (!string.IsNullOrWhiteSpace(hotwords))
            {
                Console.WriteLine($"Hotwords: {hotwords}");
            }
            if (!string.IsNullOrWhiteSpace(hotwordsFile))
            {
                Console.WriteLine($"HotwordsFile: {hotwordsFile} (score={hotwordsScore})");
            }
            Console.WriteLine(new string('-', 100));

            double totalAudioSec = 0;
            double totalInferSec = 0;
            int totalRefChars = 0;
            int totalEdits = 0;
            int evaluatedWithRef = 0;

            foreach (var wavPath in wavFiles)
            {
                var name = Path.GetFileName(wavPath);
                var txtPath = Path.ChangeExtension(wavPath, ".txt");
                string? reference = File.Exists(txtPath) ? File.ReadAllText(txtPath, Encoding.UTF8).Trim() : null;

                var samples = LoadAudio16kMono(wavPath);
                if (Math.Abs(gainDb) > 0.01f)
                {
                    float factor = MathF.Pow(10f, gainDb / 20f);
                    for (int s = 0; s < samples.Length; s++)
                    {
                        samples[s] = Math.Clamp(samples[s] * factor, -1f, 1f);
                    }
                }

                var (rmsDbfs, peakDbfs) = MeasureDbfs(samples);
                double durationSec = samples.Length / 16000.0;

                var inferSw = Stopwatch.StartNew();
                string hypothesis;
                int segments = 1;
                if (vad is null)
                {
                    hypothesis = Transcribe(recognizer, samples, hotwordsMode == "stream" ? hotwords : null);
                }
                else
                {
                    (hypothesis, segments) = TranscribeWithVad(recognizer, vad, samples, hotwordsMode == "stream" ? hotwords : null);
                }
                inferSw.Stop();

                double inferSec = inferSw.Elapsed.TotalSeconds;
                double rtf = durationSec > 0 ? inferSec / durationSec : 0;
                totalAudioSec += durationSec;
                totalInferSec += inferSec;

                if (reference is not null)
                {
                    string normRef = NormalizeForCer(reference);
                    string normHyp = NormalizeForCer(hypothesis);
                    int edits = LevenshteinDistance(normRef, normHyp);
                    double cer = normRef.Length > 0 ? (double)edits / normRef.Length : (normHyp.Length == 0 ? 0 : 1);
                    totalRefChars += normRef.Length;
                    totalEdits += edits;
                    evaluatedWithRef++;

                    Console.WriteLine(
                        $"{name,-28} | 时长={durationSec,5:F2}s | RMS={rmsDbfs,6:F1} Peak={peakDbfs,6:F1} | 耗时={inferSw.ElapsedMilliseconds,5}ms | RTF={rtf,5:F3} | 段={segments} | CER={cer * 100,5:F1}% ({edits}/{normRef.Length})");
                    Console.WriteLine($"  REF: {reference}");
                    Console.WriteLine($"  HYP: {hypothesis}");
                }
                else
                {
                    Console.WriteLine(
                        $"{name,-28} | 时长={durationSec,5:F2}s | RMS={rmsDbfs,6:F1} Peak={peakDbfs,6:F1} | 耗时={inferSw.ElapsedMilliseconds,5}ms | RTF={rtf,5:F3} | 段={segments} | (无 .txt 参考)");
                    Console.WriteLine($"  HYP: {hypothesis}");
                }
            }

            Console.WriteLine(new string('-', 100));
            double overallRtf = totalAudioSec > 0 ? totalInferSec / totalAudioSec : 0;
            if (evaluatedWithRef > 0)
            {
                double overallCer = totalRefChars > 0 ? (double)totalEdits / totalRefChars : 0;
                Console.WriteLine(
                    $"汇总 ({wavFiles.Count} 条, 有参考 {evaluatedWithRef} 条): 总时长={totalAudioSec:F2}s | 总耗时={totalInferSec:F2}s | 总体 RTF={overallRtf:F3} | 总体 CER={overallCer * 100:F2}% ({totalEdits}/{totalRefChars})");
            }
            else
            {
                Console.WriteLine($"汇总 ({wavFiles.Count} 条): 总时长={totalAudioSec:F2}s | 总耗时={totalInferSec:F2}s | 总体 RTF={overallRtf:F3}");
            }

            return 0;
        }
        finally
        {
            vad?.Dispose();
        }
    }

    private static void ListDevices()
    {
#pragma warning disable CS0618
        int count = WaveInEvent.DeviceCount;
        Console.WriteLine($"检测到 {count} 个 WaveIn 录音设备：");
        for (int i = 0; i < count; i++)
        {
            var caps = WaveInEvent.GetCapabilities(i);
            Console.WriteLine($"  [{i}] {caps.ProductName} (Channels={caps.Channels})");
        }
#pragma warning restore CS0618
    }

    private static string DetectModelType(string modelDir)
    {
        if (File.Exists(Path.Combine(modelDir, "conv_frontend.onnx")))
        {
            return "qwen3";
        }
        if (File.Exists(Path.Combine(modelDir, "model.int8.onnx")) || File.Exists(Path.Combine(modelDir, "model.onnx")))
        {
            // Could be SenseVoice or Paraformer; check tokens / model name
            if (modelDir.Contains("paraformer", StringComparison.OrdinalIgnoreCase))
            {
                return "paraformer";
            }
            return "sensevoice";
        }
        return "qwen3";
    }

    private static OfflineRecognizerConfig BuildRecognizerConfig(
        string modelDir,
        string modelType,
        string? hotwords,
        string? hotwordsFile,
        float hotwordsScore,
        int threads)
    {
        var config = new OfflineRecognizerConfig();
        config.ModelConfig.NumThreads = threads;
        config.ModelConfig.Provider = "cpu";
        config.FeatConfig.SampleRate = 16000;
        config.FeatConfig.FeatureDim = 80;

        switch (modelType)
        {
            case "qwen3":
                config.ModelConfig.Qwen3Asr.ConvFrontend = Path.Combine(modelDir, "conv_frontend.onnx");
                config.ModelConfig.Qwen3Asr.Encoder = PickExisting(modelDir, "encoder.int8.onnx", "encoder.onnx");
                config.ModelConfig.Qwen3Asr.Decoder = PickExisting(modelDir, "decoder.int8.onnx", "decoder.onnx");
                config.ModelConfig.Qwen3Asr.Tokenizer = Path.Combine(modelDir, "tokenizer");
                if (!string.IsNullOrWhiteSpace(hotwords))
                {
                    config.ModelConfig.Qwen3Asr.Hotwords = hotwords;
                }
                break;

            case "sensevoice":
                config.ModelConfig.SenseVoice.Model = PickExisting(modelDir, "model.int8.onnx", "model.onnx");
                config.ModelConfig.SenseVoice.Language = "zh";
                config.ModelConfig.SenseVoice.UseInverseTextNormalization = 1;
                config.ModelConfig.Tokens = Path.Combine(modelDir, "tokens.txt");
                break;

            case "paraformer":
                config.ModelConfig.Paraformer.Model = PickExisting(modelDir, "model.int8.onnx", "model.onnx");
                config.ModelConfig.Tokens = Path.Combine(modelDir, "tokens.txt");
                if (!string.IsNullOrWhiteSpace(hotwordsFile))
                {
                    config.DecodingMethod = "modified_beam_search";
                    config.HotwordsFile = hotwordsFile;
                    config.HotwordsScore = hotwordsScore;
                }
                break;

            default:
                throw new ArgumentException($"不支持的 model-type: {modelType}");
        }

        return config;
    }

    private static string PickExisting(string dir, params string[] names)
    {
        foreach (var n in names)
        {
            var p = Path.Combine(dir, n);
            if (File.Exists(p))
            {
                return p;
            }
        }
        return Path.Combine(dir, names[0]);
    }

    private static string Transcribe(OfflineRecognizer recognizer, float[] samples, string? streamHotwords = null)
    {
        using var stream = recognizer.CreateStream();
        if (!string.IsNullOrWhiteSpace(streamHotwords))
        {
            stream.SetOption("hotwords", streamHotwords);
        }
        stream.AcceptWaveform(16000, samples);
        recognizer.Decode(stream);
        return stream.Result.Text.Trim();
    }

    private static (string text, int segments) TranscribeWithVad(
        OfflineRecognizer recognizer,
        VoiceActivityDetector vad,
        float[] samples,
        string? streamHotwords = null)
    {
        vad.Reset();
        var texts = new List<string>();
        const int windowSize = 512;
        int offset = 0;
        while (offset < samples.Length)
        {
            int len = Math.Min(windowSize, samples.Length - offset);
            var chunk = new float[len];
            Array.Copy(samples, offset, chunk, 0, len);
            vad.AcceptWaveform(chunk);
            offset += len;

            while (!vad.IsEmpty())
            {
                var seg = vad.Front();
                vad.Pop();
                var text = Transcribe(recognizer, seg.Samples, streamHotwords);
                if (!string.IsNullOrWhiteSpace(text))
                {
                    texts.Add(text);
                }
            }
        }

        vad.Flush();
        while (!vad.IsEmpty())
        {
            var seg = vad.Front();
            vad.Pop();
            var text = Transcribe(recognizer, seg.Samples, streamHotwords);
            if (!string.IsNullOrWhiteSpace(text))
            {
                texts.Add(text);
            }
        }

        return (string.Join(" ", texts), Math.Max(1, texts.Count));
    }

    private static float[] LoadAudio16kMono(string wavPath)
    {
        using var reader = new WaveFileReader(wavPath);
        ISampleProvider provider = reader.ToSampleProvider();

        if (provider.WaveFormat.Channels == 2)
        {
            provider = new StereoToMonoSampleProvider(provider);
        }
        else if (provider.WaveFormat.Channels > 2)
        {
            provider = new MultiplexingSampleProvider([provider], 1);
        }

        if (provider.WaveFormat.SampleRate != 16000)
        {
            provider = new WdlResamplingSampleProvider(provider, 16000);
        }

        var result = new List<float>(16000 * 10);
        var buf = new float[4096];
        int read;
        while ((read = provider.Read(buf)) > 0)
        {
            for (int i = 0; i < read; i++)
            {
                result.Add(buf[i]);
            }
        }
        return [.. result];
    }

    private static (double rmsDbfs, double peakDbfs) MeasureDbfs(float[] samples)
    {
        if (samples.Length == 0)
        {
            return (-120.0, -120.0);
        }
        double sumSq = 0;
        double peak = 0;
        for (int i = 0; i < samples.Length; i++)
        {
            double v = samples[i];
            sumSq += v * v;
            double abs = Math.Abs(v);
            if (abs > peak)
            {
                peak = abs;
            }
        }
        double rms = Math.Sqrt(sumSq / samples.Length);
        return (
            rms <= 1e-6 ? -120.0 : Math.Max(-120.0, 20.0 * Math.Log10(rms)),
            peak <= 1e-6 ? -120.0 : Math.Max(-120.0, 20.0 * Math.Log10(peak)));
    }

    private static string NormalizeForCer(string input)
    {
        var sb = new StringBuilder(input.Length);
        foreach (var ch in input.Trim())
        {
            if (char.IsWhiteSpace(ch))
            {
                continue;
            }
            var cat = char.GetUnicodeCategory(ch);
            if (cat is UnicodeCategory.OtherPunctuation
                or UnicodeCategory.OpenPunctuation
                or UnicodeCategory.ClosePunctuation
                or UnicodeCategory.InitialQuotePunctuation
                or UnicodeCategory.FinalQuotePunctuation
                or UnicodeCategory.ConnectorPunctuation
                or UnicodeCategory.DashPunctuation
                or UnicodeCategory.MathSymbol
                or UnicodeCategory.OtherSymbol)
            {
                continue;
            }
            sb.Append(char.ToLowerInvariant(ch));
        }
        return sb.ToString();
    }

    private static int LevenshteinDistance(string a, string b)
    {
        int n = a.Length;
        int m = b.Length;
        if (n == 0) return m;
        if (m == 0) return n;

        var prev = new int[m + 1];
        var curr = new int[m + 1];
        for (int j = 0; j <= m; j++) prev[j] = j;

        for (int i = 1; i <= n; i++)
        {
            curr[0] = i;
            char ca = a[i - 1];
            for (int j = 1; j <= m; j++)
            {
                int cost = ca == b[j - 1] ? 0 : 1;
                curr[j] = Math.Min(
                    Math.Min(curr[j - 1] + 1, prev[j] + 1),
                    prev[j - 1] + cost);
            }
            (prev, curr) = (curr, prev);
        }
        return prev[m];
    }

    private static void PrintUsage()
    {
        Console.WriteLine("""
            用法:
              dotnet run --project scripts/asr-eval -- --dir <wav目录> [--model-dir <模型目录>] [--model-type auto|qwen3|sensevoice|paraformer] [--hotwords <热词>] [--hotwords-file <文件>] [--vad-model <silero_vad.onnx>] [--gain-db <dB>]
              dotnet run --project scripts/asr-eval -- --list-devices
            """);
    }
}
