using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

public sealed record TabletSharedBoardReadResult(
    int HttpStatus,
    string Code,
    string Message,
    string SessionId,
    int Generation,
    string? RoleId,
    IReadOnlyList<SharedBoardEventRecord> Events,
    long LatestSeq,
    IReadOnlyList<SharedBoardPresenceEntry> Viewers)
{
    public bool Ok => HttpStatus is >= 200 and < 300;
}

public sealed record TabletSharedBoardWriteResult(
    int HttpStatus,
    string Code,
    string Message,
    SharedBoardEventRecord? Event,
    bool Deduplicated,
    long LatestSeq)
{
    public bool Ok => HttpStatus is >= 200 and < 300;
}

public sealed record TabletSharedBoardPresenceResult(
    int HttpStatus,
    string Code,
    string Message,
    IReadOnlyList<SharedBoardPresenceEntry> Viewers)
{
    public bool Ok => HttpStatus is >= 200 and < 300;
}

/// <summary>无持久化库时的内存回退存储（仅用于无 SessionStore 的测试/单测场景）。</summary>
public sealed class InMemorySharedBoardStore : ISharedBoardStore
{
    private readonly object _gate = new();
    private readonly Dictionary<(string SessionId, int Generation), List<SharedBoardEventRecord>> _events = new();
    private readonly Dictionary<string, int> _generations = new(StringComparer.Ordinal);

    public int LoadContentGeneration(string sessionId)
    {
        if (string.IsNullOrWhiteSpace(sessionId)) return 0;
        lock (_gate)
        {
            return _generations.GetValueOrDefault(sessionId, 0);
        }
    }

    public void SaveContentGeneration(string sessionId, int generation)
    {
        if (string.IsNullOrWhiteSpace(sessionId)) return;
        lock (_gate)
        {
            _generations[sessionId] = generation;
        }
    }

    public Task<IReadOnlyList<SharedBoardEventRecord>> ReadSharedBoardEventsAsync(
        string sessionId,
        int generation,
        long afterSeq,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return Task.FromResult<IReadOnlyList<SharedBoardEventRecord>>([]);
        }
        lock (_gate)
        {
            if (!_events.TryGetValue((sessionId, generation), out var list))
            {
                return Task.FromResult<IReadOnlyList<SharedBoardEventRecord>>([]);
            }
            var filtered = list.Where(e => e.Seq > afterSeq).ToArray();
            return Task.FromResult<IReadOnlyList<SharedBoardEventRecord>>(filtered);
        }
    }

    public Task<SharedBoardAppendResult> AppendSharedBoardEventAsync(
        SharedBoardEventWrite write,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(write);
        lock (_gate)
        {
            var key = (write.SessionId, write.Generation);
            if (!_events.TryGetValue(key, out var list))
            {
                list = [];
                _events[key] = list;
            }
            var existing = list.FirstOrDefault(e => string.Equals(e.ClientOpId, write.ClientOpId, StringComparison.Ordinal));
            if (existing is not null)
            {
                return Task.FromResult(new SharedBoardAppendResult(existing, Deduplicated: true));
            }
            var nextSeq = list.Count == 0 ? 1L : list[^1].Seq + 1L;
            var record = new SharedBoardEventRecord
            {
                Seq = nextSeq,
                SessionId = write.SessionId,
                Generation = write.Generation,
                EventId = write.EventId,
                ClientOpId = write.ClientOpId,
                Kind = write.Kind,
                AuthorRoleId = write.AuthorRoleId,
                PayloadJson = write.PayloadJson,
                CreatedAt = write.CreatedAt,
            };
            list.Add(record);
            return Task.FromResult(new SharedBoardAppendResult(record, Deduplicated: false));
        }
    }
}

