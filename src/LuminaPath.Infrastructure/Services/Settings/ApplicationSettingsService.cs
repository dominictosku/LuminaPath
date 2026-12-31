using LuminaPath.Core.Interfaces;
using LuminaPath.Infrastructure.Services.Auditing;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaPath.Infrastructure.Services.Settings;

public sealed class ApplicationSettingsService
{
    public const string SteamApiKey = "Steam.ApiKey";
    public const string PsnBearerToken = "PSN.BearerToken";
    public const string MetadataProvider = "Metadata.Provider";
    public const string MetadataIgdbClientId = "Metadata.IgdbClientId";
    public const string MetadataIgdbClientSecret = "Metadata.IgdbClientSecret";
    public const string MetadataRawgApiKey = "Metadata.RawgApiKey";
    public const string BackgroundJobsScheduledJobsEnabled = "BackgroundJobs.ScheduledJobsEnabled";
    public const string BackgroundJobsBackupIntervalHours = "BackgroundJobs.BackupIntervalHours";
    public const string BackgroundJobsBackupRetentionCount = "BackgroundJobs.BackupRetentionCount";
    public const string BackgroundJobsJobHistoryRetentionDays = "BackgroundJobs.JobHistoryRetentionDays";
    public const string BackgroundJobsMaintenanceIntervalHours = "BackgroundJobs.MaintenanceIntervalHours";
    public const string BackgroundJobsOrphanedBlobCleanupIntervalHours = "BackgroundJobs.OrphanedBlobCleanupIntervalHours";
    public const string NewsEnabled = "News.Enabled";
    public const string NewsCustomRssUrl = "News.CustomRssUrl";
    public const string GoogleCalendarClientId = "GoogleCalendar.ClientId";
    public const string GoogleCalendarClientSecret = "GoogleCalendar.ClientSecret";
    public const string GoogleCalendarName = "GoogleCalendar.CalendarName";
    public const string AiChatEnabled = "AiChat.Enabled";
    public const string AiChatProvider = "AiChat.Provider";
    public const string AiChatMaxToolIterations = "AiChat.MaxToolIterations";
    public const string AiChatEnableMcpTools = "AiChat.EnableMcpTools";
    public const string AiChatEnableWriteTools = "AiChat.EnableWriteTools";
    public const string AnthropicApiKey = "Anthropic.ApiKey";
    public const string AnthropicModel = "Anthropic.Model";
    public const string AnthropicMaxTokens = "Anthropic.MaxTokens";
    public const string AnthropicBaseUrl = "Anthropic.BaseUrl";
    public const string AnthropicVersion = "Anthropic.AnthropicVersion";
    public const string OpenAiApiKey = "OpenAi.ApiKey";
    public const string OpenAiBaseUrl = "OpenAi.BaseUrl";
    public const string OpenAiModel = "OpenAi.Model";
    public const string OpenAiToolChoice = "OpenAi.ToolChoice";
    public const string OpenAiMaxTokens = "OpenAi.MaxTokens";

    private readonly ISettingsStore _store;

    [ActivatorUtilitiesConstructor]
    public ApplicationSettingsService(ISettingsStore store)
    {
        _store = store;
    }

    public ApplicationSettingsService(IDbContextFactory<LuminaPathDbContext> dbContextFactory)
        : this(new SettingsStore(dbContextFactory))
    {
    }

    public ApplicationSettingsService(IDbContextFactory<LuminaPathDbContext> dbContextFactory, AuditLogService? auditLog)
        : this(new SettingsStore(dbContextFactory, auditLog))
    {
    }

    public ApplicationSettingsService(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        AuditLogService? auditLog,
        IDataProtectionProvider? dataProtectionProvider)
        : this(new SettingsStore(dbContextFactory, auditLog, dataProtectionProvider))
    {
    }

    public Task<string> GetSteamApiKeyAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(SteamApiKey, cancellationToken);

    public async Task<bool> HasSteamApiKeyAsync(CancellationToken cancellationToken = default)
        => !string.IsNullOrWhiteSpace(await GetSteamApiKeyAsync(cancellationToken));

    public Task SaveSteamApiKeyAsync(string value, CancellationToken cancellationToken = default)
        => _store.SaveAsync(SteamApiKey, value.Trim(), cancellationToken);

    public Task<string> GetPsnBearerTokenAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(PsnBearerToken, cancellationToken);

    public Task SavePsnBearerTokenAsync(string value, CancellationToken cancellationToken = default)
        => _store.SaveAsync(PsnBearerToken, value.Trim(), cancellationToken);

