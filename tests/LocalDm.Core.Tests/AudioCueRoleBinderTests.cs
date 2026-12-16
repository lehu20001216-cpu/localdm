using LocalDm.Core.Domain;

namespace LocalDm.Tests;

/// <summary>音频文件名里的角色名 → 专属音频预填。规则必须对所有剧本一致，不认具体名字。</summary>
public sealed class AudioCueRoleBinderTests
{
    private static readonly string[] Roles = ["林默", "苏晴"];

    [Fact]
    public void File_name_with_exactly_one_role_name_gets_that_role()
    {
        var bound = Assert.Single(AudioCueRoleBinder.Bind(
            [new PhaseAudioCue("cue-1", "sfx", "audio/第三幕-林默的录音.mp3", "秘密录音")],
            Roles));

        Assert.Equal("林默", bound.TargetRoleId);
        Assert.True(bound.IsPrivateCue);
        // 其余字段原样保留。
        Assert.Equal("cue-1", bound.CueId);
        Assert.Equal("sfx", bound.Kind);
        Assert.Equal("秘密录音", bound.TriggerNote);
    }

    [Fact]
    public void Ambiguous_or_unmatched_file_names_stay_public()
    {
        var bound = AudioCueRoleBinder.Bind(
            [
                new PhaseAudioCue("cue-both", "sfx", "audio/林默和苏晴对质.mp3"),
                new PhaseAudioCue("cue-none", "bgm", "audio/主题曲.mp3"),
            ],
            Roles);

        Assert.All(bound, cue => Assert.False(cue.IsPrivateCue));
        // 留空就是原来的全桌公放，行为不变。
        Assert.Null(bound[0].TargetRoleId);
        Assert.Null(bound[1].TargetRoleId);
    }

    [Fact]
    public void Only_the_file_name_counts_not_the_directory()
    {
        var bound = Assert.Single(AudioCueRoleBinder.Bind(
            [new PhaseAudioCue("cue-dir", "bgm", "audio/林默/全桌背景音乐.mp3")],
            Roles));

        Assert.False(bound.IsPrivateCue);
    }

    [Fact]
    public void Manually_targeted_cues_are_never_overwritten()
    {
        var bound = Assert.Single(AudioCueRoleBinder.Bind(
            [new PhaseAudioCue("cue-set", "sfx", "audio/苏晴的录音.mp3", null, "林默")],
            Roles));

        Assert.Equal("林默", bound.TargetRoleId);
    }

    [Fact]
    public void No_known_roles_or_no_cues_keeps_the_declaration_as_is()
    {
        Assert.Empty(AudioCueRoleBinder.Bind(null, Roles));
        var cues = new[] { new PhaseAudioCue("cue-1", "bgm", "audio/林默.mp3") };
        Assert.Same(cues, AudioCueRoleBinder.Bind(cues, []));
    }
}
