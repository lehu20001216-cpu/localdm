using System.Collections;
using System.Windows;

namespace LocalDm.App.Themes;

/// <summary>
/// 深浅配色的运行时开关：Shared.xaml 合并的是它，它按 <see cref="UseLight"/> 从 Palette.Dark / Palette.Light 加载画刷。
/// 每个 View 都自己合并 Shared.xaml（界面测试不走 App.xaml），所以这里追踪所有存活的实例，
/// 运行时调用 <see cref="Apply"/> 即可原地替换键值并刷新全窗口的 DynamicResource，无需重启。
/// </summary>
public sealed class ThemePalette : ResourceDictionary
{
    private static readonly Uri DarkUri = new("pack://application:,,,/LocalDm;component/Themes/Palette.Dark.xaml", UriKind.Absolute);
    private static readonly Uri LightUri = new("pack://application:,,,/LocalDm;component/Themes/Palette.Light.xaml", UriKind.Absolute);
    private static readonly object Sync = new();
    private static readonly List<WeakReference<ThemePalette>> Instances = [];
    private static bool _useLight;

    public static bool UseLight
    {
        get => _useLight;
        set => Apply(value);
    }

    public ThemePalette()
    {
        LoadFromPalette(_useLight);
        lock (Sync)
        {
            Instances.Add(new WeakReference<ThemePalette>(this));
        }
    }

    /// <summary>运行时切换深浅配色并同步所有已打开窗口的标题栏外观。</summary>
    public static void Apply(bool useLight)
    {
        _useLight = useLight;

        List<ThemePalette> live = [];
        lock (Sync)
        {
            for (var i = Instances.Count - 1; i >= 0; i--)
            {
                if (Instances[i].TryGetTarget(out var target))
                {
                    live.Add(target);
                }
                else
                {
                    Instances.RemoveAt(i);
                }
            }
        }

        foreach (var palette in live)
        {
            palette.LoadFromPalette(useLight);
        }

        if (Application.Current?.Dispatcher?.CheckAccess() == true)
        {
            foreach (Window window in Application.Current.Windows)
            {
                MainWindow.UseThemedTitleBar(window);
            }
        }
    }

    private void LoadFromPalette(bool useLight)
    {
        var source = new ResourceDictionary { Source = useLight ? LightUri : DarkUri };
        foreach (DictionaryEntry entry in source)
        {
            this[entry.Key] = entry.Value;
        }
    }
}