    public async Task<GameMetadataSettings> GetGameMetadataSettingsAsync(CancellationToken cancellationToken = default)
    {
        var values = await _store.GetManyAsync(
            [MetadataProvider, MetadataIgdbClientId, MetadataIgdbClientSecret, MetadataRawgApiKey],
            cancellationToken);

        return new GameMetadataSettings(
            values[MetadataProvider],
            values[MetadataIgdbClientId],
            values[MetadataIgdbClientSecret],
            values[MetadataRawgApiKey]);
    }

    public Task<string> GetGameMetadataProviderAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(MetadataProvider, cancellationToken);

    public Task<string> GetIgdbClientIdAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(MetadataIgdbClientId, cancellationToken);

    public Task<string> GetIgdbClientSecretAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(MetadataIgdbClientSecret, cancellationToken);

    public Task<string> GetRawgApiKeyAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(MetadataRawgApiKey, cancellationToken);

    public Task SaveGameMetadataSettingsAsync(GameMetadataSettings settings, CancellationToken cancellationToken = default)
        => _store.SaveManyAsync(new Dictionary<string, string>
        {
            [MetadataProvider] = settings.Provider.Trim(),
            [MetadataIgdbClientId] = settings.IgdbClientId.Trim(),
            [MetadataIgdbClientSecret] = settings.IgdbClientSecret.Trim(),
            [MetadataRawgApiKey] = settings.RawgApiKey.Trim(),
        }, cancellationToken);

    public async Task<GoogleCalendarSettings> GetGoogleCalendarSettingsAsync(CancellationToken cancellationToken = default)
    {
        var values = await _store.GetManyAsync(
            [GoogleCalendarClientId, GoogleCalendarClientSecret, GoogleCalendarName],
            cancellationToken);

        return new GoogleCalendarSettings(
            values[GoogleCalendarClientId],
            values[GoogleCalendarClientSecret],
            values[GoogleCalendarName]);
    }

    public Task SaveGoogleCalendarSettingsAsync(GoogleCalendarSettings settings, CancellationToken cancellationToken = default)
        => _store.SaveManyAsync(new Dictionary<string, string>
        {
            [GoogleCalendarClientId] = settings.ClientId.Trim(),
            [GoogleCalendarClientSecret] = settings.ClientSecret.Trim(),
            [GoogleCalendarName] = settings.CalendarName.Trim(),
        }, cancellationToken);

    public async Task<bool> GetNewsEnabledAsync(CancellationToken cancellationToken = default)
    {
        var value = await _store.GetAsync(NewsEnabled, cancellationToken);
        return string.IsNullOrWhiteSpace(value) || bool.TryParse(value, out var enabled) && enabled;
    }

    public async Task<BackgroundJobStoredSettings> GetBackgroundJobSettingsAsync(CancellationToken cancellationToken = default)
    {
        var values = await _store.GetManyAsync(
            [
                BackgroundJobsScheduledJobsEnabled,
                BackgroundJobsBackupIntervalHours,
                BackgroundJobsBackupRetentionCount,
                BackgroundJobsJobHistoryRetentionDays,
                BackgroundJobsMaintenanceIntervalHours,
                BackgroundJobsOrphanedBlobCleanupIntervalHours
            ],
            cancellationToken);

        return new BackgroundJobStoredSettings(
            values[BackgroundJobsScheduledJobsEnabled],
            values[BackgroundJobsBackupIntervalHours],
            values[BackgroundJobsBackupRetentionCount],
            values[BackgroundJobsJobHistoryRetentionDays],
            values[BackgroundJobsMaintenanceIntervalHours],
            values[BackgroundJobsOrphanedBlobCleanupIntervalHours]);
    }

    public Task SaveBackgroundJobSettingsAsync(BackgroundJobStoredSettings settings, CancellationToken cancellationToken = default)
        => _store.SaveManyAsync(new Dictionary<string, string>
        {
            [BackgroundJobsScheduledJobsEnabled] = settings.ScheduledJobsEnabled.Trim(),
            [BackgroundJobsBackupIntervalHours] = settings.BackupIntervalHours.Trim(),
            [BackgroundJobsBackupRetentionCount] = settings.BackupRetentionCount.Trim(),
            [BackgroundJobsJobHistoryRetentionDays] = settings.JobHistoryRetentionDays.Trim(),
            [BackgroundJobsMaintenanceIntervalHours] = settings.MaintenanceIntervalHours.Trim(),
            [BackgroundJobsOrphanedBlobCleanupIntervalHours] = settings.OrphanedBlobCleanupIntervalHours.Trim(),
        }, cancellationToken);

