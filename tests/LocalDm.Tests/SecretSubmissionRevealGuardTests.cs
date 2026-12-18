using System.IO;
using System.Runtime.CompilerServices;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class SecretSubmissionRevealGuardTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(),
        "localdm-reveal-guard-" + Guid.NewGuid().ToString("N"));

    public SecretSubmissionRevealGuardTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    [Fact]
    public async Task Concurrent_RevealSecretSubmissionAsync_runs_reveal_and_narration_only_once()
    {
        var ct = TestContext.Current.CancellationToken;
        var basePkg = SyntheticPackage.Create();
        var phase0 = basePkg.Phases[0] with
        {
            Submissions =
            [
                new PhaseSubmissionPrompt
                {
                    SubmissionId = "vote-1",
                    Title = "秘密投票",
                    Kind = PhaseSubmissionKind.Passcode,
                    RequiredCount = 1,
                },
            ],
        };
        var package = basePkg with { Phases = [phase0, .. basePkg.Phases.Skip(1)] };

        var dbPath = Path.Combine(_root, "sessions.db");
        using var innerStore = new SessionStore(dbPath);
        await innerStore.InitializeAsync(ct);

        var revealEntered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var allowRevealContinue = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var wrappedStore = new DelayedSecretSubmissionStore(innerStore, revealEntered, allowRevealContinue);
        var gateway = new CountingGateway();
        var tts = new StubTts();
        var bus = new NoopBus();
        var settings = ToolSettings.Default with { ModelId = "claude/sonnet-5.5", AutoRead = false };
        var director = new HostDirector(gateway, tts, bus);
        using var host = new HostViewModel(
            director,
            () => settings,
            new HostIntentRouter(),
            new CommandDispatcher(wrappedStore),
            wrappedStore,
            tts,
            showControlBus: bus);

        await host.LoadPackageAsync(package);
        await host.Session.ExecuteAsync(GameCommandType.Start);
        for (var i = 0; i < 150 && host.IsBusy; i++)
        {
            await Task.Delay(20, ct);
        }

        var session = host.Session.Session!;
        Assert.True(await innerStore.TryUpsertSecretSubmissionAsync(
            new SecretSubmissionRecord
            {
                SessionId = session.SessionId,
                PhaseId = session.CurrentPhaseId!,
                SubmissionId = "vote-1",
                RoleId = package.Roles[0].RoleId,
                Values = ["answer-1"],
                SubmittedAt = DateTimeOffset.UtcNow,
            },
            session.Revision,
            () => true,
            (isCurrent, commit) =>
            {
                if (!isCurrent()) return false;
                commit();
                return true;
            },
            ct));

        var streamCallsBeforeReveal = gateway.StreamCallCount;
        var firstCall = host.RevealSecretSubmissionAsync("vote-1");
        await revealEntered.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

        // Second overlapping call must be rejected immediately with busy status
        await host.RevealSecretSubmissionAsync("vote-1");
        Assert.Equal("主持正在忙，请稍后再揭晓。", host.Status);

        allowRevealContinue.TrySetResult();
        await firstCall;

        Assert.Equal(1, wrappedStore.RevealCallCount);
        Assert.Equal(streamCallsBeforeReveal + 1, gateway.StreamCallCount);
    }

    private sealed class DelayedSecretSubmissionStore(
        SessionStore inner,
        TaskCompletionSource revealEntered,
        TaskCompletionSource allowRevealContinue) : ISessionStore, ISecretSubmissionStore
    {
        private int _revealCalls;
        private int _delayedOnce;

        public int RevealCallCount => Volatile.Read(ref _revealCalls);

        public event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged
        {
            add => inner.SecretSubmissionsChanged += value;
            remove => inner.SecretSubmissionsChanged -= value;
        }

        public Task InitializeAsync(CancellationToken cancellationToken) => inner.InitializeAsync(cancellationToken);
        public Task SaveSessionAsync(Session session, CancellationToken cancellationToken) => inner.SaveSessionAsync(session, cancellationToken);
        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken) => inner.LoadSessionAsync(sessionId, cancellationToken);
        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken) =>
            inner.FindReceiptAsync(sessionId, operationId, cancellationToken);
        public Task CommitAsync(Session current, Session next, GameCommand command, GameEvent gameEvent, OperationReceipt receipt, CancellationToken cancellationToken) =>
            inner.CommitAsync(current, next, command, gameEvent, receipt, cancellationToken);
        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) => inner.ListSessionsAsync(cancellationToken);
        public Task DeleteSessionAsync(string sessionId, CancellationToken cancellationToken) => inner.DeleteSessionAsync(sessionId, cancellationToken);
        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) =>
            inner.ReadEventsAsync(sessionId, cancellationToken);
        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            inner.SaveDmConversationAsync(sessionId, snapshot, cancellationToken);
        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            inner.LoadDmConversationAsync(sessionId, cancellationToken);

        public Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
            string sessionId, string phaseId, CancellationToken cancellationToken) =>
            inner.ReadSecretSubmissionsAsync(sessionId, phaseId, cancellationToken);

        public Task<bool> TryUpsertSecretSubmissionAsync(
            SecretSubmissionRecord submission,
            int expectedRevision,
            Func<bool> isCurrent,
            ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken) =>
            inner.TryUpsertSecretSubmissionAsync(submission, expectedRevision, isCurrent, commitIfCurrent, cancellationToken);

        public async Task<bool> TryRevealSecretSubmissionsAsync(
            string sessionId,
            string phaseId,
            string submissionId,
            int expectedRevision,
            Func<bool> isCurrent,
            ConditionalSecretSubmissionCommit commitIfCurrent,
            CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _revealCalls);
            if (Interlocked.Exchange(ref _delayedOnce, 1) == 0)
            {
                revealEntered.TrySetResult();
                await allowRevealContinue.Task.WaitAsync(cancellationToken);
            }
            return await inner.TryRevealSecretSubmissionsAsync(
                sessionId, phaseId, submissionId, expectedRevision, isCurrent, commitIfCurrent, cancellationToken);
        }
    }

    private sealed class CountingGateway : IMagpieGateway
    {
        private int _streamCalls;
        public int StreamCallCount => Volatile.Read(ref _streamCalls);

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["claude/sonnet-5.5"]);

        public async IAsyncEnumerable<MagpieStreamChunk> StreamAsync(
            MagpieCompletionRequest request,
            [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _streamCalls);
            await Task.Yield();
            yield return new MagpieStreamChunk("投票结果已揭晓。");
        }

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("投票结果已揭晓。");
    }

    private sealed class NoopBus : IShowControlBus
    {
        public bool TryPublish(ShowControlCue cue) => true;
        public IDisposable Subscribe(Action<ShowControlCue> subscriber) => new Noop();
        private sealed class Noop : IDisposable { public void Dispose() { } }
    }

    private sealed class StubTts : ITtsService
    {
        public bool IsSpeaking => false;
        public IReadOnlyList<TtsVoice> GetChineseVoices() => [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];
        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) => Task.CompletedTask;
        public void Stop() { }
    }
}
