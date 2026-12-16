using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class NativeModelCatalogTests
{
    [Fact]
    public void I006_ClaudeCatalogContainsOnlySonnet55AndOpus55WithAliases()
    {
        Assert.Equal(new[] { "claude/sonnet-5.5", "claude/opus-5.5" }, ModelCatalog.ClaudeModels);
        Assert.Equal("claude/sonnet-5.5", ModelCatalog.Canonicalize("claude/sonnet"));
        Assert.Equal("claude/opus-5.5", ModelCatalog.Canonicalize("claude-cli/opus"));
        Assert.DoesNotContain(ModelCatalog.ClaudeModels, id => id.Contains("3-", StringComparison.Ordinal));
    }

    [Fact]
    public void I007_CodexCatalogContainsExactlyThreeRequiredModels()
    {
        Assert.Equal(new[] { "codex/gpt-6.2-sol", "codex/gpt-6.1-sol", "codex/gpt-6-luna" },
            ModelCatalog.CodexModels);
    }
}
