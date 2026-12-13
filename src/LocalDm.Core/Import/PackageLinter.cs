using LocalDm.Core.Domain;

namespace LocalDm.Core.Import;

/// <summary>
/// 静态剧本包检查器：在导入冻结或加载校验时检查跨引用完整性、暗室专属音频角色绑定与防卡死规则，
/// 防止缺失 <see cref="PhaseAudioCue.TargetRoleId"/> 或悬空材料编号进入运行期。
/// </summary>
public static class PackageLinter
{
    public static PackageLintReport Lint(ScriptPackage package) => PackageStaticLinter.Lint(package);
}
