using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletChatAvatarTests : IDisposable
{
    private readonly StaDispatcherHost _sta = StaDispatcherHost.Start();

    public void Dispose() => _sta.Dispose();

    private static SpikeTabletContent CreateContent(string title = "合成局") =>
        new(new TabletSpikeData
        {
            Roles = [new("r1", "林风"), new("r2", "苏晴"), new("r3", "周宁")],
            Cards = [],
            AssetRoot = Path.GetTempPath(),
            StoryTitle = title,
            RoleBooks = new Dictionary<string, RoleBookText>(),
        });

    private static HttpClient CreateDevice(int port, char id, bool withSecret = true)
    {
        var client = new HttpClient(new HttpClientHandler { UseCookies = false })
        {
            BaseAddress = new Uri($"http://127.0.0.1:{port}"),
        };
        client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string(id, 20));
        if (withSecret)
        {
            client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string(id, 48));
        }
        return client;
    }

    private byte[] CreateJpegWithExif(int width, int height)
    {
        var stride = width * 3;
        var pixels = new byte[stride * height];
        for (var y = 0; y < height; y++)
        {
            for (var x = 0; x < width; x++)
            {
                var idx = y * stride + x * 3;
                pixels[idx] = (byte)(x % 256);
                pixels[idx + 1] = (byte)(y % 256);
                pixels[idx + 2] = 180;
            }
        }

        return _sta.Invoke(() =>
        {
            var bitmap = BitmapSource.Create(width, height, 96, 96, PixelFormats.Rgb24, null, pixels, stride);
            var metadata = new BitmapMetadata("jpg");
            metadata.SetQuery("/app1/ifd/{ushort=274}", (ushort)6);
            using var ms = new MemoryStream();
            var encoder = new JpegBitmapEncoder { QualityLevel = 90 };
            encoder.Frames.Add(BitmapFrame.Create(bitmap, null, metadata, null));
            encoder.Save(ms);
            return ms.ToArray();
        });
    }

    private static byte[] CreateOversizedBmpHeader(int width, int height)
    {
        // Minimal 24-bit BMP header claiming huge pixel dimensions so WIC DelayCreation rejects before decoding.
        var bytes = new byte[54 + 4];
        bytes[0] = (byte)'B';
        bytes[1] = (byte)'M';
        BitConverter.GetBytes(bytes.Length).CopyTo(bytes, 2);
        BitConverter.GetBytes(54).CopyTo(bytes, 10);
        BitConverter.GetBytes(40).CopyTo(bytes, 14);
        BitConverter.GetBytes(width).CopyTo(bytes, 18);
        BitConverter.GetBytes(height).CopyTo(bytes, 22);
        BitConverter.GetBytes((short)1).CopyTo(bytes, 26);
        BitConverter.GetBytes((short)24).CopyTo(bytes, 28);
        return bytes;
    }

    [Fact]
    public async Task Avatar_endpoints_enforce_auth_limits_bad_image_and_dimensions()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var app = TabletWebHost.Create(
            CreateContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            imageScaler: new WicTabletImageScaler());
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var anon = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };
            using var noSecret = CreateDevice(port, 'a', withSecret: false);
            using var wrongSecret = CreateDevice(port, 'a', withSecret: false);
            wrongSecret.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('z', 48));
            using var devA = CreateDevice(port, 'a');

            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.PostAsync("/tablet/avatar?kind=codex", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await noSecret.PostAsync("/tablet/avatar?kind=codex", null, ct)).StatusCode);

            // 未加入且未认领角色时禁止设置头像
            Assert.Equal(HttpStatusCode.Forbidden, (await devA.PostAsync("/tablet/avatar?kind=codex", null, ct)).StatusCode);

            await devA.GetStringAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.Forbidden, (await devA.PostAsync("/tablet/avatar?kind=codex", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await devA.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await wrongSecret.PostAsync("/tablet/avatar?kind=codex", null, ct)).StatusCode);

            // 无效内置参数
            Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar?kind=role&roleId=missing", null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar?kind=unknown", null, ct)).StatusCode);

            // 超过 12 MB 返回 413
            var oversizedBytes = new byte[12 * 1024 * 1024 + 1];
            using (var content13M = new ByteArrayContent(oversizedBytes))
            {
                Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await devA.PostAsync("/tablet/avatar", content13M, ct)).StatusCode);
            }

            // 坏图返回 400
            using (var badContent = new ByteArrayContent([1, 2, 3, 4, 5]))
            {
                Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar", badContent, ct)).StatusCode);
            }

            // 像素超限（>12000 边长 或 >5000 万像素）返回 400
            using (var tooWide = new ByteArrayContent(CreateOversizedBmpHeader(12_001, 100)))
            {
                Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar", tooWide, ct)).StatusCode);
            }
            using (var tooManyPixels = new ByteArrayContent(CreateOversizedBmpHeader(8_000, 7_000)))
            {
                Assert.Equal(HttpStatusCode.BadRequest, (await devA.PostAsync("/tablet/avatar", tooManyPixels, ct)).StatusCode);
            }
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Uploaded_photo_is_cropped_to_256_jpeg_without_exif_served_to_peers_and_updates_etag()
    {
        var ct = TestContext.Current.CancellationToken;
        await using var app = TabletWebHost.Create(
            CreateContent(),
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            imageScaler: new WicTabletImageScaler());
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            using var devA = CreateDevice(port, 'a');
            using var devB = CreateDevice(port, 'b');
            using var anon = new HttpClient(new HttpClientHandler { UseCookies = false })
            {
                BaseAddress = new Uri($"http://127.0.0.1:{port}"),
            };

            await devA.GetStringAsync("/tablet/catalog", ct);
            await devB.GetStringAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, (await devA.PostAsync("/tablet/claim?roleId=r1", null, ct)).StatusCode);

            using var catBeforeRes = await devB.GetAsync("/tablet/catalog", ct);
            Assert.Equal(HttpStatusCode.OK, catBeforeRes.StatusCode);
            var etagBefore = catBeforeRes.Headers.ETag!.Tag;

            using (var notModifiedReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog"))
            {
                notModifiedReq.Headers.IfNoneMatch.Add(EntityTagHeaderValue.Parse(etagBefore));
                using var notModifiedRes = await devB.SendAsync(notModifiedReq, ct);
                Assert.Equal(HttpStatusCode.NotModified, notModifiedRes.StatusCode);
            }

            var sourceJpeg = CreateJpegWithExif(400, 300);
            using var sourceContent = new ByteArrayContent(sourceJpeg);
            using var uploadRes = await devA.PostAsync("/tablet/avatar", sourceContent, ct);
            Assert.Equal(HttpStatusCode.OK, uploadRes.StatusCode);
            using var uploadDoc = JsonDocument.Parse(await uploadRes.Content.ReadAsStringAsync(ct));
            var sha = uploadDoc.RootElement.GetProperty("avatar").GetString()!;
            Assert.Equal(64, sha.Length);

            // ETag 必须变化，且另一台设备能在 avatars 里看到
            using var checkAfterReq = new HttpRequestMessage(HttpMethod.Get, "/tablet/catalog");
            checkAfterReq.Headers.IfNoneMatch.Add(EntityTagHeaderValue.Parse(etagBefore));
            using var catAfterRes = await devB.SendAsync(checkAfterReq, ct);
            Assert.Equal(HttpStatusCode.OK, catAfterRes.StatusCode);
            Assert.NotEqual(etagBefore, catAfterRes.Headers.ETag!.Tag);

            using var catDoc = JsonDocument.Parse(await catAfterRes.Content.ReadAsStringAsync(ct));
            Assert.Equal(sha, catDoc.RootElement.GetProperty("avatars").GetProperty("r1").GetString());

            // 匿名访问头像图片返回 401；另一台已接入设备可取到 256x256 无 EXIF JPEG
            Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync($"/tablet/avatar/{sha}", ct)).StatusCode);
            using var avatarRes = await devB.GetAsync($"/tablet/avatar/{sha}", ct);
            Assert.Equal(HttpStatusCode.OK, avatarRes.StatusCode);
            Assert.Equal("image/jpeg", avatarRes.Content.Headers.ContentType?.MediaType);
            Assert.NotNull(avatarRes.Headers.CacheControl);
            Assert.True(avatarRes.Headers.CacheControl!.Private);
            Assert.Equal(TimeSpan.FromDays(1), avatarRes.Headers.CacheControl.MaxAge);
            Assert.Contains("immutable", avatarRes.Headers.CacheControl.Extensions.Select(e => e.Name));

            var avatarBytes = await avatarRes.Content.ReadAsByteArrayAsync(ct);
            Assert.Equal(sha, Convert.ToHexStringLower(SHA256.HashData(avatarBytes)));

            var (decodedWidth, decodedHeight, orientation) = _sta.Invoke(() =>
            {
                using var ms = new MemoryStream(avatarBytes);
                var decoded = BitmapDecoder.Create(ms, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad).Frames[0];
                var meta = decoded.Metadata as BitmapMetadata;
                return (decoded.PixelWidth, decoded.PixelHeight, meta?.GetQuery("/app1/ifd/{ushort=274}"));
            });
            Assert.Equal(256, decodedWidth);
            Assert.Equal(256, decodedHeight);
            Assert.Null(orientation);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }

    [Fact]
    public async Task Role_avatar_clears_on_release_role_switch_and_story_switch_while_photo_and_codex_persist()
    {
        var ct = TestContext.Current.CancellationToken;
        var switchable = new SwitchableTabletContent();
        switchable.Set(CreateContent("第一本"));

        await using var app = TabletWebHost.Create(
            switchable,
            new EmptyPublicFeedSource(),
            ["--urls", TabletTestEndpoint.ListenUrl],
            Path.GetTempPath(),
            imageScaler: new WicTabletImageScaler());
        var port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();

            using var devA = CreateDevice(port, 'a');
            using var devB = CreateDevice(port, 'b');
            await devA.GetStringAsync("/tablet/catalog", ct);
            await devB.GetStringAsync("/tablet/catalog", ct);
            await devA.PostAsync("/tablet/claim?roleId=r1", null, ct);

            // 1. 选角色头像，释放后清掉
            Assert.Equal(HttpStatusCode.OK, (await devA.PostAsync("/tablet/avatar?kind=role&roleId=r2", null, ct)).StatusCode);
            Assert.Equal("role:r2", state.GetClaimedAvatarsSnapshot()["r1"]);

            state.Release("app-" + new string('a', 20));
            Assert.Empty(state.GetClaimedAvatarsSnapshot());
            await devA.PostAsync("/tablet/claim?roleId=r2", null, ct);
            Assert.Empty(state.GetClaimedAvatarsSnapshot());

            // 2. 选照片：释放后不对外可见且图片端点 404，再次认领后自动恢复
            using var photoContent = new ByteArrayContent(CreateJpegWithExif(120, 120));
            using var up = await devA.PostAsync("/tablet/avatar", photoContent, ct);
            using var upDoc = JsonDocument.Parse(await up.Content.ReadAsStringAsync(ct));
            var sha = upDoc.RootElement.GetProperty("avatar").GetString()!;
            Assert.Equal(HttpStatusCode.OK, (await devB.GetAsync($"/tablet/avatar/{sha}", ct)).StatusCode);

            state.Release("app-" + new string('a', 20));
            Assert.Empty(state.GetClaimedAvatarsSnapshot());
            Assert.Equal(HttpStatusCode.NotFound, (await devB.GetAsync($"/tablet/avatar/{sha}", ct)).StatusCode);

            await devA.PostAsync("/tablet/claim?roleId=r3", null, ct);
            Assert.Equal(sha, state.GetClaimedAvatarsSnapshot()["r3"]);
            Assert.Equal(HttpStatusCode.OK, (await devB.GetAsync($"/tablet/avatar/{sha}", ct)).StatusCode);

            // 3. 选 codex 后换局：换局后重新认领依然保留 codex
            Assert.Equal(HttpStatusCode.OK, (await devA.PostAsync("/tablet/avatar?kind=codex", null, ct)).StatusCode);
            Assert.Equal("codex", state.GetClaimedAvatarsSnapshot()["r3"]);

            switchable.Set(CreateContent("第二本"));
            await Task.Delay(50, ct);
            Assert.Empty(state.GetClaimedAvatarsSnapshot());
            await devA.PostAsync("/tablet/claim?roleId=r1", null, ct);
            Assert.Equal("codex", state.GetClaimedAvatarsSnapshot()["r1"]);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }
}
