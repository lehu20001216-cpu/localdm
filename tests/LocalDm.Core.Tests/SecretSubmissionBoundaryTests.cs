using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

public sealed partial class SecretSubmissionBoundaryTests
{
    [Fact]
    public async Task Session_store_initializes_secret_submission_storage()
    {
        var root = TempDir();
        try
        {
            using var store = new SessionStore(Path.Combine(root, "sessions.db"));
            await store.InitializeAsync(TestContext.Current.CancellationToken);

            await using var connection = new SqliteConnection($"Data Source={Path.Combine(root, "sessions.db")};Pooling=False");
            await connection.OpenAsync(TestContext.Current.CancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'secret_submissions'";

            Assert.Equal(1L, (long)(await command.ExecuteScalarAsync(TestContext.Current.CancellationToken))!);
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Submissions_endpoint_requires_a_claimed_role()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = package.Phases[0].PhaseId,
            Revision = 1,
        };
        using var store = new SessionStore(Path.Combine(root, "sessions.db"));
        await store.SaveSessionAsync(session, ct);
        var app = TabletWebHost.Create(new SubmissionContent("role-a"), new SubmissionFeed(package, session, store),
            ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "submissiondevice123456789");

            using var response = await client.GetAsync("/tablet/submissions", ct);

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            store.Dispose();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Resubmission_replaces_one_role_and_revealed_state_survives_reopen()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var dbPath = Path.Combine(root, "sessions.db");
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = "phase-read",
            Revision = 3,
        };
        try
        {
            using (var store = new SessionStore(dbPath))
            {
                await store.SaveSessionAsync(session, ct);
                var secretStore = Assert.IsAssignableFrom<ISecretSubmissionStore>(store);
                var first = new SecretSubmissionRecord
                {
                    SessionId = session.SessionId,
                    PhaseId = "phase-read",
                    SubmissionId = "door-code",
                    RoleId = "role-a",
                    Values = ["first answer"],
                    SubmittedAt = DateTimeOffset.UtcNow,
                };

                Assert.True(await secretStore.TryUpsertSecretSubmissionAsync(first, session.Revision,
                    () => true, Commit, ct));
                Assert.True(await secretStore.TryUpsertSecretSubmissionAsync(first with
                {
                    Values = ["replacement answer"],
                    SubmittedAt = DateTimeOffset.UtcNow.AddSeconds(1),
                }, session.Revision, () => true, Commit, ct));

                var rows = await secretStore.ReadSecretSubmissionsAsync(session.SessionId, "phase-read", ct);
                Assert.Single(rows);
                Assert.Equal(["replacement answer"], rows[0].Values);
                Assert.True(await secretStore.TryRevealSecretSubmissionsAsync(session.SessionId, "phase-read",
                    "door-code", session.Revision, () => true, Commit, ct));
                Assert.False(await secretStore.TryRevealSecretSubmissionsAsync(session.SessionId, "phase-read",
                    "door-code", session.Revision, () => true, Commit, ct));
            }

            using var reopened = new SessionStore(dbPath);
            var restored = await Assert.IsAssignableFrom<ISecretSubmissionStore>(reopened)
                .ReadSecretSubmissionsAsync(session.SessionId, "phase-read", ct);
            Assert.True(Assert.Single(restored).Revealed);

            var sourcePackage = SyntheticPackage.Create();
            var phase = sourcePackage.Phases[0] with
            {
                Submissions =
                [
                    new PhaseSubmissionPrompt
                    {
                        SubmissionId = "door-code",
                        Title = "输入暗号",
                        Kind = PhaseSubmissionKind.Passcode,
                        RequiredCount = 1,
                        AcceptedAnswers = ["server-only-answer"],
                    },
                ],
            };
            var package = sourcePackage with { Phases = [phase, .. sourcePackage.Phases.Skip(1)] };
            var app = TabletWebHost.Create(new SubmissionContent("role-a"),
                new SubmissionFeed(package, session, reopened), ["--urls", TabletTestEndpoint.ListenUrl], root);
            var port = await TabletTestEndpoint.StartAsync(app, ct);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "reconnectedroleadevice1");
                Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
                using var response = JsonDocument.Parse(await client.GetStringAsync("/tablet/submissions", ct));
                var item = response.RootElement.GetProperty("items")[0];
                Assert.True(item.GetProperty("revealed").GetBoolean());
                Assert.Equal("replacement answer", item.GetProperty("mySubmission").GetProperty("values")[0].GetString());
                Assert.DoesNotContain("server-only-answer", response.RootElement.GetRawText(), StringComparison.Ordinal);
            }
            finally
            {
                await app.StopAsync(ct);
                await app.DisposeAsync();
            }
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Passcode_validation_and_anonymous_progress_never_expose_another_role_answer()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var basePackage = SyntheticPackage.Create();
        var firstPhase = basePackage.Phases[0] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "door-code",
                    Title = "输入暗号",
                    Kind = PhaseSubmissionKind.Passcode,
                    RequiredCount = 2,
                    AcceptedAnswers = ["canonical code 739", "alternate code 739"],
                },
            ],
        };
        var package = basePackage with { Phases = [firstPhase, .. basePackage.Phases.Skip(1)] };
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = firstPhase.PhaseId,
            Revision = 1,
        };
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 12, 3, 10, 0, 0, TimeSpan.Zero));
        using var store = new SessionStore(Path.Combine(root, "sessions.db"));
        await store.SaveSessionAsync(session, ct);
        var source = new SubmissionFeed(package, session, store);
        var app = TabletWebHost.Create(new SubmissionContent("role-a", "role-b"), source,
            ["--urls", TabletTestEndpoint.ListenUrl], root, time: clock);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var roleA = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var roleB = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            roleA.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "secretroleadevice12345");
            roleB.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "secretrolebdevice12345");
            Assert.Equal(HttpStatusCode.OK, (await roleA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await roleB.PostAsync("/tablet/claim?roleId=role-b", null, ct)).StatusCode);

            using var initial = JsonDocument.Parse(await roleB.GetStringAsync("/tablet/submissions", ct));
            Assert.DoesNotContain("canonical code 739", initial.RootElement.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.Equal(0, initial.RootElement.GetProperty("items")[0].GetProperty("submittedCount").GetInt32());
            using var initialA = JsonDocument.Parse(await roleA.GetStringAsync("/tablet/submissions", ct));
            var requestContext = new SubmissionRequestContext(
                initialA.RootElement.GetProperty("sessionId").GetString()!,
                initialA.RootElement.GetProperty("generation").GetInt32(),
                initialA.RootElement.GetProperty("phaseId").GetString()!,
                initialA.RootElement.GetProperty("revision").GetInt32(),
                "role-a");

            using var wrong = await PostSubmissionAsync(roleA, "door-code", "wrong", requestContext, ct);
            Assert.Equal(HttpStatusCode.OK, wrong.StatusCode);
            using (var wrongJson = JsonDocument.Parse(await wrong.Content.ReadAsStringAsync(ct)))
            {
                Assert.False(wrongJson.RootElement.GetProperty("ok").GetBoolean());
                Assert.Equal("INCORRECT_PASSCODE", wrongJson.RootElement.GetProperty("code").GetString());
                Assert.DoesNotContain("canonical code 739", wrongJson.RootElement.GetRawText(), StringComparison.OrdinalIgnoreCase);
            }

            for (var attempt = 2; attempt <= 5; attempt++)
            {
                using var failedAttempt = await PostSubmissionAsync(roleA, "door-code", "wrong", requestContext, ct);
                Assert.Equal(attempt == 5 ? HttpStatusCode.TooManyRequests : HttpStatusCode.OK, failedAttempt.StatusCode);
                if (attempt == 5)
                {
                    using var cooldown = JsonDocument.Parse(await failedAttempt.Content.ReadAsStringAsync(ct));
                    Assert.Equal("PASSCODE_COOLDOWN", cooldown.RootElement.GetProperty("code").GetString());
                }
            }
            using (var duringCooldown = await PostSubmissionAsync(roleA, "door-code", "wrong", requestContext, ct))
                Assert.Equal(HttpStatusCode.TooManyRequests, duringCooldown.StatusCode);
            using (var otherRole = await PostSubmissionAsync(roleB, "door-code", "wrong", requestContext with { RoleId = "role-b" }, ct))
                Assert.Equal(HttpStatusCode.OK, otherRole.StatusCode);

            using var afterWrong = JsonDocument.Parse(await roleB.GetStringAsync("/tablet/submissions", ct));
            Assert.Equal(0, afterWrong.RootElement.GetProperty("items")[0].GetProperty("submittedCount").GetInt32());

            clock.Advance(TimeSpan.FromSeconds(30));
            using var accepted = await PostSubmissionAsync(roleA, "door-code", "CaNoNiCal CODE 739", requestContext, ct);
            Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
            using (var acceptedJson = JsonDocument.Parse(await accepted.Content.ReadAsStringAsync(ct)))
                Assert.True(acceptedJson.RootElement.GetProperty("ok").GetBoolean());

            using var roleBProgress = JsonDocument.Parse(await roleB.GetStringAsync("/tablet/submissions", ct));
            var progress = roleBProgress.RootElement.GetProperty("items")[0];
            Assert.Equal(1, progress.GetProperty("submittedCount").GetInt32());
            Assert.Equal(2, progress.GetProperty("requiredCount").GetInt32());
            Assert.False(progress.GetProperty("allCollected").GetBoolean());
            Assert.Equal(JsonValueKind.Null, progress.GetProperty("mySubmission").ValueKind);
            Assert.DoesNotContain("CaNoNiCal CODE 739", roleBProgress.RootElement.GetRawText(), StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("acceptedAnswers", roleBProgress.RootElement.GetRawText(), StringComparison.Ordinal);

            using var secondAccepted = await PostSubmissionAsync(roleB, "door-code", "alternate CODE 739", requestContext with { RoleId = "role-b" }, ct);
            Assert.True(JsonDocument.Parse(await secondAccepted.Content.ReadAsStringAsync(ct))
                .RootElement.GetProperty("ok").GetBoolean());
            using var duplicate = await PostSubmissionAsync(roleA, "door-code", "canonical code 739", requestContext, ct);
            Assert.True(JsonDocument.Parse(await duplicate.Content.ReadAsStringAsync(ct))
                .RootElement.GetProperty("ok").GetBoolean());

            using var allCollected = JsonDocument.Parse(await roleB.GetStringAsync("/tablet/submissions", ct));
            var completed = allCollected.RootElement.GetProperty("items")[0];
            Assert.Equal(2, completed.GetProperty("submittedCount").GetInt32());
            Assert.True(completed.GetProperty("allCollected").GetBoolean());
            Assert.Equal("alternate CODE 739", completed.GetProperty("mySubmission").GetProperty("values")[0].GetString());
            Assert.DoesNotContain("canonical code 739", allCollected.RootElement.GetRawText(), StringComparison.OrdinalIgnoreCase);

            var submissionStore = Assert.IsAssignableFrom<ISecretSubmissionStore>(store);
            Assert.True(await submissionStore.TryRevealSecretSubmissionsAsync(session.SessionId, firstPhase.PhaseId,
                "door-code", session.Revision, () => true, Commit, ct));
            using var afterReveal = await PostSubmissionAsync(roleA, "door-code", "canonical code 739", requestContext, ct);
            Assert.Equal(HttpStatusCode.Conflict, afterReveal.StatusCode);
            using var afterRevealJson = JsonDocument.Parse(await afterReveal.Content.ReadAsStringAsync(ct));
            Assert.Equal("ALREADY_REVEALED", afterRevealJson.RootElement.GetProperty("code").GetString());
            using var otherRoleAfterReveal = JsonDocument.Parse(await roleB.GetStringAsync("/tablet/submissions", ct));
            Assert.True(otherRoleAfterReveal.RootElement.GetProperty("items")[0].GetProperty("revealed").GetBoolean());
            Assert.DoesNotContain("canonical code 739", otherRoleAfterReveal.RootElement.GetRawText(), StringComparison.OrdinalIgnoreCase);
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            store.Dispose();
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task Secret_choice_and_secret_text_accept_valid_inputs_and_reject_invalid_options()
    {
        var ct = TestContext.Current.CancellationToken;
        var root = TempDir();
        var basePackage = SyntheticPackage.Create();
        var phase = basePackage.Phases[0] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "private-choice",
                    Title = "选择线索方向",
                    Kind = PhaseSubmissionKind.SecretChoice,
                    RequiredCount = 1,
                    Options = ["A", "B", "C"],
                    AllowMultiple = true,
                },
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "private-note",
                    Title = "写下秘密想法",
                    Kind = PhaseSubmissionKind.SecretText,
                    RequiredCount = 1,
                },
            ],
        };
        var package = basePackage with { Phases = [phase, .. basePackage.Phases.Skip(1)] };
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = phase.PhaseId,
            Revision = 1,
        };
        using var store = new SessionStore(Path.Combine(root, "sessions.db"));
        await store.SaveSessionAsync(session, ct);
        var app = TabletWebHost.Create(new SubmissionContent("role-a", "role-b"),
            new SubmissionFeed(package, session, store), ["--urls", TabletTestEndpoint.ListenUrl], root);
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var roleA = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            using var roleB = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
            roleA.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "choice-role-a-device123");
            roleB.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, "choice-role-b-device123");
            Assert.Equal(HttpStatusCode.OK, (await roleA.PostAsync("/tablet/claim?roleId=role-a", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await roleB.PostAsync("/tablet/claim?roleId=role-b", null, ct)).StatusCode);
            using var ownSnapshot = JsonDocument.Parse(await roleA.GetStringAsync("/tablet/submissions", ct));
            var requestContext = ReadSubmissionContext(ownSnapshot.RootElement, "role-a");

            using var invalidChoice = await PostSubmissionAsync(roleA, "private-choice", ["D"], requestContext, ct);
            Assert.Equal(HttpStatusCode.BadRequest, invalidChoice.StatusCode);
            using var acceptedChoice = await PostSubmissionAsync(roleA, "private-choice", ["A", "C"], requestContext, ct);
            Assert.Equal(HttpStatusCode.OK, acceptedChoice.StatusCode);
            using var acceptedText = await PostSubmissionAsync(roleA, "private-note", ["短秘密回答"], requestContext, ct);
            Assert.Equal(HttpStatusCode.OK, acceptedText.StatusCode);

            using var otherRole = JsonDocument.Parse(await roleB.GetStringAsync("/tablet/submissions", ct));
            Assert.DoesNotContain("短秘密回答", otherRole.RootElement.GetRawText(), StringComparison.Ordinal);
            Assert.All(otherRole.RootElement.GetProperty("items").EnumerateArray(), item =>
            {
                Assert.Equal(1, item.GetProperty("submittedCount").GetInt32());
                Assert.Equal(JsonValueKind.Null, item.GetProperty("mySubmission").ValueKind);
            });
        }
        finally
        {
            await app.StopAsync(ct);
            await app.DisposeAsync();
            store.Dispose();
            Directory.Delete(root, recursive: true);
        }
    }

    private static Task<HttpResponseMessage> PostSubmissionAsync(
        HttpClient client,
        string submissionId,
        string value,
        SubmissionRequestContext requestContext,
        CancellationToken cancellationToken) =>
        PostSubmissionAsync(client, submissionId, [value], requestContext, cancellationToken);

    private static Task<HttpResponseMessage> PostSubmissionAsync(
        HttpClient client,
        string submissionId,
        IReadOnlyList<string> values,
        SubmissionRequestContext requestContext,
        CancellationToken cancellationToken) =>
        client.PostAsJsonAsync($"/tablet/submissions/{submissionId}", new
        {
            values,
            sessionId = requestContext.SessionId,
            generation = requestContext.Generation,
            phaseId = requestContext.PhaseId,
            revision = requestContext.Revision,
            roleId = requestContext.RoleId,
        }, cancellationToken);

    private static SubmissionRequestContext ReadSubmissionContext(JsonElement root, string roleId) => new(
        root.GetProperty("sessionId").GetString()!,
        root.GetProperty("generation").GetInt32(),
        root.GetProperty("phaseId").GetString()!,
        root.GetProperty("revision").GetInt32(),
        roleId);

    private sealed record SubmissionRequestContext(
        string SessionId, int Generation, string PhaseId, int Revision, string RoleId);

    private static string TempDir()
    {
        var path = Path.Combine(Path.GetTempPath(), "localdm-secret-submissions-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(path);
        return path;
    }

    private sealed class ManualTimeProvider(DateTimeOffset initial) : TimeProvider
    {
        private DateTimeOffset _now = initial;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan delta) => _now += delta;
    }

    private static bool Commit(Func<bool> isCurrent, Action commit)
    {
        if (!isCurrent()) return false;
        commit();
        return true;
    }

    private sealed class SubmissionContent(params string[] roleIds) : ITabletContent
    {
        public string StoryTitle => "合成测试本";
        public IReadOnlyList<TabletRole> Roles { get; } = roleIds.Select(roleId => new TabletRole(roleId, roleId)).ToArray();
        public IReadOnlyList<TabletCatalogItem> Cards => [];
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; } = roleIds.ToDictionary(
            roleId => roleId, roleId => new RoleBookText { RoleId = roleId, Chapters = [] }, StringComparer.Ordinal);

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes,
            out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string requestedRoleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }

    private sealed class SubmissionFeed(
        ScriptPackage package, Session session, ISecretSubmissionStore submissions) :
        IPublicFeedSource, IAuthoritativeSessionSource, ISessionSnapshotReader, ISecretSubmissionStore
    {
        public event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged
        {
            add => submissions.SecretSubmissionsChanged += value;
            remove => submissions.SecretSubmissionsChanged -= value;
        }

        public Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken) =>
            Task.FromResult(new PublicFeedSnapshot
            {
                SessionId = session.SessionId,
                PhaseId = session.CurrentPhaseId ?? string.Empty,
                PhaseTitle = package.Phases.First(p => p.PhaseId == session.CurrentPhaseId).Title,
                Messages = [],
                NextSequence = after,
            });

        public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken) =>
            Task.FromResult(action(session.SessionId));

        public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot() => (package, session);

        public Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
            string sessionId, string phaseId, CancellationToken cancellationToken) =>
            submissions.ReadSecretSubmissionsAsync(sessionId, phaseId, cancellationToken);

        public Task<bool> TryUpsertSecretSubmissionAsync(SecretSubmissionRecord submission, int expectedRevision,
            Func<bool> isCurrent, ConditionalSecretSubmissionCommit commitIfCurrent, CancellationToken cancellationToken) =>
            submissions.TryUpsertSecretSubmissionAsync(submission, expectedRevision, isCurrent, commitIfCurrent, cancellationToken);

        public Task<bool> TryRevealSecretSubmissionsAsync(string sessionId, string phaseId, string submissionId,
            int expectedRevision, Func<bool> isCurrent, ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken) => submissions.TryRevealSecretSubmissionsAsync(
                sessionId, phaseId, submissionId, expectedRevision, isCurrent, commitIfCurrent, cancellationToken);
    }
}
