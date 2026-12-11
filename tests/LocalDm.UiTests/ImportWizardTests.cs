using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using LocalDm.App;
using LocalDm.App.ViewModels;
using LocalDm.App.Views;
using LocalDm.Core.Domain;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Import;

namespace LocalDm.UiTests;

/// <summary>
/// 导入向导的界面验收：② 页不出现图片与识别文字；④ 页把可能剧透的条目藏起来并挡住下一步；
/// 导入完成后剧本库里多出这一本。
///
/// 识别与模型都是假的：这些用例验的是界面，不是 OCR。
/// 剧本文件夹全部在临时目录里现造，不读 stories/、.appdata/、.local/。
/// </summary>
public sealed class ImportWizardTests
{
    /// <summary>假识别在每个页里放的标记：界面上一旦出现它，就是泄露了识别文字。</summary>
    private const string ExtractionMarker = "识别得到的正文标记";

    [Fact]
    public async Task Synthetic_import_logs_a_failed_page_then_successful_retry_without_source_text_or_paths()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var previousLogFolder = LocalDm.Core.Diagnostics.RunLog.Folder;
            var logFolder = Path.Combine(root.Path, "logs");
            LocalDm.Core.Diagnostics.RunLog.Folder = logFolder;
            try
            {
                var dataRoot = Path.Combine(root.Path, "data");
                var packagesDir = Path.Combine(dataRoot, "packages");
                Directory.CreateDirectory(packagesDir);
                var extractor = new FailOnceExtractor();
                var wizard = new ImportWizardViewModel(
                    dataRoot,
                    packagesDir,
                    () => new ScriptImportService(new ScriptImportOptions { DataRoot = dataRoot, Extractor = extractor }),
                    new FlowDrafter(new FakeGateway()),
                    () => "ui-test-model");
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();

                await wizard.ExtractAndDraftAsync();
                Assert.True(wizard.IsFlowStep, wizard.Status);
                await wizard.ExtractAndDraftAsync();
                Assert.True(wizard.IsFlowStep, wizard.Status);

                var log = File.ReadAllText(Directory.GetFiles(logFolder, "run-*.log").Single());
                Assert.Contains("识别完成：3 页有字，1 个文件出错，0 个文件没字；分组 3；失败页 ", log, StringComparison.Ordinal);
                Assert.Matches(@"失败页 G\d+:P1；空白页 无", log);
                Assert.Contains("识别完成：4 页有字，0 个文件出错，0 个文件没字；分组 3；失败页 无；空白页 无", log, StringComparison.Ordinal);
                Assert.DoesNotContain(ExtractionMarker, log, StringComparison.Ordinal);
                Assert.DoesNotContain(root.Path, log, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("组织-1", log, StringComparison.Ordinal);
                Assert.DoesNotContain("张三", log, StringComparison.Ordinal);
                Assert.DoesNotContain("书房", log, StringComparison.Ordinal);
            }
            finally
            {
                LocalDm.Core.Diagnostics.RunLog.Folder = previousLogFolder;
            }
        });
    }

    [Fact]
    public void Editing_flow_row_preserves_scripted_speech_and_its_audio_cues()
    {
        var source = new ScriptFlowStep
        {
            StepId = "opening",
            Title = "开场",
            Kind = ScriptStepKind.Intro,
            SourceRef = "手册第 1 页",
            VerbatimSpeech = "固定原文。",
            ScriptedSequence = [new PlayAudioPerformanceStep { CueId = "door" }],
            AudioCues = [new PhaseAudioCue("door", "sfx", "door.wav")],
            Checkpoints = [new PhaseCheckpoint("cp", "目标", "轻", TopicLabel: "议题")],
            PhaseErrata = ["勘误"],
            PhaseRules = ["规则"],
            Submissions = [new PhaseSubmissionPrompt { SubmissionId = "quiz", Title = "题目", Kind = PhaseSubmissionKind.SecretText }],
        };
        var row = new ImportFlowStepRow
        {
            Source = source,
            Title = source.Title,
            Kind = source.Kind,
        };

        var step = row.ToStep(0);

        Assert.Equal(source.VerbatimSpeech, step.VerbatimSpeech);
        Assert.Equal(source.ScriptedSequence, step.ScriptedSequence);
        Assert.Equal(source.AudioCues, step.AudioCues);
        Assert.Equal(source.Checkpoints, step.Checkpoints);
        Assert.Equal(source.PhaseErrata, step.PhaseErrata);
        Assert.Equal(source.PhaseRules, step.PhaseRules);
        Assert.Equal(source.Submissions, step.Submissions);
    }

    [Fact]
    public async Task Choosing_a_folder_enables_next_and_an_invalid_player_count_disables_it()
    {
        await WpfRunner.RunAsync(() =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var raised = 0;
            wizard.NextCommand.CanExecuteChanged += (_, _) => raised++;

            Assert.False(wizard.NextCommand.CanExecute(null));

            // 按钮只在收到 CanExecuteChanged 时才重新问能不能点：只看 CanExecute 的返回值测不出「一直是灰的」。
            wizard.SetFolder(NewStory(root.Path));
            Assert.True(raised > 0, "选完文件夹后必须通知「下一步」重新判断。");
            Assert.True(wizard.NextCommand.CanExecute(null));

            raised = 0;
            wizard.PlayerCount = 7;
            Assert.True(raised > 0, "改玩家人数后必须通知「下一步」重新判断。");
            Assert.False(wizard.NextCommand.CanExecute(null));
            return Task.CompletedTask;
        });
    }

    [Fact]
    public async Task Folder_page_text_boxes_are_tall_enough_for_their_text()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var view = WizardView(wizard);
            var window = Show(view);
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await WaitForRenderAsync();

                // 写死高度时，内边距一扣，正文只剩中间一条，字被上下裁掉。
                foreach (var name in new[] { "FolderBox", "TitleBox", "PlayerCountBox" })
                {
                    var box = Assert.IsType<TextBox>(view.FindName(name));
                    var needed = box.FontSize * box.FontFamily.LineSpacing
                                 + box.Padding.Top + box.Padding.Bottom
                                 + box.BorderThickness.Top + box.BorderThickness.Bottom;
                    Assert.True(box.ActualHeight + 0.5 >= needed,
                        $"{name} 高 {box.ActualHeight:F1}，放下一行字至少要 {needed:F1}。");
                }
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Group_page_has_no_images_and_shows_no_recognised_text()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();
                Assert.True(wizard.IsGroupsStep);

                // 先跑一次识别，确认识别文字不会漏到 ② 页上。
                await wizard.ExtractAndDraftAsync();
                await wizard.BackAsync();
                Assert.True(wizard.IsGroupsStep);
                await WaitForRenderAsync();

                var texts = CollectTexts(window);
                Assert.Contains(texts, text => text.Contains("组织", StringComparison.Ordinal));
                Assert.DoesNotContain(texts, text => text.Contains(ExtractionMarker, StringComparison.Ordinal));

                // ② 页不能有任何图片控件：缩略图也会剧透。
                Assert.Empty(CollectVisuals<Image>(window));
                ConversationVisualTests.Save(window, "import-groups.png");
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Flow_page_hides_flagged_hints_and_blocks_next_until_rewritten()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();
                await wizard.ExtractAndDraftAsync();
                Assert.True(wizard.IsFlowStep);

                // 起草结果里有一条照抄了真相页：必须被藏起来，且挡住下一步。
                var flagged = wizard.FlowSteps.First(row => row.IsHidden);
                Assert.Equal("这条提示可能含剧情，已隐藏，请重写", flagged.DisplayHint);
                Assert.False(wizard.CanBuild);
                Assert.False(wizard.NextCommand.CanExecute(null));

                // 界面上的文字里不能出现那条被藏起来的原文。
                await WaitForRenderAsync();
                var texts = CollectTexts(window);
                Assert.DoesNotContain(texts, text => text.Contains(TruthSentence, StringComparison.Ordinal));
                Assert.Contains(texts, text => text.Contains("已隐藏", StringComparison.Ordinal));
                ConversationVisualTests.Save(window, "import-flow.png");

                // 重写之后才能继续。
                flagged.Hint = "翻开线索卡，逐张读完。";
                Assert.False(flagged.IsHidden);
                Assert.True(wizard.CanBuild);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Blank_files_are_listed_and_block_building_until_confirmed()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, blankFileId: "书房");
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();
                await wizard.ExtractAndDraftAsync();
                wizard.FlowSteps.First(row => row.IsHidden).Hint = "翻开线索卡，逐张读完。";

                Assert.Contains("书房", wizard.ExtractionIssueText, StringComparison.Ordinal);
                Assert.True(wizard.HasBlankFiles);
                Assert.False(wizard.CanBuild);

                wizard.BlankFilesConfirmed = true;
                Assert.True(wizard.CanBuild);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Flow_page_also_strips_copied_titles_and_conditions()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, new FakeGateway(truthInTitleAndCondition: true));
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();
                await wizard.ExtractAndDraftAsync();

                // 标题、条件是可编辑文本框：照抄真相的原文不能留在界面上，空标题挡住建包。
                await WaitForRenderAsync();
                var texts = CollectTexts(window);
                Assert.DoesNotContain(texts, text => text.Contains(TruthSentence, StringComparison.Ordinal));
                Assert.Contains(wizard.FlowSteps, row => row.Title.Length == 0);
                Assert.Equal(["全员读完"], wizard.FlowSteps[0].Conditions);
                Assert.False(wizard.CanBuild);

                // 补好标题后，条件被删的那步仍要主持人动一下条件才放行：不能静默少条件。
                foreach (var row in wizard.FlowSteps.Where(row => row.Title.Length == 0))
                {
                    row.Title = "补写的标题";
                }

                foreach (var row in wizard.FlowSteps.Where(row => row.IsHidden))
                {
                    row.Hint = "补写的提示";
                }

                var stripped = Assert.Single(wizard.FlowSteps, row => row.ConditionsRemoved);
                Assert.False(wizard.CanBuild);
                stripped.ConditionsText += "\n主持人确认";
                Assert.True(wizard.CanBuild);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Flow_page_rewriting_hidden_hint_notifies_build_command_and_makes_it_executable()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();
                await wizard.ExtractAndDraftAsync();
                Assert.True(wizard.IsFlowStep);

                var flagged = wizard.FlowSteps.First(row => row.IsHidden);
                Assert.False(wizard.CanBuild);
                Assert.False(wizard.BuildCommand.CanExecute(null));

                var buildRaised = 0;
                wizard.BuildCommand.CanExecuteChanged += (_, _) => buildRaised++;

                // 把提示改写成不含真相原文的句子
                flagged.Hint = "翻开线索卡，逐张读完。";

                Assert.True(buildRaised > 0, "把提示改写后，BuildCommand 必须收到 CanExecuteChanged 通知。");
                Assert.False(flagged.IsHidden);
                Assert.True(wizard.CanBuild);
                Assert.True(wizard.BuildCommand.CanExecute(null));
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Groups_page_changing_organizer_to_role_and_back_notifies_next_command()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                await wizard.ScanAsync();
                Assert.True(wizard.IsGroupsStep);

                var organizer = wizard.Groups.Single(g => g.Kind == ScriptGroupKind.Organizer);
                Assert.True(wizard.NextCommand.CanExecute(null));

                var nextRaised = 0;
                wizard.NextCommand.CanExecuteChanged += (_, _) => nextRaised++;

                // 把全部分组改成不进包，NextCommand 必须不可用
                foreach (var g in wizard.Groups)
                {
                    g.Kind = ScriptGroupKind.Ignore;
                }

                Assert.True(nextRaised > 0, "改动分组类别后，NextCommand 必须收到 CanExecuteChanged 通知。");
                Assert.False(wizard.NextCommand.CanExecute(null), "没有任何可进包分组时 NextCommand 必须不可用。");

                nextRaised = 0;
                // 再改回来
                organizer.Kind = ScriptGroupKind.Organizer;

                Assert.True(nextRaised > 0, "改回组织者手册后，NextCommand 必须收到 CanExecuteChanged 通知。");
                Assert.True(wizard.NextCommand.CanExecute(null), "有可进包分组时 NextCommand 必须变为可用。");
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public void Two_pdfs_in_same_group_have_independent_page_layers_and_file_refs()
    {
        var wizard = NewWizard(Path.GetTempPath());
        var pages = new[]
        {
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "A1", FileId = "file-a", SpanId = "sp-a" },
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "B1", FileId = "file-b", SpanId = "sp-b" },
        };
        var sources = new[]
        {
            new SourceFile { FileId = "file-a", PrivatePath = "a.pdf", ContentHash = new string('a', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            new SourceFile { FileId = "file-b", PrivatePath = "b.pdf", ContentHash = new string('b', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
        };
        wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "组织", RelativePath = "组织", Files = ["a.pdf", "b.pdf"], Kind = ScriptGroupKind.Organizer, GuessReason = "test" }));
        var setExt = typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
        setExt.Invoke(wizard, [new ScriptExtraction { Pages = pages, Sources = sources, FailedPages = [], BlankFiles = [] }]);
        var update = typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
        update.Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

        Assert.Equal(2, wizard.LayeringPages.Count);
        wizard.LayeringPages[0].Layer = "公共流程";
        wizard.LayeringPages[1].Layer = "真相";
        wizard.FlowSteps.Add(new ImportFlowStepRow { Title = "真相", Kind = ScriptStepKind.Reveal });
        var unconfirmed = wizard.BuildFlow();
        Assert.False(unconfirmed.Layering!.PublicLayerReviewConfirmed);
        Assert.Null(unconfirmed.Layering.PublicLayerReviewFingerprint);

        wizard.ConfirmPublicLayerReviewCommand.Execute(null);
        var flow = wizard.BuildFlow();

        Assert.Single(flow.Layering!.PublicPageRefs);
        Assert.Equal("file-a", flow.Layering.PublicPageRefs[0].FileId);
        Assert.Single(flow.Layering.TruthPageRefs);
        Assert.Equal("file-b", flow.Layering.TruthPageRefs[0].FileId);
        Assert.Empty(flow.Layering.PublicPages);
        Assert.True(flow.Layering.PublicLayerReviewConfirmed);
        Assert.False(string.IsNullOrWhiteSpace(flow.Layering.PublicLayerReviewFingerprint));
    }

    [Fact]
    public void BuildFlow_does_not_create_review_proof_without_confirmation()
    {
        var wizard = NewWizard(Path.GetTempPath());
        var pages = new[]
        {
            new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "流程", FileId = "file-a", SpanId = "sp-a" },
        };
        var sources = new[]
        {
            new SourceFile { FileId = "file-a", PrivatePath = "a.pdf", ContentHash = new string('a', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
        };
        wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "组织", RelativePath = "组织", Files = ["a.pdf"], Kind = ScriptGroupKind.Organizer, GuessReason = "test" }));
        typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
            .Invoke(wizard, [new ScriptExtraction { Pages = pages, Sources = sources, FailedPages = [], BlankFiles = [] }]);
        typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
            .Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

        wizard.LayeringPages[0].Layer = "公共流程";
        wizard.FlowSteps.Add(new ImportFlowStepRow { Title = "真相", Kind = ScriptStepKind.Reveal });

        var flow = wizard.BuildFlow();
        Assert.False(wizard.PublicLayerReviewConfirmed);
        Assert.False(flow.Layering!.PublicLayerReviewConfirmed);
        Assert.Null(flow.Layering.PublicLayerReviewFingerprint);

        // 确认后再改动分层，必须使确认失效
        wizard.ConfirmPublicLayerReviewCommand.Execute(null);
        Assert.True(wizard.PublicLayerReviewConfirmed);
        wizard.LayeringPages[0].Layer = "主持人专用";
        Assert.False(wizard.PublicLayerReviewConfirmed);
    }

    [Fact]
    public async Task Role_book_flow_page_can_be_selected_from_visible_wizard_ui()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var requests = new List<MagpieCompletionRequest>();
            var wizard = NewWizard(root.Path, new CapturingGateway(requests));
            var view = WizardView(wizard);
            var window = Show(view);
            try
            {
                var pages = new[]
                {
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "角色A秘密剧情", FileId = "f-a", SpanId = "sp-a1" },
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 2, PageLabel = "p2", SourcePageNumber = 2, Text = "角色A末尾公共流程页", FileId = "f-a", SpanId = "sp-a2" },
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色B", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "角色B秘密剧情", FileId = "f-b", SpanId = "sp-b1" },
                };
                var sources = new[]
                {
                    new SourceFile { FileId = "f-a", PrivatePath = "role-a.pdf", ContentHash = new string('a', 64), PageCount = 2, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
                    new SourceFile { FileId = "f-b", PrivatePath = "role-b.pdf", ContentHash = new string('b', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
                };
                wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "角色A", RelativePath = "角色A", Files = ["role-a.pdf"], Kind = ScriptGroupKind.Role, GuessReason = "test" }));
                wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "角色B", RelativePath = "角色B", Files = ["role-b.pdf"], Kind = ScriptGroupKind.Role, GuessReason = "test" }));
                typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                    .Invoke(wizard, [new ScriptExtraction { Pages = pages, Sources = sources, FailedPages = [], BlankFiles = [] }]);
                typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                    .Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

                var list = Assert.IsType<System.Windows.Controls.ItemsControl>(view.FindName("FlowDraftPageOptionsList"));
                var redraftBtn = Assert.IsType<System.Windows.Controls.Button>(view.FindName("RedraftSelectedPagesButton"));
                Assert.NotNull(view.FindName("ConfirmPublicLayerReviewBox"));
                Assert.Equal(3, list.Items.Count);

                // 仅勾选角色A的第2页
                var targetOpt = wizard.FlowDraftPageOptions.Single(o => o.GroupName == "角色A" && o.SourcePageNumber == 2);
                Assert.DoesNotContain("角色A末尾公共流程页", targetOpt.DisplayLabel, StringComparison.Ordinal);
                targetOpt.IsSelected = true;

                await wizard.RedraftFlowWithSelectedPagesAsync();
                var req = Assert.Single(requests);
                var promptText = string.Join("\n", req.Messages.Select(m => m.Content));
                Assert.Contains("角色A末尾公共流程页", promptText, StringComparison.Ordinal);
                Assert.DoesNotContain("角色A秘密剧情", promptText, StringComparison.Ordinal);
                Assert.DoesNotContain("角色B秘密剧情", promptText, StringComparison.Ordinal);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public void Role_group_pages_can_be_classified_as_public_or_truth()
    {
        var wizard = NewWizard(Path.GetTempPath());
        var pages = new[]
        {
            new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "私有", FileId = "f-a", SpanId = "sp-1" },
            new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 2, PageLabel = "p2", SourcePageNumber = 2, Text = "公共", FileId = "f-a", SpanId = "sp-2" },
            new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 3, PageLabel = "p3", SourcePageNumber = 3, Text = "真相", FileId = "f-a", SpanId = "sp-3" },
        };
        var sources = new[]
        {
            new SourceFile { FileId = "f-a", PrivatePath = "role-a.pdf", ContentHash = new string('a', 64), PageCount = 3, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
        };
        wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "角色A", RelativePath = "角色A", Files = ["role-a.pdf"], Kind = ScriptGroupKind.Role, GuessReason = "test" }));
        typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
            .Invoke(wizard, [new ScriptExtraction { Pages = pages, Sources = sources, FailedPages = [], BlankFiles = [] }]);
        typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
            .Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

        Assert.Equal(3, wizard.LayeringPages.Count);
        Assert.All(wizard.LayeringPages, r => Assert.Equal("角色私有", r.Layer));

        wizard.LayeringPages[1].Layer = "公共流程";
        wizard.LayeringPages[2].Layer = "真相";
        wizard.FlowSteps.Add(new ImportFlowStepRow { Title = "真相", Kind = ScriptStepKind.Reveal });
        wizard.ConfirmPublicLayerReviewCommand.Execute(null);
        var flow = wizard.BuildFlow();

        var pub = Assert.Single(flow.Layering!.PublicPageRefs);
        Assert.Equal(("角色A", "f-a", 2), (pub.GroupName, pub.FileId, pub.PageNumber));
        var truth = Assert.Single(flow.Layering.TruthPageRefs);
        Assert.Equal(("角色A", "f-a", 3), (truth.GroupName, truth.FileId, truth.PageNumber));
    }

    [Fact]
    public async Task Redraft_preserves_role_truth_and_public_layers()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var requests = new List<MagpieCompletionRequest>();
            var wizard = NewWizard(root.Path, new CapturingGateway(requests));
            var view = WizardView(wizard);
            var window = Show(view);
            try
            {
                var pages = new[]
                {
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "私有", FileId = "f-a", SpanId = "sp-1" },
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 2, PageLabel = "p2", SourcePageNumber = 2, Text = "公共", FileId = "f-a", SpanId = "sp-2" },
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 3, PageLabel = "p3", SourcePageNumber = 3, Text = "真相", FileId = "f-a", SpanId = "sp-3" },
                };
                var sources = new[]
                {
                    new SourceFile { FileId = "f-a", PrivatePath = "role-a.pdf", ContentHash = new string('a', 64), PageCount = 3, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
                };
                wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "角色A", RelativePath = "角色A", Files = ["role-a.pdf"], Kind = ScriptGroupKind.Role, GuessReason = "test" }));
                typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                    .Invoke(wizard, [new ScriptExtraction { Pages = pages, Sources = sources, FailedPages = [], BlankFiles = [] }]);
                typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                    .Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

                wizard.LayeringPages[0].Layer = "角色私有";
                wizard.LayeringPages[1].Layer = "公共流程";
                wizard.LayeringPages[2].Layer = "真相";

                wizard.FlowDraftPageOptions.Single(o => o.SourcePageNumber == 2).IsSelected = true;
                await wizard.RedraftFlowWithSelectedPagesAsync();

                Assert.Equal("角色私有", wizard.LayeringPages[0].Layer);
                Assert.Equal("公共流程", wizard.LayeringPages[1].Layer);
                Assert.Equal("真相", wizard.LayeringPages[2].Layer);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Failed_redraft_does_not_clear_reviewed_page_layers()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, new FailingGateway());
            var window = Show(WizardView(wizard));
            try
            {
                var pages = new[]
                {
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "私有", FileId = "f-a", SpanId = "sp-1" },
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 2, PageLabel = "p2", SourcePageNumber = 2, Text = "公共", FileId = "f-a", SpanId = "sp-2" },
                    new RealScriptPackageBuilder.ExtractedPage { Group = "角色A", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Role, PageNumber = 3, PageLabel = "p3", SourcePageNumber = 3, Text = "真相", FileId = "f-a", SpanId = "sp-3" },
                };
                var sources = new[]
                {
                    new SourceFile { FileId = "f-a", PrivatePath = "role-a.pdf", ContentHash = new string('a', 64), PageCount = 3, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
                };
                wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "角色A", RelativePath = "角色A", Files = ["role-a.pdf"], Kind = ScriptGroupKind.Role, GuessReason = "test" }));
                typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                    .Invoke(wizard, [new ScriptExtraction { Pages = pages, Sources = sources, FailedPages = [], BlankFiles = [] }]);
                typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                    .Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

                wizard.LayeringPages[1].Layer = "公共流程";
                wizard.LayeringPages[2].Layer = "真相";

                await wizard.RedraftFlowWithSelectedPagesAsync();

                Assert.Equal("公共流程", wizard.LayeringPages[1].Layer);
                Assert.Equal("真相", wizard.LayeringPages[2].Layer);
                wizard.FlowSteps[0].Title = "自定义环节";
                wizard.FlowSteps.Add(new ImportFlowStepRow { Title = "揭秘", Kind = ScriptStepKind.Reveal });
                var flow = wizard.BuildFlow();
                Assert.Single(flow.Layering!.PublicPageRefs);
                Assert.Single(flow.Layering.TruthPageRefs);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Changed_source_same_file_id_invalidates_public_review()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, new CapturingGateway([]));
            var pagesA = new[]
            {
                new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "旧流程", FileId = "f-org", SpanId = "sp-1" },
            };
            var sourcesA = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('a', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "组织", RelativePath = "组织", Files = ["org.pdf"], Kind = ScriptGroupKind.Organizer, GuessReason = "test" }));
            var setExt = typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            var update = typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;

            setExt.Invoke(wizard, [new ScriptExtraction { Pages = pagesA, Sources = sourcesA, FailedPages = [], BlankFiles = [] }]);
            update.Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);
            wizard.LayeringPages[0].Layer = "公共流程";
            wizard.ConfirmPublicLayerReviewCommand.Execute(null);
            Assert.True(wizard.PublicLayerReviewConfirmed);

            // 同 FileId、不同 ContentHash 重新提取后，必须撤销公共层确认
            var sourcesB = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('b', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            setExt.Invoke(wizard, [new ScriptExtraction { Pages = pagesA, Sources = sourcesB, FailedPages = [], BlankFiles = [] }]);
            await wizard.RedraftFlowWithSelectedPagesAsync();

            Assert.False(wizard.PublicLayerReviewConfirmed);
            var flow = wizard.BuildFlow();
            Assert.False(flow.Layering!.PublicLayerReviewConfirmed);
            Assert.Null(flow.Layering.PublicLayerReviewFingerprint);
        });
    }

    [Fact]
    public async Task Redraft_unchanged_sources_preserves_public_review()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, new CapturingGateway([]));
            var pagesA = new[]
            {
                new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "流程", FileId = "f-org", SpanId = "sp-1" },
            };
            var sourcesA = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('a', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "组织", RelativePath = "组织", Files = ["org.pdf"], Kind = ScriptGroupKind.Organizer, GuessReason = "test" }));
            typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .Invoke(wizard, [new ScriptExtraction { Pages = pagesA, Sources = sourcesA, FailedPages = [], BlankFiles = [] }]);
            typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);

            wizard.LayeringPages[0].Layer = "公共流程";
            wizard.ConfirmPublicLayerReviewCommand.Execute(null);
            Assert.True(wizard.PublicLayerReviewConfirmed);

            // 源文件未变，仅重新起草流程时应保留审核状态
            await wizard.RedraftFlowWithSelectedPagesAsync();
            Assert.True(wizard.PublicLayerReviewConfirmed);
            var flow = wizard.BuildFlow();
            Assert.True(flow.Layering!.PublicLayerReviewConfirmed);
            Assert.False(string.IsNullOrWhiteSpace(flow.Layering.PublicLayerReviewFingerprint));
        });
    }

    [Fact]
    public async Task Added_or_removed_source_page_requires_review()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, new CapturingGateway([]));
            var pagesA = new[]
            {
                new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "流程1", FileId = "f-org", SpanId = "sp-1" },
            };
            var sourcesA = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('a', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "组织", RelativePath = "组织", Files = ["org.pdf"], Kind = ScriptGroupKind.Organizer, GuessReason = "test" }));
            var setExt = typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            var update = typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;

            setExt.Invoke(wizard, [new ScriptExtraction { Pages = pagesA, Sources = sourcesA, FailedPages = [], BlankFiles = [] }]);
            update.Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);
            wizard.LayeringPages[0].Layer = "公共流程";
            wizard.ConfirmPublicLayerReviewCommand.Execute(null);
            Assert.True(wizard.PublicLayerReviewConfirmed);

            // 新增页数后必须撤销审核
            var pagesB = new[]
            {
                pagesA[0],
                new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 2, PageLabel = "p2", SourcePageNumber = 2, Text = "流程2", FileId = "f-org", SpanId = "sp-2" },
            };
            var sourcesB = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('a', 64), PageCount = 2, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            setExt.Invoke(wizard, [new ScriptExtraction { Pages = pagesB, Sources = sourcesB, FailedPages = [], BlankFiles = [] }]);
            Assert.False(wizard.PublicLayerReviewConfirmed);
        });
    }

    [Fact]
    public async Task Changed_source_unreviewed_page_is_not_public_text()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path, new CapturingGateway([]));
            var pagesA = new[]
            {
                new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "旧流程", FileId = "f-org", SpanId = "sp-1" },
            };
            var sourcesA = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('a', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            wizard.Groups.Add(new ImportGroupRow(new ScriptGroup { Name = "组织", RelativePath = "组织", Files = ["org.pdf"], Kind = ScriptGroupKind.Organizer, GuessReason = "test" }));
            var setExt = typeof(ImportWizardViewModel).GetMethod("SetExtraction", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
            var update = typeof(ImportWizardViewModel).GetMethod("UpdateLayeringPages", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;

            setExt.Invoke(wizard, [new ScriptExtraction { Pages = pagesA, Sources = sourcesA, FailedPages = [], BlankFiles = [] }]);
            update.Invoke(wizard, [Array.Empty<int>(), Array.Empty<int>(), null, null]);
            wizard.LayeringPages[0].Layer = "公共流程";
            wizard.ConfirmPublicLayerReviewCommand.Execute(null);
            Assert.True(wizard.PublicLayerReviewConfirmed);

            // 换源：同 FileId、不同 ContentHash，正文改为未揭秘内容
            var pagesB = new[]
            {
                new RealScriptPackageBuilder.ExtractedPage { Group = "组织", GroupKind = RealScriptPackageBuilder.ExtractedGroupKind.Organizer, PageNumber = 1, PageLabel = "p1", SourcePageNumber = 1, Text = "未揭秘真相", FileId = "f-org", SpanId = "sp-1" },
            };
            var sourcesB = new[]
            {
                new SourceFile { FileId = "f-org", PrivatePath = "org.pdf", ContentHash = new string('b', 64), PageCount = 1, Origin = SourceOrder.ManifestOrder, ToolIdentity = "t", ParseState = FileParseState.Complete },
            };
            setExt.Invoke(wizard, [new ScriptExtraction { Pages = pagesB, Sources = sourcesB, FailedPages = [], BlankFiles = [] }]);
            await wizard.RedraftFlowWithSelectedPagesAsync();

            var flow = wizard.BuildFlow();
            var built = RealScriptPackageBuilder.Build("换源未复核包", 4, pagesB, sourcesB, flow: flow);
            Assert.DoesNotContain(built.Package.Segments, s => s.Visibility == SegmentVisibility.Public && s.OriginalText.Contains("未揭秘真相", StringComparison.Ordinal));
        });
    }

    [Fact]
    public async Task Library_lists_the_new_package_after_a_finished_import()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(NewStory(root.Path));
                wizard.Title = "合成导入剧本";
                wizard.PlayerCount = 4;
                await wizard.ScanAsync();
                await wizard.ExtractAndDraftAsync();

                // 起草出来的环节里若有一条被藏起来，先重写成干净的提示再建包。
                foreach (var row in wizard.FlowSteps)
                {
                    row.Hint = "按流程做下一步。";
                    foreach (var choice in row.MaterialChoices)
                    {
                        choice.IsChecked = row.Kind == ScriptStepKind.Search;
                    }
                }

                await wizard.BuildAsync();
                Assert.True(wizard.IsDoneStep, wizard.Status);
                Assert.Contains("可以开局", wizard.ReadinessText, StringComparison.Ordinal);

                var library = new LibraryViewModel(Path.Combine(root.Path, "data", "packages"));
                await library.LoadAsync(TestContext.Current.CancellationToken);

                var row2 = Assert.Single(library.Packages, p => p.Title == "合成导入剧本");
                Assert.True(row2.CanStart);
                Assert.True(library.HasPackages);

                // 导入中的那行字：列表里看得见「正在导入：第 N/M 页」。
                library.SetImporting("正在导入：第 1/4 页");
                Assert.True(library.IsImporting);
                // 导入中「导入新剧本」灰掉，但「回到导入」必须能点，并且不走会重置向导的那个事件。
                Assert.False(library.ImportCommand.CanExecute(null));
                Assert.True(library.ResumeImportCommand.CanExecute(null));
                var resumed = 0;
                var restarted = 0;
                library.ResumeImportRequested += (_, _) => resumed++;
                library.ImportRequested += (_, _) => restarted++;
                library.ResumeImportCommand.Execute(null);
                Assert.Equal((1, 0), (resumed, restarted));
                library.SetImporting(null);
                Assert.False(library.IsImporting);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Unknown_groups_and_extra_role_books_block_the_groups_page()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            Directory.CreateDirectory(Path.Combine(story, "杂项"));
            File.WriteAllBytes(Path.Combine(story, "杂项", "1.jpg"), [.. OnePixelPng, 9]);
            var wizard = NewWizard(root.Path);
            wizard.SetFolder(story);
            wizard.PlayerCount = 4;
            await wizard.ScanAsync();

            var unknown = Assert.Single(wizard.Groups, g => g.Name == "杂项");
            Assert.Equal(ScriptGroupKind.Unconfirmed, unknown.Kind);
            Assert.False(wizard.NextCommand.CanExecute(null));
            Assert.Contains("杂项", wizard.Status, StringComparison.Ordinal);

            unknown.Kind = ScriptGroupKind.Material;
            Assert.True(wizard.NextCommand.CanExecute(null));

            // 角色本比人数多：挡住。
            foreach (var group in wizard.Groups.Where(g => g.Kind != ScriptGroupKind.Role).ToArray())
            {
                group.Kind = ScriptGroupKind.Role;
            }

            wizard.PlayerCount = 3;
            Assert.False(wizard.CanGoNext);
        });
    }

    [Fact]
    public async Task The_done_page_confirms_card_sheets_and_recipients_without_editing_json()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            var grid = Path.Combine(CardSheetFixtures(), "grid");
            Directory.CreateDirectory(Path.Combine(story, "线索卡牌", "调查"));
            foreach (var name in new[] { "调查1正.png", "调查1反.png", "随身物品1正.png", "随身物品1反.png" })
            {
                File.Copy(Path.Combine(grid, name), Path.Combine(story, "线索卡牌", "调查", name));
            }

            var wizard = NewWizard(root.Path);
            var window = Show(WizardView(wizard));
            try
            {
                wizard.SetFolder(story);
                wizard.Title = "合成整版剧本";
                wizard.PlayerCount = 4;
                await wizard.ScanAsync();
                await wizard.ExtractAndDraftAsync();
                foreach (var row in wizard.FlowSteps)
                {
                    row.Hint = "按流程做下一步。";
                    foreach (var choice in row.MaterialChoices)
                    {
                        choice.IsChecked = row.Kind == ScriptStepKind.Search;
                    }
                }

                await wizard.BuildAsync();
                Assert.True(wizard.IsDoneStep, wizard.Status);
                // 整版没确认前：完成页要点名，不能只说「可以开局」。
                Assert.Contains("整版还没确认", wizard.ReadinessText, StringComparison.Ordinal);
                var group = Assert.Single(wizard.CardGroups, g => g.Name == "调查");
                Assert.Equal(12, group.CardCount);
                await WaitForRenderAsync();
                var view = Assert.IsType<ImportWizardView>(window.Content);
                Assert.True(Assert.IsAssignableFrom<FrameworkElement>(view.FindName("WizardArea6")).IsVisible);
                var heading = Assert.IsType<TextBlock>(view.FindName("WizardHeading6"));
                Assert.Same(view.FindResource("WizardAreaHeader"), heading.Style);
                Assert.Equal(16d, heading.FontSize);
                Assert.Same(wizard.SaveCardsCommand, Assert.IsType<Button>(view.FindName("SaveCardsButton")).Command);
                // 默认不显示任何卡图：导入的人可能是玩家。
                Assert.DoesNotContain(CollectVisuals<Image>(window), image => image.IsVisible);

                group.RequiresGrant = true;
                var first = group.Sheets.SelectMany(s => s.Cells).First(c => c.HasCard);
                first.SelectedRole = "张三";
                await WaitForRenderAsync();
                ConversationVisualTests.Save(window, "import-card-sheets.png");
                await wizard.SaveCardsAsync();

                Assert.DoesNotContain("没准备好", wizard.ReadinessText, StringComparison.Ordinal);
                Assert.Contains("专属 12 张", wizard.ReadinessText, StringComparison.Ordinal);
                Assert.True(File.Exists(Path.Combine(root.Path, "data", "assets", CardSheet.LayoutsFileName)));
                var reopened = CardSheetProposals.Propose(wizard.BuiltPackage!, CardSheet.LoadAll(Path.Combine(root.Path, "data", "assets")))
                    .Where(p => p.GroupName == "调查")
                    .ToArray();
                Assert.Equal(2, reopened.Length);
                Assert.All(reopened, p => Assert.True(p.Saved?.RequiresGrant));
                Assert.Contains(reopened, p => p.Saved!.Recipients.Values.Contains("张三"));
            }
            finally
            {
                window.Close();
            }
        });
    }

    private static string CardSheetFixtures()
    {
        for (var dir = AppContext.BaseDirectory; dir is not null; dir = Path.GetDirectoryName(dir))
        {
            var candidate = Path.Combine(dir, "fixtures", "synthetic", "card-sheets");
            if (Directory.Exists(candidate))
            {
                return candidate;
            }
        }

        throw new DirectoryNotFoundException("找不到 fixtures/synthetic/card-sheets。");
    }

    // ===== ④ 页确认后的流程字段 =====

    [Fact]
    public async Task Rebuilding_the_same_flow_twice_keeps_the_package_id()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            var (package, packagePath, _) = await BuildPackageAsync(root.Path, story, FlowWithEveryField());

            // 「重新整理流程」重建两次：不改任何内容。
            var first = await RebuildAsync(root.Path, package, packagePath);
            var second = await RebuildAsync(root.Path, package, packagePath);

            Assert.Equal(package.PackageId, first);
            Assert.Equal(first, second);
        });
    }

    [Fact]
    public async Task Confirming_an_existing_flow_keeps_the_fields_the_page_does_not_edit()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            var flow = FlowWithEveryField();
            var (package, packagePath, _) = await BuildPackageAsync(root.Path, story, flow);

            var wizard = NewWizard(root.Path);
            await wizard.OpenExistingFlowAsync(package, ImportWizardViewModel.LoadSavedFlow(packagePath));
            Assert.True(wizard.IsFlowStep, wizard.Status);

            // 不做修改直接确认：界面上没有编辑入口的字段必须原样带回去。
            var confirmed = wizard.BuildFlow().Steps;
            Assert.Equal(flow.Steps.Select(step => step.StepId), confirmed.Select(step => step.StepId));
            Assert.Equal(flow.Steps[0].OffersOpeningSpeech, confirmed[0].OffersOpeningSpeech);
            Assert.Equal(flow.Steps[0].PublicGroups, confirmed[0].PublicGroups);
            Assert.Equal(flow.Steps[1].MaterialIds, confirmed[1].MaterialIds);
            Assert.Equal(flow.Steps[1].RequiresAllMaterials, confirmed[1].RequiresAllMaterials);
            Assert.Equal(flow.Steps[1].AdvanceLabel, confirmed[1].AdvanceLabel);
            Assert.Equal(flow.Steps[2].RevealLabel, confirmed[2].RevealLabel);

            // 真的建一次包：写出去的流程文件里这些字段也在。
            await wizard.BuildAsync();
            Assert.True(wizard.IsDoneStep, wizard.Status);
            var saved = ImportWizardViewModel.LoadSavedFlow(NewestPackagePath(Path.Combine(root.Path, "data", "packages")))!;
            Assert.True(saved.Steps[0].OffersOpeningSpeech);
            Assert.Equal(["组织"], saved.Steps[0].PublicGroups);
            Assert.Equal(["书房"], saved.Steps[1].MaterialIds);
            Assert.True(saved.Steps[1].RequiresAllMaterials);
            Assert.Equal("进入第二轮搜证", saved.Steps[1].AdvanceLabel);
            Assert.Equal("公开结局", saved.Steps[2].RevealLabel);
            Assert.Equal(flow.Steps.Select(step => step.StepId), saved.Steps.Select(step => step.StepId));
        });
    }

    [Fact]
    public async Task Refining_a_flow_restores_the_group_kinds_the_user_confirmed()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            var flow = FlowWithEveryField();
            flow = flow with { Layering = flow.Layering! with { GroupKinds = new Dictionary<string, string> { ["书房"] = "Ignore" } } };
            var (package, packagePath, _) = await BuildPackageAsync(root.Path, story, flow);

            var wizard = NewWizard(root.Path);
            await wizard.OpenExistingFlowAsync(package, ImportWizardViewModel.LoadSavedFlow(packagePath));

            // 「书房」按名字猜是线索卡，但导入时人工改成了不进包，重新整理流程后不能被猜回去。
            Assert.Equal(ScriptGroupKind.Ignore, wizard.Groups.Single(group => group.Name == "书房").Kind);
            Assert.Equal(ScriptGroupKind.Organizer, wizard.Groups.Single(group => group.Name == "组织").Kind);
        });
    }

    [Fact]
    public async Task Changing_only_a_title_keeps_the_step_id_and_the_other_fields()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            var flow = FlowWithEveryField();
            var (package, packagePath, _) = await BuildPackageAsync(root.Path, story, flow);

            var wizard = NewWizard(root.Path);
            await wizard.OpenExistingFlowAsync(package, ImportWizardViewModel.LoadSavedFlow(packagePath));
            wizard.FlowSteps[1].Title = "第二轮阅本";

            var confirmed = wizard.BuildFlow().Steps;
            Assert.Equal(flow.Steps[1].StepId, confirmed[1].StepId);
            Assert.Equal("第二轮阅本", confirmed[1].Title);
            Assert.Equal(flow.Steps[1].MaterialIds, confirmed[1].MaterialIds);
            Assert.Equal(flow.Steps[1].RequiresAllMaterials, confirmed[1].RequiresAllMaterials);
            Assert.Equal(flow.Steps[1].AdvanceLabel, confirmed[1].AdvanceLabel);
            Assert.Equal(flow.Steps[1].Kind, confirmed[1].Kind);
        });
    }

    [Fact]
    public async Task Added_rows_get_unique_step_ids_without_any_hash()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var story = NewStory(root.Path);
            // 已有的 ID 里有一个 step-4：第一行新环节在索引 3 上按序号取名正好撞上它。
            var flow = FlowWithEveryField(stepIds: ["read", "step-3", "step-4"]);
            var (package, packagePath, _) = await BuildPackageAsync(root.Path, story, flow);

            var wizard = NewWizard(root.Path);
            await wizard.OpenExistingFlowAsync(package, ImportWizardViewModel.LoadSavedFlow(packagePath));
            wizard.AddStepCommand.Execute(null);
            wizard.AddStepCommand.Execute(null);

            var ids = wizard.BuildFlow().Steps.Select(step => step.StepId).ToArray();
            Assert.Equal(5, ids.Length);
            Assert.Equal(ids.Length, ids.Distinct(StringComparer.Ordinal).Count());
            Assert.Equal(["read", "step-3", "step-4"], ids[..3]);
            Assert.Equal("step-4-2", ids[3]);
            Assert.Equal("step-5", ids[4]);
            Assert.Empty(wizard.BuildFlow().ValidationIssues);
        });
    }

    // ===== 辅助 =====

    /// <summary>合成真相页里的一句话：起草结果照抄它就是剧透。</summary>
    private const string TruthSentence =
        "凶手在子夜换掉了走廊尽头那盏灯然后从侧门离开海砂馆";

    /// <summary>
    /// 一份每个字段都用上的流程：界面上只能改标题/类别/提示/条件/依据页，
    /// 其余字段要在确认后原样保住。
    /// </summary>
    private static ScriptFlow FlowWithEveryField(IReadOnlyList<string>? stepIds = null)
    {
        stepIds ??= ["read", "search", "reveal"];
        return new ScriptFlow
        {
            Layering = new ScriptLayering
            {
                OrganizerGroup = "组织",
                PublicPages = [],
                TruthPages = [2],
                IgnoredPages = [],
            },
            Steps =
            [
                new ScriptFlowStep
                {
                    StepId = stepIds[0],
                    Title = "阅本",
                    Kind = ScriptStepKind.Read,
                    Hint = "读自己的角色本。",
                    Conditions = ["全员读完"],
                    SourceRef = "组织者手册第 1 页",
                    OffersOpeningSpeech = true,
                    PublicGroups = ["组织"],
                },
                new ScriptFlowStep
                {
                    StepId = stepIds[1],
                    Title = "搜证",
                    Kind = ScriptStepKind.Search,
                    Hint = "按编号发线索卡。",
                    Conditions = ["材料发完"],
                    SourceRef = "组织者手册第 1 页",
                    MaterialIds = ["书房"],
                    RequiresAllMaterials = true,
                    AdvanceLabel = "进入第二轮搜证",
                },
                new ScriptFlowStep
                {
                    StepId = stepIds[2],
                    Title = "揭秘",
                    Kind = ScriptStepKind.Reveal,
                    Hint = "公开真相。",
                    Conditions = [],
                    SourceRef = "组织者手册第 2 页",
                    RevealLabel = "公开结局",
                },
            ],
        };
    }

    /// <summary>直接用服务建一次包：拿来当「已有的包 + 已有的流程文件」。</summary>
    private static async Task<(ScriptPackage Package, string PackagePath, ScriptFlow Flow)> BuildPackageAsync(
        string root,
        string story,
        ScriptFlow flow)
    {
        var dataRoot = Path.Combine(root, "data");
        Directory.CreateDirectory(dataRoot);
        var service = new ScriptImportService(new ScriptImportOptions
        {
            DataRoot = dataRoot,
            Extractor = new FakeExtractor(),
        });
        var extraction = await service.ExtractAsync(
            story,
            service.Scan(story).Groups,
            progress: null,
            TestContext.Current.CancellationToken);
        var result = await service.BuildAsync(extraction, "合成字段剧本", 4, flow, TestContext.Current.CancellationToken);
        return (result.Build.Package, result.PackagePath, flow);
    }

    /// <summary>走一次「重新整理流程」并把包重建出来，返回新包的标识。</summary>
    private static async Task<string> RebuildAsync(string root, ScriptPackage package, string packagePath)
    {
        var wizard = NewWizard(root);
        await wizard.OpenExistingFlowAsync(package, ImportWizardViewModel.LoadSavedFlow(packagePath));
        Assert.True(wizard.IsFlowStep, wizard.Status);
        await wizard.BuildAsync();
        Assert.True(wizard.IsDoneStep, wizard.Status);
        var rebuilt = System.Text.Json.JsonSerializer.Deserialize<ScriptPackage>(
            File.ReadAllText(NewestPackagePath(Path.Combine(root, "data", "packages"))))!;
        return rebuilt.PackageId;
    }

    private static string NewestPackagePath(string packagesDir) =>
        Directory.GetFiles(packagesDir, "*.json")
            .Where(path => !path.EndsWith(".flow.json", StringComparison.Ordinal))
            .OrderByDescending(File.GetLastWriteTimeUtc)
            .First();

    internal static Task VerifyContinuationWizardLayoutAsync() => WpfRunner.RunAsync(async () =>
    {
        using var root = new TempRoot();
        var wizard = NewWizard(root.Path);
        var view = WizardView(wizard);
        var window = Show(view);
        try
        {
            var stepProperty = typeof(ImportWizardViewModel).GetProperty(nameof(ImportWizardViewModel.Step))!;
            var surfaces = new[] { "WizardArea1", "WizardArea2", "WizardArea3", "WizardArea4", "WizardArea5" };
            for (var i = 0; i < surfaces.Length; i++)
            {
                // 只投影五种已有状态；原有工作流测试继续验证实际转换及校验。
                stepProperty.SetValue(wizard, (ImportWizardStep)i);
                await WaitForRenderAsync();
                var surface = Assert.IsAssignableFrom<FrameworkElement>(view.FindName(surfaces[i]));
                Assert.True(surface.IsVisible, surfaces[i]);
                var heading = Assert.IsType<TextBlock>(view.FindName("WizardHeading" + (i + 1)));
                Assert.Same(view.FindResource("WizardAreaHeader"), heading.Style);
                Assert.Equal(16, heading.FontSize);
            }
            var sixth = Assert.IsAssignableFrom<FrameworkElement>(view.FindName("WizardArea6"));
            var sixthHeading = Assert.IsType<TextBlock>(view.FindName("WizardHeading6"));
            Assert.Same(view.FindResource("WizardAreaHeader"), sixthHeading.Style);
            Assert.Equal(wizard.HasCardGroups, sixth.IsVisible);
            var panel = Assert.IsType<Border>(view.FindName("WizardValidationPanel"));
            var expander = Assert.IsType<Expander>(view.FindName("CompactValidationExpander"));
            window.Width = 720;
            await WaitForRenderAsync();
            Assert.True(expander.IsVisible);
            expander.IsExpanded = true;
            await WaitForRenderAsync();
            Assert.Same(panel, expander.Content);
            Assert.True(panel.IsVisible);
            Assert.Same(wizard.NextCommand, Assert.IsType<Button>(view.FindName("NextButton")).Command);
            Assert.Same(wizard.BackCommand, Assert.IsType<Button>(view.FindName("BackButton")).Command);
            window.Width = 1200;
            await WaitForRenderAsync();
            Assert.False(expander.IsVisible);
            Assert.True(panel.IsVisible);
        }
        finally { window.Close(); }
    });

    private static ImportWizardViewModel NewWizard(string root, IMagpieGateway? gateway = null, string? blankFileId = null)
    {
        var dataRoot = Path.Combine(root, "data");
        Directory.CreateDirectory(dataRoot);
        var packagesDir = Path.Combine(dataRoot, "packages");
        Directory.CreateDirectory(packagesDir);

        return new ImportWizardViewModel(
            dataRoot,
            packagesDir,
            () => new ScriptImportService(new ScriptImportOptions
            {
                DataRoot = dataRoot,
                Extractor = new FakeExtractor(blankFileId),
            }),
            new FlowDrafter(gateway ?? new FakeGateway()),
            () => "ui-test-model");
    }

    /// <summary>造一个剧本文件夹：组织者手册 2 页、一个角色本、一组线索卡。</summary>
    private static string NewStory(string root)
    {
        var story = Path.Combine(root, "剧本-" + Guid.NewGuid().ToString("N")[..6]);
        foreach (var (relative, index) in new[]
                 {
                     ("组织/1.jpg", 1), ("组织/2.jpg", 2), ("角色本/张三/1.jpg", 3), ("线索卡牌/书房/1.jpg", 4),
                 })
        {
            var path = Path.Combine(story, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllBytes(path, [.. OnePixelPng, .. BitConverter.GetBytes(index)]);
        }

        return story;
    }

    private static ImportWizardView WizardView(ImportWizardViewModel wizard) => new() { DataContext = wizard };

    private static Window Show(FrameworkElement content)
    {
        var window = new Window
        {
            Content = content,
            ShowActivated = false,
            Width = 1200,
            Height = 900,
        };
        if (content is Control control)
        {
            // 截图只渲染内容：向导在主窗口里铺在 Paper 上，这里给同一块底
            control.Background = (Brush)control.FindResource("Paper");
        }
        WpfRunner.ShowOffscreen(window);
        return window;
    }

    private static async Task WaitForRenderAsync()
    {
        await Task.Delay(120);
        await System.Windows.Threading.Dispatcher.CurrentDispatcher.InvokeAsync(
            () => { }, System.Windows.Threading.DispatcherPriority.ContextIdle);
        await Task.Delay(60);
    }

    private static List<string> CollectTexts(DependencyObject root)
    {
        var texts = new List<string>();
        if (root is TextBlock block)
        {
            texts.Add(block.Text ?? string.Empty);
        }
        else if (root is TextBox box)
        {
            texts.Add(box.Text ?? string.Empty);
        }

        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            texts.AddRange(CollectTexts(VisualTreeHelper.GetChild(root, i)));
        }

        return texts;
    }

    private static List<T> CollectVisuals<T>(DependencyObject root)
        where T : DependencyObject
    {
        var found = new List<T>();
        if (root is T match)
        {
            found.Add(match);
        }

        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            found.AddRange(CollectVisuals<T>(VisualTreeHelper.GetChild(root, i)));
        }

        return found;
    }

    /// <summary>假识别：每页回一段带标记的文字；组织者手册第 2 页里放一句「真相」。</summary>
    /// <summary>假识别：文件 ID 含 <paramref name="blankFileId"/> 的文件工具正常跑完但没有字（插图）。</summary>
    private sealed class FakeExtractor(string? blankFileId = null) : IPageExtractor
    {
        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ToolIdentity { Tool = "fake-mineru", Version = "1.0", AppOwnedHome = "fake-home" });

        public Task<ImportFileResult> ExtractAsync(
            string fileId,
            string absolutePath,
            DataConsent consent,
            CancellationToken cancellationToken)
        {
            var source = SourceIndex.BuildSourceFile(
                fileId,
                absolutePath,
                DocumentKind.Image,
                pdfPageCount: null,
                SourceOrder.ManifestOrder,
                "fake-mineru 1.0");
            var isTruthPage = fileId.Contains("组织-2", StringComparison.Ordinal);
            var text = isTruthPage
                ? $"{ExtractionMarker}。{TruthSentence}。"
                : $"{ExtractionMarker}：{fileId}。";
            var span = new SourceSpan
            {
                SpanId = fileId + "-b0",
                FileId = fileId,
                PageNumber = 1,
                BlockNumber = 0,
                ToolLocator = $"doc:{fileId}/tier:flash/page:1/block:0",
                TextHash = SourceIndex.ComputeTextHash(text),
                OriginalText = text,
            };
            return Task.FromResult(new ImportFileResult(
                fileId,
                ImportFileState.Complete,
                ToolComplete: true,
                source,
                blankFileId is not null && fileId.Contains(blankFileId, StringComparison.Ordinal) ? [] : [span],
                [],
                ErrorCode: null,
                PublicReason: null));
        }
    }

    private sealed class FailOnceExtractor : IPageExtractor
    {
        private int _failed;

        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ToolIdentity { Tool = "fake-mineru", Version = "1.0", AppOwnedHome = "fake-home" });

        public Task<ImportFileResult> ExtractAsync(string fileId, string absolutePath, DataConsent consent, CancellationToken cancellationToken)
        {
            if (fileId == "组织-1" && Interlocked.Exchange(ref _failed, 1) == 0)
                return Task.FromResult(ImportFileResult.Failed(fileId, "SYNTHETIC_RETRY", "合成识别失败，可重试。"));
            return new FakeExtractor().ExtractAsync(fileId, absolutePath, consent, cancellationToken);
        }
    }

    /// <summary>假模型：给一份结构合法、但有一条提示照抄了真相的流程。</summary>
    private sealed class FakeGateway(bool truthInTitleAndCondition = false) : IMagpieGateway
    {
        private readonly string _searchTitle = truthInTitleAndCondition ? TruthSentence : "搜证";
        private readonly string _readCondition = truthInTitleAndCondition ? TruthSentence : "主持人确认";

        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(
                $$"""
                {
                  "layering": { "truthPages": [2], "ignoredPages": [1] },
                  "steps": [
                    { "stepId": "read", "title": "阅本", "kind": "Read",
                      "hint": "拿到角色本，读到写着先不要翻页的地方为止。",
                      "conditions": ["全员读完", "{{_readCondition}}"], "sourceRef": "组织者手册第 1 页", "offersOpeningSpeech": true },
                    { "stepId": "search", "title": "{{_searchTitle}}", "kind": "Search",
                      "hint": "{{TruthSentence}}", "conditions": [], "sourceRef": "组织者手册第 2 页" },
                    { "stepId": "reveal", "title": "揭秘", "kind": "Reveal",
                      "hint": "公开真相。", "conditions": [], "sourceRef": "组织者手册第 2 页" }
                  ]
                }
                """);
    }

    private static readonly byte[] OnePixelPng = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    private sealed class FailingGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["fake-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("not valid json");
    }

    private sealed class CapturingGateway(List<MagpieCompletionRequest> requests) : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["fake-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken)
        {
            requests.Add(request);
            return Task.FromResult(
                """
                {
                  "layering": { "truthPages": [] },
                  "steps": [
                    { "stepId": "read", "title": "阅本", "kind": "Read", "hint": "先阅读", "conditions": [], "sourceRef": "第 2 页" },
                    { "stepId": "reveal", "title": "揭秘", "kind": "Reveal", "hint": "公布", "conditions": [], "sourceRef": "第 2 页" }
                  ]
                }
                """);
        }
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(),
                "localdm-wizard-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try
            {
                Directory.Delete(Path, recursive: true);
            }
            catch (IOException)
            {
            }
        }
    }
}