/// <summary>
/// 共享黑板核心服务：
/// - 每次写入严格校验「发送设备当前占着该角色」（旧设备被 ReleaseRoleLocked 释放后一律拒写）
/// - 作者 = sessionId + generation + roleId（换设备认领同一角色仍认同一作者）
/// - 删除/恢复/清空只认作者，删贴图只带走作者自己的绑定笔画，绝不删别人笔画
/// - 广播增量事件与在线看黑板头像状态（绝不强推他人画面）
/// </summary>
public sealed class TabletSharedBoardService(
    TabletSpikeState state,
    ISharedBoardStore store,
    TabletEventStream events,
    TimeProvider? time = null)
{
    private static readonly TimeSpan PresenceTtl = TimeSpan.FromSeconds(45);
    private static readonly JsonSerializerOptions CompactJson = new(JsonSerializerDefaults.Web);

    private readonly TimeProvider _time = time ?? TimeProvider.System;
    private readonly ConcurrentDictionary<(string SessionId, int Generation), SemaphoreSlim> _scopeLocks = new();
    private readonly ConcurrentDictionary<(string SessionId, int Generation), BoardIndex> _indexCache = new();
    private readonly object _presenceGate = new();
    private readonly Dictionary<(string SessionId, int Generation), Dictionary<string, PresenceSlot>> _presence = new();

    private sealed record PresenceSlot(string RoleId, bool Writing, DateTimeOffset LastSeenUtc);

    private sealed class BoardIndex
    {
        public readonly Dictionary<string, StrokeMeta> Strokes = new(StringComparer.Ordinal);
        public readonly Dictionary<string, ElementMeta> Elements = new(StringComparer.Ordinal);
        public readonly Dictionary<string, SharedBoardEventRecord> ByClientOpId = new(StringComparer.Ordinal);
        public long LatestSeq;
    }

    private sealed class StrokeMeta
    {
        public required string Id { get; init; }
        public required string AuthorRoleId { get; init; }
        public string? BoundElementId { get; set; }
        public bool Deleted { get; set; }
    }

    private sealed class ElementMeta
    {
        public required string Id { get; init; }
        public required string AuthorRoleId { get; init; }
        public bool Deleted { get; set; }
    }

    public async Task<TabletSharedBoardReadResult> ReadEventsAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        long afterSeq,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(deviceKey))
        {
            return new TabletSharedBoardReadResult(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", string.Empty, 0, null, [], 0, []);
        }
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (string.IsNullOrEmpty(identity.RoleId) || !state.IsTaskIdentityCurrent(identity, deviceKey))
        {
            return new TabletSharedBoardReadResult(409, "STALE_SESSION", "对局或角色已变化，请重新同步。", identity.SessionId, identity.Generation, identity.RoleId, [], 0, []);
        }

        var list = await store.ReadSharedBoardEventsAsync(identity.SessionId, identity.Generation, Math.Max(0, afterSeq), cancellationToken);
        var latestSeq = list.Count > 0 ? list[^1].Seq : Math.Max(0, afterSeq);
        if (list.Count == 0 && afterSeq > 0)
        {
            // Keep caller's afterSeq as latest known if nothing newer exists.
            latestSeq = afterSeq;
        }
        var viewers = GetActiveViewers(identity.SessionId, identity.Generation);
        return new TabletSharedBoardReadResult(200, "OK", "已同步共享黑板", identity.SessionId, identity.Generation, identity.RoleId, list, latestSeq, viewers);
    }

    public async Task<TabletSharedBoardWriteResult> AppendEventAsync(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        string? clientOpId,
        string? kind,
        JsonElement payload,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(deviceKey))
        {
            return new TabletSharedBoardWriteResult(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", null, false, 0);
        }

        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (identity.RoleId is null || !state.Roles.Any(r => string.Equals(r.RoleId, identity.RoleId, StringComparison.Ordinal)))
        {
            return new TabletSharedBoardWriteResult(403, "NO_ROLE", "请先认领角色后再在共享黑板上操作。", null, false, 0);
        }
        if (!state.IsTaskIdentityCurrent(identity, deviceKey))
        {
            return new TabletSharedBoardWriteResult(409, "STALE_SESSION", "座位已被接管或对局已变化，请重新认领后再试。", null, false, 0);
        }

        var normalizedOpId = string.IsNullOrWhiteSpace(clientOpId) ? null : clientOpId.Trim();
        if (normalizedOpId is null || normalizedOpId.Length > 128)
        {
            return new TabletSharedBoardWriteResult(400, "INVALID_OP_ID", "缺少有效的操作编号。", null, false, 0);
        }

        var normalizedKind = string.IsNullOrWhiteSpace(kind) ? null : kind.Trim();
        if (normalizedKind is null || !IsSupportedKind(normalizedKind))
        {
            return new TabletSharedBoardWriteResult(400, "INVALID_EVENT_KIND", "不支持的黑板操作类型。", null, false, 0);
        }

        var scopeKey = (identity.SessionId, identity.Generation);
        var gate = _scopeLocks.GetOrAdd(scopeKey, static _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            // Re-verify seat occupancy inside the scope lock right before validating & persisting.
            if (!state.IsTaskIdentityCurrent(identity, deviceKey))
            {
                return new TabletSharedBoardWriteResult(409, "STALE_SESSION", "座位已被接管或对局已变化，请重新认领后再试。", null, false, 0);
            }

            var index = await GetOrUpdateIndexAsync(scopeKey, cancellationToken).ConfigureAwait(false);

            // Idempotent replay: return previously committed event immediately.
            if (index.ByClientOpId.TryGetValue(normalizedOpId, out var existingOp))
            {
                return new TabletSharedBoardWriteResult(200, "OK", "操作已同步", existingOp, Deduplicated: true, index.LatestSeq);
            }

            var validation = ValidateAndNormalizePayload(normalizedKind, payload, identity.RoleId, deviceKey, index);
            if (!validation.Ok)
            {
                return new TabletSharedBoardWriteResult(validation.HttpStatus, validation.Code, validation.Message, null, false, index.LatestSeq);
            }

            // Re-verify seat occupancy one last time before committing to SQLite.
            if (!state.IsTaskIdentityCurrent(identity, deviceKey))
            {
                return new TabletSharedBoardWriteResult(409, "STALE_SESSION", "座位已被接管或对局已变化，请重新认领后再试。", null, false, index.LatestSeq);
            }

            var write = new SharedBoardEventWrite
            {
                SessionId = identity.SessionId,
                Generation = identity.Generation,
                EventId = $"sbe-{Guid.NewGuid():N}",
                ClientOpId = normalizedOpId,
                Kind = normalizedKind,
                AuthorRoleId = identity.RoleId,
                PayloadJson = validation.NormalizedPayloadJson!,
                CreatedAt = _time.GetUtcNow(),
            };

            var appendResult = await store.AppendSharedBoardEventAsync(write, cancellationToken);
            ApplyEvent(index, appendResult.Event);
            if (!appendResult.Deduplicated)
            {
                events.PublishSharedBoardEvent(appendResult.Event);
            }
            var latestSeq = Math.Max(index.LatestSeq, appendResult.Event.Seq);
            return new TabletSharedBoardWriteResult(200, "OK", "已写入共享黑板", appendResult.Event, appendResult.Deduplicated, latestSeq);
        }
        finally
        {
            gate.Release();
        }
    }

    public TabletSharedBoardPresenceResult UpdatePresence(
        string? deviceKey,
        TabletTaskIdentity? capturedIdentity,
        bool active,
        bool writing)
    {
        if (string.IsNullOrEmpty(deviceKey))
        {
            return new TabletSharedBoardPresenceResult(401, "NO_SESSION_KEY", "请先从电脑上的二维码或网址重新打开本页。", []);
        }
        var identity = capturedIdentity ?? state.CaptureCurrentTaskIdentity(deviceKey);
        if (!state.IsTaskIdentityCurrent(identity, deviceKey))
        {
            return new TabletSharedBoardPresenceResult(409, "STALE_SESSION", "对局或角色已变化，请重新同步。", []);
        }
        if (identity.RoleId is null)
        {
            return new TabletSharedBoardPresenceResult(200, "OK", "已更新在场状态", GetActiveViewers(identity.SessionId, identity.Generation));
        }

        IReadOnlyList<SharedBoardPresenceEntry> viewers;
        var scopeKey = (identity.SessionId, identity.Generation);
        lock (_presenceGate)
        {
            if (!_presence.TryGetValue(scopeKey, out var map))
            {
                map = new Dictionary<string, PresenceSlot>(StringComparer.Ordinal);
                _presence[scopeKey] = map;
            }
            if (active)
            {
                map[deviceKey] = new PresenceSlot(identity.RoleId, writing, _time.GetUtcNow());
            }
            else
            {
                map.Remove(deviceKey);
            }
            viewers = CollectActiveViewersLocked(map);
        }

        events.PublishSharedBoardPresence(identity.SessionId, identity.Generation, viewers);
        return new TabletSharedBoardPresenceResult(200, "OK", "已更新在场状态", viewers);
    }

    public IReadOnlyList<SharedBoardPresenceEntry> GetActiveViewers(string sessionId, int generation)
    {
        if (string.IsNullOrWhiteSpace(sessionId)) return [];
        lock (_presenceGate)
        {
            if (!_presence.TryGetValue((sessionId, generation), out var map))
            {
                return [];
            }
            return CollectActiveViewersLocked(map);
        }
    }

    private IReadOnlyList<SharedBoardPresenceEntry> CollectActiveViewersLocked(Dictionary<string, PresenceSlot> map)
    {
        var now = _time.GetUtcNow();
        List<string>? staleKeys = null;
        foreach (var (devKey, slot) in map)
        {
            if (now - slot.LastSeenUtc > PresenceTtl || !string.Equals(state.RoleIdForSession(devKey), slot.RoleId, StringComparison.Ordinal))
            {
                staleKeys ??= [];
                staleKeys.Add(devKey);
            }
        }
        if (staleKeys is not null)
        {
            foreach (var k in staleKeys) map.Remove(k);
        }

        // Deduplicate by roleId (if a role has writing=true on active device, preserve writing=true).
        var byRole = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var slot in map.Values)
        {
            if (byRole.TryGetValue(slot.RoleId, out var prevWriting))
            {
                byRole[slot.RoleId] = prevWriting || slot.Writing;
            }
            else
            {
                byRole[slot.RoleId] = slot.Writing;
            }
        }
        return byRole
            .OrderBy(kv => kv.Key, StringComparer.Ordinal)
            .Select(kv => new SharedBoardPresenceEntry(kv.Key, kv.Value))
            .ToArray();
    }

    private static bool IsSupportedKind(string kind) => kind is
        SharedBoardEventKinds.AddStroke or
        SharedBoardEventKinds.DeleteStroke or
        SharedBoardEventKinds.RestoreStroke or
        SharedBoardEventKinds.AddElement or
        SharedBoardEventKinds.MoveElement or
        SharedBoardEventKinds.UpdateElement or
        SharedBoardEventKinds.DeleteElement or
        SharedBoardEventKinds.RestoreElement or
        SharedBoardEventKinds.TransformStrokes or
        SharedBoardEventKinds.ClearMine or
        SharedBoardEventKinds.RestoreMine;

    private sealed record PayloadValidation(bool Ok, int HttpStatus, string Code, string Message, string? NormalizedPayloadJson = null);

    private PayloadValidation ValidateAndNormalizePayload(
        string kind,
        JsonElement rawPayload,
        string authorRoleId,
        string deviceKey,
        BoardIndex index)
    {
        if (rawPayload.ValueKind != JsonValueKind.Object)
        {
            return new PayloadValidation(false, 400, "INVALID_PAYLOAD", "事件内容格式无效。");
        }

        var node = JsonNode.Parse(rawPayload.GetRawText()) as JsonObject;
        if (node is null)
        {
            return new PayloadValidation(false, 400, "INVALID_PAYLOAD", "事件内容格式无效。");
        }

        switch (kind)
        {
            case SharedBoardEventKinds.AddStroke:
            {
                if (node["stroke"] is not JsonObject strokeObj)
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE", "缺少笔画数据。");
                }
                if (!TryReadTrimmedString(strokeObj["id"], out var strokeId))
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE", "笔画缺少有效编号。");
                }
                if (index.Strokes.ContainsKey(strokeId))
                {
                    return new PayloadValidation(false, 409, "STROKE_ALREADY_EXISTS", "笔画编号已存在，不能覆盖已有笔迹。");
                }
                if (strokeObj["points"] is not JsonArray pts || pts.Count == 0)
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE", "笔画点阵不能为空。");
                }
                strokeObj["id"] = strokeId;
                // Stamp authoritative authorRoleId on stroke.
                strokeObj["authorRoleId"] = authorRoleId;
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.DeleteStroke:
            case SharedBoardEventKinds.RestoreStroke:
            {
                if (!TryReadStringList(node, "strokeIds", "strokeId", out var ids) || ids.Count == 0)
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE_IDS", "缺少有效的笔画编号。");
                }
                foreach (var sid in ids)
                {
                    if (!index.Strokes.TryGetValue(sid, out var meta))
                    {
                        return new PayloadValidation(false, 404, "STROKE_NOT_FOUND", "找不到要操作的笔画。");
                    }
                    if (!string.Equals(meta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    {
                        return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能删除或恢复自己画的笔迹。");
                    }
                }
                var arr = new JsonArray(ids.Select(id => JsonValue.Create(id)).ToArray());
                node["strokeIds"] = arr;
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.AddElement:
            {
                if (node["element"] is not JsonObject elObj)
                {
                    return new PayloadValidation(false, 400, "INVALID_ELEMENT", "缺少元素数据。");
                }
                if (!TryReadTrimmedString(elObj["id"], out var elId))
                {
                    return new PayloadValidation(false, 400, "INVALID_ELEMENT", "元素缺少有效编号。");
                }
                if (index.Elements.ContainsKey(elId))
                {
                    return new PayloadValidation(false, 409, "ELEMENT_ALREADY_EXISTS", "元素编号已存在，不能覆盖已有内容。");
                }
                string? elKind = null;
                if (elObj["kind"] is not null)
                {
                    if (!TryReadTrimmedString(elObj["kind"], out var parsedKind))
                    {
                        return new PayloadValidation(false, 400, "INVALID_ELEMENT", "元素类型格式无效。");
                    }
                    elKind = parsedKind;
                }
                if (string.Equals(elKind, "card", StringComparison.OrdinalIgnoreCase))
                {
                    if (!TryReadTrimmedString(elObj["cardId"], out var cardId))
                    {
                        return new PayloadValidation(false, 400, "INVALID_CARD_ID", "线索卡缺少有效编号。");
                    }
                    if (!state.CanReadCard(deviceKey, cardId))
                    {
                        return new PayloadValidation(false, 403, "FORBIDDEN_CARD", "当前角色无权查看或粘贴该线索卡。");
                    }
                    elObj["cardId"] = cardId;
                }
                elObj["id"] = elId;
                elObj["authorRoleId"] = authorRoleId;
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.MoveElement:
            {
                if (node["elementId"] is not null && !IsStringJsonNode(node["elementId"]))
                {
                    return new PayloadValidation(false, 400, "INVALID_ELEMENT", "元素编号格式无效。");
                }
                if (!TryReadTrimmedString(node["elementId"], out var elId)
                    || !index.Elements.TryGetValue(elId, out var meta)
                    || meta.Deleted)
                {
                    return new PayloadValidation(false, 404, "ELEMENT_NOT_FOUND", "找不到要移动的元素。");
                }
                node["elementId"] = elId;
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.UpdateElement:
            {
                if (node["elementId"] is not null && !IsStringJsonNode(node["elementId"]))
                {
                    return new PayloadValidation(false, 400, "INVALID_ELEMENT", "元素编号格式无效。");
                }
                if (!TryReadTrimmedString(node["elementId"], out var elId)
                    || !index.Elements.TryGetValue(elId, out var meta)
                    || meta.Deleted)
                {
                    return new PayloadValidation(false, 404, "ELEMENT_NOT_FOUND", "找不到要修改的元素。");
                }
                if (!string.Equals(meta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                {
                    return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能修改自己创建的内容。");
                }
                node["elementId"] = elId;
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.DeleteElement:
            {
                if (node["elementId"] is not null && !IsStringJsonNode(node["elementId"]))
                {
                    return new PayloadValidation(false, 400, "INVALID_ELEMENT", "元素编号格式无效。");
                }
                if (!TryReadTrimmedString(node["elementId"], out var elId)
                    || !index.Elements.TryGetValue(elId, out var meta))
                {
                    return new PayloadValidation(false, 404, "ELEMENT_NOT_FOUND", "找不到要删除的元素。");
                }
                if (!string.Equals(meta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                {
                    return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能删除自己贴上去的内容。");
                }

                // If client explicitly listed boundStrokeIds, reject any malformed or foreign stroke attempt.
                if (!TryReadStringList(node, "deletedStrokeIds", null, out var requestedStrokeIds))
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE_IDS", "关联笔画编号格式无效。");
                }
                foreach (var sid in requestedStrokeIds)
                {
                    if (index.Strokes.TryGetValue(sid, out var sMeta)
                        && !string.Equals(sMeta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    {
                        return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "删图时不能删除别人画在图上的笔迹。");
                    }
                }

                // Authoritatively compute ONLY the current author's active strokes bound to this element.
                var ownBoundStrokeIds = index.Strokes.Values
                    .Where(s => !s.Deleted
                        && string.Equals(s.BoundElementId, elId, StringComparison.Ordinal)
                        && string.Equals(s.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    .Select(s => s.Id)
                    .OrderBy(id => id, StringComparer.Ordinal)
                    .ToArray();
                node["elementId"] = elId;
                node["deletedStrokeIds"] = new JsonArray(ownBoundStrokeIds.Select(id => JsonValue.Create(id)).ToArray());
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.RestoreElement:
            {
                if (node["elementId"] is not null && !IsStringJsonNode(node["elementId"]))
                {
                    return new PayloadValidation(false, 400, "INVALID_ELEMENT", "元素编号格式无效。");
                }
                if (!TryReadTrimmedString(node["elementId"], out var elId)
                    || !index.Elements.TryGetValue(elId, out var meta))
                {
                    return new PayloadValidation(false, 404, "ELEMENT_NOT_FOUND", "找不到要恢复的元素。");
                }
                if (!string.Equals(meta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                {
                    return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能恢复自己删除的内容。");
                }
                if (!TryReadStringList(node, "restoredStrokeIds", null, out var restoreStrokeIds))
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE_IDS", "恢复笔画编号格式无效。");
                }
                foreach (var sid in restoreStrokeIds)
                {
                    if (!index.Strokes.TryGetValue(sid, out var sMeta)
                        || !string.Equals(sMeta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    {
                        return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能恢复自己的笔迹。");
                    }
                }
                node["elementId"] = elId;
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.TransformStrokes:
            {
                if (!TryReadStringList(node, "strokeIds", null, out var ids) || ids.Count == 0)
                {
                    return new PayloadValidation(false, 400, "INVALID_STROKE_IDS", "缺少有效的笔画编号。");
                }
                foreach (var sid in ids)
                {
                    if (!index.Strokes.TryGetValue(sid, out var sMeta) || sMeta.Deleted)
                    {
                        return new PayloadValidation(false, 404, "STROKE_NOT_FOUND", "找不到要整理的笔画。");
                    }
                }
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.ClearMine:
            {
                var ownElementIds = index.Elements.Values
                    .Where(e => !e.Deleted && string.Equals(e.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    .Select(e => e.Id)
                    .OrderBy(id => id, StringComparer.Ordinal)
                    .ToArray();
                var ownStrokeIds = index.Strokes.Values
                    .Where(s => !s.Deleted && string.Equals(s.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    .Select(s => s.Id)
                    .OrderBy(id => id, StringComparer.Ordinal)
                    .ToArray();
                node["removedElementIds"] = new JsonArray(ownElementIds.Select(id => JsonValue.Create(id)).ToArray());
                node["removedStrokeIds"] = new JsonArray(ownStrokeIds.Select(id => JsonValue.Create(id)).ToArray());
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            case SharedBoardEventKinds.RestoreMine:
            {
                if (!TryReadStringList(node, "restoredElementIds", null, out var elementIds)
                    || !TryReadStringList(node, "restoredStrokeIds", null, out var strokeIds))
                {
                    return new PayloadValidation(false, 400, "INVALID_PAYLOAD", "恢复编号列表格式无效。");
                }
                foreach (var elId in elementIds)
                {
                    if (!index.Elements.TryGetValue(elId, out var eMeta)
                        || !string.Equals(eMeta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    {
                        return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能恢复自己的元素。");
                    }
                }
                foreach (var sid in strokeIds)
                {
                    if (!index.Strokes.TryGetValue(sid, out var sMeta)
                        || !string.Equals(sMeta.AuthorRoleId, authorRoleId, StringComparison.Ordinal))
                    {
                        return new PayloadValidation(false, 403, "FORBIDDEN_NOT_AUTHOR", "只能恢复自己的笔迹。");
                    }
                }
                return new PayloadValidation(true, 200, "OK", "OK", node.ToJsonString(CompactJson));
            }

            default:
                return new PayloadValidation(false, 400, "INVALID_EVENT_KIND", "不支持的黑板操作类型。");
        }
    }

    private static bool IsStringJsonNode(JsonNode? node)
        => node is JsonValue v && v.TryGetValue<string>(out _);

    private static bool TryReadTrimmedString(JsonNode? node, out string value)
    {
        if (node is JsonValue v && v.TryGetValue<string>(out var s))
        {
            var trimmed = s.Trim();
            if (trimmed.Length > 0)
            {
                value = trimmed;
                return true;
            }
        }
        value = string.Empty;
        return false;
    }

    private static string? ReadOptionalTrimmedString(JsonNode? node)
        => TryReadTrimmedString(node, out var value) ? value : null;

    private static bool TryReadStringList(JsonObject obj, string arrayKey, string? singleKey, out List<string> result)
    {
        result = new List<string>();
        var arrayNode = obj[arrayKey];
        if (arrayNode is not null)
        {
            if (arrayNode is not JsonArray arr)
            {
                return false;
            }
            foreach (var item in arr)
            {
                if (!IsStringJsonNode(item))
                {
                    return false;
                }
                if (TryReadTrimmedString(item, out var v))
                {
                    result.Add(v);
                }
            }
        }
        if (result.Count == 0 && singleKey is not null)
        {
            var singleNode = obj[singleKey];
            if (singleNode is not null)
            {
                if (!IsStringJsonNode(singleNode))
                {
                    return false;
                }
                if (TryReadTrimmedString(singleNode, out var single))
                {
                    result.Add(single);
                }
            }
        }
        return true;
    }

    private static List<string> ReadStringListSafe(JsonObject obj, string arrayKey, string? singleKey)
    {
        var result = new List<string>();
        if (obj[arrayKey] is JsonArray arr)
        {
            foreach (var item in arr)
            {
                if (TryReadTrimmedString(item, out var v)) result.Add(v);
            }
        }
        if (result.Count == 0 && singleKey is not null)
        {
            if (TryReadTrimmedString(obj[singleKey], out var single)) result.Add(single);
        }
        return result;
    }

    private async Task<BoardIndex> GetOrUpdateIndexAsync(
        (string SessionId, int Generation) scopeKey,
        CancellationToken cancellationToken)
    {
        if (!_indexCache.TryGetValue(scopeKey, out var index))
        {
            var initialEvents = await store.ReadSharedBoardEventsAsync(scopeKey.SessionId, scopeKey.Generation, 0, cancellationToken).ConfigureAwait(false);
            index = new BoardIndex();
            ApplyEvents(index, initialEvents);
            _indexCache[scopeKey] = index;
            foreach (var key in _indexCache.Keys)
            {
                if (string.Equals(key.SessionId, scopeKey.SessionId, StringComparison.Ordinal) && key.Generation < scopeKey.Generation)
                {
                    _indexCache.TryRemove(key, out _);
                }
            }
            return index;
        }

        if (index.LatestSeq > 0)
        {
            var deltaEvents = await store.ReadSharedBoardEventsAsync(scopeKey.SessionId, scopeKey.Generation, index.LatestSeq, cancellationToken).ConfigureAwait(false);
            ApplyEvents(index, deltaEvents);
        }

        return index;
    }

    private static void ApplyEvents(BoardIndex index, IReadOnlyList<SharedBoardEventRecord> history)
    {
        foreach (var evt in history)
        {
            ApplyEvent(index, evt);
        }
    }

    private static void ApplyEvent(BoardIndex index, SharedBoardEventRecord evt)
    {
        index.LatestSeq = Math.Max(index.LatestSeq, evt.Seq);
        if (!index.ByClientOpId.TryAdd(evt.ClientOpId, evt))
        {
            return;
        }

        JsonObject? payload;
        try
        {
            payload = JsonNode.Parse(evt.PayloadJson) as JsonObject;
        }
        catch
        {
            return;
        }
        if (payload is null) return;

        switch (evt.Kind)
        {
            case SharedBoardEventKinds.AddStroke:
                if (payload["stroke"] is JsonObject sObj)
                {
                    var id = ReadOptionalTrimmedString(sObj["id"]);
                    if (!string.IsNullOrEmpty(id) && !index.Strokes.ContainsKey(id))
                    {
                        index.Strokes[id] = new StrokeMeta
                        {
                            Id = id,
                            AuthorRoleId = evt.AuthorRoleId,
                            BoundElementId = ReadOptionalTrimmedString(sObj["boundElementId"]),
                            Deleted = false,
                        };
                    }
                }
                break;

            case SharedBoardEventKinds.DeleteStroke:
                foreach (var sid in ReadStringListSafe(payload, "strokeIds", "strokeId"))
                {
                    if (index.Strokes.TryGetValue(sid, out var s)) s.Deleted = true;
                }
                break;

            case SharedBoardEventKinds.RestoreStroke:
                foreach (var sid in ReadStringListSafe(payload, "strokeIds", "strokeId"))
                {
                    if (index.Strokes.TryGetValue(sid, out var s)) s.Deleted = false;
                }
                break;

            case SharedBoardEventKinds.AddElement:
                if (payload["element"] is JsonObject eObj)
                {
                    var id = ReadOptionalTrimmedString(eObj["id"]);
                    if (!string.IsNullOrEmpty(id) && !index.Elements.ContainsKey(id))
                    {
                        index.Elements[id] = new ElementMeta
                        {
                            Id = id,
                            AuthorRoleId = evt.AuthorRoleId,
                            Deleted = false,
                        };
                    }
                }
                break;

            case SharedBoardEventKinds.DeleteElement:
            {
                var elId = ReadOptionalTrimmedString(payload["elementId"]);
                if (!string.IsNullOrEmpty(elId) && index.Elements.TryGetValue(elId, out var e))
                {
                    e.Deleted = true;
                }
                foreach (var sid in ReadStringListSafe(payload, "deletedStrokeIds", null))
                {
                    if (index.Strokes.TryGetValue(sid, out var s)) s.Deleted = true;
                }
                // Foreign strokes bound to this element stay alive and become unbound.
                if (!string.IsNullOrEmpty(elId))
                {
                    foreach (var s in index.Strokes.Values)
                    {
                        if (!s.Deleted && string.Equals(s.BoundElementId, elId, StringComparison.Ordinal))
                        {
                            s.BoundElementId = null;
                        }
                    }
                }
                break;
            }

            case SharedBoardEventKinds.RestoreElement:
            {
                var elId = ReadOptionalTrimmedString(payload["elementId"]);
                if (!string.IsNullOrEmpty(elId) && index.Elements.TryGetValue(elId, out var e))
                {
                    e.Deleted = false;
                }
                foreach (var sid in ReadStringListSafe(payload, "restoredStrokeIds", null))
                {
                    if (index.Strokes.TryGetValue(sid, out var s))
                    {
                        s.Deleted = false;
                        if (!string.IsNullOrEmpty(elId)) s.BoundElementId = elId;
                    }
                }
                break;
            }

            case SharedBoardEventKinds.ClearMine:
            {
                var removedElIds = ReadStringListSafe(payload, "removedElementIds", null);
                var removedElSet = new HashSet<string>(removedElIds, StringComparer.Ordinal);
                foreach (var elId in removedElIds)
                {
                    if (index.Elements.TryGetValue(elId, out var e)) e.Deleted = true;
                }
                foreach (var sid in ReadStringListSafe(payload, "removedStrokeIds", null))
                {
                    if (index.Strokes.TryGetValue(sid, out var s)) s.Deleted = true;
                }
                if (removedElSet.Count > 0)
                {
                    foreach (var s in index.Strokes.Values)
                    {
                        if (!s.Deleted && s.BoundElementId is not null && removedElSet.Contains(s.BoundElementId))
                        {
                            s.BoundElementId = null;
                        }
                    }
                }
                break;
            }

            case SharedBoardEventKinds.RestoreMine:
                foreach (var elId in ReadStringListSafe(payload, "restoredElementIds", null))
                {
                    if (index.Elements.TryGetValue(elId, out var e)) e.Deleted = false;
                }
                foreach (var sid in ReadStringListSafe(payload, "restoredStrokeIds", null))
                {
                    if (index.Strokes.TryGetValue(sid, out var s)) s.Deleted = false;
                }
                break;
        }
    }
}
