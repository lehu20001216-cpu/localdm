using System;
using System.Collections.Generic;
using System.Linq;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;

namespace LocalDm.App.PcUi;

public sealed record PcPreviewRole(string Name, string? Description);
public sealed record PcPreviewPhase(string Title);
public sealed record PcLibraryPreview(PcPackageKey Key, string Title, int PlayerCount, int MaterialCount,
    bool CanStart, string? Synopsis, IReadOnlyList<PcPreviewRole> Roles, IReadOnlyList<PcPreviewPhase> Phases);

/// <summary>Only explicitly public metadata crosses the PC presentation boundary.
/// Images remain unavailable until a separately authorized asset resolver exists.
/// Never read source documents or serialize the package itself.</summary>
public static class LibraryPreviewProjection
{
    public static PcLibraryPreview Create(LibraryPackageRow row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var package = row.Package;
        var ready = row.CanStart && package.Validation == PackageValidationState.Ready;
        var introductions = ready ? package.Tablet?.PublicRoleIntroductions : null;
        var roles = package.Roles.Select((role, index) =>
        {
            string? description = null;
            if (introductions is not null && introductions.TryGetValue(role.RoleId, out var entry) &&
                entry.ApprovedForSelection && !string.IsNullOrWhiteSpace(entry.Description))
                description = entry.Description;
            return new PcPreviewRole($"角色 {index + 1:00}", description);
        }).ToArray();
        var phases = package.Phases.Select((_, index) => new PcPreviewPhase($"流程环节 {index + 1}")).ToArray();
        return new PcLibraryPreview(new PcPackageKey(package.PackageId, package.Version, package.Identity),
            package.Title, package.PlayerCount, package.Materials.Count, ready, null, roles, phases);
    }

    public static PcLibraryPreview? Find(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        // Resolve only against the loaded catalog; no caller-controlled file access.
        var matches = rows.Where(row => row.Package.PackageId == key.PackageId &&
            row.Package.Version == key.PackageVersion && row.Package.Identity == key.Identity).Take(2).ToArray();
        return matches.Length == 1 ? Create(matches[0]) : null;
    }
}
