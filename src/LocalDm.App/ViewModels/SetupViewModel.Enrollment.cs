using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.App.ViewModels;

public sealed partial class SetupViewModel
{
    internal Func<string, VoiceEnrollmentClient> EnrollmentClientFactory { get; init; } = key => new(key);
    internal Func<bool, AudioMixerHost, IProgress<(int Seconds, double Level, double Floor)>,
        CancellationToken, Task<byte[]>> CaptureVoice { get; init; } = VoiceSample.CaptureAsync;

    private CancellationTokenSource? _recording;
    private string? _ownedVoice;
    private string ReceiptPath => Path.Combine(DataRootPath, "secrets", "enrolled-voice.dat");
    private string _voiceStep = "";
    public string VoiceStep { get => _voiceStep; private set => SetProperty(ref _voiceStep, value); }
    public bool CanCancelVoice => _recording is not null;
    public bool HasOwnedVoice => VoiceEnrollmentClient.IsCreatedHere(_ownedVoice);
    public bool FeedbackEnabled => _settings.ListeningFeedback;

    private void ReadReceipt()
    {
        _ownedVoice = null;
        try
        {
            if (File.Exists(ReceiptPath))
                _ownedVoice = Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(ReceiptPath),
                    "LocalDmEnrollment"u8.ToArray(), DataProtectionScope.CurrentUser));
        }
        catch { VoiceStep = "无法读取本机复刻记录，请核对当前电脑账号。"; }
        OnPropertyChanged(nameof(HasOwnedVoice));
    }

    private void RememberVoice(string? id)
    {
        _ownedVoice = id;
        OnPropertyChanged(nameof(HasOwnedVoice));
        Directory.CreateDirectory(Path.GetDirectoryName(ReceiptPath)!);
        var bytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(id ?? ""),
            "LocalDmEnrollment"u8.ToArray(), DataProtectionScope.CurrentUser);
        File.WriteAllBytes(ReceiptPath + ".tmp", bytes);
        File.Move(ReceiptPath + ".tmp", ReceiptPath, overwrite: true);
    }

    public bool ToggleFeedback()
    {
        var saved = _settingsStore.Load();
        var enabled = !saved.ListeningFeedback;
        var pack = saved.Experience;
        var next = saved with
        {
            ListeningFeedback = enabled,
            Experience = pack is null ? null : pack with
            {
                Soundscapes = pack.Soundscapes with { Feedback = enabled },
            },
        };
        _settingsStore.Save(next);
        _settings = next;
        OnPropertyChanged(nameof(CurrentSettings));
        if (_tts is TtsService service) service.ListeningFeedback = FeedbackEnabled;
        OnPropertyChanged(nameof(FeedbackEnabled));
        return true;
    }

    public bool CancelEnrollment()
    {
        if (_recording is null) return false;
        _recording.Cancel();
        return true;
    }

    public bool ChangeVoice(string step, bool consent = false)
    {
        if (Busy || IsTestingMic || _tts.IsSpeaking || _tts is not TtsService service) return false;
        if (step == "record" ? !consent || HasOwnedVoice || File.Exists(ReceiptPath) && _ownedVoice is null
            : !HasOwnedVoice || step is not ("resume" or "delete")) return false;
        if (DashScopeApiKeyStore.Resolve(DataRootPath) is not { Length: > 0 } key)
        {
            VoiceStep = "未配置百炼密钥，不会录音或上传。";
            return false;
        }
        _ = EnrollmentAsync(step, key, service, consent);
        return true;
    }

    private async Task EnrollmentAsync(string step, string key, TtsService service, bool consent)
    {
        Busy = true;
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(110));
        try
        {
            VoiceEnrollmentClient client;
            try { client = EnrollmentClientFactory(key); }
            catch (InvalidOperationException)
            {
                VoiceStep = "当前复刻模型需要百炼北京地域端点，未录音或上传。";
                return;
            }
            if (step == "record")
            {
                using var capture = CancellationTokenSource.CreateLinkedTokenSource(limit.Token);
                _recording = capture;
                OnPropertyChanged(nameof(CanCancelVoice));
                VoiceStep = "第一秒请保持安静。";
                var progress = new Progress<(int Seconds, double Level, double Floor)>(sample =>
                {
                    if (_recording != capture) return;
                    VoiceStep = $"{(sample.Seconds == 0 ? "安静测底噪" : "请朗读")} {sample.Seconds}/15 秒　音量 {sample.Level:F0} 分贝　底噪 {sample.Floor:F0} 分贝";
                });
                var wav = await CaptureVoice(consent, service.Mixer, progress, capture.Token);
                try
                {
                    capture.Token.ThrowIfCancellationRequested();
                    VoiceSample.Verify(wav);
                    _recording = null;
                    OnPropertyChanged(nameof(CanCancelVoice));
                    VoiceStep = "质检通过，正在发送到百炼。";
                    var prefix = "ld" + Guid.NewGuid().ToString("N")[..8];
                    RememberVoice(await client.CreateAsync(wav, prefix, consent, limit.Token));
                }
                finally { CryptographicOperations.ZeroMemory(wav); }
            }

            var voice = _ownedVoice!;
            if (step == "delete")
            {
                VoiceStep = "正在删除云端复刻音色。";
                await client.DeleteAsync(voice, limit.Token);
                SetVoice(voice, false);
                RememberVoice(null);
                VoiceStep = "本机创建的云端音色已删除。";
                return;
            }

            for (var n = 1; n <= 20; n++)
            {
                VoiceStep = $"百炼正在审核，第 {n} 次查询。";
                switch (await client.QueryAsync(voice, limit.Token))
                {
                    case VoiceReview.Ready:
                        SetVoice(voice, true);
                        VoiceStep = "复刻完成，已选中该音色。可点上方“试听”检查效果。";
                        return;
                    case VoiceReview.Rejected:
                        VoiceStep = "审核未通过。请先删除这次建档，再重新录制。";
                        return;
                }
                await Task.Delay(TimeSpan.FromSeconds(2), limit.Token);
            }
            VoiceStep = "尚在审核，可稍后查询，无需重录。";
        }
        catch (OperationCanceledException) { VoiceStep = _recording?.IsCancellationRequested == true && !limit.IsCancellationRequested ? "已取消录音，未上传。" : "请求超时，请核对百炼状态。"; }
        catch (InvalidDataException ex) when (_recording is not null) { VoiceStep = ex.Message; }
        catch (HttpRequestException ex) when (step == "record" && !HasOwnedVoice)
        {
            // Never expose a raw service body, URL, credential or recording.
            VoiceStep = (int?)ex.StatusCode switch
            {
                401 or 403 => "请核对百炼北京地域密钥与权限。",
                429 => "百炼暂时限流，请稍后再试。",
                400 => "百炼未接受录音，请检查音质和复刻配置。",
                _ => "未确认百炼建档结果，请先到百炼控制台核对，不要重复录音。",
            };
        }
        catch { VoiceStep = HasOwnedVoice ? "请求未完成，可重查或删除本机创建的音色。" : "未完成，请检查麦克风和百炼配置。"; }
        finally
        {
            _recording = null;
            OnPropertyChanged(nameof(CanCancelVoice));
            Busy = false;
        }
    }

    private void SetVoice(string voice, bool enable)
    {
        var current = _settingsStore.Load();
        var id = DashScopeVoiceCatalog.ForVoice(voice);
        if (!enable && current.CloudVoiceId != voice && current.VoiceId != id) return;
        _settings = current with
        {
            CloudVoiceModel = enable ? VoiceEnrollmentClient.Model : null,
            CloudVoiceId = enable ? voice : null,
            VoiceId = enable ? id : current.VoiceId == id ? null : current.VoiceId,
        };
        _settingsStore.Save(_settings);
        SelectedCloudVoiceModel = AvailableCloudVoiceModels.FirstOrDefault(x => x.Value == _settings.CloudVoiceModel)
            ?? CloudVoiceModelOption.Disabled;
        CloudVoiceId = _settings.CloudVoiceId ?? "";
        VoiceId = _settings.VoiceId ?? "";
        ApplyCloudVoice(_settings);
        RefreshVoices();
        _loadedVoiceId = VoiceId;
        SettingsSaved?.Invoke(this, _settings);
    }
}