    public async Task<AiChatStoredSettings> GetAiChatSettingsAsync(CancellationToken cancellationToken = default)
    {
        var values = await _store.GetManyAsync(
            [
                AiChatEnabled, AiChatProvider, AiChatMaxToolIterations, AiChatEnableMcpTools, AiChatEnableWriteTools,
                AnthropicApiKey, AnthropicModel, AnthropicMaxTokens, AnthropicBaseUrl, AnthropicVersion,
                OpenAiApiKey, OpenAiBaseUrl, OpenAiModel, OpenAiToolChoice, OpenAiMaxTokens
            ],
            cancellationToken);

        return new AiChatStoredSettings(
            values[AiChatEnabled],
            values[AiChatProvider],
            values[AiChatMaxToolIterations],
            values[AiChatEnableMcpTools],
            values[AiChatEnableWriteTools],
            values[AnthropicApiKey],
            values[AnthropicModel],
            values[AnthropicMaxTokens],
            values[AnthropicBaseUrl],
            values[AnthropicVersion],
            values[OpenAiApiKey],
            values[OpenAiBaseUrl],
            values[OpenAiModel],
            values[OpenAiToolChoice],
            values[OpenAiMaxTokens]);
    }

    public Task SaveAiChatSettingsAsync(AiChatStoredSettings settings, CancellationToken cancellationToken = default)
        => _store.SaveManyAsync(new Dictionary<string, string>
        {
            [AiChatEnabled] = settings.Enabled.Trim(),
            [AiChatProvider] = settings.Provider.Trim(),
            [AiChatMaxToolIterations] = settings.MaxToolIterations.Trim(),
            [AiChatEnableMcpTools] = settings.EnableMcpTools.Trim(),
            [AiChatEnableWriteTools] = settings.EnableWriteTools.Trim(),
            [AnthropicApiKey] = settings.AnthropicApiKey.Trim(),
            [AnthropicModel] = settings.AnthropicModel.Trim(),
            [AnthropicMaxTokens] = settings.AnthropicMaxTokens.Trim(),
            [AnthropicBaseUrl] = settings.AnthropicBaseUrl.Trim(),
            [AnthropicVersion] = settings.AnthropicVersion.Trim(),
            [OpenAiApiKey] = settings.OpenAiApiKey.Trim(),
            [OpenAiBaseUrl] = settings.OpenAiBaseUrl.Trim(),
            [OpenAiModel] = settings.OpenAiModel.Trim(),
            [OpenAiToolChoice] = settings.OpenAiToolChoice.Trim(),
            [OpenAiMaxTokens] = settings.OpenAiMaxTokens.Trim(),
        }, cancellationToken);

    public Task SaveNewsEnabledAsync(bool enabled, CancellationToken cancellationToken = default)
        => _store.SaveAsync(NewsEnabled, enabled.ToString(), cancellationToken);

    public Task<string> GetNewsCustomRssUrlAsync(CancellationToken cancellationToken = default)
        => _store.GetAsync(NewsCustomRssUrl, cancellationToken);

    public Task SaveNewsCustomRssUrlAsync(string value, CancellationToken cancellationToken = default)
        => _store.SaveAsync(NewsCustomRssUrl, value.Trim(), cancellationToken);
}

public sealed record GameMetadataSettings(
    string Provider,
    string IgdbClientId,
    string IgdbClientSecret,
    string RawgApiKey);

public sealed record GoogleCalendarSettings(
    string ClientId,
    string ClientSecret,
    string CalendarName);

public sealed record BackgroundJobStoredSettings(
    string ScheduledJobsEnabled,
    string BackupIntervalHours,
    string BackupRetentionCount,
    string JobHistoryRetentionDays,
    string MaintenanceIntervalHours,
    string OrphanedBlobCleanupIntervalHours);

public sealed record AiChatStoredSettings(
    string Enabled,
    string Provider,
    string MaxToolIterations,
    string EnableMcpTools,
    string EnableWriteTools,
    string AnthropicApiKey,
    string AnthropicModel,
    string AnthropicMaxTokens,
    string AnthropicBaseUrl,
    string AnthropicVersion,
    string OpenAiApiKey,
    string OpenAiBaseUrl,
    string OpenAiModel,
    string OpenAiToolChoice,
    string OpenAiMaxTokens);
