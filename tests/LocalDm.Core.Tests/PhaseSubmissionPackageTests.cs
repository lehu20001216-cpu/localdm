using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;

namespace LocalDm.Tests;

public sealed class PhaseSubmissionPackageTests
{
    private static readonly JsonSerializerOptions PackageJson = CreatePackageJson();

    private static JsonSerializerOptions CreatePackageJson()
    {
        var options = AntiLeakJson.CreateOptions(JsonSerializerDefaults.Web);
        options.Converters.Add(new JsonStringEnumConverter());
        return options;
    }

    [Fact]
    public void Configured_submissions_survive_package_roundtrip_without_leaking_to_public_projections()
    {
        var source = JsonNode.Parse(JsonSerializer.Serialize(SyntheticPackage.Create(), PackageJson))!.AsObject();
        source["phases"]!.AsArray()[0]!["submissions"] = JsonNode.Parse("""
            [{
              "submissionId": "door-code",
              "title": "输入暗号",
              "kind": "Passcode",
              "requiredCount": 1,
              "acceptedAnswers": ["canonical-code-739"]
            }]
            """);

        var package = JsonSerializer.Deserialize<ScriptPackage>(source.ToJsonString(), PackageJson)!;
        var packageRoundtrip = JsonSerializer.Serialize(package, PackageJson);

        Assert.Contains("canonical-code-739", packageRoundtrip, StringComparison.Ordinal);

        var session = GameEngine.Apply(
            SyntheticPackage.NewSession(), package,
            SyntheticPackage.Command(GameCommandType.Start, 0, "start-submissions"));
        var publicProjection = JsonSerializer.Serialize(PublicSessionProjector.Project(package, session), PackageJson);
        var tabletProjection = JsonSerializer.Serialize(TabletUiProjector.Project(
            package,
            session,
            new PublicFeedSnapshot { SessionId = session.SessionId, Messages = [], NextSequence = 0 },
            hostBusy: false,
            hostSpeaking: false), PackageJson);

        Assert.DoesNotContain("canonical-code-739", publicProjection, StringComparison.Ordinal);
        Assert.DoesNotContain("canonical-code-739", tabletProjection, StringComparison.Ordinal);
    }

    [Fact]
    public void Legacy_package_without_submissions_remains_without_the_optional_field()
    {
        var legacy = JsonSerializer.Serialize(SyntheticPackage.Create(), PackageJson);

        var loaded = JsonSerializer.Deserialize<ScriptPackage>(legacy, PackageJson)!;
        var roundtrip = JsonSerializer.Serialize(loaded, PackageJson);

        Assert.DoesNotContain("\"submissions\"", roundtrip, StringComparison.Ordinal);
    }
}
