using System.Runtime.CompilerServices;

namespace LocalDm.UiTests;

internal static class LoopbackOnlyTabletBind
{
    // 测试只在本机监听：绑定全部网卡会让 Windows 防火墙为每个新路径的测试程序弹窗要求点击
    [ModuleInitializer]
    internal static void Init()
    {
        Environment.SetEnvironmentVariable("LOCALDM_TABLET_BIND", "127.0.0.1");
        // 组装真实软件的测试一律用静音 TTS，见 AppComposition.CreateFromContextAsync。
        Environment.SetEnvironmentVariable("LOCALDM_TEST_SILENT", "1");
    }
}
