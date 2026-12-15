using System;
using System.Collections.Generic;
using System.Linq;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Tablet;

namespace LocalDm.App.PcUi;

public sealed record PcPreviewRole(string Name, string? Description);
public sealed record PcPreviewPhase(string Title);
public sealed record PcLibraryPreview(PcPackageKey Key, string Title, int PlayerCount, int MaterialCount,
    bool CanStart, string? Synopsis, IReadOnlyList<PcPreviewRole> Roles, IReadOnlyList<PcPreviewPhase> Phases);

public sealed record PcIntroSource(string FileId, string FileName, int PageNumber);
public sealed record PcIntroRoleReview(string RoleId, string DisplayName, string? Description,
    string Status, string? ImageUrl, IReadOnlyList<PcIntroSource> Sources);
public sealed record PcLibraryIntroReview(PcPackageKey Key, string? SynopsisText, string SynopsisStatus,
    IReadOnlyList<PcIntroSource> SynopsisSources, IReadOnlyList<PcIntroRoleReview> Roles)
{
    public IReadOnlyList<PcIntroSource> ClueSources { get; init; } = [];
}
public sealed record PcSourceThumbnail(string DataUrl);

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
        var synopsis = ready && !string.IsNullOrWhiteSpace(package.PublicSynopsis?.Text)
            ? package.PublicSynopsis!.Text.Trim()
            : null;
        var introductions = ready ? package.Tablet?.PublicRoleIntroductions : null;
        var roles = package.Roles.Select((role, index) =>
        {
            string? description = null;
            if (introductions is not null && introductions.TryGetValue(role.RoleId, out var entry) &&
                !string.IsNullOrWhiteSpace(entry.Description))
                description = entry.Description;
            return new PcPreviewRole(string.IsNullOrWhiteSpace(role.RoleId) ? $"角色 {index + 1:00}" : role.RoleId, description);
        }).ToArray();
        var phases = package.Phases.Select((phase, index) =>
            new PcPreviewPhase(string.IsNullOrWhiteSpace(phase.Title) ? $"流程环节 {index + 1}" : phase.Title)).ToArray();
        return new PcLibraryPreview(new PcPackageKey(package.PackageId, package.Version, package.Identity),
            package.Title, package.PlayerCount, package.Materials.Count, ready, synopsis, roles, phases);
    }

    /// <summary>Tablet lobby whitelist. Reuse the desktop preview's approval checks;
    /// never serialize its phase list, source references, material counts or package key.</summary>
    public static TabletPackageOption CreateTabletOption(LibraryPackageRow row)
    {
        var preview = Create(row);
        var package = row.Package;
        var assetsDir = string.IsNullOrWhiteSpace(row.FilePath) ? null : TabletMaterials.AssetsDirectory(row.FilePath);
        var roles = preview.Roles.Select((role, index) =>
        {
            if (string.IsNullOrWhiteSpace(role.Description)) return null;
            var image = assetsDir is not null
                ? PublicIntroService.TryRenderRoleImageDataUrl(package, package.Roles[index].RoleId, assetsDir, 360)
                : null;
            return new TabletPublicPreviewRole(role.Name, role.Description, image);
        }).OfType<TabletPublicPreviewRole>().ToArray();
        // ScriptPackage currently has no approved duration field; never estimate from private material.
        return new TabletPackageOption(package.PackageId, preview.Title, preview.PlayerCount,
            DurationMinutes: null, Synopsis: preview.Synopsis, Roles: roles);
    }

    public static PcLibraryPreview? Find(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        var match = MatchSingle(rows, key);
        return match is null ? null : Create(match);
    }

    public static PcLibraryIntroReview CreateIntroReview(LibraryPackageRow row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var package = row.Package;
        var syn = package.PublicSynopsis;
        var synStatus = syn is null || string.IsNullOrWhiteSpace(syn.Text)
            ? "missing"
            : syn.IsConfirmed ? "confirmed" : "pending";
        var synSources = (syn?.Sources ?? [])
            .Select(s => new PcIntroSource(s.FileId, string.IsNullOrWhiteSpace(s.FileName) ? s.FileId : s.FileName, s.PageNumber))
            .ToArray();

        var assetsDir = string.IsNullOrWhiteSpace(row.FilePath) ? null : TabletMaterials.AssetsDirectory(row.FilePath);
        var intros = package.Tablet?.PublicRoleIntroductions;
        var roles = package.Roles.Select(role =>
        {
            TabletPublicRoleIntroduction? entry = null;
            var hasEntry = intros is not null && intros.TryGetValue(role.RoleId, out entry);
            var desc = hasEntry && !string.IsNullOrWhiteSpace(entry!.Description) ? entry.Description : null;
            var status = desc is null
                ? "missing"
                : entry!.ApprovedForSelection && entry.Status != PublicIntroStatus.PendingReview
                    ? "confirmed"
                    : "pending";
            var imageUrl = assetsDir is not null && hasEntry && !string.IsNullOrWhiteSpace(entry!.ImageAssetId)
                ? PublicIntroService.TryRenderRoleImageDataUrl(package, role.RoleId, assetsDir, 360)
                : null;
            var sources = (entry?.Sources ?? [])
                .Select(s => new PcIntroSource(s.FileId, string.IsNullOrWhiteSpace(s.FileName) ? s.FileId : s.FileName, s.PageNumber))
                .ToArray();
            return new PcIntroRoleReview(role.RoleId, role.RoleId, desc, status, imageUrl, sources);
        }).ToArray();

        return new PcLibraryIntroReview(
            new PcPackageKey(package.PackageId, package.Version, package.Identity),
            syn?.Text,
            synStatus,
            synSources,
            roles) { ClueSources = LibraryClueSources.For(row).Sources };
    }

    public static PcLibraryIntroReview? FindIntroReview(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        var match = MatchSingle(rows, key);
        return match is null ? null : CreateIntroReview(match);
    }

    public static PcSourceThumbnail? RenderSourceThumbnail(
        IReadOnlyList<LibraryPackageRow> rows,
        PcPackageKey key,
        string fileId,
        int pageNumber)
    {
        var match = MatchSingle(rows, key);
        if (match is null) return null;
        var url = LibraryClueSources.IsClue(fileId)
            ? LibraryClueSources.For(match).TryRender(match, fileId, pageNumber)
            : PublicIntroService.TryRenderSourceThumbnailDataUrl(match.Package, fileId, pageNumber);
        return url is null ? null : new PcSourceThumbnail(url);
    }

    public static LibraryPackageRow? MatchSingle(IReadOnlyList<LibraryPackageRow> rows, PcPackageKey key)
    {
        // Resolve only against the loaded catalog; no caller-controlled file access.
        var matches = rows.Where(row => row.Package.PackageId == key.PackageId &&
            row.Package.Version == key.PackageVersion && row.Package.Identity == key.Identity).Take(2).ToArray();
        return matches.Length == 1 ? matches[0] : null;
    }
}
