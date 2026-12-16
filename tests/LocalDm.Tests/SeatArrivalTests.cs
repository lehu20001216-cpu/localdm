using System.IO;
using System.Security.Cryptography;
using LocalDm.Core.Domain;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using LocalDm.Core.Tablet;
using LocalDm.Tablet;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class SeatArrivalTests
{
    [Fact]
    public void Frames_are_square_bounded_and_slots_follow_public_role_order()
    {
        Assert.True(new SeatFrame(.1,.2,.4).TryPixels(500,1000,out var rect));
        Assert.Equal(new PixelRegion(50,200,200,200),rect);
        Assert.False(new SeatFrame(.8,.2,.4).TryPixels(500,1000,out _));
        Assert.False(new SeatFrame(.1,.2,.04).TryPixels(500,1000,out _));
        Assert.False(new SeatFrame(double.NaN,.2,.3).TryPixels(500,1000,out _));
        var seats = LocalDm.App.PcUi.PcSeats.Project(
            [new("r1","甲"), new("r2","乙"), new("r3","丙"), new("r4","丁")],
            ["r4","r2"], ["r3"],
            [new("x","设备甲",true,false,"乙",true,"r2"), new("y","设备乙",false,false,"丁",false,"r4")]);
        Assert.Equal(new[]{"甲","乙","丙","丁"}, seats.Select(s=>s.Name));
        Assert.Equal(new[]{false,true,false,true}, seats.Select(s=>s.Joined));
        Assert.True(seats[1].Admin && seats[1].Online);
        Assert.True(seats[2].Holding && !seats[2].Joined);
        Assert.Equal("设备乙",seats[3].Device);
        Assert.False(seats[3].Online);
    }

    [Fact]
    public void Public_portraits_are_cached_per_story_and_any_missing_or_private_asset_reverts_every_seat()
    {
        var root = Directory.CreateTempSubdirectory("LocalDm-seat-");
        try
        {
            var assets = new Dictionary<string, TabletAsset>();
            var intros = new Dictionary<string, TabletPublicRoleIntroduction>();
            foreach (var id in new[] { "r1", "r2" })
            {
                var bytes = System.Text.Encoding.UTF8.GetBytes(id);
                File.WriteAllBytes(Path.Combine(root.FullName, id + ".jpg"), bytes);
                assets[id] = new TabletAsset
                {
                    AssetId = id, RelativePath = id + ".jpg",
                    Kind = TabletAssetKind.PublicRoleIntroduction, SourceFileId = id,
                    SourceContentHash = new string('b', 64), SourcePageNumber = 1,
                    ContentHash = Convert.ToHexStringLower(SHA256.HashData(bytes)),
                };
                intros[id] = new TabletPublicRoleIntroduction
                {
                    ImageAssetId = id, ApprovedForSelection = true, SeatFrame = new SeatFrame(.1,.2,.4),
                };
            }
            var package = new ScriptPackage
            {
                SchemaVersion = ScriptPackage.CurrentSchemaVersion, PackageId = "seats", Version = "1",
                Title = "合成入座", PlayerCount = 2, ManifestHash = new string('a',64),
                SourceFiles = [], Spans = [], Segments = [], Materials = [], Phases = [],
                Roles = intros.Keys.Select(id=>new RoleIndex {RoleId=id,PrivateMaterialRef="private",SourceSpanIds=[]}).ToArray(),
                Truth = new TruthSection { RevealedSegmentIds = [], PrivateText = "private", IsConfirmedByHuman = false },
                Validation = PackageValidationState.Ready,
                Tablet = TabletManifest.Empty with {Assets=assets, PublicRoleIntroductions=intros},
            };
            var decoded = 0;
            PackageTabletContent Load() => new(package,root.FullName,thumbnail:(raw,frame)=>{
                decoded++;
                return frame.TryPixels(500,1000,out _) ? raw : null;
            });
            var content = Load();
            Assert.Equal(2,decoded);
            foreach (var role in content.Roles)
            {
                Assert.NotNull(role.SeatImage);
                var cached = content.GetSeatImage(role.SeatImage);
                Assert.NotNull(cached);
                Assert.Equal(role.RoleId, System.Text.Encoding.UTF8.GetString(cached));
                Assert.Equal(role.SeatImage, Convert.ToHexStringLower(SHA256.HashData(cached)));
                Assert.Same(cached,content.GetSeatImage(role.SeatImage));
            }
            Assert.Equal(2,decoded);
            Assert.Null(content.GetSeatImage("../private"));
            var original = intros["r2"];
            foreach (var frame in new SeatFrame?[] { null, new(.95,.1,.4),new(0,0,.01) })
            {
                intros["r2"] = original with { SeatFrame=frame };
                Assert.All(Load().Roles, role=>Assert.Null(role.SeatImage));
            }
            intros["r2"] = original with { ApprovedForSelection = false };
            Assert.All(Load().Roles,role=>Assert.Null(role.SeatImage));
            intros["r2"] = original;
            assets["r2"] = assets["r2"] with {Kind=TabletAssetKind.RolePage};
            Assert.All(Load().Roles,role=>Assert.Null(role.SeatImage));
        }
        finally {root.Delete(recursive:true);}
    }

    [Fact]
    public async Task Hold_requires_credentials_and_current_session_expires_and_cannot_reserve_a_seat()
    {
        var ct = TestContext.Current.CancellationToken;
        var content = new SpikeTabletContent(new TabletSpikeData {
            Roles = [new("r1", "甲"), new("r2", "乙"), new("r3","丙"), new("r4","丁")],
            Cards = [], AssetRoot = Path.GetTempPath(), StoryTitle = "入座",
            RoleBooks = new Dictionary<string, RoleBookText>()
        });
        await using var app = TabletWebHost.Create(content, new EmptyPublicFeedSource(), ["--urls", TabletTestEndpoint.ListenUrl], Path.GetTempPath());
        int port = await TabletTestEndpoint.StartAsync(app, ct);
        try
        {
            var state = app.Services.GetRequiredService<TabletSpikeState>();
            HttpClient Device(char id, bool secret = true)
            {
                var client = new HttpClient(new HttpClientHandler { UseCookies = false }) { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
                client.DefaultRequestHeaders.Add(TabletSessions.DeviceHeader, new string(id, 20));
                if (secret) client.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string(id, 48));
                return client;
            }
            using var a = Device('a');
            using var b = Device('b');
            using var missing = Device('c', false);
            const string press = "/tablet/seat-hold?roleId=r2&active=true&token=token0001";
            const string release = "/tablet/seat-hold?roleId=r2&active=false&token=token0001";
            Assert.Equal(HttpStatusCode.Forbidden, (await missing.PostAsync(press, null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await a.PostAsync(press, null, ct)).StatusCode);
            using var catalog = JsonDocument.Parse(await a.GetStringAsync("/tablet/catalog", ct));
            Assert.False(catalog.RootElement.GetProperty("sessionStarted").GetBoolean());
            Assert.DoesNotContain("book", catalog.RootElement.GetProperty("roles").GetRawText(), StringComparison.OrdinalIgnoreCase);
            await b.GetStringAsync("/tablet/catalog", ct);
            using var wrong = Device('a', false);
            wrong.DefaultRequestHeaders.Add(TabletSessions.SecretHeader, new string('z',48));
            Assert.Equal(HttpStatusCode.Forbidden, (await wrong.PostAsync(press,null,ct)).StatusCode);
            Assert.Empty(state.HeldSeats);
            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync(press, null, ct)).StatusCode);
            Assert.Equal(new[]{"r2"}, state.HeldSeats);
            Assert.Empty(state.ClaimedRoles);
            Assert.Equal(HttpStatusCode.TooManyRequests, (await a.PostAsync(press, null, ct)).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await a.PostAsync(release, null, ct)).StatusCode);
            Assert.Empty(state.HeldSeats);
            await Task.Delay(250, ct);
            await a.PostAsync(press.Replace("0001","0002"), null, ct);
            await a.PostAsync(release, null, ct);
            Assert.Single(state.HeldSeats);
            await Task.Delay(2550, ct);
            Assert.Empty(state.HeldSeats);
            await a.PostAsync(press.Replace("0001","0003"), null, ct);
            Assert.Equal(HttpStatusCode.OK, (await b.PostAsync("/tablet/claim?roleId=r2", null, ct)).StatusCode);
            Assert.Empty(state.HeldSeats);
            var race = await Task.WhenAll(a.PostAsync("/tablet/claim?roleId=r4", null, ct), b.PostAsync("/tablet/claim?roleId=r4", null, ct));
            Assert.Single(race, res => res.StatusCode == HttpStatusCode.OK);
            Assert.Single(race, res => res.StatusCode == HttpStatusCode.Conflict);
        }
        finally
        {
            await app.StopAsync(ct);
        }
    }
}
