using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.App.ViewModels;

public sealed partial class SetupViewModel
{
    private string _experienceStatus = "";
    public string ExperienceStatus { get => _experienceStatus; private set => SetProperty(ref _experienceStatus, value); }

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
            voice.Speed = pack?.Personas.Speed ?? 1;
            voice.ListeningFeedback = sound.Feedback;
        }
        SettingsSaved?.Invoke(this, updated);
        if (persisted.Experience?.Themes != pack?.Themes) Tablet?.NotifyTabletEvent("state");
        OnPropertyChanged(nameof(CurrentSettings));
        OnPropertyChanged(nameof(FeedbackEnabled));
        ExperienceStatus = pack is not null ? $"已应用{pack.Name}。" :
            json == "default" ? "已恢复默认。" : "主题包格式或对比度不合格，已恢复默认。";
        return true;
    }
}
