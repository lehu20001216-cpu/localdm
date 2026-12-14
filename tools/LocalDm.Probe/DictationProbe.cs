using System.Diagnostics;
using NAudio.Wave;
using LocalDm.Infrastructure.Voice.Dictation;

namespace LocalDm.Infrastructure.Probe;

internal static class DictationProbe
{
    public static async Task<int> RunAsync(string[] args)
    {
        string? modelDir = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--model-dir" && i + 1 < args.Length)
            {
                modelDir = args[i + 1];
                i++;
            }
        }

        modelDir ??= Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "OpenLess",
            "models",
            "sherpa-onnx",
            DictationModelStore.ModelName);

        if (!Directory.Exists(modelDir))
        {
            Console.WriteLine($"模型目录不存在：{modelDir}");
            return 2;
        }

        var path = DmAcceptanceProbe.ArgumentValue(args, "--wav");
        if (path is null || !File.Exists(path))
        {
            Console.WriteLine("请用 --wav 指定已授权的单声道测试录音。");
            return 2;
        }
        using (var wav = new WaveFileReader(path))
        {
            var format = wav.WaveFormat;
            if (format.Encoding != WaveFormatEncoding.Pcm || format.BitsPerSample != 16 ||
                format.SampleRate != 16000 || format.Channels != 1 || wav.Length is <= 0 or > 1920000)
            {
                Console.WriteLine("测试录音须为 16kHz 单声道 PCM16，最多一分钟。");
                return 2;
            }
            var pcm = new byte[checked((int)wav.Length)];
            await wav.ReadExactlyAsync(pcm);

            Console.WriteLine("加载模型…");
            var sw = Stopwatch.StartNew();
            using var recognizer = new DictationRecognizer(modelDir);
            sw.Stop();
            long loadMs = sw.ElapsedMilliseconds;

            var samples = DictationRecognizer.Pcm16ToFloat(pcm);
            sw.Restart();
            var text = recognizer.Transcribe(samples);
            sw.Stop();
            long transcribeMs = sw.ElapsedMilliseconds;

            Console.WriteLine($"识别字数：{text.Length}");
            Console.WriteLine($"加载 {loadMs} ms，识别 {transcribeMs} ms");
            return 0;
        }
    }
}
