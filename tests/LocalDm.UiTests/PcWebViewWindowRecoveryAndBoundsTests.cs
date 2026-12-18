using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using LocalDm.App;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

public sealed class PcWebViewWindowRecoveryAndBoundsTests
{
    [Fact]
    public Task RetryInitializeAsync_ResetsDocumentReady_AfterNavigationErrorAndProcessFailed() =>
        WpfRunner.RunAsync(async () =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Retry-Test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var window = new PcWebViewWindow(root, Path.Combine(root, "profile"), () => Array.Empty<LibraryPackageRow>(), () => 0);
            try
            {
                var attempt = 0;
                window.InitializeCoreOverrideForTest = _ =>
                {
                    attempt++;
                    if (attempt == 1)
                    {
                        window.SimulateNavigationFailedForTest();
                    }
                    else if (attempt == 2)
                    {
                        window.SimulateNavigationSucceededForTest();
                    }
                    else if (attempt == 3)
                    {
                        window.SimulateNavigationSucceededForTest();
                    }
                    return Task.CompletedTask;
                };

                await window.InitializeBrowserAsync();
                var firstReady = window.DocumentReady;
                Assert.True(firstReady.IsFaulted);
                Assert.True(window.HasInitializationError);

                // Retry after navigation failure creates a fresh DocumentReady task that completes cleanly.
                var recoveredAfterNav = await window.RetryInitializeAsync();
                Assert.True(recoveredAfterNav);
                Assert.False(window.HasInitializationError);
                Assert.NotSame(firstReady, window.DocumentReady);
                Assert.True(window.DocumentReady.IsCompletedSuccessfully);

                // Simulate ProcessFailed faulting DocumentReady, then recover again via RetryInitializeAsync.
                window.SimulateProcessFailedForTest();
                var retriedAfterCrash = await window.RetryInitializeAsync();
                Assert.True(retriedAfterCrash);
                Assert.False(window.HasInitializationError);
                Assert.True(window.DocumentReady.IsCompletedSuccessfully);
            }
            finally
            {
                window.Close();
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        });

    [Fact]
    public Task RetryInitializeAsync_WhenRetryNavigationFailsAgain_KeepsFailureViewAndRecoversOnThirdAttempt() =>
        WpfRunner.RunAsync(async () =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Retry-FailAgain-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var window = new PcWebViewWindow(root, Path.Combine(root, "profile"), () => Array.Empty<LibraryPackageRow>(), () => 0);
            try
            {
                var attempt = 0;
                window.InitializeCoreOverrideForTest = _ =>
                {
                    attempt++;
                    if (attempt <= 2)
                    {
                        window.SimulateNavigationFailedForTest();
                    }
                    else
                    {
                        window.SimulateNavigationSucceededForTest();
                    }
                    return Task.CompletedTask;
                };

                await window.InitializeBrowserAsync();
                var firstGeneration = window.CurrentReadyGenerationForTest;
                var firstReady = window.DocumentReady;
                Assert.True(firstReady.IsFaulted);
                Assert.True(window.HasInitializationError);
                Assert.Equal(Visibility.Visible, window.FailureViewVisibilityForTest);

                // Second attempt fails navigation again -> must return false and keep failure view visible.
                var secondAttempt = await window.RetryInitializeAsync();
                var secondReady = window.DocumentReady;
                Assert.False(secondAttempt);
                Assert.True(window.HasInitializationError);
                Assert.Equal(Visibility.Visible, window.FailureViewVisibilityForTest);
                Assert.NotSame(firstReady, secondReady);
                Assert.True(secondReady.IsFaulted);

                // Third attempt succeeds -> hides failure view and resolves fresh DocumentReady.
                var thirdAttempt = await window.RetryInitializeAsync();
                var thirdReady = window.DocumentReady;
                Assert.True(thirdAttempt);
                Assert.False(window.HasInitializationError);
                Assert.Equal(Visibility.Collapsed, window.FailureViewVisibilityForTest);
                Assert.NotSame(secondReady, thirdReady);
                Assert.True(thirdReady.IsCompletedSuccessfully);

                // Stale callback from the first generation must not pollute the third attempt.
                window.SimulateNavigationFailedForTest(firstGeneration);
                Assert.False(window.HasInitializationError);
                Assert.Equal(Visibility.Collapsed, window.FailureViewVisibilityForTest);
                Assert.True(window.DocumentReady.IsCompletedSuccessfully);
            }
            finally
            {
                window.Close();
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        });

    [Fact]
    public Task RetryInitializeAsync_WhenInitializeThrows_FaultsDocumentReadyAndKeepsFailureView() =>
        WpfRunner.RunAsync(async () =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Retry-Throw-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var window = new PcWebViewWindow(root, Path.Combine(root, "profile"), () => Array.Empty<LibraryPackageRow>(), () => 0);
            try
            {
                window.InitializeCoreOverrideForTest = _ => Task.FromException(new InvalidOperationException("WebView2 runtime missing"));

                var retried = await window.RetryInitializeAsync();
                Assert.False(retried);
                Assert.True(window.HasInitializationError);
                Assert.Equal(Visibility.Visible, window.FailureViewVisibilityForTest);
                Assert.True(window.DocumentReady.IsFaulted);
            }
            finally
            {
                window.Close();
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        });

    [Fact]
    public Task PcWebViewWindowAndMainWindow_ClampBoundsToSmallWorkArea() =>
        WpfRunner.RunAsync(() =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Bounds-Test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var smallWorkArea = new Rect(40, 20, 1024, 720);
            var pcWindow = new PcWebViewWindow(root, Path.Combine(root, "profile"), () => Array.Empty<LibraryPackageRow>(), () => 0);
            var legacyWindow = new MainWindow();
            try
            {
                pcWindow.Width = 1200;
                pcWindow.Height = 800;
                pcWindow.Left = 5000;
                pcWindow.Top = 5000;
                pcWindow.ApplyWorkAreaBounds(smallWorkArea);

                Assert.Equal(1024, pcWindow.Width);
                Assert.Equal(720, pcWindow.Height);
                Assert.Equal(40, pcWindow.Left);
                Assert.Equal(20, pcWindow.Top);

                legacyWindow.Width = 1360;
                legacyWindow.Height = 860;
                legacyWindow.Left = -1000;
                legacyWindow.Top = -1000;
                legacyWindow.ApplyWorkAreaBounds(smallWorkArea);

                Assert.Equal(1024, legacyWindow.Width);
                Assert.Equal(720, legacyWindow.Height);
                Assert.Equal(40, legacyWindow.Left);
                Assert.Equal(20, legacyWindow.Top);
            }
            finally
            {
                pcWindow.Close();
                legacyWindow.Close();
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }

            return Task.CompletedTask;
        });
}
