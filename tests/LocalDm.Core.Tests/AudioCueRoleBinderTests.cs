using LocalDm.Core.Domain;
using LocalDm.Core.Import;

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

    [Fact]
    public void Longest_role_name_wins_without_colliding_with_shorter_prefix_role()
    {
        string[] overlappingRoles = ["林晓", "林晓明"];

        var result = AudioCueRoleBinder.BindWithDiagnostics(
            [
                new PhaseAudioCue("cue-longer", "spoiler", "audio/林晓明_独白.mp3", "单人独白"),
                new PhaseAudioCue("cue-shorter", "spoiler", "audio/林晓_独白.mp3", "单人独白"),
            ],
            overlappingRoles);

        Assert.False(result.HasErrors);
        Assert.Equal("林晓明", result.Cues[0].TargetRoleId);
        Assert.True(result.Cues[0].IsPrivateCue);
        Assert.Equal("林晓", result.Cues[1].TargetRoleId);
        Assert.True(result.Cues[1].IsPrivateCue);
    }

    [Fact]
    public void Ascii_role_names_respect_word_boundaries()
    {
        string[] asciiRoles = ["Al", "Alex"];

        var result = AudioCueRoleBinder.BindWithDiagnostics(
            [
                new PhaseAudioCue("cue-alex", "sfx", "audio/Alex_intro.mp3"),
                new PhaseAudioCue("cue-al", "sfx", "audio/Al-secret.mp3"),
                new PhaseAudioCue("cue-signal", "bgm", "audio/Signal.mp3"),
            ],
            asciiRoles);

        Assert.False(result.HasErrors);
        Assert.Equal("Alex", result.Cues[0].TargetRoleId);
        Assert.Equal("Al", result.Cues[1].TargetRoleId);
        Assert.Null(result.Cues[2].TargetRoleId);
    }

    [Fact]
    public void Genuinely_ambiguous_filename_is_flagged_as_error_in_binder_and_package_linter()
    {
        string[] overlappingRoles = ["林晓", "林晓明"];
        var ambiguousCue = new PhaseAudioCue("cue-ambiguous", "sfx", "audio/林晓与林晓明_独白.mp3", "私密独白");

        var match = AudioCueRoleBinder.MatchRoleInFileName(ambiguousCue.RelativePath, overlappingRoles);
        Assert.Equal(AudioCueRoleMatchKind.Ambiguous, match.Kind);
        Assert.Null(match.RoleId);
        Assert.Contains("林晓明", match.MatchedRoleIds);
        Assert.Contains("林晓", match.MatchedRoleIds);

        var bindResult = AudioCueRoleBinder.BindWithDiagnostics([ambiguousCue], overlappingRoles);
        Assert.True(bindResult.HasErrors);
        var issue = Assert.Single(bindResult.Issues);
        Assert.Equal(AudioCueRoleBinder.AmbiguousRoleErrorCode, issue.Code);
        Assert.Equal("cue-ambiguous", issue.CueId);

        var package = new ScriptPackage
        {
            SchemaVersion = ScriptPackage.CurrentSchemaVersion,
            PackageId = "pkg-ambiguous-audio",
            Version = "1",
            Title = "歧义音频测试",
            PlayerCount = 2,
            ManifestHash = "m",
            ContentHash = "c",
            SourceFiles = [],
            Spans = [],
            Segments = [],
            Materials = [],
            Roles =
            [
                new RoleIndex { RoleId = "林晓", PrivateMaterialRef = "角色本：林晓", SourceSpanIds = [] },
                new RoleIndex { RoleId = "林晓明", PrivateMaterialRef = "角色本：林晓明", SourceSpanIds = [] },
            ],
            Phases =
            [
                new ScriptPhase
                {
                    PhaseId = "act-1",
                    Title = "第一幕",
                    PublicSegmentIds = [],
                    AllowedActions = [PublicAction.Start],
                    Conditions = [],
                    MaterialIds = [],
                    IsVotePhase = false,
                    IsRevealPhase = false,
                    SourceSpanIds = [],
                    AudioCues = [ambiguousCue],
                },
            ],
            Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "", IsConfirmedByHuman = false },
            Validation = PackageValidationState.NeedsReview,
        };

        var lint = PackageStaticLinter.Lint(package);
        Assert.True(lint.HasErrors);
        Assert.Contains(
            lint.Errors,
            e => e.Code == "AMBIGUOUS_AUDIO_CUE_ROLE:act-1:cue-ambiguous"
                 && e.Severity == PackageLintSeverity.Error);
    }
}
