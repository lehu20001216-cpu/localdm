using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.App.ViewModels;

public sealed partial class SetupViewModel
{
    private string _experienceStatus = "";
    public string ExperienceStatus { get => _experienceStatus; private set => SetProperty(ref _experienceStatus, value); }
    public float SpeechSpeed => CurrentSettings.Experience?.Personas.Speed ?? CurrentSettings.SpeechSpeed;

    public bool SetSpeechSpeed(float speed)
    {
        if (!float.IsFinite(speed) || speed < ToolSettings.MinSpeechSpeed || speed > ToolSettings.MaxSpeechSpeed) return false;
        var rounded = MathF.Round(speed, 2);
        if (MathF.Abs(SpeechSpeed - rounded) < 0.001f) return true;
        var persisted = _settingsStore.Load();
        var updatedPack = persisted.Experience is { } existingPack
            ? existingPack with { Personas = existingPack.Personas with { Speed = rounded } }
            : null;
        var updated = persisted with
        {
            SpeechSpeed = rounded,
            Experience = updatedPack,
        };
        _settingsStore.Save(updated);
        _settings = updated;
        if (_tts is TtsService voice)
        {
            voice.Speed = rounded;
        }
        SettingsSaved?.Invoke(this, updated);
        OnPropertyChanged(nameof(CurrentSettings));
        OnPropertyChanged(nameof(SpeechSpeed));
        return true;
    }

    public bool ApplyExperience(string? json)
    {
        if (Busy || IsTestingMic) return false;
        var pack = ExperiencePack.Read(json);
        var persisted = _settingsStore.Load();
        var original = persisted.BeforeExperience ?? new TableSound(
            (_tts as TtsService)?.Volume ?? 100, persisted.TabletMentionOnly, persisted.ListeningFeedback);
        var sound = pack?.Soundscapes ?? original;
        var updated = persisted with
        {
            Experience = pack,
            BeforeExperience = pack is null ? null : original,
            ListeningFeedback = sound.Feedback,
            TabletMentionOnly = sound.MentionOnly,
        };
        _settingsStore.Save(updated);
        _settings = updated;
        if (_tts is TtsService voice)
        {
            voice.SetVolume(sound.Volume);
            voice.Speed = pack?.Personas.Speed ?? persisted.SpeechSpeed;
            voice.ListeningFeedback = sound.Feedback;
        }
        SettingsSaved?.Invoke(this, updated);
        if (persisted.Experience?.Themes != pack?.Themes) Tablet?.NotifyTabletEvent("state");
        OnPropertyChanged(nameof(CurrentSettings));
        OnPropertyChanged(nameof(SpeechSpeed));
        OnPropertyChanged(nameof(FeedbackEnabled));
        ExperienceStatus = pack is not null ? $"已应用{pack.Name}。" :
            json == "default" ? "已恢复默认。" : "主题包格式或对比度不合格，已恢复默认。";
        return true;
    }
}
