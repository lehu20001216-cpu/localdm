using System.IO;
using System.Reflection;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.Tests;

public sealed class SessionClockTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-clock-" + Guid.NewGuid().ToString("N"));

    [Fact]
    public void Session_elapsed_time_counts_playing_seconds_and_freezes_across_pause()
    {
        var apply = typeof(GameEngine).GetMethod("Apply", [typeof(Session), typeof(ScriptPackage), typeof(GameCommand), typeof(DateTimeOffset)]);
        var project = typeof(PublicSessionProjector).GetMethod("Project", [typeof(ScriptPackage), typeof(Session), typeof(DateTimeOffset)]);
        Assert.NotNull(apply);
        Assert.NotNull(project);

        var package = SyntheticPackage.Create();
        var startAt = new DateTimeOffset(2026, 12, 6, 12, 0, 0, TimeSpan.Zero);
        var session = Assert.IsType<Session>(apply!.Invoke(null, [
            SyntheticPackage.NewSession(), package,
            SyntheticPackage.Command(GameCommandType.Start, 0, "clock-start"), startAt,
        ]));

        Assert.Equal(75L, ElapsedSeconds(project!, package, session, startAt.AddSeconds(75)));

        session = Assert.IsType<Session>(apply.Invoke(null, [
            session, package, SyntheticPackage.Command(GameCommandType.Pause, session.Revision, "clock-pause"), startAt.AddSeconds(77),
        ]));
        Assert.Equal(77L, ElapsedSeconds(project!, package, session, startAt.AddMinutes(6)));

        session = Assert.IsType<Session>(apply.Invoke(null, [
            session, package, SyntheticPackage.Command(GameCommandType.Resume, session.Revision, "clock-resume"), startAt.AddMinutes(6),
        ]));
        Assert.Equal(137L, ElapsedSeconds(project!, package, session, startAt.AddMinutes(7)));
    }

    [Fact]
    public async Task SessionStore_persists_elapsed_active_seconds_and_active_since_across_reopen()
    {
        Directory.CreateDirectory(_root);
        var dbPath = Path.Combine(_root, "sessions.db");
        var package = SyntheticPackage.Create();
        var startAt = new DateTimeOffset(2026, 12, 6, 12, 0, 0, TimeSpan.Zero);
        var started = GameEngine.Apply(
            SyntheticPackage.NewSession(),
            package,
            SyntheticPackage.Command(GameCommandType.Start, 0, "persist-start"),
            startAt);
        var paused = GameEngine.Apply(
            started,
            package,
            SyntheticPackage.Command(GameCommandType.Pause, started.Revision, "persist-pause"),
            startAt.AddSeconds(95));
        var resumed = GameEngine.Apply(
            paused,
            package,
            SyntheticPackage.Command(GameCommandType.Resume, paused.Revision, "persist-resume"),
            startAt.AddMinutes(5));

        using (var store = new SessionStore(dbPath))
        {
            await store.SaveSessionAsync(resumed, TestContext.Current.CancellationToken);
        }

        using var reopened = new SessionStore(dbPath);
        var loaded = await reopened.LoadSessionAsync(resumed.SessionId, TestContext.Current.CancellationToken);
        Assert.NotNull(loaded);
        Assert.Equal(95L, loaded!.ElapsedActiveSeconds);
        Assert.Equal(startAt.AddMinutes(5), loaded.ActiveSinceUtc);
        Assert.Equal(125L, SessionClock.ElapsedSeconds(loaded, startAt.AddMinutes(5).AddSeconds(30)));
    }

    private static long? ElapsedSeconds(MethodInfo project, ScriptPackage package, Session session, DateTimeOffset now)
    {
        var projection = project.Invoke(null, [package, session, now]);
        return projection?.GetType().GetProperty("ElapsedSeconds")?.GetValue(projection) as long?;
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
        {
            Directory.Delete(_root, recursive: true);
        }
    }
}
