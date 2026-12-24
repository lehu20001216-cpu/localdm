using System.Security.Cryptography;
using System.Runtime.Versioning;
using System.Text;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Core.Ports;
using LocalDm.Core.Storage;

namespace LocalDm.Infrastructure.Storage;

/// <summary>
/// 一次完整会话运行的装配：数据根目录、SQLite 存档与设置。
/// 运行数据不存安装目录。
/// </summary>
public sealed class SessionContext : IDisposable
{
    private readonly SessionStore _store;

    private SessionContext(string dataRoot, SessionStore store, SettingsStore settings)
    {
        DataRoot = dataRoot;
        _store = store;
        Settings = settings;
    }

    public string DataRoot { get; }

    public SettingsStore Settings { get; }

    public ISessionStore Store => _store;

    /// <summary>
    /// 运行数据根目录：%LOCALAPPDATA%\LocalDm，可用环境变量 LOCALDM_DATA_ROOT 覆盖（测试用）。
    /// </summary>
    public static string ResolveDataRoot()
    {
        var overridden = Environment.GetEnvironmentVariable("LOCALDM_DATA_ROOT");
        if (!string.IsNullOrWhiteSpace(overridden))
        {
            return overridden;
        }

        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(local, "LocalDm");
    }

    public static async Task<SessionContext> OpenAsync(
        string? dataRoot,
        CancellationToken cancellationToken = default)
    {
        var root = dataRoot ?? ResolveDataRoot();
        Directory.CreateDirectory(root);

        var store = new SessionStore(Path.Combine(root, "sessions.db"));
        await store.InitializeAsync(cancellationToken);

        var settings = new SettingsStore(Path.Combine(root, "settings.json"), Path.Combine(root, "secrets"));
        return new SessionContext(root, store, settings);
    }

    public void Dispose() => _store.Dispose();
}

/// <summary>
/// 普通设置存储；旧服务地址及凭据引用不再序列化，旧密文不读取或删除。
/// </summary>
public sealed class SettingsStore
{
    /// <summary>
    /// 所有写入共用一把锁：主持台切音色与设置页保存可能同时写同一个文件，
    /// 不串行化会写出交错或截断的 JSON。
    /// </summary>
    private static readonly SemaphoreSlim WriteLock = new(1, 1);

    private readonly string _settingsPath;

    public SettingsStore(string settingsPath, string secretDirectory)
    {
        _settingsPath = settingsPath;
        // 兼容现有调用方构造参数：旧密文目录不再被读取或写入。
        _ = secretDirectory;
    }

    public string SettingsPath => _settingsPath;

    public async Task<ToolSettings> LoadAsync(CancellationToken cancellationToken)
    {
        if (!File.Exists(_settingsPath))
        {
            return ToolSettings.Default;
        }

        var json = await File.ReadAllTextAsync(_settingsPath, cancellationToken);
        return Parse(json);
    }

    /// <summary>
    /// 同步读取当前设置。界面每次动作前调用，保证「刚在设置页保存的 model ID」立刻生效，
    /// 不会因为启动时缓存了旧值而提示未选择模型。
    /// </summary>
    public ToolSettings Load() =>
        File.Exists(_settingsPath) ? Parse(File.ReadAllText(_settingsPath)) : ToolSettings.Default;

