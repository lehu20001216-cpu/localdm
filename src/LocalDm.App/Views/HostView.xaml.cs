using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using LocalDm.App.Input;
using LocalDm.App.ViewModels;

namespace LocalDm.App.Views;

public partial class HostView : UserControl
{
    private HostViewModel? _host;
    private Window? _window;
    private bool _compactComposer;

    public HostView()
    {
        InitializeComponent();
        SizeChanged += (_, e) => ApplyComposerDensity(e.NewSize.Width < 760);
        DataContextChanged += OnDataContextChanged;
        Loaded += (_, _) => AttachWindowKeys();
        Unloaded += (_, _) =>
        {
            Detach();
            DetachWindowKeys();
        };
    }

    /// <summary>
    /// 按缩放后的可用逻辑宽度切换控制坞密度。窄视口让两个工具组各用整行，
    /// 避免固定比例列使每组分别换成多行；不缩小字号、不隐藏任何命令。
    /// </summary>
    private void ApplyComposerDensity(bool compact)
    {
        if (_compactComposer == compact)
            return;

        _compactComposer = compact;
        UpdateNoticePlacement();
        ComposerArea.Padding = compact ? new Thickness(0, 2, 0, 4) : new Thickness(0, 4, 0, 14);
        ComposerLayout.Margin = compact ? new Thickness(12, 0, 12, 0) : new Thickness(28, 0, 28, 0);
        ComposerDock.Padding = compact ? new Thickness(6, 3, 6, 3) : new Thickness(10, 8, 10, 8);
        ComposerBorder.Padding = compact ? new Thickness(6, 1, 6, 1) : new Thickness(10, 4, 8, 6);
        InputBox.MinHeight = compact ? 24 : 36;
        InputBox.MaxHeight = compact ? 60 : 120;
        InputBox.Padding = compact ? new Thickness(0, 2, 0, 2) : new Thickness(0, 6, 0, 6);

        ComposerTools.Margin = compact ? new Thickness(0, 2, 0, 0) : new Thickness(6, 2, 6, 0);
        Grid.SetColumnSpan(SuggestionBar, compact ? 2 : 1);
        Grid.SetColumn(ComposerFooter, compact ? 0 : 1);
        Grid.SetRow(ComposerFooter, compact ? 1 : 0);
        Grid.SetColumnSpan(ComposerFooter, compact ? 2 : 1);
        ComposerFooter.Margin = compact ? new Thickness(0, 2, 0, 0) : new Thickness(12, 0, 4, 0);

        foreach (var button in new[] { DockReleaseButton, DockAdvanceButton })
        {
            button.MinHeight = compact ? 24 : 36;
            button.Padding = compact ? new Thickness(6, 2, 6, 2) : new Thickness(12, 5, 12, 5);
            button.Margin = compact ? new Thickness(0, 0, 4, 0) : new Thickness(0, 0, 8, 0);
            button.MaxWidth = compact ? 112 : double.PositiveInfinity;
        }

        foreach (var button in new[] { AskStatusButton, AskRulesButton, DockOpeningSpeechButton })
        {
            if (compact)
            {
                button.MinHeight = 24;
                button.Padding = new Thickness(6, 2, 6, 2);
                button.Margin = new Thickness(0, 0, 4, 0);
            }
            else
            {
                button.ClearValue(MinHeightProperty);
                button.ClearValue(Control.PaddingProperty);
                button.ClearValue(MarginProperty);
            }
        }

        ComposerToolDivider.Margin = compact ? new Thickness(0, 0, 4, 0) : new Thickness(0, 0, 8, 0);
        CompactButton.Margin = compact ? new Thickness(0, 0, 4, 0) : new Thickness(0, 0, 6, 0);
        foreach (var button in new[] { DictationButton, StopButton, SendButton })
        {
            button.Width = button.Height = compact ? 26 : 36;
            if (compact)
                button.MinHeight = 26;
            else
                button.ClearValue(MinHeightProperty);
        }
        DictationButton.Margin = compact ? new Thickness(4, 0, 4, 0) : new Thickness(8, 0, 6, 0);
    }

