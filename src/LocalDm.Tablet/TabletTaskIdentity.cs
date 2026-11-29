namespace LocalDm.Tablet;

/// <summary>异步平板任务的不可变身份：启动时捕获，提交前与实时身份比较。</summary>
public sealed record TabletTaskIdentity(
    string SessionId, int Generation, string? RoleId = null,
    long ClaimEpoch = 0, long TransitionEpoch = 0, string InstanceId = "");
