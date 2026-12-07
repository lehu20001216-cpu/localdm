namespace LocalDm.Core.Domain;

/// <summary>Counts only time while a session is playing.</summary>
public static class SessionClock
{
    public static long ElapsedSeconds(Session session, DateTimeOffset now)
    {
        var runningSeconds = session.ActiveSinceUtc is { } activeSince
            ? Math.Max(0, (long)(now - activeSince).TotalSeconds)
            : 0;
        return Math.Max(0, session.ElapsedActiveSeconds + runningSeconds);
    }

    public static Session Start(Session session, DateTimeOffset now) => session with
    {
        ElapsedActiveSeconds = 0,
        ActiveSinceUtc = now,
    };

    public static Session Pause(Session session, DateTimeOffset now) => session with
    {
        ElapsedActiveSeconds = ElapsedSeconds(session, now),
        ActiveSinceUtc = null,
    };

    public static Session Resume(Session session, DateTimeOffset now) => session with
    {
        ActiveSinceUtc = now,
    };

    public static Session Stop(Session session, DateTimeOffset now) => session with
    {
        ElapsedActiveSeconds = ElapsedSeconds(session, now),
        ActiveSinceUtc = null,
    };
}
