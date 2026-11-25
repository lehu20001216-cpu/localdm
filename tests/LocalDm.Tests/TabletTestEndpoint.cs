using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

/// <summary>让 Kestrel 原子地选取并绑定端口，不提前释放临时监听器。</summary>
internal static class TabletTestEndpoint
{
    public const string ListenUrl = "http://127.0.0.1:0";

    public static async Task<int> StartAsync(WebApplication app, CancellationToken cancellationToken)
    {
        try
        {
            await app.StartAsync(cancellationToken);
            var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()
                ?? throw new InvalidOperationException("测试服务未报告实际监听地址。");
            var bound = new Uri(addresses.Addresses.Single());
            if (bound.Scheme != Uri.UriSchemeHttp || bound.Host != "127.0.0.1" || bound.Port <= 0)
                throw new InvalidOperationException("测试服务未绑定有效的独立回环端口。");
            return bound.Port;
        }
        catch
        {
            await app.DisposeAsync();
            throw;
        }
    }
}
