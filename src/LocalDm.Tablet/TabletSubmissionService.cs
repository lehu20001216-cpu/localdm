using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>平板私密提交边界：验证身份与输入，并只构造本人内容和匿名进度。</summary>
public sealed class TabletSubmissionService(
    TabletSpikeState state,
    IPublicFeedSource source,
    ISecretSubmissionStore store,
    TimeProvider timeProvider)
{
    private sealed record SubmissionContext(ScriptPackage Package, Session Session, ScriptPhase Phase);
    private readonly record struct PasscodeAttemptKey(string SessionId, string RoleId, string SubmissionId);
    private sealed record PasscodeAttemptState(int FailedAttempts, DateTimeOffset LastAttempt, DateTimeOffset? CooldownUntil);
    private enum PasscodeCheckResult { Accepted, Incorrect, CoolingDown }
    private const int PasscodeFailureLimit = 5;
    private static readonly TimeSpan PasscodeCooldown = TimeSpan.FromSeconds(30);
    private readonly object _passcodeGate = new();
    private readonly Dictionary<PasscodeAttemptKey, PasscodeAttemptState> _passcodeAttempts = [];

    public async Task<TabletSubmissionHttpResult> ReadAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(deviceKey)) return Failure(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。");
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (!HasClaimedRole(identity, deviceKey)) return Failure(403, "NO_ROLE", "请先认领角色。");
        if (!TryReadContext(identity, out var context, out var failure)) return failure!;

        var records = await store.ReadSecretSubmissionsAsync(
            context.Session.SessionId, context.Phase.PhaseId, cancellationToken);
        if (!IsCurrent(identity, deviceKey, context)) return Stale();
        if (context.Phase.Submissions is not { Count: > 0 } prompts)
        {
            return new TabletSubmissionHttpResult(200, View(identity, context, []));
        }
        if (!AreValidPrompts(prompts, context.Package.PlayerCount)) return InvalidConfiguration();

        return new TabletSubmissionHttpResult(200, View(identity, context,
            prompts.Select(prompt => BuildItem(prompt, context.Package.PlayerCount, identity.RoleId!, records)).ToArray()));
    }

    public async Task<TabletSubmissionHttpResult> SubmitAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string submissionId,
        TabletSubmissionRequest? request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(deviceKey)) return Failure(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。");
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (!HasClaimedRole(identity, deviceKey)) return Failure(403, "NO_ROLE", "请先认领角色。");
        if (request?.Values is not { Count: > 0 } values || values.Any(string.IsNullOrWhiteSpace))
            return Failure(400, "INVALID_SUBMISSION", "请填写提交内容后再发送。");
        if (!TryReadContext(identity, out var context, out var failure)) return failure!;
        if (request.SessionId != identity.SessionId || request.Generation != identity.Generation
            || request.RoleId != identity.RoleId || request.PhaseId != context.Phase.PhaseId
            || request.Revision != context.Session.Revision)
        {
            return Stale();
        }

        var prompts = context.Phase.Submissions;
        var prompt = prompts?.SingleOrDefault(item => string.Equals(item.SubmissionId, submissionId, StringComparison.Ordinal));
        if (prompt is null) return Failure(404, "SUBMISSION_NOT_FOUND", "当前环节没有这个提交项。");
        if (prompts is null || !AreValidPrompts(prompts, context.Package.PlayerCount)) return InvalidConfiguration();
        if (!TryNormalizeValues(prompt, values, out var normalizedValues))
            return Failure(400, "INVALID_SUBMISSION", "提交内容与当前提交项不匹配。");

        var records = await store.ReadSecretSubmissionsAsync(
            context.Session.SessionId, context.Phase.PhaseId, cancellationToken);
        if (records.Any(record => record.SubmissionId == prompt.SubmissionId && record.Revealed))
            return Failure(409, "ALREADY_REVEALED", "这项提交已经揭晓，不能再修改。");
        if (prompt.Kind == PhaseSubmissionKind.Passcode && HasAcceptedAnswers(prompt))
        {
            if (!IsCurrent(identity, deviceKey, context)) return Stale();
            var check = CheckPasscode(
                context.Session.SessionId,
                identity.RoleId!,
                prompt,
                normalizedValues[0]);
            if (check is PasscodeCheckResult.CoolingDown)
            {
                return new TabletSubmissionHttpResult(429, new TabletSubmissionsView(
                    false,
                    "PASSCODE_COOLDOWN",
                    "尝试次数较多，请 30 秒后再试。",
                    context.Session.SessionId,
                    identity.Generation,
                    context.Phase.PhaseId,
                    context.Session.Revision,
                    Item: BuildItem(prompt, context.Package.PlayerCount, identity.RoleId!, records)));
            }

            if (check is PasscodeCheckResult.Incorrect)
            {
                return new TabletSubmissionHttpResult(200, new TabletSubmissionsView(
                    false,
                    "INCORRECT_PASSCODE",
                    "密码不对，请再试一次。",
                    context.Session.SessionId,
                    identity.Generation,
                    context.Phase.PhaseId,
                    context.Session.Revision,
                    Item: BuildItem(prompt, context.Package.PlayerCount, identity.RoleId!, records)));
            }
        }

        var submission = new SecretSubmissionRecord
        {
            SessionId = context.Session.SessionId,
            PhaseId = context.Phase.PhaseId,
            SubmissionId = prompt.SubmissionId,
            RoleId = identity.RoleId!,
            Values = normalizedValues,
            SubmittedAt = timeProvider.GetUtcNow(),
        };
        var saved = await state.TryCommitSecretSubmissionAsync(identity, deviceKey,
            (isCurrent, commit, token) => store.TryUpsertSecretSubmissionAsync(
                submission, context.Session.Revision, isCurrent, commit, token),
            cancellationToken);
        if (!saved)
        {
            records = await store.ReadSecretSubmissionsAsync(
                context.Session.SessionId, context.Phase.PhaseId, cancellationToken);
            return records.Any(record => record.SubmissionId == prompt.SubmissionId && record.Revealed)
                ? Failure(409, "ALREADY_REVEALED", "这项提交已经揭晓，不能再修改。")
                : Stale();
        }

        state.RaiseChanged();
        records = await store.ReadSecretSubmissionsAsync(
            context.Session.SessionId, context.Phase.PhaseId, cancellationToken);
        if (!IsCurrent(identity, deviceKey, context)) return Stale();

        var message = prompt.Kind == PhaseSubmissionKind.Passcode && HasAcceptedAnswers(prompt)
            ? "验证通过，已私密提交。"
            : "已私密提交。";
        return new TabletSubmissionHttpResult(200, new TabletSubmissionsView(
            true,
            "SUBMITTED",
            message,
            context.Session.SessionId,
            identity.Generation,
            context.Phase.PhaseId,
            context.Session.Revision,
            Item: BuildItem(prompt, context.Package.PlayerCount, identity.RoleId!, records)));
    }

    private bool TryReadContext(
        TabletTaskIdentity identity,
        out SubmissionContext context,
        out TabletSubmissionHttpResult? failure)
    {
        context = null!;
        if (source is not ISessionSnapshotReader reader)
        {
            failure = Failure(409, "NOT_READY", "主持端还没有准备好本局状态。");
            return false;
        }

        var (package, session) = reader.ReadCurrentSessionSnapshot();
        if (package is null || session is null || session.CurrentPhaseId is null
            || !string.Equals(identity.SessionId, session.SessionId, StringComparison.Ordinal))
        {
            failure = Stale();
            return false;
        }

        var phase = package.Phases.FirstOrDefault(item => item.PhaseId == session.CurrentPhaseId);
        if (phase is null)
        {
            failure = Failure(409, "NOT_READY", "当前环节还没有可用的提交项。");
            return false;
        }

        context = new SubmissionContext(package, session, phase);
        failure = null;
        return true;
    }

    private bool IsCurrent(TabletTaskIdentity identity, string deviceKey, SubmissionContext context)
    {
        if (!state.IsTaskIdentityCurrent(identity, deviceKey, context.Session.SessionId, requireLiveSession: true)
            || source is not ISessionSnapshotReader reader)
        {
            return false;
        }

        var latest = reader.ReadCurrentSessionSnapshot();
        return latest.Session is { } session
            && ReferenceEquals(latest.Package, context.Package)
            && session.SessionId == context.Session.SessionId
            && session.Revision == context.Session.Revision
            && session.CurrentPhaseId == context.Phase.PhaseId;
    }

    private bool HasClaimedRole(TabletTaskIdentity identity, string deviceKey) =>
        identity.RoleId is { Length: > 0 } roleId
        && state.Roles.Any(role => string.Equals(role.RoleId, roleId, StringComparison.Ordinal))
        && state.IsTaskIdentityCurrent(identity, deviceKey);

    private static TabletSubmissionsView View(
        TabletTaskIdentity identity,
        SubmissionContext context,
        IReadOnlyList<TabletSubmissionItemView> items) => new(
            true,
            "OK",
            "已同步私密提交状态。",
            context.Session.SessionId,
            identity.Generation,
            context.Phase.PhaseId,
            context.Session.Revision,
            items);

    private static TabletSubmissionItemView BuildItem(
        PhaseSubmissionPrompt prompt,
        int playerCount,
        string roleId,
        IReadOnlyList<SecretSubmissionRecord> records)
    {
        var submissions = records.Where(record => record.SubmissionId == prompt.SubmissionId).ToArray();
        var requiredCount = prompt.RequiredCount ?? playerCount;
        var submittedCount = submissions.Select(record => record.RoleId).Distinct(StringComparer.Ordinal).Count();
        var own = submissions.FirstOrDefault(record => record.RoleId == roleId);
        return new TabletSubmissionItemView(
            prompt.SubmissionId,
            prompt.Title,
            prompt.Kind,
            prompt.Options ?? [],
            prompt.AllowMultiple,
            own is null ? null : new TabletSubmissionOwnView(
                own.Values,
                own.SubmittedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture)),
            submittedCount,
            requiredCount,
            submittedCount >= requiredCount,
            submissions.Any(record => record.Revealed));
    }

    private static bool AreValidPrompts(IReadOnlyList<PhaseSubmissionPrompt> prompts, int playerCount)
    {
        if (prompts.Select(prompt => prompt.SubmissionId).Distinct(StringComparer.Ordinal).Count() != prompts.Count)
            return false;

        return prompts.All(prompt =>
        {
            if (string.IsNullOrWhiteSpace(prompt.SubmissionId)
                || string.IsNullOrWhiteSpace(prompt.Title)
                || (prompt.RequiredCount is { } required && (required < 1 || required > playerCount)))
            {
                return false;
            }

            return prompt.Kind switch
            {
                PhaseSubmissionKind.Passcode => true,
                PhaseSubmissionKind.SecretText => true,
                PhaseSubmissionKind.SecretChoice => prompt.Options is { Count: > 0 } options
                    && options.All(option => !string.IsNullOrWhiteSpace(option))
                    && options.Distinct(StringComparer.Ordinal).Count() == options.Count,
                _ => false,
            };
        });
    }

    private static bool TryNormalizeValues(
        PhaseSubmissionPrompt prompt,
        IReadOnlyList<string> values,
        out IReadOnlyList<string> normalized)
    {
        normalized = [];
        switch (prompt.Kind)
        {
            case PhaseSubmissionKind.Passcode:
            case PhaseSubmissionKind.SecretText:
                if (values.Count != 1) return false;
                var text = values[0].Trim();
                var maxLength = prompt.Kind == PhaseSubmissionKind.Passcode ? 128 : 500;
                if (text.Length == 0 || text.Length > maxLength) return false;
                normalized = [text];
                return true;
            case PhaseSubmissionKind.SecretChoice:
                if ((!prompt.AllowMultiple && values.Count != 1)
                    || values.Distinct(StringComparer.Ordinal).Count() != values.Count
                    || values.Any(value => !prompt.Options!.Contains(value, StringComparer.Ordinal)))
                {
                    return false;
                }

                normalized = values.ToArray();
                return true;
            default:
                return false;
        }
    }

    private static bool HasAcceptedAnswers(PhaseSubmissionPrompt prompt) =>
        prompt.AcceptedAnswers?.Any(answer => NormalizePasscode(answer).Length > 0) == true;

    private static bool IsAcceptedPasscode(PhaseSubmissionPrompt prompt, string value)
    {
        var normalized = NormalizePasscode(value);
        return prompt.AcceptedAnswers?.Any(answer =>
            string.Equals(NormalizePasscode(answer), normalized, StringComparison.Ordinal)) == true;
    }

    private static string NormalizePasscode(string? value) =>
        string.Concat((value ?? string.Empty).Where(character => !char.IsWhiteSpace(character))).ToUpperInvariant();

    private PasscodeCheckResult CheckPasscode(string sessionId, string roleId, PhaseSubmissionPrompt prompt, string value)
    {
        var key = new PasscodeAttemptKey(sessionId, roleId, prompt.SubmissionId);
        var now = timeProvider.GetUtcNow();
        lock (_passcodeGate)
        {
            foreach (var stale in _passcodeAttempts
                .Where(pair => now - pair.Value.LastAttempt > TimeSpan.FromMinutes(5))
                .Select(pair => pair.Key)
                .ToArray())
            {
                _passcodeAttempts.Remove(stale);
            }

            if (_passcodeAttempts.TryGetValue(key, out var previous)
                && previous.CooldownUntil is { } cooldownUntil
                && now < cooldownUntil)
            {
                return PasscodeCheckResult.CoolingDown;
            }

            if (IsAcceptedPasscode(prompt, value))
            {
                _passcodeAttempts.Remove(key);
                return PasscodeCheckResult.Accepted;
            }

            var failures = previous?.CooldownUntil is not null
                ? 0
                : previous?.FailedAttempts ?? 0;
            failures++;
            if (failures >= PasscodeFailureLimit)
            {
                _passcodeAttempts[key] = new PasscodeAttemptState(0, now, now + PasscodeCooldown);
                return PasscodeCheckResult.CoolingDown;
            }

            _passcodeAttempts[key] = new PasscodeAttemptState(failures, now, null);
            return PasscodeCheckResult.Incorrect;
        }
    }

    private static TabletSubmissionHttpResult InvalidConfiguration() =>
        Failure(409, "INVALID_CONFIGURATION", "本环节的私密提交配置无效，请检查剧本包。");

    private static TabletSubmissionHttpResult Stale() =>
        Failure(409, "STALE_SESSION", "对局或角色已变化，请重新同步后再提交。");

    private static TabletSubmissionHttpResult Failure(int statusCode, string code, string message) =>
        new(statusCode, new TabletSubmissionsView(false, code, message));
}