    private ToolSettings Parse(string json)
    {
        SettingsDto dto;
        try
        {
            dto = System.Text.Json.JsonSerializer.Deserialize<SettingsDto>(json) ?? new SettingsDto();
        }
        catch (System.Text.Json.JsonException)
        {
            // 设置文件损坏（写入过程中断电等）不应该让整个应用起不来。
            // 但也不能就这么把默认值写回去 —— 那会把还能人工修复的内容覆盖掉。
            // 先把坏文件改名备份，再退回默认设置。
            LocalDm.Core.Diagnostics.RunLog.Write("Settings", "settings.json 解析失败，已退回默认设置。");
            try
            {
                var backup = _settingsPath + ".corrupt-" + DateTime.Now.ToString("yyyyMMdd-HHmmss");
                File.Move(_settingsPath, backup, overwrite: true);
            }
            catch (IOException)
            {
                // 备份失败也不影响启动。
            }

            return ToolSettings.Default;
        }

        var migrated = dto.TabletMentionOnlyDefaultMigrated == true;
        var tabletMentionOnly = migrated && (dto.TabletMentionOnly ?? false);
        var beforeExperience = !migrated && dto.BeforeExperience is { } before
            ? before with { MentionOnly = false }
            : dto.BeforeExperience;
        var experience = ExperiencePack.Read(dto.ExperienceJson);
        if (!migrated && experience is not null)
        {
            // 预设里也存着旧默认；不改的话，调一下语气就会把点名开关带回来。
            experience = experience with { Soundscapes = experience.Soundscapes with { MentionOnly = false } };
        }

        return new ToolSettings
        {
            MagpieBaseUri = ToolSettings.DefaultMagpieUri,
            ModelId = dto.ModelId,
            ModelProvider = dto.ModelProvider,
            MineruExecutable = dto.MineruExecutable,
            OcrPythonPath = dto.OcrPythonPath,
            VoiceId = dto.VoiceId,
            CloudVoiceModel = dto.CloudVoiceModel,
            CloudVoiceId = dto.CloudVoiceId,
            Experience = experience,
            BeforeExperience = beforeExperience,
            ListeningFeedback = dto.ListeningFeedback,
            InputHint = dto.InputHint ?? ToolSettings.Default.InputHint,
            // 旧设置文件没有这一项：默认自动朗读，与旧行为一致。
            AutoRead = dto.AutoRead ?? true,
            // 旧设置文件同样没有上下文长度：按默认值处理，不让旧存档开不了局。
            ContextWindowTokens = dto.ContextWindowTokens ?? ToolSettings.DefaultContextWindowTokens,
            // 旧设置文件没有界面缩放与对话宽度：保持原来的观感（1.0 倍、标准宽度）。
            UiScale = dto.UiScale ?? ToolSettings.DefaultUiScale,
            ChatWidthMode = dto.ChatWidthMode ?? ChatWidthMode.Standard,
            LightTheme = dto.LightTheme ?? false,
            Motion = dto.Motion ?? true,
            DictationMode = dto.DictationMode ?? DictationMode.Vad,
            DictationVadSilenceMs = dto.DictationVadSilenceMs ?? ToolSettings.DefaultDictationVadSilenceMs,
            DictationDeviceName = dto.DictationDeviceName,
            LastSelectedPackageId = dto.LastSelectedPackageId,
            HostAutonomyMode = dto.HostAutonomyMode ?? LocalDm.Core.Game.HostAutonomyMode.Assisted,
            ProactiveSpeechEnabled = dto.ProactiveSpeechEnabled ?? false,
            TabletMentionOnly = tabletMentionOnly,
            TabletMentionOnlyDefaultMigrated = true,
            SpeechSpeed = dto.SpeechSpeed is { } savedSpeed && float.IsFinite(savedSpeed)
                ? Math.Clamp(savedSpeed, ToolSettings.MinSpeechSpeed, ToolSettings.MaxSpeechSpeed)
                : ToolSettings.DefaultSpeechSpeed,
        };
    }

