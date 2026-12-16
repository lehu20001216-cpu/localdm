using System.IO;
using System.Reflection;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace LocalDm.Tests;

public sealed class TabletHttpCacheContractTests
{
    private static DefaultHttpContext Context()
    {
        var context = new DefaultHttpContext();
        context.Request.Method = "GET";
        context.RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider();
        context.Response.Body = new MemoryStream();
        return context;
    }

    private static IResult AuthorizedImage(DefaultHttpContext context, byte[] bytes)
    {
        // 只调用端点完成鉴权后所使用的共享响应构造器；实际授权另由端点测试覆盖。
        var method = typeof(TabletWebHost).GetMethod("CacheImage", BindingFlags.NonPublic | BindingFlags.Static);
        Assert.NotNull(method);
        return (IResult)method!.Invoke(null, [bytes, "image/png", context])!;
    }

    [Fact]
    public async Task I001_ImagePrivateCacheAndConditional304()
    {
        byte[] bytes = [137, 80, 78, 71, 13, 10, 26, 10];
        var first = Context();
        try
        {
            await AuthorizedImage(first, bytes).ExecuteAsync(first);
            Assert.Equal(StatusCodes.Status200OK, first.Response.StatusCode);
            Assert.Equal("private, max-age=3600", first.Response.Headers.CacheControl.ToString());
            var etag = first.Response.Headers.ETag.ToString();
            Assert.NotEmpty(etag);

            var second = Context();
            try
            {
                second.Request.Headers.IfNoneMatch = etag;
                await AuthorizedImage(second, bytes).ExecuteAsync(second);
                Assert.Equal(StatusCodes.Status304NotModified, second.Response.StatusCode);
                Assert.Equal("private, max-age=3600", second.Response.Headers.CacheControl.ToString());
                Assert.Equal(0, second.Response.Body.Length);
            }
            finally
            {
                second.Response.Body.Dispose();
                (second.RequestServices as IDisposable)?.Dispose();
            }
        }
        finally
        {
            first.Response.Body.Dispose();
            (first.RequestServices as IDisposable)?.Dispose();
        }
    }
}
