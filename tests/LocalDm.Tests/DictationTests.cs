using System.IO;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Voice.Dictation;
using Xunit;

namespace LocalDm.Tests;

[Collection("RunLog folder")]
public sealed class DictationTests : IDisposable
{
    private readonly string _tempDir;

    public DictationTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"dictation_tests_{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempDir);
    }

    [Fact]
    public void Pcm16_converts_to_float_and_drops_odd_trailing_byte()
    {
        var pcm = new byte[] { 0x00, 0x80, 0xFF, 0x7F, 0x01 };
        var floats = DictationRecognizer.Pcm16ToFloat(pcm);

        Assert.Equal(2, floats.Length);
        Assert.Equal(-1.0f, floats[0]);
        Assert.InRange(floats[1], 0.9999f, 1f);
    }

    [Fact]
    public async Task Model_store_copies_verifies_and_marks_ready()
    {
        var dataRoot = Path.Combine(_tempDir, "data");
        var sourceDir = Path.Combine(_tempDir, "source");
        Directory.CreateDirectory(sourceDir);

        var convBytes = new byte[] { 1, 2, 3 };
        var encBytes = new byte[] { 4, 5, 6, 7 };
        var decBytes = new byte[] { 8, 9 };

        var ct = TestContext.Current.CancellationToken;

        await File.WriteAllBytesAsync(Path.Combine(sourceDir, "conv_frontend.onnx"), convBytes, ct);
        await File.WriteAllBytesAsync(Path.Combine(sourceDir, "encoder.int8.onnx"), encBytes, ct);
        await File.WriteAllBytesAsync(Path.Combine(sourceDir, "decoder.int8.onnx"), decBytes, ct);

        var tokenizerDir = Path.Combine(sourceDir, "tokenizer");
        Directory.CreateDirectory(tokenizerDir);
        var vocabBytes = new byte[] { 10, 11, 12 };
        await File.WriteAllBytesAsync(Path.Combine(tokenizerDir, "vocab.txt"), vocabBytes, ct);

        var store = new DictationModelStore(dataRoot, sourceDir);
        Assert.False(store.IsReady);

        var error = await store.EnsureAsync(null, ct);
        Assert.Null(error);
        Assert.True(store.IsReady);

        Assert.Equal(convBytes, await File.ReadAllBytesAsync(Path.Combine(store.Destination, "conv_frontend.onnx"), ct));
        Assert.Equal(encBytes, await File.ReadAllBytesAsync(Path.Combine(store.Destination, "encoder.int8.onnx"), ct));
        Assert.Equal(decBytes, await File.ReadAllBytesAsync(Path.Combine(store.Destination, "decoder.int8.onnx"), ct));
        Assert.Equal(vocabBytes, await File.ReadAllBytesAsync(Path.Combine(store.Destination, "tokenizer", "vocab.txt"), ct));

        var secondError = await store.EnsureAsync(null, ct);
        Assert.Null(secondError);

        var noExternalSource = new DictationModelStore(dataRoot, Path.Combine(_tempDir, "missing-source"));
        Assert.Null(await noExternalSource.EnsureAsync(null, ct));
    }

    [Fact]
    public async Task Model_store_reports_missing_source_with_target_path()
    {
        var dataRoot = Path.Combine(_tempDir, "data");
        var missingSourceDir = Path.Combine(_tempDir, "non_existent_source");

        var store = new DictationModelStore(dataRoot, missingSourceDir);
        Assert.False(store.IsReady);

        var error = await store.EnsureAsync(null, TestContext.Current.CancellationToken);
        Assert.NotNull(error);
        Assert.Contains(store.Destination, error);
        Assert.Contains("没有找到 LocalDm 本机语音模型", error);
        Assert.DoesNotContain("OpenLess", error, StringComparison.OrdinalIgnoreCase);
        Assert.False(store.IsReady);
    }

    [Fact]
    public void Default_model_source_is_an_application_owned_resource_path()
    {
        var appBase = Path.Combine(_tempDir, "app");

        Assert.Equal(Path.Combine(appBase, "models", DictationModelStore.ModelName), DictationModelStore.DefaultModelSourceDirectory(appBase));
    }

    [Fact]
    public async Task Model_store_copies_vad_model_from_local_candidate()
    {
        var dataRoot = Path.Combine(_tempDir, "data");
        var sourceDir = Path.Combine(_tempDir, "source");
        Directory.CreateDirectory(sourceDir);
        var vadBytes = new byte[] { 0x08, 0x09, 0x0A, 0x0B };
        await File.WriteAllBytesAsync(Path.Combine(sourceDir, DictationModelStore.VadModelFileName), vadBytes, TestContext.Current.CancellationToken);

        var store = new DictationModelStore(dataRoot, sourceDir);
        Assert.False(store.IsVadReady);

        var ok = await store.EnsureVadAsync(TestContext.Current.CancellationToken);
        Assert.True(ok);
        Assert.True(store.IsVadReady);
        Assert.Equal(vadBytes, await File.ReadAllBytesAsync(store.VadModelPath, TestContext.Current.CancellationToken));
    }

    [Fact]
    public void Quiet_speech_normalization_boosts_quiet_signal_without_clipping()
    {
        var quiet = new float[1600];
        for (int i = 0; i < quiet.Length; i++)
        {
            quiet[i] = 0.02f * MathF.Sin(2 * MathF.PI * 440f * i / 16000f);
        }

        var boosted = DictationRecognizer.NormalizeQuietSpeech(quiet);
        float max = boosted.Max(MathF.Abs);
        Assert.InRange(max, 0.14f, 0.75f);

        // 极低底噪 (< 0.002) 不应被放大
        var tinyNoise = new float[] { 0.0005f, -0.0005f };
        Assert.Same(tinyNoise, DictationRecognizer.NormalizeQuietSpeech(tinyNoise));
    }

    [Fact]
    public void Join_segments_inserts_space_only_when_needed()
    {
        Assert.Equal("林晚舟 沈墨言", DictationService.JoinSegments(["林晚舟", "沈墨言"]));
        Assert.Equal("第一句。第二句？", DictationService.JoinSegments(["第一句。", "第二句？"]));
    }

    [Fact]
    public void Hotwords_extractor_reads_roles_and_places_without_leaking_truth()
    {
        var pkg = SyntheticPackage.Create();
        var pkgWithRoles = pkg with
        {
            Title = "雾港谜案",
            Roles =
            [
                new RoleIndex { RoleId = "林晚舟", PrivateMaterialRef = "r1", SourceSpanIds = ["s1"] },
                new RoleIndex { RoleId = "沈墨言", PrivateMaterialRef = "r2", SourceSpanIds = ["s2"] },
            ],
            Materials =
            [
                new Material { MaterialId = "m1", Label = "玫瑰花房-1", SourceSpanIds = ["s1"] },
            ],
            Truth = pkg.Truth with { PrivateText = "绝密凶手是假冒管家" },
        };

        var hotwords = ScriptHotwordsExtractor.Extract(pkgWithRoles);
        Assert.Contains("林晚舟", hotwords);
        Assert.Contains("沈墨言", hotwords);
        Assert.Contains("玫瑰花房", hotwords);
        Assert.Contains("雾港谜案", hotwords);
        Assert.DoesNotContain(hotwords, h => h.Contains("绝密凶手", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Wav_driven_vad_service_emits_partials_concats_final_and_passes_hotwords()
    {
        var dataRoot = Path.Combine(_tempDir, "vad-data");
        var wavPath = Path.Combine(_tempDir, "sample.wav");
        WriteTestWav(wavPath, sampleRate: 16000, durationMs: 1200);

        var recognizer = new StubRecognizer(["第一段话", "第二段话"]);
        var partials = new List<string>();
        var store = new DictationModelStore(dataRoot);

        using var service = new DictationService(
            store,
            audioSourceFactory: () => new WavFileAudioSource(wavPath, chunkMilliseconds: 50),
            recognizerFactory: _ => recognizer,
            vadFactory: (_, _) => new TwoSegmentFakeVad(),
            skipModelEnsure: true);

        service.Configure(new DictationOptions { Mode = DictationMode.Vad, VadSilenceMs = 700 });
        service.SetHotwords(["林晚舟", "玫瑰花房"]);
        service.PartialResult += p => partials.Add(p);

        var result = await service.TranscribeWavAsync(wavPath, TestContext.Current.CancellationToken);

        Assert.Null(result.Problem);
        Assert.Equal("第一段话 第二段话", result.Text);
        Assert.Equal(["第一段话", "第二段话"], partials);
        Assert.Equal(2, recognizer.SeenHotwords.Count);
        Assert.All(recognizer.SeenHotwords, hw => Assert.Equal("林晚舟,玫瑰花房", hw));
    }

    [Fact]
    public async Task Push_to_talk_wav_dump_and_runlog_record_metrics_without_text()
    {
        var dataRoot = Path.Combine(_tempDir, "dump-data");
        var logDir = Path.Combine(_tempDir, "logs");
        var wavPath = Path.Combine(_tempDir, "ptt.wav");
        WriteTestWav(wavPath, sampleRate: 16000, durationMs: 600);

        var oldEnv = Environment.GetEnvironmentVariable(DictationDiagnostics.DumpEnvVar);
        var oldLogFolder = RunLog.Folder;
        Environment.SetEnvironmentVariable(DictationDiagnostics.DumpEnvVar, "1");
        RunLog.Folder = logDir;
        try
        {
            var recognizer = new StubRecognizer(["绝不进日志的文本"]);
            var store = new DictationModelStore(dataRoot);
            using var service = new DictationService(
                store,
                audioSourceFactory: () => new WavFileAudioSource(wavPath),
                recognizerFactory: _ => recognizer,
                skipModelEnsure: true);

            service.Configure(new DictationOptions { Mode = DictationMode.PushToTalk });
            var result = await service.TranscribeWavAsync(wavPath, TestContext.Current.CancellationToken);

            Assert.Equal("绝不进日志的文本", result.Text);

            var dumpDir = Path.Combine(dataRoot, "dictation-dumps");
            var dumps = Directory.GetFiles(dumpDir, "*.wav");
            Assert.Single(dumps);
            Assert.True(new FileInfo(dumps[0]).Length > 44);

            var logFiles = Directory.GetFiles(logDir, "run-*.log");
            Assert.Single(logFiles);
            var logContent = await File.ReadAllTextAsync(logFiles[0], TestContext.Current.CancellationToken);
            Assert.Contains("Dictation:", logContent);
            Assert.Contains("RMS=", logContent);
            Assert.Contains("峰值=", logContent);
            Assert.Contains("字数=8", logContent);
            Assert.DoesNotContain("绝不进日志的文本", logContent);
        }
        finally
        {
            Environment.SetEnvironmentVariable(DictationDiagnostics.DumpEnvVar, oldEnv);
            RunLog.Folder = oldLogFolder;
        }
    }

    private static void WriteTestWav(string path, int sampleRate, int durationMs)
    {
        int sampleCount = sampleRate * durationMs / 1000;
        var pcm = new byte[sampleCount * 2];
        for (int i = 0; i < sampleCount; i++)
        {
            short val = (short)(8000 * MathF.Sin(2 * MathF.PI * 300f * i / sampleRate));
            BitConverter.TryWriteBytes(pcm.AsSpan(i * 2, 2), val);
        }
        DictationDiagnostics.WritePcm16Wav(path, pcm, sampleRate);
    }

    private sealed class StubRecognizer(IReadOnlyList<string> responses) : IDictationRecognizer
    {
        private int _index;
        public List<string?> SeenHotwords { get; } = [];

        public string Transcribe(float[] samples, string? hotwords = null)
        {
            SeenHotwords.Add(hotwords);
            if (_index < responses.Count)
            {
                return responses[_index++];
            }
            return "";
        }

        public void Dispose() { }
    }

    private sealed class TwoSegmentFakeVad : IVadSegmenter
    {
        private int _totalSamples;
        private bool _emittedFirst;

        public IReadOnlyList<float[]> AcceptSamples(ReadOnlySpan<float> samples)
        {
            _totalSamples += samples.Length;
            if (!_emittedFirst && _totalSamples >= 8000)
            {
                _emittedFirst = true;
                return [new float[1600]];
            }
            return [];
        }

        public IReadOnlyList<float[]> Flush() => [new float[1600]];

        public void Reset()
        {
            _totalSamples = 0;
            _emittedFirst = false;
        }

        public void Dispose() { }
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            try
            {
                Directory.Delete(_tempDir, recursive: true);
            }
            catch
            {
            }
        }
    }
}
