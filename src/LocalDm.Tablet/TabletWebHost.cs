using System.IO;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Net.Http.Headers;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.FileProviders;

namespace LocalDm.Tablet;

public static partial class TabletWebHost
{
    private static readonly JsonSerializerOptions UiJson = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        AllowOutOfOrderMetadataProperties = true,
        Converters = { new JsonStringEnumConverter() },
    };

    public static WebApplication Create(
        ITabletContent content,
        IPublicFeedSource source,
        string[] args,
        string contentRoot,
        ITabletSpeech? speech = null,
        TimeProvider? time = null,
        ITabletUiSource? ui = null,
        ITabletFlow? flow = null,
        string? grantStorePath = null,
        Func<float[], string>? transcribe = null,
        ITabletAdministration? administration = null,
        ITabletImageScaler? imageScaler = null,
        ITabletWhisper? whisper = null,
        ITabletAudioLibrary? audioLibrary = null,
        TabletRecordingCache? recordingCache = null,
        string? hostId = null,
        IReadingProgressStore? readingProgressStore = null,
        Func<string, string, string, string, CancellationToken, Task>? persistPrivateAudioPlayed = null,
        Action<string, string>? logWriter = null,
        ISharedBoardStore? sharedBoardStore = null)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = args,
            ApplicationName = typeof(TabletWebHost).Assembly.GetName().Name,
            ContentRootPath = contentRoot,
            WebRootPath = Path.Combine(contentRoot, "wwwroot"),
        });
        if (args.Contains("--urls") is false && builder.Configuration["urls"] is not { Length: > 0 })
        {
            builder.WebHost.UseUrls("http://127.0.0.1:5099");
        }

        var resolvedReadingProgressStore = readingProgressStore ?? source as IReadingProgressStore;
        var resolvedSharedBoardStore = sharedBoardStore ?? source as ISharedBoardStore ?? readingProgressStore as ISharedBoardStore ?? new InMemorySharedBoardStore();
        builder.Services.AddSingleton(content);
        builder.Services.AddSingleton(resolvedSharedBoardStore);
        builder.Services.AddSingleton(_ => new TabletSpikeState(content, grantStorePath, File.WriteAllText, time, resolvedReadingProgressStore, logWriter, resolvedSharedBoardStore));
        if (resolvedReadingProgressStore is not null) builder.Services.AddSingleton(resolvedReadingProgressStore);
        if (persistPrivateAudioPlayed is not null)
        {
            builder.Services.AddSingleton<IPrivateAudioReceiptPersistence>(
                new DelegatePrivateAudioReceiptPersistence(persistPrivateAudioPlayed));
        }
        builder.Services.AddHttpContextAccessor();
        builder.Services.AddSingleton(source);
        builder.Services.AddSingleton<ISecretSubmissionStore>(source is ISecretSubmissionStore submissionStore
            ? submissionStore
            : new EmptySecretSubmissionStore());
        builder.Services.AddSingleton(speech ?? new NoTabletSpeech());
        builder.Services.AddSingleton(whisper ?? new NoTabletWhisper());
        builder.Services.AddSingleton(audioLibrary ?? new NoTabletAudioLibrary());
        builder.Services.AddSingleton(recordingCache ?? new TabletRecordingCache());
        builder.Services.AddSingleton<TabletAudioReceipts>();
        builder.Services.AddSingleton(time ?? TimeProvider.System);
        builder.Services.AddSingleton<ITabletUiSource>(ui ?? new EmptyTabletUiSource());
        builder.Services.AddSingleton<ITabletFlow>(flow ?? new NoTabletFlow());
        if (administration is not null) builder.Services.AddSingleton(administration);
        if (imageScaler is not null) builder.Services.AddSingleton(imageScaler);
        builder.Services.AddSingleton<TabletSpeechService>();
        builder.Services.AddSingleton<TabletWhisperService>();
        builder.Services.AddSingleton<TabletSharedBoardService>();
        builder.Services.AddSingleton<TabletSubmissionService>();
        builder.Services.AddSingleton<TabletRecordingGate>();
        builder.Services.AddSingleton<TabletEventStream>();
        builder.Services.AddSingleton(_ => new TabletImagePipeline(imageScaler));
        builder.Services.AddHostedService(sp => sp.GetRequiredService<TabletEventStream>());
        var app = builder.Build();
        var imagePipeline = app.Services.GetRequiredService<TabletImagePipeline>();
        var spikeState = app.Services.GetRequiredService<TabletSpikeState>();
        spikeState.CardsPrewarmRequested += (targetContent, generation, cardIds) =>
            imagePipeline.EnqueuePrewarm(targetContent, generation, cardIds, includeAllAvailableWhenFilterEmpty: cardIds is null);
        var clock = time ?? TimeProvider.System;
        var allowDevLoopbackCors = app.Environment.IsDevelopment()
            || string.Equals(Environment.GetEnvironmentVariable("LOCALDM_DEV_CORS"), "1", StringComparison.Ordinal);
        if (allowDevLoopbackCors)
        {
            app.Use(async (context, next) =>
            {
                if (TryGetLoopbackOrigin(context.Request.Headers.Origin.ToString(), out var allowedOrigin))
                {
                    context.Response.Headers["Access-Control-Allow-Origin"] = allowedOrigin;
                    context.Response.Headers["Vary"] = "Origin";
                    context.Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, HEAD, OPTIONS";
                    context.Response.Headers["Access-Control-Allow-Headers"] =
                        "Content-Type, X-LocalDm-Device, X-LocalDm-Secret, Last-Event-ID, Range, If-None-Match";
                    context.Response.Headers["Access-Control-Expose-Headers"] =
                        "Content-Range, Accept-Ranges, Content-Length, ETag";
                    context.Response.Headers["Access-Control-Max-Age"] = "3600";
                    if (HttpMethods.IsOptions(context.Request.Method))
                    {
                        context.Response.StatusCode = StatusCodes.Status204NoContent;
                        return;
                    }
                }
                await next(context);
            });
        }
        // 当数据源未实现 IAuthoritativeSessionSource（仅测试替身/静态源）时串行化回退读取与会话状态更新；
        // 真实桌面会话通过 IAuthoritativeSessionSource 直接在 WPF Dispatcher 串行边界内完成实时校验与写入。
        var sessionSyncGate = new SemaphoreSlim(1, 1);

        static bool IsTruthUnlocked(IPublicFeedSource feedSource, string liveId, bool liveFlag = false)
        {
            if (liveFlag) return true;
            if (feedSource is ISessionSnapshotReader reader
                && reader.ReadCurrentSessionSnapshot().Session is { } session
                && session.SessionId == liveId)
            {
                return LocalDm.Core.Domain.TruthAccess.IsUnlocked(session);
            }
            return false;
        }

        async Task<T> InvokeWithLiveSessionAsync<T>(
            IPublicFeedSource feedSource,
            Func<string, bool, T> action,
            CancellationToken ct)
        {
            if (feedSource is IAuthoritativeSessionSource authoritative)
            {
                return await authoritative.InvokeWithLiveSessionAsync(
                    (liveId, liveUnlocked) => action(liveId, IsTruthUnlocked(feedSource, liveId, liveUnlocked)),
                    ct);
            }

            await sessionSyncGate.WaitAsync(ct);
            try
            {
                var snap = await feedSource.ReadAsync(long.MaxValue, ct);
                return action(snap.SessionId, IsTruthUnlocked(feedSource, snap.SessionId));
            }
            finally
            {
                sessionSyncGate.Release();
            }
        }

        async Task<T> InvokeWithAuthoritativeSessionAsync<T>(
            IPublicFeedSource feedSource,
            Func<string, T> action,
            CancellationToken ct)
        {
            if (feedSource is IAuthoritativeSessionSource authoritative)
            {
                return await authoritative.InvokeWithCurrentSessionAsync(action, ct);
            }

            await sessionSyncGate.WaitAsync(ct);
            try
            {
                var snap = await feedSource.ReadAsync(long.MaxValue, ct);
                return action(snap.SessionId);
            }
            finally
            {
                sessionSyncGate.Release();
            }
        }
        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/tablet")
                && context.Request.Path != "/tablet/identify"
                && context.Request.Path != "/tablet/ping")
            {
                var deviceKey = TabletSessions.KeyFor(context);
                if (deviceKey is not null && !context.RequestServices.GetRequiredService<TabletSpikeState>()
                    .AuthenticateDevice(deviceKey, context.Request.Headers[TabletSessions.SecretHeader].ToString()))
                {
                    if (context.Request.Path == "/tablet/catalog")
                        context.RequestServices.GetRequiredService<TabletSpikeState>().RecordCatalogFailure(deviceKey, "403");
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    await context.Response.WriteAsJsonAsync(new { ok = false, code = "INVALID_DEVICE", message = "设备凭据不匹配。" });
                    return;
                }
                context.Response.Headers.CacheControl = "no-store";
                // 图片鉴权由端点完成后才允许私有缓存，动态接口始终 no-store。
                context.Response.OnStarting(() =>
                {
                    if ((context.Request.Method == "GET" || context.Request.Method == "HEAD")
                        && context.Response.StatusCode == StatusCodes.Status200OK
                        && string.Equals(context.Response.Headers.CacheControl, "no-store", StringComparison.OrdinalIgnoreCase)
                        && !context.Request.Query.ContainsKey("expectedHash")
                        && !context.Request.Path.StartsWithSegments("/tablet/public-cover")
                        && !context.Request.Path.StartsWithSegments("/tablet/role/export")
                        && !context.Request.Path.StartsWithSegments("/tablet/handbook")
                        && !context.Request.Path.StartsWithSegments("/tablet/truth")
                        && context.Response.ContentType?.StartsWith("image/", StringComparison.OrdinalIgnoreCase) == true)
                    {
                        context.Response.Headers.CacheControl = "private, max-age=3600";
                    }
                    return Task.CompletedTask;
                });
            }
            if ((context.Request.Path == "/" || context.Request.Path.StartsWithSegments("/app"))
                && TabletSessions.KeyFor(context) is null)
            {
                TabletSessions.Issue(context);
            }
            if (context.Request.Path.Equals("/app", StringComparison.OrdinalIgnoreCase))
            {
                context.Response.Redirect("/app/" + context.Request.QueryString);
                return;
            }
            // 平板二维码指向 "/"：这里直接带上刚发好的会话 Cookie 跳到 App 页面，
            // 不再经旧网页外壳的脚本跳转。
            if (context.Request.Path.Equals("/", StringComparison.Ordinal))
            {
                context.Response.Redirect("/app/" + context.Request.QueryString);
                return;
            }
            await next(context);
        });
        var resolvedHostId = string.IsNullOrWhiteSpace(hostId)
            ? TabletHostIdentity.LoadOrCreate(string.IsNullOrEmpty(grantStorePath) ? null : Path.GetDirectoryName(grantStorePath))
            : hostId.Trim();
        // Public discovery marker only; it does not authenticate the computer identity.
        // hostId is a non-secret random identifier used only to distinguish host computers.
        app.MapGet("/tablet/identify", () => Results.Json(new
        {
            app = "localdm",
            version = typeof(TabletWebHost).Assembly.GetName().Version?.ToString() ?? "unknown",
            hostId = resolvedHostId,
        }));

        // 零锁、零磁盘 I/O 的控制面健康探针：供平板 Failure Detector 在波动时秒级核验主机存活。
        app.MapGet("/tablet/ping", (HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            return Results.Json(new
            {
                ok = true,
                serverUtcMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            }, UiJson);
        });

        // Debug 下 wwwroot 留在源目录；内容根指到输出目录时把它作为静态文件源。
        var sharedFrameworkRoot = Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory, "..", "..", "..", "..", "src", "LocalDm.Tablet", "wwwroot"));
        var staticFileOptions = new StaticFileOptions
        {
            OnPrepareResponse = context =>
            {
                var extension = Path.GetExtension(context.File.Name);
                if (extension.Equals(".css", StringComparison.OrdinalIgnoreCase)
                    || extension.Equals(".js", StringComparison.OrdinalIgnoreCase))
                {
                    context.Context.Response.Headers.CacheControl = "no-cache";
                }
            },
        };
        if (Directory.Exists(Path.Combine(builder.Environment.ContentRootPath, "wwwroot")))
        {
            app.UseStaticFiles(staticFileOptions);
        }
        else if (Directory.Exists(sharedFrameworkRoot))
        {
            staticFileOptions.FileProvider = new PhysicalFileProvider(sharedFrameworkRoot);
            app.UseStaticFiles(staticFileOptions);
        }

        // 释放角色：让别的会话可以认领；同时清掉本会话的阅读状态。
        app.MapPost("/tablet/release", async (TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is not null)
            {
                await state.ReleaseAsync(key, context.RequestAborted);
                state.RaiseChanged();
            }

            return Results.Json(new { released = true });
        });

        // 认领角色：同一角色被别的会话占用时返回 409。网页按钮与测试都走这一个入口，
        // 保证「界面能点到」和「接口能被验证」是同一套逻辑。
        static LocalDm.Core.Domain.Session? CurrentSession(IPublicFeedSource source, string liveId) =>
            source is ISessionSnapshotReader reader && reader.ReadCurrentSessionSnapshot().Session is { } session
            && session.SessionId == liveId ? session : null;

        static bool SessionStarted(LocalDm.Core.Domain.Session? session) =>
            session is not null && session.State != LocalDm.Core.Domain.SessionState.Prepared;

        app.MapPost("/tablet/seat-hold", async (string roleId, bool active, string token, TabletSpikeState state,
            IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            if (!key.StartsWith("app-", StringComparison.Ordinal) ||
                string.IsNullOrEmpty(context.Request.Headers[TabletSessions.SecretHeader])) return Results.StatusCode(403);
            var code = await InvokeWithAuthoritativeSessionAsync(source,
                liveId => state.NotifySeatHold(key, liveId, roleId, active, token), context.RequestAborted);
            return Results.StatusCode(code);
        });

        app.MapPost("/tablet/avatar", async (TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            if (!key.StartsWith("app-", StringComparison.Ordinal) ||
                string.IsNullOrEmpty(context.Request.Headers[TabletSessions.SecretHeader]) ||
                !state.AuthenticateDevice(key, context.Request.Headers[TabletSessions.SecretHeader].ToString()))
            {
                return Results.StatusCode(403);
            }

            if (context.Request.Query.TryGetValue("kind", out var kindValues))
            {
                var kind = kindValues.ToString();
                var roleId = context.Request.Query["roleId"].ToString();
                var id = context.Request.Query["id"].ToString();
                var code = await InvokeWithAuthoritativeSessionAsync(source,
                    liveId => state.SetSessionAvatarBuiltin(key, liveId, kind, roleId, id), context.RequestAborted);
                if (code == 200) state.RaiseChanged();
                return Results.StatusCode(code);
            }

            const int maxBytes = 12 * 1024 * 1024;
            if (context.Request.ContentLength is > maxBytes)
            {
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            }

            var eligibleCode = await InvokeWithAuthoritativeSessionAsync(source,
                liveId => state.ValidateAvatarUploadEligible(key, liveId), context.RequestAborted);
            if (eligibleCode != 200)
            {
                return Results.StatusCode(eligibleCode);
            }

            var (tooLarge, rawBytes) = await ReadAvatarBodyWithLimitAsync(context.Request.Body, maxBytes, context.RequestAborted);
            if (tooLarge)
            {
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            }

            if (rawBytes.Length == 0 || imageScaler is null)
            {
                return rawBytes.Length == 0 ? Results.BadRequest(new { code = "EMPTY_IMAGE" }) : Results.StatusCode(500);
            }

            var encoded = imageScaler.EncodeAvatarSquareJpeg(rawBytes);
            if (encoded.Status == TabletAvatarImageStatus.DimensionsTooLarge)
            {
                return Results.BadRequest(new { code = "DIMENSIONS_TOO_LARGE" });
            }

            if (encoded.Status != TabletAvatarImageStatus.Ok || encoded.JpegBytes is null || encoded.Sha256 is null)
            {
                return Results.BadRequest(new { code = "INVALID_IMAGE" });
            }

            var commitCode = await InvokeWithAuthoritativeSessionAsync(source,
                liveId => state.SetSessionAvatarPhoto(key, liveId, encoded.JpegBytes, encoded.Sha256), context.RequestAborted);
            if (commitCode != 200)
            {
                return Results.StatusCode(commitCode);
            }

            state.RaiseChanged();
            return Results.Json(new { ok = true, avatar = encoded.Sha256 });
        });

        app.MapPost("/tablet/claim", async (string? roleId, string? takeoverToken, TabletSpikeState state,
            IPublicFeedSource source, HttpContext context) =>
        {
            // 没有会话 Cookie 的请求先发一个：认领必须落到某个具体会话上，
            // 否则「谁认领的」无从谈起。
            var key = TabletSessions.KeyFor(context) ?? TabletSessions.Issue(context);
            if (!state.AuthenticateDevice(key, context.Request.Headers[TabletSessions.SecretHeader].ToString()))
                return Results.Json(new { ok = false, code = "INVALID_DEVICE", message = "设备凭据不匹配。" }, statusCode: 403);
            // 探针也可能提供非空会话 ID；认领成功和加入记录必须走同一条会话来源。
            var (sessionId, current) = await InvokeWithAuthoritativeSessionAsync(source, liveId =>
                (liveId, CurrentSession(source, liveId)), context.RequestAborted);
            var result = await state.TryClaimDetailedAsync(key, roleId, takeoverToken, sessionId, current, context.RequestAborted);
            if (result == TabletSpikeState.ClaimResult.Claimed) state.JoinCurrentSession(key, sessionId);
            var claimEpoch = state.Session(key).ClaimEpoch;
            var sessionStarted = SessionStarted(current);
            if (result == TabletSpikeState.ClaimResult.NotFound)
            {
                return Results.NotFound();
            }

            if (result == TabletSpikeState.ClaimResult.Claimed)
            {
                if (takeoverToken is null
                    && resolvedReadingProgressStore is not null
                    && !string.IsNullOrEmpty(sessionId)
                    && !string.IsNullOrEmpty(roleId))
                {
                    var persisted = await resolvedReadingProgressStore.LoadReadingProgressAsync(sessionId, roleId, context.RequestAborted);
                    if (persisted is not null)
                    {
                        state.TryApplyRestoredReadingProgress(key, sessionId, roleId, claimEpoch, persisted.CharacterOffset, persisted.Settings);
                    }
                }
                state.RaiseChanged();
                return Results.Json(new { claimed = true, roleId, sessionId, claimEpoch, sessionStarted });
            }

            if (state.TryGetSeatOccupancy(roleId, key, out var lastSeenSecondsAgo, out var takeoverAvailableInSeconds))
            {
                return Results.Conflict(new
                {
                    claimed = false,
                    reason = "TAKEN",
                    lastSeenSecondsAgo,
                    takeoverAvailableInSeconds,
                });
            }

            return Results.Conflict(new { claimed = false, reason = "TAKEN" });
        });

        // 图片走 HTTP 响应，不 Base64 进连接消息；按 ID 解析，不按名称拼路径。
        // 同时给出「已被认领的角色」清单：真实设备上要能看到别人占了哪个角色。
        app.MapGet("/tablet/catalog", async (ITabletContent content, IPublicFeedSource source, TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
            {
                state.RecordCatalogFailure(null, "401");
                return Results.Unauthorized();
            }

            try
            {
                return await InvokeWithAuthoritativeSessionAsync<IResult>(
                    source,
                    liveId =>
                    {
                        var identity = state.CaptureTaskIdentity(liveId);
                        var ledger = (source as IEpistemicLedgerReader)?.ReadCurrentEpistemicLedger(liveId);
                        if (ledger is not null)
                        {
                            state.RestorePublicCardViews(liveId, ledger);
                        }

                        var (storyState, storyTitle, publicSynopsis, roles) = content is SwitchableTabletContent switchable
                            ? switchable.Snapshot is var snap
                                ? (snap.State, snap.Inner?.StoryTitle ?? snap.Title, snap.Inner?.PublicSynopsis, snap.Inner?.Roles ?? [])
                                : default
                            : (content.StoryState, content.StoryTitle, content.PublicSynopsis, content.Roles);
                        var claimedRoles = state.ClaimedRoles;
                        var mine = state.Session(key).RoleId ?? string.Empty;
                        var cardViews = state.CardViewsSnapshot(state.RoleIdForSession(key));
                        var cards = state.CardsForSession(key);
                        var inspected = ledger?.CardInspectedByRole.GetValueOrDefault(mine);
                        var inspectedAt = ledger?.CardFirstInspectedAtByRole.GetValueOrDefault(mine);
                        var inspectionMask = inspected is null ? string.Empty : string.Join(";", inspected
                            .Order(StringComparer.Ordinal).Select(id => $"{id}:{inspectedAt?.GetValueOrDefault(id).UtcTicks}"));
                        var isAdmin = state.IsAdmin(key);
                        if (identity != state.CaptureTaskIdentity(liveId))
                        {
                            state.RecordCatalogFailure(key, "resyncRequired", storyState.ToString(), storyTitle, identity.SessionId);
                            return Results.Json(new { resyncRequired = true, transitioning = content is SwitchableTabletContent { IsTransitioning: true } });
                        }
                        state.JoinCurrentSession(key, liveId);
                        state.TouchDevice(key);
                        var devices = state.ConnectedDevices(key, liveId);
                        var hasAdmin = devices.Any(d => d.IsAdmin && d.Online);
                        if (storyState == TabletStoryState.None)
                        {
                            devices = devices.Select(d => d with { IsAdmin = d.IsSelf && d.IsAdmin }).ToArray();
                        }
                        var taskIdentity = state.CaptureTaskIdentity(liveId, key);
                        if (identity != state.CaptureTaskIdentity(liveId))
                        {
                            state.RecordCatalogFailure(key, "resyncRequired", storyState.ToString(), storyTitle, identity.SessionId);
                            return Results.Json(new { resyncRequired = true, transitioning = content is SwitchableTabletContent { IsTransitioning: true } });
                        }

                        state.RecordCatalogObserved(key, storyState.ToString(), storyTitle, identity.SessionId);

                        var avatars = state.GetClaimedAvatarsSnapshot();
                        var avatarMask = avatars.Count == 0
                            ? string.Empty
                            : string.Join(";", avatars.OrderBy(kv => kv.Key, StringComparer.Ordinal).Select(kv => $"{kv.Key}={kv.Value}"));
                        var deviceMask = string.Join(";", devices.Select(d => mine.Length == 0
                            ? $"{d.Id}:{(d.IsAdmin ? 1 : 0)}:{(d.IsSelf ? 1 : 0)}:{d.RoleName}:{(d.Online ? 1 : 0)}:{d.RoleId}:{d.TakeoverToken}:{d.TakenOverRoleId}:{d.LastSeenSecondsAgo}:{d.TakeoverAvailableInSeconds}"
                            : $"{d.Id}:{(d.IsAdmin ? 1 : 0)}:{(d.IsSelf ? 1 : 0)}:{d.RoleName}:{(d.Online ? 1 : 0)}:{d.RoleId}:{d.TakeoverToken}:{d.TakenOverRoleId}"));
                        var currentSession = CurrentSession(source, liveId);
                        var sessionStarted = SessionStarted(currentSession);
                        var phaseId = currentSession?.CurrentPhaseId;
                        var coverUrl = state.IsConnectedCoverDevice(key) &&
                            WaitingCoverKey(content, (content as SwitchableTabletContent)?.Snapshot) is { } waitingPackage
                            ? WaitingPublicCoverUrl(identity.Generation, waitingPackage, administration) : null;
                        var (readingStages, allowedStageIndex, allowedMaxPage) = mine.Length > 0 && storyState == TabletStoryState.Ready
                            ? state.GetReadingStageBoundary(mine)
                            : ((IReadOnlyList<RoleReadingStage>)[], 1, 0);
                        var catalogEtag = ComputeShortTag("cat", $"{sessionStarted}|{phaseId}|{identity.SessionId}|{identity.Generation}|{taskIdentity.TransitionEpoch}|{taskIdentity.InstanceId}|{storyState}|{storyTitle}|{roles.Count}|{cards.Count}|{state.StateVersion}|{state.CardViewsVersion}|{mine}|{isAdmin}|{hasAdmin}|{taskIdentity.ClaimEpoch}|{deviceMask}|{avatarMask}|{inspectionMask}|{coverUrl}|{allowedStageIndex}|{allowedMaxPage}");
                        if (TryReturnNotModified(context, catalogEtag))
                        {
                            return Results.StatusCode(StatusCodes.Status304NotModified);
                        }

                        var activePackage = (content is SwitchableTabletContent sc ? sc.Snapshot.Inner : content) as PackageTabletContent;
                        if (mine.Length > 0 && inspected is { Count: > 0 })
                        {
                            cards = cards.Select(card => card.IsAvailable && inspected.Contains(card.CardId)
                                ? card with
                                {
                                    Inspected = true,
                                    InspectedAt = inspectedAt is not null && inspectedAt.TryGetValue(card.CardId, out var at) ? at : null,
                                    InspectedText = activePackage?.InspectedCardText(card.CardId),
                                } : card).ToArray();
                        }
                        if (mine != (state.Session(key).RoleId ?? string.Empty) ||
                            taskIdentity != state.CaptureTaskIdentity(liveId, key))
                            return Results.Json(new { resyncRequired = true, transitioning = content is SwitchableTabletContent { IsTransitioning: true } });

                        var clueGroups = content.ClueGroups.Select(g => new
                        {
                            rawKey = g.RawKey,
                            displayName = g.DisplayName,
                            sortOrder = g.SortOrder,
                        }).ToArray();

                        return Results.Json(new
                        {
                            storyTitle, publicSynopsis, storyState = storyState.ToString(),
                            publicCoverUrl = coverUrl,
                            generation = identity.Generation, sessionId = identity.SessionId,
                            phaseId,
                            roles, cards, clueGroups, claimedRoles, mine, isAdmin, hasAdmin, cardViews, taskIdentity, devices, sessionStarted,
                            avatars,
                            endedSessionId = state.EndedSessionId,
                            storyId = content.StoryId,
                            packageId = activePackage?.PackageId,
                            readerManifestSupported = true,
                            readingStages = readingStages.Count > 0
                                ? new
                                {
                                    allowedStageIndex,
                                    allowedMaxPage,
                                    stages = readingStages.Select(s => new
                                    {
                                        stageIndex = s.StageIndex,
                                        stageId = s.StageId,
                                        label = s.Label,
                                        startPage = s.StartPage,
                                        endPage = s.EndPage,
                                        stopEvidence = s.StopEvidence,
                                    }),
                                }
                                : null,
                        });
                    },
                    context.RequestAborted);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                state.RecordCatalogFailure(key, $"异常:{ex.GetType().Name}");
                throw;
            }
        });

        static bool TryParseCardRoute(HttpContext context, string cardRoute, string suffix, out string cardId)
        {
            cardId = string.Empty;
            const string prefix = "/tablet/cards/";
            var rawTarget = context.Features.Get<IHttpRequestFeature>()?.RawTarget;
            if (!string.IsNullOrEmpty(rawTarget))
            {
                var qIdx = rawTarget.IndexOf('?');
                var rawPath = qIdx >= 0 ? rawTarget[..qIdx] : rawTarget;
                if (rawPath.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                    && rawPath.EndsWith(suffix, StringComparison.OrdinalIgnoreCase)
                    && rawPath.Length > prefix.Length + suffix.Length)
                {
                    var raw = rawPath[prefix.Length..^suffix.Length];
                    if (string.IsNullOrWhiteSpace(raw))
                    {
                        return false;
                    }
                    // 仅从原始请求目标单次解码，避免 ASP.NET Core 路由先解 %25 为 % 后再二次 Unescape 破坏含 % 的 cardId。
                    cardId = Uri.UnescapeDataString(raw);
                    return !string.IsNullOrWhiteSpace(cardId) && !cardId.Contains('\\') && !cardId.Contains("..");
                }
            }

            if (string.IsNullOrEmpty(cardRoute) || !cardRoute.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            var fallbackRaw = cardRoute[..^suffix.Length];
            if (string.IsNullOrWhiteSpace(fallbackRaw))
            {
                return false;
            }
            cardId = fallbackRaw.Replace("%2F", "/", StringComparison.OrdinalIgnoreCase);
            return !string.IsNullOrWhiteSpace(cardId) && !cardId.Contains('\\') && !cardId.Contains("..");
        }

        // 全桌共享的线索卡翻看与单人查看回执：支持 cardId 含斜杠的历史包。
        app.MapPost("/tablet/cards/{**cardRoute}", async (string cardRoute, IPublicFeedSource source, TabletSpikeState state, HttpContext context) =>
        {
            if (TryParseCardRoute(context, cardRoute, "/view", out var viewCardId))
            {
                var cardId = viewCardId;
                var key = TabletSessions.KeyFor(context);
                if (key is null)
                {
                    return Results.Unauthorized();
                }

                var (valid, body) = await TryReadCardViewRequestAsync(context.Request, context.RequestAborted);
                if (!valid || body is null)
                {
                    return Results.BadRequest();
                }

                if (string.IsNullOrWhiteSpace(cardId)
                    || cardId.Contains('\\')
                    || cardId.Contains(".."))
                {
                    return Results.NotFound();
                }

                return await state.WithCardViewLockAsync<IResult>(cardId, async () =>
                {
                    var (liveId, status, prepared, current, reason) = await InvokeWithAuthoritativeSessionAsync(
                        source,
                        currentSessionId =>
                        {
                            if (source is IEpistemicLedgerReader ledgerReader &&
                                ledgerReader.ReadCurrentEpistemicLedger(currentSessionId) is { } ledger)
                            {
                                state.RestorePublicCardViews(currentSessionId, ledger);
                            }

                            var result = state.PrepareCardViewUpdate(
                                key,
                                cardId,
                                body.Seen!.Value,
                                body.ShowBack,
                                body.ExpectedVersion!.Value,
                                body.SessionId!,
                                body.Generation!.Value,
                                currentSessionId,
                                out var prep,
                                out var cur,
                                out var rsn);
                            return (currentSessionId, result, prep, cur, rsn);
                        },
                        context.RequestAborted);

                    if (status != TabletSpikeState.CardViewUpdateStatus.Updated || prepared is null)
                    {
                        return status switch
                        {
                            TabletSpikeState.CardViewUpdateStatus.InvalidRequest => Results.BadRequest(),
                            TabletSpikeState.CardViewUpdateStatus.UnauthorizedRole => Results.StatusCode(StatusCodes.Status403Forbidden),
                            TabletSpikeState.CardViewUpdateStatus.Conflict => Results.Conflict(new { reason, current }),
                            _ => Results.NotFound(),
                        };
                    }

                    if (source is IEpistemicLedgerWriter ledgerWriter)
                    {
                        bool persisted;
                        try
                        {
                            persisted = await ledgerWriter.SetPublicCardOpenedAsync(
                                liveId,
                                cardId,
                                prepared.Seen,
                                prepared.Version,
                                CancellationToken.None);
                        }
                        catch
                        {
                            persisted = false;
                        }

                        if (!persisted)
                        {
                            return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
                        }
                    }

                    var (commitStatus, updated, committedCurrent, commitReason) = await InvokeWithAuthoritativeSessionAsync(
                        source,
                        currentSessionId =>
                        {
                            var commitResult = state.CommitPreparedCardView(
                                key,
                                cardId,
                                body.Seen!.Value,
                                body.ShowBack,
                                body.ExpectedVersion!.Value,
                                body.SessionId!,
                                body.Generation!.Value,
                                currentSessionId,
                                out var committed,
                                out var cur,
                                out var rsn);
                            return (commitResult, committed, cur, rsn);
                        },
                        CancellationToken.None);

                    if (commitStatus == TabletSpikeState.CardViewUpdateStatus.Updated)
                    {
                        state.RaiseChanged();
                    }

                    return commitStatus switch
                    {
                        TabletSpikeState.CardViewUpdateStatus.Updated => Results.Json(updated),
                        TabletSpikeState.CardViewUpdateStatus.InvalidRequest => Results.BadRequest(),
                        TabletSpikeState.CardViewUpdateStatus.UnauthorizedRole => Results.StatusCode(StatusCodes.Status403Forbidden),
                        TabletSpikeState.CardViewUpdateStatus.Conflict => Results.Conflict(new { reason = commitReason, current = committedCurrent }),
                        _ => Results.NotFound(),
                    };
                }, context.RequestAborted);
            }

            if (TryParseCardRoute(context, cardRoute, "/inspect", out var inspectCardId))
            {
                var cardId = inspectCardId;
                var key = TabletSessions.KeyFor(context);
                if (key is null)
                {
                    return Results.Unauthorized();
                }

                var (valid, body) = await TryReadCardInspectRequestAsync(context.Request, context.RequestAborted);
                if (!valid || body is null)
                {
                    return Results.BadRequest();
                }

                var inspectSource = string.IsNullOrEmpty(body.Source) ? "cards" : body.Source;
                var (liveId, status, roleId, claimEpoch, generation, reason) = await InvokeWithAuthoritativeSessionAsync(
                    source,
                    currentSessionId =>
                    {
                        var prepStatus = state.PrepareCardInspect(
                            key,
                            cardId,
                            currentSessionId,
                            requireLiveSession: source is IEpistemicLedgerWriter,
                            body.ClaimEpoch,
                            body.SessionId,
                            body.Generation,
                            out var preparedRoleId,
                            out var preparedClaimEpoch,
                            out var preparedGeneration,
                            out var preparedLiveId,
                            out var prepReason);
                        return (preparedLiveId, prepStatus, preparedRoleId, preparedClaimEpoch, preparedGeneration, prepReason);
                    },
                    context.RequestAborted);

                if (status != TabletSpikeState.CardInspectStatus.Ready)
                {
                    return status switch
                    {
                        TabletSpikeState.CardInspectStatus.UnauthorizedRole => Results.StatusCode(StatusCodes.Status403Forbidden),
                        TabletSpikeState.CardInspectStatus.Conflict => Results.Conflict(new { ok = false, reason }),
                        _ => Results.NotFound(),
                    };
                }

                var commitResult = await state.CommitPreparedCardInspectAsync(
                    key,
                    cardId,
                    roleId,
                    claimEpoch,
                    generation,
                    liveId,
                    async () => source is not IEpistemicLedgerWriter ledgerWriter
                        || await ledgerWriter.RecordCardInspectedByRoleAsync(liveId, roleId, cardId, body.FirstSeenAt, CancellationToken.None),
                    context.RequestAborted);

                return commitResult switch
                {
                    TabletSpikeState.CardInspectCommitResult.RoleChanged =>
                        Results.Conflict(new { ok = false, reason = "StaleClaimEpoch" }),
                    TabletSpikeState.CardInspectCommitResult.PersistenceFailed =>
                        Results.StatusCode(StatusCodes.Status503ServiceUnavailable),
                    _ => Results.Json(new
                    {
                        ok = true,
                        cardId,
                        roleId,
                        source = inspectSource,
                        inspected = true,
                        claimEpoch,
                    }, options: UiJson),
                };
            }

            return Results.NotFound();
        });

        // 卡面与卡背：支持 cardId 含斜杠的历史包，取不到就 404，不拿整页图顶替。
        app.MapMethods("/tablet/cards/{**cardRoute}", ["GET", "HEAD"], (string cardRoute, ITabletContent content, TabletSpikeState state, TabletImagePipeline pipeline, HttpContext context) =>
        {
            if (TryParseCardRoute(context, cardRoute, "/front", out var frontId))
            {
                return CardImageAsync(frontId, TabletCardSide.Front, content, state, pipeline, context, imageScaler);
            }
            if (TryParseCardRoute(context, cardRoute, "/back", out var backId))
            {
                return CardImageAsync(backId, TabletCardSide.Back, content, state, pipeline, context, imageScaler);
            }
            return Task.FromResult<IResult>(Results.NotFound());
        });

        static async Task<IResult> CardImageAsync(
            string cardId,
            TabletCardSide side,
            ITabletContent content,
            TabletSpikeState state,
            TabletImagePipeline pipeline,
            HttpContext context,
            ITabletImageScaler? imageScaler)
        {
            var sessionKey = TabletSessions.KeyFor(context);
            if (sessionKey is null)
            {
                return Results.Unauthorized();
            }

            if (cardId.Contains('\\') || cardId.Contains(".."))
            {
                return Results.NotFound();
            }

            var bound = context.Request.Query.ContainsKey("expectedHash");
            var identity = state.CaptureCurrentTaskIdentity();
            var expectedHash = context.Request.Query["expectedHash"].ToString();
            bool MatchesIdentity() => identity == state.CaptureCurrentTaskIdentity() &&
                (content is not SwitchableTabletContent switching || !switching.IsTransitioning);
            if (bound && (expectedHash.Length != 64 ||
                !int.TryParse(context.Request.Query["generation"], out var expectedGeneration) ||
                expectedGeneration != identity.Generation ||
                context.Request.Query["sessionId"].ToString() != identity.SessionId ||
                !MatchesIdentity()))
                return Results.Conflict(new { reason = "StaleMaterial" });

            if (!state.TryAuthorizeCardAccess(sessionKey, cardId, out var activeContent, out var requiresGrant, out var hasClaimedRole)
                || activeContent is null)
            {
                if (requiresGrant && hasClaimedRole)
                {
                    return Results.StatusCode(StatusCodes.Status403Forbidden);
                }

                return Results.NotFound();
            }

            var isFull = string.Equals(context.Request.Query["full"], "1", StringComparison.Ordinal);
            var isThumb = !isFull && string.Equals(context.Request.Query["thumb"], "1", StringComparison.Ordinal);
            var variant = isFull ? TabletImageVariant.Full : isThumb ? TabletImageVariant.Thumb : TabletImageVariant.Scaled;
            var hasVerifiedHash = activeContent.TryGetVerifiedCardAssetHash(cardId, side, out var verifiedHash);
            if (!bound)
            {
                if (!TryValidateImmutableImageQuery(context, identity.Generation, hasVerifiedHash ? verifiedHash : null, out var isImmutableVersioned))
                {
                    return Results.Conflict(new { reason = "StaleMaterial" });
                }

                var cacheControl = ResolveImageCacheControl(allowPrivateCache: true, isImmutableVersioned);
                if (imageScaler is not null
                    && hasVerifiedHash
                    && TryServeCachedScaledImage(verifiedHash, activeContent, imageScaler, context, allowPrivateCache: true, cacheControl, isThumb) is { } fastResult)
                {
                    return fastResult;
                }

                if (hasVerifiedHash && TryReturnPrecomputedNotModified(context, verifiedHash, isFull, imageScaler is not null, allowPrivateCache: true, pagePrefix: null, cacheControl, isThumb))
                {
                    return Results.StatusCode(StatusCodes.Status304NotModified);
                }
            }

            var loaded = await pipeline.GetOrLoadCardImageAsync(activeContent, cardId, side, variant, context.RequestAborted);
            if (!loaded.Found)
            {
                // 「这一组暂停分发」与「没有这张卡」是两回事：
                // 前者 409（换组别的卡），后者 404。网页据此给不同的提示。
                if (requiresGrant && hasClaimedRole)
                {
                    return Results.StatusCode(StatusCodes.Status403Forbidden);
                }

                return loaded.Failure is TabletQueryFailure.GroupNotReady or TabletQueryFailure.AssetMissing
                    ? Results.Conflict(new { reason = loaded.Failure.ToString() })
                    : Results.NotFound();
            }

            if (bound)
            {
                var responseHash = Convert.ToHexString(SHA256.HashData(loaded.Bytes));
                if (!MatchesIdentity() || (!string.Equals(expectedHash, responseHash, StringComparison.OrdinalIgnoreCase)
                    && !string.Equals(expectedHash, loaded.OriginalHash, StringComparison.OrdinalIgnoreCase)))
                    return Results.Conflict(new { reason = "StaleMaterial" });
                context.Response.ContentLength = loaded.Bytes.Length;
                return Results.File(loaded.Bytes, loaded.ContentType);
            }

            if (!TryValidateImmutableImageQuery(context, identity.Generation, loaded.OriginalHash, out var immutableAfterLoad))
            {
                return Results.Conflict(new { reason = "StaleMaterial" });
            }

            return CacheImageWithETag(loaded.Bytes, loaded.ContentType, loaded.ETag, ResolveImageCacheControl(allowPrivateCache: true, immutableAfterLoad), context);
        }

        // 公开人物图片：仅从审核通过且类型匹配的清单资产读取，不返回本地路径。
        app.MapGet("/tablet/seat-image/{key}", (string key, TabletSpikeState state, HttpContext context) =>
        {
            if (TabletSessions.KeyFor(context) is null) return Results.Unauthorized();
            var active = state.Content is SwitchableTabletContent sw ? sw.Snapshot.Inner : state.Content;
            if (key.Length != 64 || !key.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f') ||
                active is not PackageTabletContent package || package.GetSeatImage(key) is not { } jpeg)
                return Results.NotFound();
            context.Response.Headers.CacheControl = package.Roles.Any(role => role.SeatArtImageKey == key)
                ? "private, no-store" : "private, max-age=86400, immutable";
            return Results.Bytes(jpeg, "image/jpeg");
        });

        app.MapGet("/tablet/avatar/{sha256}", (string sha256, TabletSpikeState state, HttpContext context) =>
        {
            if (TabletSessions.KeyFor(context) is null) return Results.Unauthorized();
            if (sha256.Length != 64 || !sha256.All(c => (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')))
                return Results.NotFound();
            if (state.GetSessionAvatarPhoto(sha256) is not { } jpeg)
                return Results.NotFound();
            context.Response.Headers.CacheControl = "private, max-age=86400, immutable";
            return Results.Bytes(jpeg, "image/jpeg");
        });

        app.MapMethods("/tablet/roles/{roleId}/introduction/image", ["GET", "HEAD"], async (string roleId, TabletSpikeState state, TabletImagePipeline pipeline, HttpContext context) =>
        {
            if (TabletSessions.KeyFor(context) is null) return Results.Unauthorized();
            var active = state.Content is SwitchableTabletContent sw ? sw.Snapshot.Inner : state.Content;
            if (active is PackageTabletContent content)
            {
                var isFull = string.Equals(context.Request.Query["full"], "1", StringComparison.Ordinal);
                var hasVerifiedHash = content.TryGetVerifiedPublicRoleImageHash(roleId, out var verifiedHash);
                if (!TryValidateImmutableImageQuery(context, state.ContentGeneration, hasVerifiedHash ? verifiedHash : null, out var isImmutableVersioned))
                {
                    return Results.Conflict(new { reason = "StaleMaterial" });
                }

                var cacheControl = ResolveImageCacheControl(allowPrivateCache: true, isImmutableVersioned);
                if (imageScaler is not null
                    && hasVerifiedHash
                    && TryServeCachedScaledImage(verifiedHash, content, imageScaler, context, allowPrivateCache: true, cacheControl) is { } fastResult)
                {
                    return fastResult;
                }

                if (hasVerifiedHash && TryReturnPrecomputedNotModified(context, verifiedHash, isFull, imageScaler is not null, allowPrivateCache: true, pagePrefix: null, cacheControl))
                {
                    return Results.StatusCode(StatusCodes.Status304NotModified);
                }

                var loaded = await pipeline.GetOrLoadPublicRoleImageAsync(content, roleId, isFull, context.RequestAborted);
                if (loaded.Found)
                {
                    if (!TryValidateImmutableImageQuery(context, state.ContentGeneration, loaded.OriginalHash, out var immutableAfterLoad))
                    {
                        return Results.Conflict(new { reason = "StaleMaterial" });
                    }

                    return CacheImageWithETag(loaded.Bytes, loaded.ContentType, loaded.ETag, ResolveImageCacheControl(allowPrivateCache: true, immutableAfterLoad), context);
                }
            }

            return Results.NotFound();
        });

        // 角色本：按认领角色返回已翻开页的章节与块的纯文本（翻开进度由平板长按拆封推进）。
        // 客户端不能传别人的角色；没有会话或没认领就什么都不给。
        app.MapGet("/tablet/role/book", async (TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var (found, role, activeContent, book, openedPages, identity, roundBinding, liveTruthUnlocked) =
                await InvokeWithLiveSessionAsync(
                    source,
                    (_, unlocked) =>
                    {
                        var ok = state.TryGetRoleBookSnapshot(
                            key,
                            out var r,
                            out var c,
                            out var b,
                            out var o,
                            out var id,
                            out var rb);
                        return (ok, r, c, b, o, id, rb, unlocked);
                    },
                    context.RequestAborted);
            if (!found)
            {
                return Results.NotFound();
            }

            var filterByOpened = book.SourcePageAssetIds.Count > 0;
            var hiddenTruthPages = !liveTruthUnlocked && book.TruthSourcePages.Count > 0
                ? book.TruthSourcePages.ToHashSet()
                : null;
            var rounds = activeContent is PackageTabletContent package && identity.RoleId == role.RoleId &&
                !string.IsNullOrEmpty(identity.SessionId) ? package.ReviewedRoundsFor(role.RoleId) : null;
            var (readingStages, allowedStageIndex, allowedMaxPage) = state.GetReadingStageBoundary(role.RoleId);

            return Results.Json(new
            {
                roleId = role.RoleId,
                storyTitle = activeContent.StoryTitle,
                chapters = book.Chapters
                    .Where(c =>
                    {
                        var pageNum = c.Blocks.FirstOrDefault()?.SourcePageNumber;
                        if (filterByOpened && pageNum > openedPages) return false;
                        if (hiddenTruthPages is not null && pageNum is { } p && hiddenTruthPages.Contains(p)) return false;
                        return true;
                    })
                    .Select(c => new
                    {
                        chapterId = c.ChapterId,
                        title = c.Title,
                        blocks = c.Blocks
                            .Where(b =>
                                (!filterByOpened || b.SourcePageNumber is null || b.SourcePageNumber <= openedPages)
                                && (hiddenTruthPages is null || b.SourcePageNumber is null || !hiddenTruthPages.Contains(b.SourcePageNumber.Value)))
                            .Select(b => new
                            {
                                blockId = b.BlockId,
                                kind = b.Kind.ToString(),
                                text = b.Text,
                                sourcePageNumber = b.SourcePageNumber,
                                imageAssetId = b.ImageAssetId,
                                imageCaption = b.ImageCaption,
                            }),
                    }),
                confidence = new
                {
                    totalBlocks = book.Confidence.TotalBlocks,
                    suspectBlocks = book.Confidence.EmptyOrSuspectBlocks,
                    hasSourcePages = book.Confidence.HasSourcePages,
                },
                sourcePageCount = book.SourcePageAssetIds.Count,
                coverPageOffset = book.CoverPageOffset,
                handbookPageCount = activeContent.PublicHandbookPageCount,
                publicHandbookPageCount = activeContent.PublicHandbookPageCount,
                handbookErrata = activeContent.HandbookErrata.Select(e => new
                {
                    title = e.Title,
                    text = e.PlainText,
                }),
                truthUnlocked = true,
                truthPageCount = activeContent.TruthPageCount,
                openedPages,
                roundUnseal = rounds is { Count: > 0 } ? new { identity, binding = roundBinding, rounds } : null,
                readingStages = readingStages.Count > 0
                    ? new
                    {
                        allowedStageIndex,
                        allowedMaxPage,
                        stages = readingStages.Select(s => new
                        {
                            stageIndex = s.StageIndex,
                            stageId = s.StageId,
                            label = s.Label,
                            startPage = s.StartPage,
                            endPage = s.EndPage,
                            stopEvidence = s.StopEvidence,
                        }),
                    }
                    : null,
            });
        });

        // 一键批量拆封当前阶段（或拆封至指定页）：服务端强制拦截越过停读边界的剧透页请求。
        app.MapPost("/tablet/role/open-stage", async (StageUnsealRequest? request,
            TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null || SessionRole(state, context) is not { } role)
            {
                return Results.NotFound();
            }

            return await state.WithRoleBookProgressLockAsync<IResult>(role.RoleId, async () =>
            {
                var liveId = await InvokeWithAuthoritativeSessionAsync(source, id => id, context.RequestAborted);
                var (result, openedPages, allowedMaxPage) = await state.CommitStageUnsealAsync(
                    key,
                    role.RoleId,
                    request?.TargetPage,
                    async target => source is not IEpistemicLedgerWriter ledgerWriter
                        || await ledgerWriter.SetRoleBookPageProgressAsync(liveId, role.RoleId, target, CancellationToken.None),
                    context.RequestAborted);
                if (result == TabletSpikeState.RoleBookPageCommitResult.Committed) TabletSessions.RaiseChanged(); // 电脑读本计时屏的进度条跟着走

                return result switch
                {
                    TabletSpikeState.RoleBookPageCommitResult.Committed =>
                        Results.Json(new { opened = true, openedPages, allowedMaxPage }),
                    TabletSpikeState.RoleBookPageCommitResult.BoundaryExceeded =>
                        Results.Conflict(new
                        {
                            opened = false,
                            code = "STOP_POINT_BOUNDARY_EXCEEDED",
                            openedPages,
                            allowedMaxPage,
                        }),
                    TabletSpikeState.RoleBookPageCommitResult.PersistenceFailed =>
                        Results.StatusCode(StatusCodes.Status503ServiceUnavailable),
                    _ => Results.Conflict(new { opened = false, openedPages }),
                };
            }, context.RequestAborted);
        });

        // 主持端/管理员放行下一阅读阶段（或指定阶段）：严格校验管理员权限，使多阶段角色本可合法推进至第 2、3 阶段。
        app.MapPost("/tablet/admin/reading-stage/release", async (
            TabletSpikeState state,
            TabletEventStream events,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
            {
                return Results.Json(new { ok = false, code = "NO_SESSION_KEY", message = "请先加入本局。" }, UiJson, statusCode: 401);
            }

            if (!state.IsAdmin(key))
            {
                return Results.Json(new { ok = false, code = "NOT_ADMIN", message = "只有管理员可以放行阅读阶段。" }, UiJson, statusCode: 403);
            }

            ReadingStageReleaseRequest? request = null;
            if (context.Request.ContentLength is > 0)
            {
                try
                {
                    request = await context.Request.ReadFromJsonAsync<ReadingStageReleaseRequest>(UiJson, context.RequestAborted);
                }
                catch
                {
                    return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "放行阶段参数无效。" }, UiJson, statusCode: 400);
                }
            }

            if (request?.StageIndex is < 1)
            {
                return Results.Json(new { ok = false, code = "INVALID_REQUEST", message = "目标阶段序号必须大于等于 1。" }, UiJson, statusCode: 400);
            }

            if (!string.IsNullOrWhiteSpace(request?.RoleId))
            {
                var targetRoleId = request.RoleId.Trim();
                var targetStage = request.StageIndex ?? (state.GetAllowedReadingStageIndex(targetRoleId) + 1);
                state.ReleaseReadingStage(targetRoleId, targetStage);
                var (_, allowedStageIndex, allowedMaxPage) = state.GetReadingStageBoundary(targetRoleId);
                events.PublishEvent("state");
                return Results.Json(new
                {
                    ok = true,
                    roleId = targetRoleId,
                    allowedStageIndex,
                    allowedMaxPage,
                }, UiJson);
            }

            int globalAllowedStage;
            if (request?.StageIndex is { } explicitStage)
            {
                state.ReleaseReadingStageForAll(explicitStage);
                globalAllowedStage = state.GlobalAllowedReadingStage;
            }
            else
            {
                globalAllowedStage = state.ReleaseNextReadingStageForAll();
            }

            events.PublishEvent("state");
            return Results.Json(new
            {
                ok = true,
                allowedStageIndex = globalAllowedStage,
            }, UiJson);
        });

        // Explicitly separate from /open/{page}: clients submit an approved ID, never a page.
        app.MapPost("/tablet/role/open-round/{roundId}", async (string roundId, RoundOpenRequest? request,
            TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null || request?.Identity is not { } identity ||
                SessionRole(state, context) is not { } role || role.RoleId != identity.RoleId)
                return Results.Conflict(new { opened = false });

            return await state.WithRoleBookProgressLockAsync<IResult>(role.RoleId, async () =>
            {
                var liveId = await InvokeWithAuthoritativeSessionAsync(source, id => id, context.RequestAborted);
                var (result, openedPages, allowedMaxPage) = await state.CommitReviewedRoundAsync(
                    key, identity, liveId, roundId, request.Binding, source as IEpistemicLedgerWriter, context.RequestAborted);
                if (result == TabletSpikeState.RoleBookPageCommitResult.Committed) TabletSessions.RaiseChanged(); // 电脑读本计时屏的进度条跟着走
                return result switch
                {
                    TabletSpikeState.RoleBookPageCommitResult.Committed => Results.Json(new { opened = true, openedPages }),
                    TabletSpikeState.RoleBookPageCommitResult.BoundaryExceeded => Results.Conflict(new
                    {
                        opened = false,
                        code = "STOP_POINT_BOUNDARY_EXCEEDED",
                        openedPages,
                        allowedMaxPage,
                    }),
                    TabletSpikeState.RoleBookPageCommitResult.PersistenceFailed => Results.StatusCode(StatusCodes.Status503ServiceUnavailable),
                    _ => Results.Conflict(new { opened = false }),
                };
            }, context.RequestAborted);
        });

        // 翻开原稿第 page 页：只能翻紧接着的下一页，否则 409。
        // 原图接口不按翻开进度拦（导出 PDF 要全部页），盖页只在平板上做。
        app.MapPost("/tablet/role/open/{page:int}", async (int page, TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context)!;
            while (true)
            {
                var role = SessionRole(state, context);
                if (role is null)
                {
                    return Results.NotFound();
                }

                var (retryWithCurrentRole, response) = await state.WithRoleBookProgressLockAsync<(bool, IResult?)>(role.RoleId, async () =>
                {
                    var (liveId, preparation, claimEpoch) = await InvokeWithAuthoritativeSessionAsync(source, currentSessionId =>
                    {
                        var result = state.PrepareRoleBookPage(key, role.RoleId, page, out var epoch);
                        return (currentSessionId, result, epoch);
                    }, context.RequestAborted);
                    if (preparation == TabletSpikeState.RoleBookPagePreparation.RoleChanged)
                    {
                        return (true, null);
                    }

                    if (preparation == TabletSpikeState.RoleBookPagePreparation.BoundaryExceeded)
                    {
                        var (_, _, allowedMaxPage) = state.GetReadingStageBoundary(role.RoleId);
                        return (false, Results.Conflict(new
                        {
                            opened = false,
                            code = "STOP_POINT_BOUNDARY_EXCEEDED",
                            openedPages = state.Session(key).OpenedPages,
                            allowedMaxPage,
                        }));
                    }

                    if (preparation != TabletSpikeState.RoleBookPagePreparation.Ready)
                    {
                        return (false, Results.Conflict(new { opened = false, openedPages = state.Session(key).OpenedPages }));
                    }

                    var commitResult = await state.CommitPreparedRoleBookPageAsync(
                        key,
                        page,
                        role.RoleId,
                        claimEpoch,
                        async () => source is not IEpistemicLedgerWriter ledgerWriter
                            || await ledgerWriter.SetRoleBookPageProgressAsync(liveId, role.RoleId, page, CancellationToken.None),
                        context.RequestAborted);
                    if (commitResult == TabletSpikeState.RoleBookPageCommitResult.Committed) TabletSessions.RaiseChanged(); // 电脑读本计时屏的进度条跟着走

                    return commitResult switch
                    {
                        TabletSpikeState.RoleBookPageCommitResult.RoleChanged =>
                            (false, Results.Conflict(new { opened = false, openedPages = state.Session(key).OpenedPages })),
                        TabletSpikeState.RoleBookPageCommitResult.PersistenceFailed =>
                            (false, Results.StatusCode(StatusCodes.Status503ServiceUnavailable)),
                        _ => (false, Results.Json(new { opened = true, openedPages = page })),
                    };
                }, context.RequestAborted);

                if (!retryWithCurrentRole)
                {
                    return response!;
                }
            }
        });

        // 阅读进度：按角色与会话保存，刷新、改字号、横竖屏切换后都能回到读到的位置。
        app.MapGet("/tablet/role/progress", (TabletSpikeState state, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var progress = key is null ? null : state.ReadReadingProgress(key);
            if (progress is null)
            {
                return Results.NotFound();
            }

            return Results.Json(new
            {
                roleId = progress.Identity.RoleId,
                identity = progress.Identity,
                characterOffset = progress.CharacterOffset,
                settings = new
                {
                    fontSize = progress.Settings.FontSize,
                    lineSpacing = progress.Settings.LineSpacing,
                    focusMode = progress.Settings.FocusMode,
                    preferText = progress.Settings.PreferText,
                    sourcePageNumber = progress.Settings.SourcePageNumber,
                    columns = progress.Settings.Columns,
                },
            });
        });

        app.MapPost("/tablet/role/progress", async (
            global::ReadingProgressRequest? request,
            TabletSpikeState state,
            IPublicFeedSource source,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null || state.ReadReadingProgress(key) is null)
            {
                return Results.NotFound();
            }

            if (request?.Identity is not { } identity)
            {
                return Results.Json(new { saved = false, code = "STALE_CONTEXT", message = "阅读身份已变化，请重新同步。" }, statusCode: 409);
            }

            if (!state.TryUpdateReadingProgress(
                key,
                identity,
                request.CharacterOffset,
                request.FontSize,
                request.LineSpacing,
                request.FocusMode,
                request.PreferText,
                request.SourcePageNumber,
                request.Columns,
                out var savedOffset,
                out var savedSettings,
                out var savedSessionId,
                out var savedRoleId))
            {
                return Results.Json(new { saved = false, code = "STALE_CONTEXT", message = "阅读身份已变化，请重新同步。" }, statusCode: 409);
            }

            if (resolvedReadingProgressStore is not null && !string.IsNullOrWhiteSpace(savedRoleId))
            {
                var persistSessionId = savedSessionId;
                if (string.IsNullOrWhiteSpace(persistSessionId))
                {
                    persistSessionId = (await source.ReadAsync(0, context.RequestAborted)).SessionId;
                }

                if (!string.IsNullOrWhiteSpace(persistSessionId))
                {
                    var committed = await state.TryCommitReadingProgressAsync(
                        identity,
                        key,
                        (isCurrent, commitIfCurrent, ct) => resolvedReadingProgressStore.SaveReadingProgressAsync(
                            persistSessionId,
                            savedRoleId,
                            savedOffset,
                            savedSettings,
                            isCurrent,
                            commitIfCurrent,
                            ct),
                        context.RequestAborted);
                    if (!committed)
                    {
                        return Results.Json(new { saved = false, code = "STALE_CONTEXT", message = "阅读身份已变化，请重新同步。" }, statusCode: 409);
                    }
                }
            }

            return Results.Json(new { saved = true, characterOffset = savedOffset });
        });

        // 原稿页核对入口：返回本人角色的原稿图，不给别人的，也不给物理路径。
        app.MapMethods("/tablet/role/source", ["GET", "HEAD"], (TabletSpikeState state, IPublicFeedSource source, TabletImagePipeline pipeline, HttpContext context) =>
            RoleSourcePageAsync(state, source, pipeline, context, 1, imageScaler));

        app.MapMethods("/tablet/role/source/{page:int}", ["GET", "HEAD"], (int page, TabletSpikeState state, IPublicFeedSource source, TabletImagePipeline pipeline, HttpContext context) =>
            RoleSourcePageAsync(state, source, pipeline, context, page, imageScaler));

        async Task<IResult> RoleSourcePageAsync(
            TabletSpikeState state,
            IPublicFeedSource source,
            TabletImagePipeline pipeline,
            HttpContext context,
            int page,
            ITabletImageScaler? imageScaler)
        {
            var key = TabletSessions.KeyFor(context);
            var (foundRole, role, activeContent, book, _, _) =
                await InvokeWithLiveSessionAsync(
                    source,
                    (liveId, unlocked) =>
                    {
                        var ok = state.TryGetRoleBookSnapshot(
                            key,
                            out var r,
                            out var c,
                            out var b,
                            out var o,
                            out _,
                            out _);
                        return (ok, r, c, b, o, unlocked);
                    },
                    context.RequestAborted);
            if (!foundRole
                || page < 1
                || page > book.SourcePageAssetIds.Count)
            {
                return Results.NotFound();
            }

            // 本人角色本未拆页和书内真相页都给图（12-19 用户定：不加锁）：拆封随时可拆，
            // 拦着只会让封面做不出模糊预览、拆开时现下载闪纸色；封面遮盖由平板负责。
            var isFull = string.Equals(context.Request.Query["full"], "1", StringComparison.Ordinal);
            var hasVerifiedHash = activeContent.TryGetVerifiedRoleSourcePageHash(role.RoleId, page, out var verifiedHash);
            if (!TryValidateImmutableImageQuery(context, state.ContentGeneration, hasVerifiedHash ? verifiedHash : null, out var isImmutableVersioned))
            {
                return Results.Conflict(new { reason = "StaleMaterial" });
            }

            var cacheControl = ResolveImageCacheControl(allowPrivateCache: true, isImmutableVersioned);
            if (imageScaler is not null
                && hasVerifiedHash
                && TryServeCachedScaledImage(verifiedHash, activeContent, imageScaler, context, allowPrivateCache: true, cacheControl) is { } fastResult)
            {
                return fastResult;
            }

            if (hasVerifiedHash && TryReturnPrecomputedNotModified(context, verifiedHash, isFull, imageScaler is not null, allowPrivateCache: true, pagePrefix: null, cacheControl))
            {
                return Results.StatusCode(StatusCodes.Status304NotModified);
            }

            var loaded = await pipeline.GetOrLoadRoleSourcePageAsync(activeContent, role.RoleId, page, isFull, context.RequestAborted);
            if (!loaded.Found)
            {
                return Results.NotFound();
            }

            if (!TryValidateImmutableImageQuery(context, state.ContentGeneration, loaded.OriginalHash, out var immutableAfterLoad))
            {
                return Results.Conflict(new { reason = "StaleMaterial" });
            }

            return CacheImageWithETag(loaded.Bytes, loaded.ContentType, loaded.ETag, ResolveImageCacheControl(allowPrivateCache: true, immutableAfterLoad), context);
        }

        var contentBoxCache = new PageContentBoxCache();

        // 平板公开预取清单（规格「甲」）：只要求已加入本局，不要求已认领角色。
        // 仅返回封面、手册页与不需要授权的普通线索卡，不包含角色本、真相页或 requiresGrant 专属卡。
        // 新增独立接口而非复用 /tablet/reader/manifest，是为了保留既有「未认领返回 404」的角色清单契约。
        app.MapGet("/tablet/reader/public-manifest", async (TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            var staticProbe = source is not IAuthoritativeSessionSource;
            return await InvokeWithLiveSessionAsync<IResult>(source, (liveId, _) =>
            {
                var (identity, activeContent) = state.CaptureJoinedContent(key, liveId, staticProbe);
                if (activeContent is null)
                {
                    return Results.NotFound();
                }

                var items = new List<object>();
                string? coverUrl = null;
                if (state.IsConnectedCoverDevice(key)
                    && WaitingCoverKey(activeContent, (activeContent as SwitchableTabletContent)?.Snapshot) is { } waitingPackage
                    && WaitingPublicCoverUrl(identity.Generation, waitingPackage, administration) is { } waitingCoverUrl)
                {
                    coverUrl = waitingCoverUrl;
                    var coverHash = WaitingPublicCoverHash(waitingPackage, administration);
                    var coverItem = new TabletReaderManifestItem
                    {
                        Path = coverUrl,
                        ContentHash = coverHash,
                    };
                    items.Add(ReaderManifestItem(activeContent, coverItem, imageScaler));
                }

                // 仅复用手册页，严禁返回角色本与真相页。
                foreach (var item in activeContent.GetReaderManifestItems(
                             roleId: string.Empty,
                             maxRoleSourcePage: 0,
                             includeRoleTruthPages: false))
                {
                    if (!item.Path.StartsWith("/tablet/handbook/source/", StringComparison.Ordinal))
                    {
                        continue;
                    }
                    items.Add(ReaderManifestItem(activeContent, item, imageScaler, roleId: null, contentBoxCache));
                }

                var activePackage = (activeContent is SwitchableTabletContent sc ? sc.Snapshot.Inner : activeContent) as PackageTabletContent;

                // 仅返回不需要授权标记的普通线索卡。
                foreach (var card in state.CardsForSession(key))
                {
                    if (!card.IsAvailable
                        || activeContent.RequiresCardGrant(card.CardId)
                        || activePackage?.CardRequiresGrantInManifest(card.CardId) == true)
                    {
                        continue;
                    }

                    var escaped = Uri.EscapeDataString(card.CardId);
                    if (activeContent.TryGetCardContentHash(card.CardId, TabletCardSide.Front, out var frontHash))
                    {
                        items.Add(ReaderManifestItem(activeContent, new TabletReaderManifestItem
                        {
                            Path = $"/tablet/cards/{escaped}/front",
                            ContentHash = frontHash,
                        }, imageScaler));
                    }

                    if (card.HasBack
                        && activeContent.TryGetCardContentHash(card.CardId, TabletCardSide.Back, out var backHash))
                    {
                        items.Add(ReaderManifestItem(activeContent, new TabletReaderManifestItem
                        {
                            Path = $"/tablet/cards/{escaped}/back",
                            ContentHash = backHash,
                        }, imageScaler));
                    }
                }

                return Results.Json(new
                {
                    sessionId = liveId,
                    generation = identity.Generation,
                    storyTitle = activeContent.StoryTitle,
                    storyId = activeContent.StoryId,
                    packageId = activePackage?.PackageId,
                    gameId = activeContent.GameId,
                    publicCoverUrl = coverUrl,
                    publicHandbookPageCount = activeContent.PublicHandbookPageCount,
                    items,
                });
            }, context.RequestAborted);
        });

        // 平板离线清单：列出已认领角色可下载的阅读资源与内容版本。
        // 版本只由原件哈希与输出规格决定，电脑重启、换局、换地址都不影响；清单不包别的角色的页。
        app.MapGet("/tablet/reader/manifest", async (TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            return await InvokeWithLiveSessionAsync<IResult>(source, (liveId, liveTruthUnlocked) =>
            {
                var identity = state.CaptureTaskIdentity(liveId, key);
                if (!state.TryGetRoleBookSnapshot(key, out var role, out var activeContent, out var book, out var openedPages, out _, out _)
                    || role.RoleId != identity.RoleId)
                {
                    return Results.NotFound();
                }

                var maxRoleSourcePage = Math.Max(openedPages, book.CoverPageOffset);
                var items = new List<object>();
                foreach (var item in activeContent.GetReaderManifestItems(
                             role.RoleId,
                             maxRoleSourcePage: maxRoleSourcePage,
                             includeRoleTruthPages: true))
                {
                    items.Add(ReaderManifestItem(activeContent, item, imageScaler, role.RoleId, contentBoxCache));
                }

                foreach (var card in state.CardsForSession(key))
                {
                    if (!card.IsAvailable) continue;
                    var escaped = Uri.EscapeDataString(card.CardId);
                    if (activeContent.TryGetCardContentHash(card.CardId, TabletCardSide.Front, out var frontHash))
                    {
                        items.Add(ReaderManifestItem(activeContent, new TabletReaderManifestItem
                        {
                            Path = $"/tablet/cards/{escaped}/front",
                            ContentHash = frontHash,
                        }, imageScaler));
                    }

                    if (card.HasBack
                        && activeContent.TryGetCardContentHash(card.CardId, TabletCardSide.Back, out var backHash))
                    {
                        items.Add(ReaderManifestItem(activeContent, new TabletReaderManifestItem
                        {
                            Path = $"/tablet/cards/{escaped}/back",
                            ContentHash = backHash,
                        }, imageScaler));
                    }
                }

                // 整本的版心从全本均匀抽几页量，和拆到哪页无关，不然边拆书的形状边变。只有框，没有内容。
                var rolePages = activeContent.GetReaderManifestItems(role.RoleId)
                    .Where(item => item.Path.StartsWith("/tablet/role/source/", StringComparison.Ordinal))
                    .Skip(book.CoverPageOffset).ToArray();
                var step = Math.Max(1, (rolePages.Length + 11) / 12);
                var roleBoxes = rolePages.Where((_, index) => index % step == 0)
                    .Select(item => ResolveContentBox(activeContent, item, imageScaler, role.RoleId, contentBoxCache))
                    .OfType<PageContentBox>().Where(box => box.IsValid)
                    .Select(box => new { x = box.X, y = box.Y, width = box.Width, height = box.Height }).ToArray();

                if (!state.IsTaskIdentityCurrent(identity, key, liveId)) return Results.Conflict();
                return Results.Json(new
                {
                    sessionId = liveId,
                    generation = identity.Generation,
                    roleId = role.RoleId,
                    roleBoxes,
                    storyTitle = activeContent.StoryTitle,
                    storyId = activeContent.StoryId,
                    gameId = activeContent.GameId,
                    items,
                });
            }, context.RequestAborted);
        });

        // 清单项：版本号只看原件内容与输出规格；要大小时只查已落盘的缩图长度，不为算大小去现做缩放。
        static object ReaderManifestItem(
            ITabletContent content,
            TabletReaderManifestItem item,
            ITabletImageScaler? imageScaler,
            string? roleId = null,
            PageContentBoxCache? contentBoxCache = null)
        {
            var scaled = imageScaler is not null;
            long? size = null;
            if (!scaled)
            {
                size = item.OriginalSize;
            }
            else if (imageScaler!.TryGetCachedTabletJpegLength(
                         item.ContentHash, content.TabletSizedCacheDirectory, out var cachedLength))
            {
                size = cachedLength;
            }

            var version = TabletReaderManifestVersions.Resolve(item.ContentHash, scaled);
            var contentBox = ResolveContentBox(content, item, imageScaler, roleId, contentBoxCache);
            if (contentBox is { IsValid: true } box)
            {
                return new
                {
                    path = item.Path,
                    version,
                    size,
                    contentBox = new
                    {
                        x = box.X,
                        y = box.Y,
                        width = box.Width,
                        height = box.Height,
                    },
                };
            }

            return new
            {
                path = item.Path,
                version,
                size,
            };
        }

        static PageContentBox? ResolveContentBox(
            ITabletContent content,
            TabletReaderManifestItem item,
            ITabletImageScaler? imageScaler,
            string? roleId,
            PageContentBoxCache? contentBoxCache)
        {
            if (item.ContentBox is { IsValid: true } precomputed)
            {
                return precomputed;
            }

            if (contentBoxCache is null)
            {
                return null;
            }

            const string RolePrefix = "/tablet/role/source/";
            const string HandbookPrefix = "/tablet/handbook/source/";
            var isRolePage = item.Path.StartsWith(RolePrefix, StringComparison.Ordinal);
            var isHandbookPage = !isRolePage && item.Path.StartsWith(HandbookPrefix, StringComparison.Ordinal);
            if (!isRolePage && !isHandbookPage)
            {
                return null;
            }

            var cacheDir = content.TabletSizedCacheDirectory;
            if (contentBoxCache.TryGetCached(item.ContentHash, cacheDir, out var cached))
            {
                return cached;
            }

            if (imageScaler is null)
            {
                return null;
            }

            var pageText = isRolePage
                ? item.Path[RolePrefix.Length..]
                : item.Path[HandbookPrefix.Length..];
            if (!int.TryParse(pageText, out var pageNumber) || pageNumber < 1)
            {
                return null;
            }

            if (isRolePage && string.IsNullOrEmpty(roleId))
            {
                return null;
            }

            return contentBoxCache.GetOrCompute(item.ContentHash, cacheDir, () =>
            {
                var found = isRolePage
                    ? content.TryGetRoleSourcePage(roleId!, pageNumber, out var bytes, out _)
                    : content.TryGetHandbookPage(pageNumber, out bytes, out _);
                if (!found || bytes.Length == 0)
                {
                    return null;
                }

                if (!imageScaler.TryDecodeGrayscale(bytes, maxLongEdge: 600, out var luminance, out var width, out var height))
                {
                    return null;
                }

                return PageContentBox.Detect(luminance, width, height);
            });
        }

        // PDF 导出是独立的全页访问能力。普通阅读接口及逐页拆封规则保持不变。
        // 首次请求固定任务身份与页数，后续每页及最终校验必须携带完整身份。
        app.MapGet("/tablet/role/export", async (TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            return await InvokeWithAuthoritativeSessionAsync<IResult>(source, liveId =>
            {
                var snapshot = CaptureRoleExport(state, context, key, liveId);
                if (snapshot.Content is null || !MatchesRoleExport(context, snapshot.Identity, requireFull: false))
                    return RoleExportStale();
                return Results.Json(new
                {
                    sessionId = snapshot.Identity.SessionId,
                    generation = snapshot.Identity.Generation,
                    roleId = snapshot.Identity.RoleId,
                    claimEpoch = snapshot.Identity.ClaimEpoch,
                    transitionEpoch = snapshot.Identity.TransitionEpoch,
                    instanceId = snapshot.Identity.InstanceId,
                    pageCount = snapshot.Count,
                    gameId = snapshot.Content.GameId,
                    roleVersions = snapshot.Content.GetReaderManifestItems(snapshot.Identity.RoleId!)
                        .Where(item => item.Path.StartsWith("/tablet/role/source/", StringComparison.Ordinal))
                        .Select(item => TabletReaderManifestVersions.Resolve(item.ContentHash, imageScaler is not null)).ToArray(),
                });
            }, context.RequestAborted);
        });

        app.MapGet("/tablet/role/export/{page:int}", async (int page, TabletSpikeState state, IPublicFeedSource source, HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null) return Results.Unauthorized();
            var snapshot = await InvokeWithAuthoritativeSessionAsync(source,
                liveId => CaptureRoleExport(state, context, key, liveId), context.RequestAborted);
            if (snapshot.Content is null || !MatchesRoleExport(context, snapshot.Identity, requireFull: true))
                return RoleExportStale();
            if (page < 1 || page > snapshot.Count) return Results.NotFound();

            // R2：角色本导出 PDF 必须允许导出本人角色本的全部页（含未翻开页）。
            // 原稿读取和哈希校验走既有实现，且不持有全局状态锁或 UI Dispatcher。
            var (found, bytes, contentType) = await snapshot.Content.TryGetRoleSourcePageAsync(
                snapshot.Identity.RoleId!,
                page,
                context.RequestAborted);
            var current = await InvokeWithAuthoritativeSessionAsync(source,
                liveId => CaptureRoleExport(state, context, key, liveId), context.RequestAborted);
            if (snapshot.Identity != current.Identity || !ReferenceEquals(snapshot.Content, current.Content))
                return RoleExportStale();
            return found ? Results.File(bytes, contentType) : Results.NotFound();
        });

        MapHandbookAndTruthEndpoints(app, InvokeWithAuthoritativeSessionAsync<(TabletTaskIdentity Identity, ITabletContent? Content)>, imageScaler);
        MapActionEndpoints(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>);
        MapWhisperEndpoints(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>);
        MapSharedBoardEndpoints(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>);
        MapSubmissionEndpoints(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>);
        MapAudioEndpoint(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>,
            InvokeWithAuthoritativeSessionAsync<bool>, transcribe);
        MapAudioCueEndpoints(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>,
            InvokeWithAuthoritativeSessionAsync<bool>);
        MapRecordingEndpoint(app, InvokeWithAuthoritativeSessionAsync<TabletTaskIdentity>);
        app.MapGet("/tablet/events", (TabletEventStream stream, HttpContext context) => stream.StreamAsync(context));
        MapAdminTakeoverEndpoints(app);
        if (administration is not null) MapAdministrationEndpoints(app);

        // 停止主持朗读。
        app.MapPost("/tablet/say/stop", (TabletSpeechService service, TabletEventStream events, HttpContext context) =>
        {
            var stopped = service.Stop(TabletSessions.KeyFor(context), out var failure);
            if (TryMapSpeechControlFailure(failure) is { } authFailure)
            {
                return authFailure;
            }

            if (stopped)
            {
                events.PublishEvent("state");
            }
            return Results.Json(new { stopped });
        });

        app.MapPost("/tablet/say/pause", (TabletSpeechService service, TabletEventStream events, HttpContext context) =>
        {
            var ok = service.Pause(TabletSessions.KeyFor(context), out var failure, out var paused);
            if (TryMapSpeechControlFailure(failure) is { } authFailure)
            {
                return authFailure;
            }

            if (!ok)
            {
                return Results.Json(new { ok = false, code = "NOT_SPEAKING", message = "当前没有正在朗读的内容" });
            }

            events.PublishEvent("state");
            return Results.Json(new { ok = true, paused });
        });

        app.MapPost("/tablet/say/resume", (TabletSpeechService service, TabletEventStream events, HttpContext context) =>
        {
            var ok = service.Resume(TabletSessions.KeyFor(context), out var failure, out var paused);
            if (TryMapSpeechControlFailure(failure) is { } authFailure)
            {
                return authFailure;
            }

            if (!ok)
            {
                return Results.Json(new { ok = false, code = "NOT_SPEAKING", message = "当前没有正在朗读的内容" });
            }

            events.PublishEvent("state");
            return Results.Json(new { ok = true, paused });
        });

        app.MapPost("/tablet/say/replay", async (
            TabletSpeechService service,
            TabletSpikeState state,
            IPublicFeedSource source,
            TabletEventStream events,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            var identity = key is not null && source is IAuthoritativeSessionSource
                ? await InvokeWithAuthoritativeSessionAsync(source,
                    liveId => state.CaptureTaskIdentity(liveId, key), context.RequestAborted)
                : null;
            ReplaySayRequest? request = null;
            try
            {
                request = await context.Request.ReadFromJsonAsync<ReplaySayRequest>(UiJson, context.RequestAborted);
            }
            catch
            {
                // 缺失或无效 JSON 按空消息 ID 处理。
            }

            var result = await service.ReplayAsync(
                key,
                request?.SessionId,
                request?.Generation,
                request?.RoleId,
                request?.MessageId,
                identity,
                context.RequestAborted);
            if (result.HttpStatus == 200)
            {
                events.PublishEvent("state");
                return Results.Json(new { ok = true }, UiJson);
            }

            return Results.Json(
                new { ok = false, code = result.CodeText, message = result.Message },
                statusCode: result.HttpStatus,
                options: UiJson);
        });

        // 公开消息：按序号取。断线重连时带着上次的序号来要，就只拿新的。
        // 没有浏览器会话就拒绝：平板必须先加入这一局，不能凭猜来读。
        app.MapGet("/tablet/public", async (IPublicFeedSource source, TabletSpikeState state, TabletSpeechService speechService, HttpContext context) =>
        {
            if (TabletSessions.KeyFor(context) is null)
            {
                return Results.Unauthorized();
            }

            if (!TryParseAfter(context, out var after))
            {
                return Results.BadRequest();
            }

            // 真实桌面在 Dispatcher 边界捕获对局身份；静态/测试源没有权威接口时，
            // 至少在异步读之前固定代次，读完再使用数据源实际返回的对局 ID。
            var initialGeneration = state.ContentGeneration;
            var initialIdentity = source is IAuthoritativeSessionSource authoritative
                ? await authoritative.InvokeWithCurrentSessionAsync(
                    liveId => state.CaptureTaskIdentity(liveId), context.RequestAborted)
                : null;
            var snapshot = await source.ReadAsync(after, context.RequestAborted);
            var (liveIdentity, cardViews) = await InvokeWithAuthoritativeSessionAsync(
                source,
                liveId => state.CapturePublicTaskState(liveId),
                context.RequestAborted);
            var expectedIdentity = initialIdentity ?? new TabletTaskIdentity(snapshot.SessionId, initialGeneration);
            var isTransitioning = state.Content is SwitchableTabletContent { IsTransitioning: true };
            var resyncRequired = expectedIdentity != liveIdentity
                || !string.Equals(snapshot.SessionId, liveIdentity.SessionId, StringComparison.Ordinal)
                || state.StoryState != TabletStoryState.Ready
                || isTransitioning;
            if (resyncRequired)
            {
                // 即使重开沿用相同存档 ID，也绝不把上一代消息标成新代消息。
                // 旧客户端仍可按代次和游标 0 重拉，新客户端还可识别显式重同步信号。
                snapshot = new PublicFeedSnapshot
                {
                    SessionId = liveIdentity.SessionId,
                    Messages = [],
                    NextSequence = 0,
                };
            }
            else
            {
                var lastSeq = snapshot.Messages.Count > 0 ? snapshot.Messages[^1].Sequence : -1L;
                var publicEtag = ComputeShortTag("pub", $"{snapshot.SessionId}|{liveIdentity.Generation}|{liveIdentity.TransitionEpoch}|{liveIdentity.InstanceId}|{snapshot.PhaseId}|{snapshot.PhaseTitle}|{after}|{snapshot.NextSequence}|{snapshot.Messages.Count}|{lastSeq}|{speechService.HostBusy}|{speechService.HostSpeaking}|{speechService.HostPaused}|{speechService.MentionOnly}|{string.Join(',', speechService.Asking)}|{state.CardViewsVersion}");
                if (TryReturnNotModified(context, publicEtag))
                {
                    return Results.StatusCode(StatusCodes.Status304NotModified);
                }
            }

            return Results.Json(new
            {
                sessionId = snapshot.SessionId,
                generation = liveIdentity.Generation,
                resyncRequired,
                transitioning = isTransitioning,
                phase = new { id = snapshot.PhaseId, title = snapshot.PhaseTitle },
                messages = snapshot.Messages.Select(m => new WirePublicMessage(
                    m.Sequence,
                    m.MessageId,
                    m.Author.ToString(),
                    m.Kind.ToString(),
                    m.Text,
                    m.CreatedAt.ToString("O"),
                    m.Blocks,
                    m.HostModelLabel)),
                nextSequence = snapshot.NextSequence,
                host = new { busy = speechService.HostBusy, speaking = speechService.HostSpeaking, paused = speechService.HostPaused, mentionOnly = speechService.MentionOnly, asking = speechService.Asking },
                cardViews,
            }, UiJson);
        });

        app.MapGet("/tablet/ui", async (
            ITabletUiSource ui,
            ITabletContent activeRootContent,
            TabletSpikeState state,
            TabletSpeechService speechService,
            HttpContext context) =>
        {
            var key = TabletSessions.KeyFor(context);
            if (key is null)
            {
                return Results.Unauthorized();
            }

            if (!TryParseAfter(context, out var after, out var hasAfter)
                || !TryParseIncludeMessages(context, hasAfter, out var includeMessages))
            {
                return Results.BadRequest();
            }

            var initialGeneration = state.ContentGeneration;
            var initialIdentity = source is IAuthoritativeSessionSource authoritative
                ? await authoritative.InvokeWithCurrentSessionAsync(
                    liveId => state.CaptureTaskIdentity(liveId), context.RequestAborted)
                : null;
            var projection = await ui.ReadAsync(after, speechService.HostBusy, speechService.HostSpeaking, includeMessages, context.RequestAborted);
            var result = await InvokeWithAuthoritativeSessionAsync<IResult>(
                source,
                liveId =>
                {
                    var identity = state.CaptureTaskIdentity(liveId);
                    if ((initialIdentity is not null && initialIdentity != identity) ||
                        (initialIdentity is null && initialGeneration != identity.Generation) ||
                        (initialIdentity is not null && projection is not null && projection.SessionId != identity.SessionId))
                    {
                        return Results.Json(new { resyncRequired = true, transitioning = state.Content is SwitchableTabletContent { IsTransitioning: true } });
                    }
                    if (projection is null || state.StoryState != TabletStoryState.Ready ||
                        state.Content is SwitchableTabletContent switching && switching.IsTransitioning)
                    {
                        return Results.Json(new { ok = false, code = "NOT_READY", message = "等待主持人开始这一局" }, statusCode: 404);
                    }

                    var sessionStarted = projection.State is "Playing" or "Paused" or "Revealed" or "Completed";
                    state.SetSessionStarted(projection.SessionId, sessionStarted, liveId);
                    var innerContent = activeRootContent is SwitchableTabletContent sw && sw.Snapshot.Inner is { } inner
                        ? inner
                        : activeRootContent;
                    var enrichedBase = projection with { ContentGeneration = identity.Generation };
                    var isAdmin = state.IsAdmin(key);
                    var adminIds = state.AdminRoles.ToHashSet(StringComparer.Ordinal);
                    var adminNames = innerContent.Roles.Where(r => adminIds.Contains(r.RoleId))
                        .Select(r => r.DisplayName).ToArray();
                    var enriched = enrichedBase with
                    {
                        AdminRoleNames = adminNames,
                        CanOverrideCheckpointGate = isAdmin && projection.CanOverrideCheckpointGate,
                        Controls = isAdmin ? projection.Controls : [],
                        HostActions = isAdmin ? projection.HostActions : null,
                        HostPaused = speechService.HostPaused,
                        Messages = includeMessages ? enrichedBase.Messages : [],
                        NextSequence = includeMessages ? enrichedBase.NextSequence : 0,
                        PublicGuideCount = innerContent.PublicHandbookPageCount,
                        ReviewUnlocked = true,
                        ReviewPageCount = innerContent.TruthPageCount,
                    };
                    if (identity != state.CaptureTaskIdentity(liveId))
                    {
                        return Results.Json(new { resyncRequired = true, transitioning = state.Content is SwitchableTabletContent { IsTransitioning: true } });
                    }

                    var messageKey = includeMessages
                        ? $"{after}:{enriched.NextSequence}:{enriched.Messages.Count}:{(enriched.Messages.Count > 0 ? enriched.Messages[^1].Sequence : -1L)}"
                        : string.Empty;
                    var controlsKey = string.Join(';', enriched.Controls.Select(c => $"{(int)c.Kind}:{(c.Visible ? 1 : 0)}:{(c.Enabled ? 1 : 0)}:{c.Label}"));
                    var cursor = enriched.CuePlaybackCursor;
                    var cursorKey = cursor is null
                        ? string.Empty
                        : $"{cursor.PhaseId}:{cursor.CurrentIndex}:{(int)cursor.PlayheadStatus}:{cursor.CommittedSpeechIndices.Count}:{cursor.LastError}";
                    var countdownKey = enriched.Countdown?.TransitionKey() ?? string.Empty;
                    var hostActionsKey = enriched.HostActions is { } ha
                        ? $"{ha.Opening}:{ha.AskStatus}:{ha.AskRules}:{ha.Replay}:{ha.ConfirmCorrection}:{ha.DismissCorrection}:{ha.CorrectionId}:{ha.CorrectionText}"
                        : string.Empty;
                    var etag = ComputeShortTag("ui", string.Join('|',
                        identity.SessionId,
                        identity.Generation,
                        identity.TransitionEpoch,
                        identity.InstanceId,
                        enriched.SessionId,
                        enriched.Revision,
                        enriched.PaletteOverrides?.ToString() ?? string.Empty,
                        enriched.HostModelLabel ?? string.Empty,
                        enriched.State,
                        enriched.PhaseId,
                        enriched.Hint ?? string.Empty,
                        includeMessages,
                        messageKey,
                        enriched.HostBusy,
                        enriched.HostSpeaking,
                        enriched.HostPaused,
                    isAdmin,
                    JsonSerializer.Serialize(adminNames),
                    enriched.RemainingCheckpoints,
                    JsonSerializer.Serialize(enriched.RemainingCheckpointLabels),
                    JsonSerializer.Serialize(enriched.PhaseNewClueGroups ?? []),
                    enriched.CanAdvanceNow,
                    enriched.CanOverrideCheckpointGate,
                        enriched.PublicGuideCount,
                        enriched.ReviewUnlocked,
                        enriched.ReviewPageCount,
                        enriched.RevealedTexts?.Count ?? -1,
                        (int)enriched.HostAutonomyMode,
                        cursorKey,
                        countdownKey,
                        hostActionsKey,
                        controlsKey));
                    if (TryReturnNotModified(context, etag))
                    {
                        return Results.StatusCode(StatusCodes.Status304NotModified);
                    }

                    context.Response.Headers.ETag = etag;
                    var payloadBytes = JsonSerializer.SerializeToUtf8Bytes(enriched, UiJson);
                    return Results.Bytes(payloadBytes, "application/json; charset=utf-8");
                },
                context.RequestAborted);

            return result;
        });

        return app;
    }

    /// <summary>从 Cookie 解析本人角色；没有会话或没有认领时返回 null。</summary>
    private static TabletRole? SessionRole(TabletSpikeState state, HttpContext context) =>
        SessionRoleWithContent(state, context, out _);

    private static TabletRole? SessionRoleWithContent(TabletSpikeState state, HttpContext context, out ITabletContent activeContent)
    {
        activeContent = state.Content;
        var key = TabletSessions.KeyFor(context);
        if (key is null)
        {
            return null;
        }

        if (state.Content is SwitchableTabletContent switchable)
        {
            var snap = switchable.Snapshot;
            if (snap.State != TabletStoryState.Ready || snap.Inner is null)
            {
                return null;
            }

            activeContent = snap.Inner;
        }

        var roleId = state.Session(key).RoleId;
        return roleId is null
            ? null
            : activeContent.RoleBooks.ContainsKey(roleId)
                ? activeContent.Roles.FirstOrDefault(r => r.RoleId == roleId)
                : null;
    }

    private static (TabletTaskIdentity Identity, ITabletContent? Content, int Count) CaptureRoleExport(
        TabletSpikeState state, HttpContext context, string key, string liveId)
    {
        var identity = state.CaptureTaskIdentity(liveId, key);
        var role = SessionRoleWithContent(state, context, out var content);
        if (role is null || role.RoleId != identity.RoleId ||
            !state.IsTaskIdentityCurrent(identity, key, liveId, requireLiveSession: true))
            return (identity, null, 0);
        return (identity, content, content.RoleBooks[role.RoleId].SourcePageAssetIds.Count);
    }

    private static bool MatchesRoleExport(HttpContext context, TabletTaskIdentity identity, bool requireFull)
    {
        var q = context.Request.Query;
        if (q["sessionId"].ToString() != identity.SessionId ||
            !int.TryParse(q["generation"], out var generation) || generation != identity.Generation ||
            q["roleId"].ToString() != identity.RoleId)
            return false;

        // 元数据首次读取可不携带服务器生命周期；最后一次元数据复核及所有页必须完全匹配。
        if (!requireFull && !q.ContainsKey("claimEpoch") && !q.ContainsKey("transitionEpoch") && !q.ContainsKey("instanceId"))
            return true;
        return long.TryParse(q["claimEpoch"], out var claimEpoch) && claimEpoch == identity.ClaimEpoch &&
            long.TryParse(q["transitionEpoch"], out var transitionEpoch) && transitionEpoch == identity.TransitionEpoch &&
            q["instanceId"].ToString() == identity.InstanceId;
    }

    private static IResult RoleExportStale() => Results.Json(
        new { ok = false, code = "STALE_SESSION", message = "对局或角色本材料已变化，请重新同步后导出。" },
        statusCode: 409);

    internal static IResult? TryServeCachedScaledImage(
        string verifiedSourceHash,
        ITabletContent? content,
        ITabletImageScaler? scaler,
        HttpContext context,
        bool allowPrivateCache,
        string? cacheControlOverride = null,
        bool isThumb = false)
    {
        if (scaler is null
            || string.IsNullOrWhiteSpace(verifiedSourceHash)
            || string.Equals(context.Request.Query["full"], "1", StringComparison.Ordinal))
        {
            return null;
        }

        var cacheDir = content?.TabletSizedCacheDirectory;
        if (string.IsNullOrWhiteSpace(cacheDir))
        {
            return null;
        }

        var maxLongEdge = isThumb ? TabletImageDefaults.ThumbMaxLongEdge : TabletImageDefaults.MaxLongEdge;
        if (!scaler.TryGetCachedTabletJpegLength(verifiedSourceHash, cacheDir, out var length, maxLongEdge))
        {
            return null;
        }

        var cacheControl = cacheControlOverride ?? (allowPrivateCache ? "private, max-age=3600" : "private, max-age=0, must-revalidate");
        var cachedEtag = TabletImagePipeline.BuildScaledETag(verifiedSourceHash, allowPrivateCache, isThumb);
        if (TryReturnNotModified(context, cachedEtag, cacheControl))
        {
            return Results.StatusCode(StatusCodes.Status304NotModified);
        }

        if (HttpMethods.IsHead(context.Request.Method))
        {
            context.Response.Headers.CacheControl = cacheControl;
            context.Response.Headers.ETag = cachedEtag;
            context.Response.ContentType = "image/jpeg";
            context.Response.ContentLength = length;
            return Results.StatusCode(StatusCodes.Status200OK);
        }

        if (!scaler.TryReadCachedTabletJpeg(verifiedSourceHash, cacheDir, out var cached, maxLongEdge))
        {
            return null;
        }

        context.Response.Headers.CacheControl = cacheControl;
        context.Response.ContentLength = cached.Bytes.Length;
        return Results.File(cached.Bytes, cached.ContentType, entityTag: new EntityTagHeaderValue(cachedEtag));
    }

    internal static bool TryValidateImmutableImageQuery(
        HttpContext context,
        int currentGeneration,
        string? knownSourceHash,
        out bool isImmutableVersioned)
    {
        isImmutableVersioned = false;
        var q = context.Request.Query;
        var genText = q.TryGetValue("generation", out var g1) && !string.IsNullOrWhiteSpace(g1)
            ? g1.ToString()
            : q.TryGetValue("gen", out var g2) && !string.IsNullOrWhiteSpace(g2)
                ? g2.ToString()
                : null;
        if (genText is not null)
        {
            if (!int.TryParse(genText, out var requestedGen) || requestedGen != currentGeneration)
            {
                return false;
            }
            isImmutableVersioned = true;
        }

        var hashText = q.TryGetValue("hash", out var h1) && !string.IsNullOrWhiteSpace(h1)
            ? h1.ToString()
            : null;
        if (hashText is not null)
        {
            if (!string.IsNullOrWhiteSpace(knownSourceHash)
                && !string.Equals(hashText, knownSourceHash, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            isImmutableVersioned = true;
        }

        if (!isImmutableVersioned)
        {
            isImmutableVersioned = (q.TryGetValue("v", out var v) && !string.IsNullOrWhiteSpace(v))
                || (q.TryGetValue("version", out var ver) && !string.IsNullOrWhiteSpace(ver))
                || (q.TryGetValue("etag", out var etag) && !string.IsNullOrWhiteSpace(etag));
        }

        return true;
    }

    internal static string ResolveImageCacheControl(bool allowPrivateCache, bool isImmutableVersioned)
    {
        if (isImmutableVersioned)
        {
            return "private, max-age=31536000, immutable";
        }

        return allowPrivateCache
            ? "private, max-age=3600"
            : "private, max-age=0, must-revalidate";
    }

    internal static bool TryReturnPrecomputedNotModified(
        HttpContext context,
        string knownSourceHash,
        bool isFull,
        bool hasScaler,
        bool allowPrivateCache,
        string? pagePrefix,
        string cacheControl,
        bool isThumb = false)
    {
        if (string.IsNullOrWhiteSpace(knownSourceHash) || context.Request.Headers.IfNoneMatch.Count == 0)
        {
            return false;
        }

        string? candidateTag = null;
        if (!isFull && hasScaler)
        {
            candidateTag = TabletImagePipeline.BuildScaledETag(knownSourceHash, allowPrivateCache, isThumb);
        }
        else if (isFull)
        {
            candidateTag = TabletImagePipeline.BuildFullETag(knownSourceHash, pagePrefix);
        }
        else if (pagePrefix is null)
        {
            candidateTag = $"\"priv:raw:{knownSourceHash.ToLowerInvariant()}\"";
        }

        return candidateTag is not null && TryReturnNotModified(context, candidateTag, cacheControl);
    }

    private static IResult CacheImageWithETag(
        byte[] bytes,
        string contentType,
        string etag,
        string cacheControl,
        HttpContext context)
    {
        if (TryReturnNotModified(context, etag, cacheControl))
        {
            return Results.StatusCode(StatusCodes.Status304NotModified);
        }

        context.Response.Headers.CacheControl = cacheControl;
        context.Response.ContentLength = bytes.Length;
        return Results.File(bytes, contentType, entityTag: new EntityTagHeaderValue(etag));
    }

    internal static string ComputeShortTag(string prefix, string composite)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(composite));
        return $"\"{prefix}:{Convert.ToHexString(hash, 0, 16)}\"";
    }

    internal static bool TryReturnNotModified(HttpContext context, string etag, string? cacheControl = null)
    {
        if (!string.IsNullOrEmpty(cacheControl))
        {
            context.Response.Headers.CacheControl = cacheControl;
        }

        context.Response.Headers.ETag = etag;
        var ifNoneMatch = context.Request.Headers.IfNoneMatch;
        if (ifNoneMatch.Count == 0)
        {
            return false;
        }

        var targetNormalized = etag.StartsWith("W/", StringComparison.OrdinalIgnoreCase)
            ? etag[2..].Trim()
            : etag;
        foreach (var headerValue in ifNoneMatch)
        {
            if (string.IsNullOrWhiteSpace(headerValue))
            {
                continue;
            }

            if (string.Equals(headerValue.Trim(), "*", StringComparison.Ordinal))
            {
                return true;
            }

            foreach (var token in headerValue.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                var normalized = token.StartsWith("W/", StringComparison.OrdinalIgnoreCase)
                    ? token[2..].Trim()
                    : token;
                if (string.Equals(normalized, targetNormalized, StringComparison.Ordinal))
                {
                    return true;
                }
            }
        }

        return false;
    }

    internal static (byte[] Bytes, string ContentType) MaybeScaleImage(
        byte[] bytes,
        string contentType,
        ITabletContent? content,
        ITabletImageScaler? scaler,
        HttpContext context,
        string? knownSourceHash = null)
    {
        if (scaler is null || string.Equals(context.Request.Query["full"], "1", StringComparison.Ordinal))
        {
            return (bytes, contentType);
        }

        var scaled = scaler.ScaleToTabletJpeg(bytes, contentType, content?.TabletSizedCacheDirectory, knownSourceHash);
        return (scaled.Bytes, scaled.ContentType);
    }

    private static IResult CacheImage(byte[] bytes, string contentType, HttpContext context)
    {
        // 鉴权已在端点完成。FileHttpResult 内建 If-None-Match 处理，只有授权后才有 304。
        context.Response.Headers.CacheControl = "private, max-age=3600";
        context.Response.ContentLength = bytes.Length;
        var tag = new EntityTagHeaderValue($"\"{Convert.ToHexString(SHA256.HashData(bytes))}\"");
        return Results.File(bytes, contentType, entityTag: tag);
    }

    private static bool TryParseAfter(HttpContext context, out long after) =>
        TryParseAfter(context, out after, out _);

    private static bool TryParseAfter(HttpContext context, out long after, out bool hasAfter)
    {
        after = 0;
        hasAfter = context.Request.Query.ContainsKey("after");
        if (!hasAfter) return true;
        return long.TryParse(context.Request.Query["after"], out after) && after >= 0;
    }

    private static bool TryParseIncludeMessages(HttpContext context, bool hasAfter, out bool includeMessages)
    {
        includeMessages = hasAfter;
        if (!context.Request.Query.TryGetValue("includeMessages", out var raw)) return true;
        var value = raw.ToString().Trim();
        if (value is "0" || string.Equals(value, "false", StringComparison.OrdinalIgnoreCase))
        {
            includeMessages = false;
            return true;
        }

        if (value is "1" || string.Equals(value, "true", StringComparison.OrdinalIgnoreCase))
        {
            includeMessages = true;
            return true;
        }

        return false;
    }

    private static async Task<(bool Valid, CardViewRequest? Request)> TryReadCardViewRequestAsync(
        HttpRequest request,
        CancellationToken cancellationToken)
    {
        if (request.ContentLength is 0)
        {
            return (false, null);
        }

        try
        {
            var payload = await JsonSerializer.DeserializeAsync<CardViewRequest>(
                request.Body,
                UiJson,
                cancellationToken);
            if (payload is null
                || string.IsNullOrWhiteSpace(payload.SessionId)
                || payload.Generation is not >= 0
                || payload.ExpectedVersion is not >= 0
                || payload.Seen is null)
            {
                return (false, null);
            }

            return (true, payload);
        }
        catch (JsonException)
        {
            return (false, null);
        }
    }

    private sealed record RoundOpenRequest(TabletTaskIdentity? Identity, string? Binding);
    private sealed record StageUnsealRequest(int? TargetPage);
    private sealed record ReadingStageReleaseRequest(int? StageIndex = null, string? RoleId = null);

    private sealed record CardViewRequest(
        bool? Seen,
        bool? ShowBack,
        long? ExpectedVersion,
        string? SessionId,
        int? Generation);

    private static readonly CardInspectRequest DefaultCardInspectRequest = new();

    private static async Task<(bool Valid, CardInspectRequest? Request)> TryReadCardInspectRequestAsync(
        HttpRequest request,
        CancellationToken cancellationToken)
    {
        if (request.ContentLength is 0)
        {
            return (true, DefaultCardInspectRequest);
        }

        using var reader = new StreamReader(request.Body, System.Text.Encoding.UTF8, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
        var raw = await reader.ReadToEndAsync(cancellationToken);
        if (string.IsNullOrWhiteSpace(raw))
        {
            return (true, DefaultCardInspectRequest);
        }

        try
        {
            var payload = JsonSerializer.Deserialize<CardInspectRequest>(raw, UiJson);
            if (payload is null)
            {
                return (true, DefaultCardInspectRequest);
            }

            if (payload.Source is not null && payload.Source is not ("chat" or "whisper" or "cards"))
            {
                return (false, null);
            }

            if (payload.ClaimEpoch is < 0 || payload.Generation is < 0)
            {
                return (false, null);
            }

            return (true, payload);
        }
        catch (JsonException)
        {
            return (false, null);
        }
    }

    private sealed record CardInspectRequest(
        string? Source = null,
        long? ClaimEpoch = null,
        string? SessionId = null,
        int? Generation = null,
        DateTimeOffset? FirstSeenAt = null);

    internal static IReadOnlyList<string>? NormalizeAttachedCards(IReadOnlyList<string>? cardIds, string? cardId)
    {
        if ((cardIds is null || cardIds.Count == 0) && string.IsNullOrWhiteSpace(cardId))
        {
            return null;
        }

        var list = new List<string>();
        if (cardIds is not null)
        {
            foreach (var id in cardIds)
            {
                if (!string.IsNullOrWhiteSpace(id))
                {
                    list.Add(id);
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(cardId))
        {
            list.Add(cardId);
        }

        return list.Count > 0 ? list : null;
    }

    private sealed record WirePublicMessage(
        long Sequence,
        string MessageId,
        string Author,
        string Kind,
        string Text,
        string CreatedAt,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        IReadOnlyList<ChatMessageBlock>? Blocks = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
        string? HostModelLabel = null);

    private sealed record SayRequest(
        string? Text,
        string? SpeakerMode = null,
        string? SessionId = null,
        int? Generation = null,
        string? RoleId = null,
        IReadOnlyList<string>? AttachedCardIds = null,
        string? AttachedCardId = null,
        string? RecordingId = null,
        long? RecordingSeq = null);

    private sealed record ReplaySayRequest(
        string? SessionId = null,
        int? Generation = null,
        string? RoleId = null,
        string? MessageId = null);

    private static async Task<(bool TooLarge, byte[] Bytes)> ReadAvatarBodyWithLimitAsync(
        Stream body,
        int maxBytes,
        CancellationToken cancellationToken)
    {
        using var ms = new MemoryStream();
        var buffer = new byte[64 * 1024];
        var total = 0;
        while (true)
        {
            var read = await body.ReadAsync(buffer, cancellationToken);
            if (read == 0) break;
            total += read;
            if (total > maxBytes)
            {
                return (true, []);
            }
            ms.Write(buffer, 0, read);
        }
        return (false, ms.ToArray());
    }

    private static bool TryGetLoopbackOrigin(string? rawOrigin, out string normalizedOrigin)
    {
        normalizedOrigin = string.Empty;
        if (string.IsNullOrWhiteSpace(rawOrigin)
            || !Uri.TryCreate(rawOrigin.Trim(), UriKind.Absolute, out var uri)
            || (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
            || !uri.IsLoopback
            || uri.UserInfo.Length != 0)
        {
            return false;
        }

        normalizedOrigin = uri.GetLeftPart(UriPartial.Authority);
        return true;
    }

    private static Task<TabletTaskIdentity> CaptureAuthoritativeTaskIdentityAsync(
        IPublicFeedSource source,
        TabletSpikeState state,
        string? key,
        Func<IPublicFeedSource, Func<string, TabletTaskIdentity>, CancellationToken, Task<TabletTaskIdentity>> invokeWithAuthoritativeSessionAsync,
        CancellationToken cancellationToken) =>
        key is not null && source is IAuthoritativeSessionSource
            ? invokeWithAuthoritativeSessionAsync(source, liveId => state.CaptureTaskIdentity(liveId, key), cancellationToken)
            : Task.FromResult(state.CaptureCurrentTaskIdentity(key));

    private static IResult? TryCreateStaleSessionResult(
        string? requestSessionId,
        int? requestGeneration,
        string? requestRoleId,
        TabletTaskIdentity identity,
        string message,
        JsonSerializerOptions? options = null,
        bool forceStale = false)
    {
        var hasClientContext = requestSessionId is not null || requestGeneration is not null || requestRoleId is not null;
        var mismatched = hasClientContext
            && (requestSessionId != identity.SessionId
                || requestGeneration != identity.Generation
                || requestRoleId != identity.RoleId);
        if (!mismatched && !forceStale)
        {
            return null;
        }

        return options is null
            ? Results.Json(new { ok = false, code = "STALE_SESSION", message }, statusCode: StatusCodes.Status409Conflict)
            : Results.Json(new { ok = false, code = "STALE_SESSION", message }, statusCode: StatusCodes.Status409Conflict, options: options);
    }

    private static IResult? TryMapSpeechControlFailure(TabletSayCode failure) => failure switch
    {
        TabletSayCode.NoSessionKey => Results.Json(
            new { ok = false, code = "NO_SESSION_KEY", message = "请先从电脑上的二维码或网址重新打开本页。" },
            statusCode: StatusCodes.Status401Unauthorized),
        TabletSayCode.NoRole => Results.Json(
            new { ok = false, code = "NO_ROLE", message = "请先认领角色" },
            statusCode: StatusCodes.Status403Forbidden),
        _ => null,
    };

    private sealed class NoTabletFlow : ITabletFlow
    {
        public Task<TabletFlowActionResult> ExecuteAsync(
            TabletUiControlKind kind,
            TabletActionContext context,
            string actorLabel,
            CancellationToken cancellationToken) =>
            Task.FromResult(new TabletFlowActionResult(false, "NOT_SUPPORTED", "当前未启用平板流程控制。", 409));

    }
}
