using System.Reflection;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;

namespace LocalDm.Tests;

public sealed class SessionClockTests
{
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

    private static long? ElapsedSeconds(MethodInfo project, ScriptPackage package, Session session, DateTimeOffset now)
    {
        var projection = project.Invoke(null, [package, session, now]);
        return projection?.GetType().GetProperty("ElapsedSeconds")?.GetValue(projection) as long?;
    }
}
