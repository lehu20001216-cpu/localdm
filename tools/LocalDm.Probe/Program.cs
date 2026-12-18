using LocalDm.Infrastructure.Probe;

if (args.Length > 0 && args[0] == "--rehearsal")
{
    return RehearsalProbe.Run(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--speech")
{
    return await SpeechProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--import")
{
    return await ImportProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--build-package")
{
    return await BuildPackageProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--import-script")
{
    return await ImportScriptCommand.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--dm-acceptance")
{
    return await DmAcceptanceProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--playtest")
{
    return await PlaytestProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--import-wizard")
{
    return await ImportWizardProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--prepare-tablet")
{
    return await TabletPrepareProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--dictation-check")
{
    return await DictationProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--export-session")
{
    return await ExportSessionProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--flip-preview")
{
    return FlipPreviewProbe.Run(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--replay")
{
    return await ReplayProbe.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--context-size")
{
    return ContextSizeProbe.Run(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--backfill-intros")
{
    return await BackfillIntrosCommand.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--backfill-inventory")
{
    return await BackfillInventoryCommand.RunAsync(args.Skip(1).ToArray());
}

if (args.Length > 0 && args[0] == "--latency-probe")
{
    return await LatencyProbe.RunAsync(args.Skip(1).ToArray());
}

Console.WriteLine("LocalDm.Probe:");
Console.WriteLine("  --rehearsal --title <剧本名> --out <体检单路径> [--data <目录>]");
Console.WriteLine("  --speech [--out <dir>] [--model <id>] [--voice <name>]");
Console.WriteLine("  --import --story <dir> [--pages N] [--tier Flash|Basic|Standard|Advanced] [--out <dir>]");
Console.WriteLine("  --build-package --story <剧本根目录> [--title T] [--players 5] [--out <dir>] [--data <dir>]");
Console.WriteLine("  --import-script --story <剧本文件夹> --flow <流程.flow.json> --title <剧本名> --players N [--layouts <版式.json>] [--blank-ok] [--confirm-public] [--data <dir>]   正式导入，替换同名旧包旧局，默认写 %LOCALAPPDATA%\\LocalDm");
Console.WriteLine("  --backfill-intros [--data <dir>] [--package <id|标题>] [--model <id>] [--provider <p>] [--force]   为现有包补抽取公开简介与角色介绍（先自动备份）");
Console.WriteLine("  --dm-acceptance [--data <dir>] [--settings <file>] [--out <dir>] [--phase story|chat|untuned|compare] [--model <id>]");
Console.WriteLine("  --prepare-tablet --package <包.json> [--assets <目录>] [--out <包.json>]");
Console.WriteLine("  --dictation-check [--model-dir <目录>]");
Console.WriteLine("  --export-session [--session <ID>] [--data <dir>] [--out <file>]   默认最近一局，写到 .local/exports/");
return 1;
