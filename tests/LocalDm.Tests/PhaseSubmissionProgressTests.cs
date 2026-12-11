using System.Reflection;
using System.Text.Json;
using LocalDm.Core.Domain;

namespace LocalDm.Tests;

public sealed class PhaseSubmissionProgressTests
{
    private static readonly DateTimeOffset SubmittedAt = new(2026, 12, 6, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public void Secret_answers_are_absent_until_all_submissions_are_revealed()
    {
        var prompt = new PhaseSubmissionPrompt
        {
            SubmissionId = "secret-code",
            Title = "暗号",
            Kind = PhaseSubmissionKind.Passcode,
            RequiredCount = 2,
        };
        var records = new[]
        {
            Record("secret-code", "r1", "0419", revealed: false),
            Record("secret-code", "r2", "7283", revealed: false),
        };
        var roles = new[] { Role("r1"), Role("r2") };

        var hidden = Progress(prompt, records, roles);
        Assert.Equal(2, hidden.SubmittedCount);
        Assert.False(hidden.Revealed);
        Assert.DoesNotContain("0419", Serialize(hidden));
        Assert.DoesNotContain("7283", Serialize(hidden));

        var revealed = Progress(prompt, records.Select(record => record with { Revealed = true }).ToArray(), roles);
        Assert.True(revealed.Revealed);
        Assert.Contains("0419", Serialize(revealed));
        Assert.Contains("7283", Serialize(revealed));
    }

    [Fact]
    public void Revealed_secret_choices_are_projected_as_option_counts()
    {
        var prompt = new PhaseSubmissionPrompt
        {
            SubmissionId = "secret-choice",
            Title = "秘密抉择",
            Kind = PhaseSubmissionKind.SecretChoice,
            RequiredCount = 2,
            Options = ["查书房", "查走廊"],
        };
        var records = new[]
        {
            Record("secret-choice", "r1", "查书房", revealed: true),
            Record("secret-choice", "r2", "查走廊", revealed: true),
        };

        var progress = Progress(prompt, records, [Role("r1"), Role("r2")]);
        var json = JsonDocument.Parse(Serialize(progress));
        var counts = json.RootElement.GetProperty("choiceResults");
        Assert.Equal(1, counts[0].GetProperty("count").GetInt32());
        Assert.Equal("查书房", counts[0].GetProperty("label").GetString());
        Assert.Equal(1, counts[1].GetProperty("count").GetInt32());
        Assert.Equal("查走廊", counts[1].GetProperty("label").GetString());
    }

    [Fact]
    public void Secret_text_answers_are_hidden_until_revealed_and_ordered_by_role_after_reveal()
    {
        var prompt = new PhaseSubmissionPrompt
        {
            SubmissionId = "secret-text",
            Title = "你的怀疑",
            Kind = PhaseSubmissionKind.SecretText,
            RequiredCount = 2,
        };
        var records = new[]
        {
            Record("secret-text", "r2", "二号位的答案", revealed: false),
            Record("secret-text", "r1", "一号位的答案", revealed: false),
        };
        var roles = new[] { Role("r1"), Role("r2") };

        var hidden = Progress(prompt, records, roles);
        var hiddenJson = Serialize(hidden);
        Assert.DoesNotContain("textAnswers", hiddenJson);
        Assert.DoesNotContain("一号位的答案", hiddenJson);
        Assert.DoesNotContain("二号位的答案", hiddenJson);

        var revealed = Progress(prompt, records.Select(record => record with { Revealed = true }).ToArray(), roles);
        var doc = JsonDocument.Parse(Serialize(revealed));
        var answers = doc.RootElement.GetProperty("textAnswers");
        Assert.Equal(2, answers.GetArrayLength());
        Assert.Equal(0, answers[0].GetProperty("roleIndex").GetInt32());
        Assert.Equal("一号位的答案", answers[0].GetProperty("answer").GetString());
        Assert.Equal(1, answers[1].GetProperty("roleIndex").GetInt32());
        Assert.Equal("二号位的答案", answers[1].GetProperty("answer").GetString());
    }

    private static PhaseSubmissionProgress Progress(
        PhaseSubmissionPrompt prompt,
        IReadOnlyList<SecretSubmissionRecord> records,
        IReadOnlyList<RoleIndex> roles)
    {
        var factory = typeof(PhaseSubmissionProgress).GetMethod("FromRecords", BindingFlags.Public | BindingFlags.Static);
        Assert.NotNull(factory);
        return Assert.IsType<PhaseSubmissionProgress>(factory!.Invoke(null, [prompt, records, 6, roles]));
    }

    private static string Serialize(PhaseSubmissionProgress progress) => JsonSerializer.Serialize(progress,
        new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });

    private static SecretSubmissionRecord Record(string submissionId, string roleId, string value, bool revealed) => new()
    {
        SessionId = "session-1",
        PhaseId = "phase-1",
        SubmissionId = submissionId,
        RoleId = roleId,
        Values = [value],
        SubmittedAt = SubmittedAt,
        Revealed = revealed,
    };

    private static RoleIndex Role(string roleId) => new()
    {
        RoleId = roleId,
        PrivateMaterialRef = "private.pdf",
        SourceSpanIds = [],
    };
}
