using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;

namespace LocalDm.Tests;

public sealed class PhaseSubmissionNarrationTests
{
    [Fact]
    public void Host_context_shows_submission_progress_without_standard_answers()
    {
        var source = SyntheticPackage.Create();
        var phase = source.Phases[0] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "door-code",
                    Title = "输入暗号",
                    Kind = PhaseSubmissionKind.Passcode,
                    RequiredCount = 2,
                    AcceptedAnswers = ["canonical-code-739"],
                    UnlockMaterialIds = ["M1"],
                },
            ],
        };
        var package = source with { Phases = [phase, .. source.Phases.Skip(1)] };
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = phase.PhaseId,
            Revision = 1,
        };

        var prompt = string.Join("\n", HostNarration.BuildAskMessages(package, session, "现在进度如何？")
            .Select(message => message.Content));

        Assert.Contains("输入暗号", prompt, StringComparison.Ordinal);
        Assert.Contains("0/2", prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("canonical-code-739", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void Host_context_releases_answers_to_dm_only_after_required_count_is_met()
    {
        var source = SyntheticPackage.Create();
        var phase = source.Phases[0] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "secret-choice",
                    Title = "各自选择",
                    Kind = PhaseSubmissionKind.SecretChoice,
                    RequiredCount = 2,
                    Options = ["A", "B"],
                    AcceptedAnswers = ["canonical-code-739"],
                    UnlockMaterialIds = ["M1"],
                },
            ],
        };
        var package = source with { Phases = [phase, .. source.Phases.Skip(1)] };
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = phase.PhaseId,
            Revision = 1,
        };
        var first = new SecretSubmissionRecord
        {
            SessionId = session.SessionId,
            PhaseId = phase.PhaseId,
            SubmissionId = "secret-choice",
            RoleId = "role-a",
            Values = ["private-value-a"],
            SubmittedAt = DateTimeOffset.UnixEpoch,
        };

        var partial = string.Join("\n", HostNarration.BuildAskMessages(package, session, "进度？",
            secretSubmissions: [first]).Select(message => message.Content));
        Assert.Contains("1/2", partial, StringComparison.Ordinal);
        Assert.DoesNotContain("private-value-a", partial, StringComparison.Ordinal);

        var complete = string.Join("\n", HostNarration.BuildAskMessages(package, session, "总结提交结果",
            secretSubmissions:
            [
                first,
                first with { RoleId = "role-b", Values = ["private-value-b"] },
            ]).Select(message => message.Content));
        Assert.Contains("private-value-a", complete, StringComparison.Ordinal);
        Assert.Contains("private-value-b", complete, StringComparison.Ordinal);
        Assert.Contains("M1", complete, StringComparison.Ordinal);
        Assert.DoesNotContain("canonical-code-739", complete, StringComparison.Ordinal);
    }
}
