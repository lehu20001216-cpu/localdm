using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Tablet;

namespace LocalDm.App;

/// <summary>
/// 当前剧本包的音频索引：按 cueId 找 <c>&lt;数据根&gt;/audio</c> 下的真实文件。
///
/// 判定的三件事与主持人现场一致：只认已声明的音频、绑定它的 TargetRoleId、
/// 路径不许跳出 audio 目录。不返回相对路径以外的任何本机信息。
/// </summary>
internal sealed class CurrentPackageAudioLibrary(Func<ScriptPackage?> package, string? dataRoot) : ITabletAudioLibrary
{
    public bool TryFind(string cueId, out TabletAudioCue cue)
    {
        cue = null!;
        var current = package();
        if (current is null || string.IsNullOrEmpty(dataRoot) || string.IsNullOrWhiteSpace(cueId)) return false;

        PhaseAudioCue? match = null;
        string? matchPhaseId = null;
        foreach (var phase in current.Phases)
        {
            foreach (var candidate in phase.AudioCues ?? [])
            {
                if (!string.Equals(candidate.CueId, cueId, StringComparison.Ordinal)) continue;
                match = candidate;
                matchPhaseId = phase.PhaseId;
                break;
            }

            if (match is not null) break;
        }

        if (match is null || string.IsNullOrWhiteSpace(match.RelativePath)) return false;

        var audioRoot = Path.GetFullPath(Path.Combine(dataRoot, "audio"));
        var relative = match.RelativePath.Replace('/', Path.DirectorySeparatorChar).TrimStart(Path.DirectorySeparatorChar);
        if (Path.IsPathRooted(relative) || relative.Split(Path.DirectorySeparatorChar).Contains("..")) return false;

        var full = Path.GetFullPath(Path.Combine(audioRoot, relative));
        if (!full.StartsWith(audioRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return false;

        cue = new TabletAudioCue(
            match.CueId,
            full,
            ContentTypeFor(full),
            match.TargetRoleId,
            string.IsNullOrWhiteSpace(match.TriggerNote) ? match.CueId : match.TriggerNote,
            PhaseId: matchPhaseId);
        return true;
    }

    private static string ContentTypeFor(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".wav" => "audio/wav",
        ".m4a" or ".mp4" => "audio/mp4",
        ".ogg" or ".oga" => "audio/ogg",
        ".aac" => "audio/aac",
        _ => "audio/mpeg",
    };
}