    /// <summary>
    /// 异步保存设置。写临时文件再原子替换，避免中途退出留下半截 JSON。
    /// </summary>
    public async Task SaveAsync(ToolSettings settings, CancellationToken cancellationToken)
    {
        var payload = Serialize(settings);
        await WriteLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            WriteAtomically(payload);
        }
        finally
        {
            WriteLock.Release();
        }
    }

    /// <summary>原子更新：在同一写锁中读取现有配置并仅修改所需字段。</summary>
    public async Task<ToolSettings> UpdateAsync(
        Func<ToolSettings, ToolSettings?> mutator, CancellationToken cancellationToken)
    {
        await WriteLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var current = Load();
            var updated = mutator(current);
            if (updated is null) return current;
            WriteAtomically(Serialize(updated));
            return updated;
        }
        finally { WriteLock.Release(); }
    }

    /// <summary>
    /// 同步保存设置，供界面线程的即时保存使用（例如主持台切换音色）。
    /// 与 <see cref="SaveAsync"/> 共用同一份序列化与写盘逻辑，两条路径不会分叉。
    /// </summary>
    public void Save(ToolSettings settings)
    {
        var payload = Serialize(settings);
        WriteLock.Wait();
        try
        {
            WriteAtomically(payload);
        }
        finally
        {
            WriteLock.Release();
        }
    }

    /// <summary>设置项 → DTO。两条保存路径共用，避免新增设置项时只改一处。</summary>
    private static SettingsDto ToDto(ToolSettings settings) => new()
    {
        ModelId = settings.ModelId,
        ModelProvider = settings.ModelProvider,
        MineruExecutable = settings.MineruExecutable,
        OcrPythonPath = settings.OcrPythonPath,
        VoiceId = settings.VoiceId,
        CloudVoiceModel = settings.CloudVoiceModel,
        CloudVoiceId = settings.CloudVoiceId,
        ExperienceJson = settings.Experience?.Export(),
        BeforeExperience = settings.BeforeExperience,
        ListeningFeedback = settings.ListeningFeedback,
        InputHint = settings.InputHint,
        AutoRead = settings.AutoRead,
        ContextWindowTokens = settings.ContextWindowTokens,
        UiScale = settings.UiScale,
        ChatWidthMode = settings.ChatWidthMode,
        LightTheme = settings.LightTheme,
        Motion = settings.Motion,
        DictationMode = settings.DictationMode,
        DictationVadSilenceMs = settings.DictationVadSilenceMs,
        DictationDeviceName = settings.DictationDeviceName,
        LastSelectedPackageId = settings.LastSelectedPackageId,
        HostAutonomyMode = settings.HostAutonomyMode,
        ProactiveSpeechEnabled = settings.ProactiveSpeechEnabled,
        TabletMentionOnly = settings.TabletMentionOnly,
        TabletMentionOnlyDefaultMigrated = settings.TabletMentionOnlyDefaultMigrated,
        SpeechSpeed = settings.SpeechSpeed,
    };

    private static string Serialize(ToolSettings settings)
    {
        settings.Validate();
        return System.Text.Json.JsonSerializer.Serialize(ToDto(settings), SerializerOptions);
    }

    /// <summary>写临时文件后原子替换目标文件：中途失败不会破坏原有设置。</summary>
    private void WriteAtomically(string payload) =>
        AtomicFileWriter.WriteAllText(_settingsPath, payload, Encoding.UTF8);

    /// <summary>启动时迁移历史模型选择；只写普通设置，不接触旧密文。</summary>
    public async Task<ToolSettings> RetireLegacyModelSettingsAsync(CancellationToken cancellationToken)
    {
        await WriteLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!File.Exists(_settingsPath)) return ToolSettings.Default;
            var current = Load();
            var normalized = ModelSettingsMigration.Normalize(current);
            var payload = Serialize(normalized);
            if (!File.Exists(_settingsPath)) return normalized; // 损坏文件已备份，不覆盖。
            var original = File.ReadAllText(_settingsPath);
            if (!string.Equals(original, payload, StringComparison.Ordinal)) WriteAtomically(payload);
            return normalized;
        }
        finally { WriteLock.Release(); }
    }

    public static bool IsSecretMaterialPersistedAsPlainText(string settingsPath, string plainKey)
    {
        if (!File.Exists(settingsPath))
        {
            return false;
        }

        var text = File.ReadAllText(settingsPath);
        return text.Contains(plainKey, StringComparison.Ordinal);
    }

    private static readonly System.Text.Json.JsonSerializerOptions SerializerOptions = new()
    {
        WriteIndented = true,
    };

    private sealed class SettingsDto
    {
        public string? ModelId { get; set; }
        public string? ModelProvider { get; set; }

        public string? MineruExecutable { get; set; }

        /// <summary>可空：旧设置文件没有这一项时退回环境变量与 python。</summary>
        public string? OcrPythonPath { get; set; }

        public string? VoiceId { get; set; }

        /// <summary>可空：旧设置文件没有云端语音，按未启用处理。</summary>
        public string? CloudVoiceModel { get; set; }

        public string? CloudVoiceId { get; set; }
        public string? ExperienceJson { get; set; }
        public TableSound? BeforeExperience { get; set; }
        public bool ListeningFeedback { get; set; }

        public string? InputHint { get; set; }

        /// <summary>可空：旧设置文件没有这一项时按默认「自动朗读」处理。</summary>
        public bool? AutoRead { get; set; }

        /// <summary>可空：旧设置文件没有这一项时按默认上下文长度处理。</summary>
        public int? ContextWindowTokens { get; set; }

        /// <summary>可空：旧设置文件没有这一项时按 1.0 倍处理。</summary>
        public double? UiScale { get; set; }

        /// <summary>可空：旧设置文件没有这一项时按标准宽度处理。</summary>
        public ChatWidthMode? ChatWidthMode { get; set; }

        /// <summary>可空：旧设置文件没有这一项时按深色处理。</summary>
        public bool? LightTheme { get; set; }

        /// <summary>可空：旧设置文件没有这一项时默认开启动效。</summary>
        public bool? Motion { get; set; }

        /// <summary>可空：旧设置文件没有这一项时默认 VAD 自动分段。</summary>
        public DictationMode? DictationMode { get; set; }

        /// <summary>可空：旧设置文件没有这一项时默认 420ms。</summary>
        public int? DictationVadSilenceMs { get; set; }

        /// <summary>可空：指定麦克风名称。</summary>
        public string? DictationDeviceName { get; set; }

        /// <summary>可空：上次在剧本库选中的剧本包 ID。</summary>
        public string? LastSelectedPackageId { get; set; }

        /// <summary>可空：旧设置文件没有这一项时按 Assisted 处理。</summary>
        public LocalDm.Core.Game.HostAutonomyMode? HostAutonomyMode { get; set; }

        /// <summary>可空：旧设置文件没有这一项时默认关闭。</summary>
        public bool? ProactiveSpeechEnabled { get; set; }

        /// <summary>可空：旧设置文件没有这一项时默认关闭（每句公开发言都回应）。</summary>
        public bool? TabletMentionOnly { get; set; }

        /// <summary>一次性迁移标记：已将旧默认 TabletMentionOnly=true 改为 false。</summary>
        public bool? TabletMentionOnlyDefaultMigrated { get; set; }

        /// <summary>可空：旧设置文件没有这一项时默认 1.0x 语速。</summary>
        public float? SpeechSpeed { get; set; }
    }
}

/// <summary>
/// 包指纹工具：把源文件 hash/页数/顺序与来源索引归一化成稳定 hash。
/// </summary>
public static class ManifestFingerprint
{
    public static string Compute(IEnumerable<SourceFile> files)
    {
        var builder = new StringBuilder();
        foreach (var file in files.OrderBy(f => f.FileId, StringComparer.Ordinal))
        {
            builder.Append(file.FileId)
                .Append('|')
                .Append(file.ContentHash)
                .Append('|')
                .Append(file.PageCount)
                .Append('|')
                .Append((int)file.Origin)
                .Append('\n');
        }

        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(builder.ToString()));
        return Convert.ToHexStringLower(bytes);
    }

    public static string ComputeSha256(string filePath)
    {
        using var stream = File.OpenRead(filePath);
        return Convert.ToHexStringLower(SHA256.HashData(stream));
    }

    /// <summary>对内存文本计算 SHA-256（来源文本 hash）。</summary>
    public static string ComputeSha256Text(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
}