    private void UpdateNoticePlacement()
    {
        // 低视口时，告知与待确认事项参加对话滚动，不挤压固定输入及可见消息区。
        // 复用同一控件及命令，保持数据绑定和原状态门禁；阅读页仍使用外层告知区。
        var inline = _compactComposer && (_host?.ShowConversation ?? true);
        if (inline && ReferenceEquals(HostNotices.Parent, HostWorkspace))
        {
            HostWorkspace.Children.Remove(HostNotices);
            ChatContentStack.Children.Add(HostNotices);
        }
        else if (!inline && ReferenceEquals(HostNotices.Parent, ChatContentStack))
        {
            ChatContentStack.Children.Remove(HostNotices);
            HostWorkspace.Children.Add(HostNotices);
        }
        if (inline && ReferenceEquals(PendingCorrectionNotice.Parent, ComposerLayout))
        {
            ComposerLayout.Children.Remove(PendingCorrectionNotice);
            ChatContentStack.Children.Add(PendingCorrectionNotice);
        }
        else if (!inline && ReferenceEquals(PendingCorrectionNotice.Parent, ChatContentStack))
        {
            ChatContentStack.Children.Remove(PendingCorrectionNotice);
            ComposerLayout.Children.Insert(0, PendingCorrectionNotice);
        }
    }

    private void AttachWindowKeys()
    {
        _window = Window.GetWindow(this);
        if (_window is not null)
        {
            _window.PreviewKeyDown += OnWindowPreviewKeyDown;
            _window.PreviewKeyUp += OnWindowPreviewKeyUp;
        }
    }

    private void DetachWindowKeys()
    {
        if (_window is not null)
        {
            _window.PreviewKeyDown -= OnWindowPreviewKeyDown;
            _window.PreviewKeyUp -= OnWindowPreviewKeyUp;
            _window = null;
        }
    }

    private static bool IsRightAlt(KeyEventArgs e) => (e.Key == Key.System ? e.SystemKey : e.Key) == Key.RightAlt;

    private void OnWindowPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (IsRightAlt(e))
        {
            if (!e.IsRepeat && DataContext is HostViewModel vm && vm.ToggleDictationCommand.CanExecute(null))
            {
                e.Handled = true;
                vm.ToggleDictationCommand.Execute(null);
            }
            else
            {
                e.Handled = true;
            }
        }
    }

    private void OnWindowPreviewKeyUp(object sender, KeyEventArgs e)
    {
        if (IsRightAlt(e))
        {
            e.Handled = true;
        }
    }

    private void OnDataContextChanged(object sender, DependencyPropertyChangedEventArgs e)
    {
        Detach();

        if (e.NewValue is HostViewModel host)
        {
            _host = host;
            host.MessageAppended += OnMessageAppended;
            host.PropertyChanged += OnHostPropertyChanged;

            UpdateNoticePlacement();
            // 切回对话时可能已经积了几条消息：直接停在最新一条。
            ScrollToEnd();
        }
    }

    private void Detach()
    {
        if (_host is null)
        {
            return;
        }

        _host.MessageAppended -= OnMessageAppended;
        _host.PropertyChanged -= OnHostPropertyChanged;
        _host = null;
    }

    private void OnMessageAppended(object? sender, ChatMessage message) => ScrollToEnd();

    /// <summary>
    /// 进行中那一行出现时也要滚到底：它排在对话末尾，
    /// 不滚下去的话主持人看不到「正在回应」，只会以为点了没反应。
    /// </summary>
    private void OnHostPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(HostViewModel.ShowConversation))
            UpdateNoticePlacement();
        if (e.PropertyName is nameof(HostViewModel.IsBusy) or nameof(HostViewModel.ShowMaterials)
            or nameof(HostViewModel.ShowConversation) or nameof(HostViewModel.HasPendingCorrection)
            or nameof(HostViewModel.HasPublicSyncError))
        {
            ScrollToEnd();
        }
    }

    private void ScrollToEnd()
    {
        Dispatcher.BeginInvoke(
            new Action(() => ChatScroll?.ScrollToEnd()),
            DispatcherPriority.ContextIdle);
    }

    private void OnInputPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (DataContext is not HostViewModel vm)
        {
            return;
        }

        // RelayCommand.Execute 不检查 CanExecute：忙的时候按回车会并发进入 SendAsync，
        // 于是同时跑两路模型请求与两段播音。
        if (HostInputController.ShouldSendOnEnter(e) && vm.SendCommand.CanExecute(null))
        {
            e.Handled = true;
            vm.SendCommand.Execute(null);
        }
    }
}
