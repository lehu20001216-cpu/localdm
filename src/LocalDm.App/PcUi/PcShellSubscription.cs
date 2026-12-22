using System.Collections.Specialized;
using System.ComponentModel;
using LocalDm.App.ViewModels;

namespace LocalDm.App.PcUi;

/// <summary>
/// 统一订阅 PcShellCommandRouter.Snapshot 读取的全部 ViewModel 属性、集合与异步状态变化，
/// 供 PcWebViewWindow 与 PcDevWebSocketBridge 共享，彻底替代 500ms 常驻轮询定时器。
/// </summary>
internal sealed class PcShellSubscription : IDisposable
{
    private readonly ShellViewModel _shell;
    private readonly PcShellCommandRouter _router;
    private readonly Action<string?> _notifyChange;
    private readonly PropertyChangedEventHandler _onPropertyChanged;
    private readonly PropertyChangedEventHandler _onMessagePropertyChanged;
    private readonly NotifyCollectionChangedEventHandler _onMessagesChanged;
    private readonly NotifyCollectionChangedEventHandler _onPhaseRailChanged;
    private readonly NotifyCollectionChangedEventHandler _onPhaseConditionsChanged;
    private readonly NotifyCollectionChangedEventHandler _onReleasedMaterialsChanged;
    private readonly NotifyCollectionChangedEventHandler _onNativeModelsChanged;
    private readonly NotifyCollectionChangedEventHandler _onAvailableVoicesChanged;
    private readonly NotifyCollectionChangedEventHandler _onAvailableMicrophonesChanged;
    private readonly NotifyCollectionChangedEventHandler _onTabletAddressesChanged;
    private readonly NotifyCollectionChangedEventHandler _onWizardCollectionChanged;
    private readonly PropertyChangedEventHandler _onShellImportChanged;
    private readonly Action<string> _onRouterStateChanged;
    private readonly HashSet<ChatMessage> _trackedMessages = [];
    private readonly TabletJoinViewModel? _tablet;
    private ImportWizardViewModel? _trackedWizard;
    private bool _disposed;

    public PcShellSubscription(ShellViewModel shell, PcShellCommandRouter router, Action<string?> notifyChange)
    {
        _shell = shell ?? throw new ArgumentNullException(nameof(shell));
        _router = router ?? throw new ArgumentNullException(nameof(router));
        _notifyChange = notifyChange ?? throw new ArgumentNullException(nameof(notifyChange));

        _onPropertyChanged = (_, e) => _notifyChange(e.PropertyName);
        _onMessagePropertyChanged = (_, e) =>
            _notifyChange(string.Equals(e.PropertyName, nameof(ChatMessage.Text), StringComparison.Ordinal)
                ? "MessageText"
                : e.PropertyName ?? "Messages");
        _onMessagesChanged = (_, e) =>
        {
            SyncTrackedMessages(e);
            _notifyChange("Messages");
        };
        _onPhaseRailChanged = (_, _) => _notifyChange(nameof(SessionViewModel.PhaseRail));
        _onPhaseConditionsChanged = (_, _) => _notifyChange(nameof(SessionViewModel.PhaseConditions));
        _onReleasedMaterialsChanged = (_, _) => _notifyChange(nameof(SessionViewModel.ReleasedMaterials));
        _onNativeModelsChanged = (_, _) => _notifyChange(nameof(SetupViewModel.NativeModels));
        _onAvailableVoicesChanged = (_, _) => _notifyChange(nameof(SetupViewModel.AvailableVoices));
        _onAvailableMicrophonesChanged = (_, _) => _notifyChange(nameof(SetupViewModel.AvailableMicrophones));
        _onTabletAddressesChanged = (_, _) => _notifyChange(nameof(TabletJoinViewModel.Addresses));
        _onWizardCollectionChanged = (_, _) => _notifyChange("ImportItems");
        _onRouterStateChanged = prop => _notifyChange(prop);
        _onShellImportChanged = (_, e) =>
        {
            if (e.PropertyName == nameof(ShellViewModel.Import))
            {
                AttachWizard(_shell.Import);
            }
        };

        _shell.PropertyChanged += _onPropertyChanged;
        _shell.PropertyChanged += _onShellImportChanged;
        _shell.Host.PropertyChanged += _onPropertyChanged;
        _shell.Host.Messages.CollectionChanged += _onMessagesChanged;
        foreach (var message in _shell.Host.Messages)
        {
            TrackMessage(message);
        }

        _shell.Host.Session.PropertyChanged += _onPropertyChanged;
        _shell.Host.Session.PhaseRail.CollectionChanged += _onPhaseRailChanged;
        _shell.Host.Session.PhaseConditions.CollectionChanged += _onPhaseConditionsChanged;
        _shell.Host.Session.ReleasedMaterials.CollectionChanged += _onReleasedMaterialsChanged;

        _shell.Setup.PropertyChanged += _onPropertyChanged;
        _shell.Setup.NativeModels.CollectionChanged += _onNativeModelsChanged;
        _shell.Setup.AvailableVoices.CollectionChanged += _onAvailableVoicesChanged;
        _shell.Setup.AvailableMicrophones.CollectionChanged += _onAvailableMicrophonesChanged;

        _shell.Library.PropertyChanged += _onPropertyChanged;
        _tablet = _shell.Library.Tablet;
        if (_tablet is not null)
        {
            _tablet.PropertyChanged += _onPropertyChanged;
            _tablet.Addresses.CollectionChanged += _onTabletAddressesChanged;
        }

        AttachWizard(_shell.Import);
        _router.StateChanged += _onRouterStateChanged;
    }

    private void TrackMessage(ChatMessage message)
    {
        if (_trackedMessages.Add(message))
        {
            message.PropertyChanged += _onMessagePropertyChanged;
        }
    }

    private void UntrackMessage(ChatMessage message)
    {
        if (_trackedMessages.Remove(message))
        {
            message.PropertyChanged -= _onMessagePropertyChanged;
        }
    }

    private void SyncTrackedMessages(NotifyCollectionChangedEventArgs e)
    {
        if (e.Action == NotifyCollectionChangedAction.Reset)
        {
            foreach (var existing in _trackedMessages)
            {
                existing.PropertyChanged -= _onMessagePropertyChanged;
            }
            _trackedMessages.Clear();
            foreach (var message in _shell.Host.Messages)
            {
                TrackMessage(message);
            }
            return;
        }

        if (e.OldItems is not null)
        {
            foreach (var item in e.OldItems)
            {
                if (item is ChatMessage oldMessage)
                {
                    UntrackMessage(oldMessage);
                }
            }
        }

        if (e.NewItems is not null)
        {
            foreach (var item in e.NewItems)
            {
                if (item is ChatMessage newMessage)
                {
                    TrackMessage(newMessage);
                }
            }
        }
    }

    private void AttachWizard(ImportWizardViewModel? wizard)
    {
        if (ReferenceEquals(_trackedWizard, wizard)) return;
        DetachWizard();
        if (wizard is null) return;

        _trackedWizard = wizard;
        wizard.PropertyChanged += _onPropertyChanged;
        wizard.Groups.CollectionChanged += _onWizardCollectionChanged;
        wizard.FlowSteps.CollectionChanged += _onWizardCollectionChanged;
        wizard.LayeringPages.CollectionChanged += _onWizardCollectionChanged;
        wizard.FlowDraftPageOptions.CollectionChanged += _onWizardCollectionChanged;
        wizard.CardGroups.CollectionChanged += _onWizardCollectionChanged;
    }

    private void DetachWizard()
    {
        if (_trackedWizard is not { } wizard) return;
        _trackedWizard = null;
        wizard.PropertyChanged -= _onPropertyChanged;
        wizard.Groups.CollectionChanged -= _onWizardCollectionChanged;
        wizard.FlowSteps.CollectionChanged -= _onWizardCollectionChanged;
        wizard.LayeringPages.CollectionChanged -= _onWizardCollectionChanged;
        wizard.FlowDraftPageOptions.CollectionChanged -= _onWizardCollectionChanged;
        wizard.CardGroups.CollectionChanged -= _onWizardCollectionChanged;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;

        _router.StateChanged -= _onRouterStateChanged;
        DetachWizard();

        _shell.PropertyChanged -= _onPropertyChanged;
        _shell.PropertyChanged -= _onShellImportChanged;
        _shell.Host.PropertyChanged -= _onPropertyChanged;
        _shell.Host.Messages.CollectionChanged -= _onMessagesChanged;
        foreach (var message in _trackedMessages)
        {
            message.PropertyChanged -= _onMessagePropertyChanged;
        }
        _trackedMessages.Clear();

        _shell.Host.Session.PropertyChanged -= _onPropertyChanged;
        _shell.Host.Session.PhaseRail.CollectionChanged -= _onPhaseRailChanged;
        _shell.Host.Session.PhaseConditions.CollectionChanged -= _onPhaseConditionsChanged;
        _shell.Host.Session.ReleasedMaterials.CollectionChanged -= _onReleasedMaterialsChanged;

        _shell.Setup.PropertyChanged -= _onPropertyChanged;
        _shell.Setup.NativeModels.CollectionChanged -= _onNativeModelsChanged;
        _shell.Setup.AvailableVoices.CollectionChanged -= _onAvailableVoicesChanged;
        _shell.Setup.AvailableMicrophones.CollectionChanged -= _onAvailableMicrophonesChanged;

        _shell.Library.PropertyChanged -= _onPropertyChanged;
        if (_tablet is not null)
        {
            _tablet.PropertyChanged -= _onPropertyChanged;
            _tablet.Addresses.CollectionChanged -= _onTabletAddressesChanged;
        }
    }
}
