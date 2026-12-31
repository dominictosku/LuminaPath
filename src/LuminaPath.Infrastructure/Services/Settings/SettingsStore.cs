using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Auditing;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaPath.Infrastructure.Services.Settings;

public sealed class SettingsStore : ISettingsStore
{
    private const string ProtectedValuePrefix = "dp:v1:";
    private const string DataProtectionPurpose = "ApplicationSettings.SensitiveValue";

    private static readonly HashSet<string> SensitiveKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        ApplicationSettingsService.SteamApiKey,
        ApplicationSettingsService.PsnBearerToken,
        ApplicationSettingsService.MetadataIgdbClientSecret,
        ApplicationSettingsService.MetadataRawgApiKey,
        ApplicationSettingsService.GoogleCalendarClientSecret,
        ApplicationSettingsService.AnthropicApiKey,
        ApplicationSettingsService.OpenAiApiKey
    };

    private readonly IDbContextFactory<LuminaPathDbContext> _dbContextFactory;
    private readonly AuditLogService? _auditLog;
    private readonly IDataProtector? _protector;
    private readonly TimeProvider _timeProvider;

    [ActivatorUtilitiesConstructor]
    public SettingsStore(
        IDbContextFactory<LuminaPathDbContext> dbContextFactory,
        AuditLogService? auditLog = null,
        IDataProtectionProvider? dataProtectionProvider = null,
        TimeProvider? timeProvider = null)
    {
        _dbContextFactory = dbContextFactory;
        _auditLog = auditLog;
        _protector = dataProtectionProvider?.CreateProtector(DataProtectionPurpose);
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<string> GetAsync(string key, CancellationToken cancellationToken = default)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var raw = await context.ApplicationSettings
            .AsNoTracking()
            .Where(setting => setting.Key == key)
            .Select(setting => setting.Value)
            .FirstOrDefaultAsync(cancellationToken);

        return UnprotectIfNeeded(key, raw);
    }

    public async Task<Dictionary<string, string>> GetManyAsync(
        IEnumerable<string> keys,
        CancellationToken cancellationToken = default)
    {
        var keyList = keys.Distinct(StringComparer.Ordinal).ToList();
        if (keyList.Count == 0)
        {
            return new Dictionary<string, string>(StringComparer.Ordinal);
        }

        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var stored = await context.ApplicationSettings
            .AsNoTracking()
            .Where(setting => keyList.Contains(setting.Key))
            .ToDictionaryAsync(setting => setting.Key, setting => setting.Value, cancellationToken);

        var result = new Dictionary<string, string>(keyList.Count, StringComparer.Ordinal);
        foreach (var key in keyList)
        {
            result[key] = UnprotectIfNeeded(key, stored.GetValueOrDefault(key));
        }

        return result;
    }

    public Task SaveAsync(string key, string value, CancellationToken cancellationToken = default)
    {
        return SaveManyAsync(new Dictionary<string, string> { [key] = value }, cancellationToken);
    }

    public async Task SaveManyAsync(IReadOnlyDictionary<string, string> values, CancellationToken cancellationToken = default)
    {
        if (values.Count == 0)
        {
            return;
        }

        await using var context = await _dbContextFactory.CreateDbContextAsync(cancellationToken);
        var keys = values.Keys.ToList();
        var existingByKey = await context.ApplicationSettings
            .Where(item => keys.Contains(item.Key))
            .ToDictionaryAsync(item => item.Key, cancellationToken);

        var now = _timeProvider.GetUtcNow().UtcDateTime;
        var changes = new List<(string Key, string? OldValue, string NewValue)>();

        foreach (var (key, newValue) in values)
        {
            existingByKey.TryGetValue(key, out var setting);
            var oldPlainValue = setting is null ? null : UnprotectIfNeeded(key, setting.Value);
            var storedValue = ProtectIfNeeded(key, newValue);

            var needsEncryptionUpgrade = setting is not null
                && !string.IsNullOrEmpty(newValue)
                && SensitiveKeys.Contains(key)
                && _protector is not null
                && !setting.Value.StartsWith(ProtectedValuePrefix, StringComparison.Ordinal);

            if (!needsEncryptionUpgrade && string.Equals(oldPlainValue, newValue, StringComparison.Ordinal))
            {
                continue;
            }

            if (setting is null)
            {
                context.ApplicationSettings.Add(new ApplicationSetting
                {
                    Key = key,
                    Value = storedValue,
                    UpdatedAt = now,
                });
            }
            else
            {
                setting.Value = storedValue;
                setting.UpdatedAt = now;
            }

            if (!string.Equals(oldPlainValue, newValue, StringComparison.Ordinal))
            {
                changes.Add((key, oldPlainValue, newValue));
            }
        }

        if (context.ChangeTracker.HasChanges())
        {
            await context.SaveChangesAsync(cancellationToken);
        }

        foreach (var (key, oldValue, newValue) in changes)
        {
            await AuditSettingChangedAsync(key, oldValue, newValue, cancellationToken);
        }
    }

    private string ProtectIfNeeded(string key, string plaintext)
    {
        if (string.IsNullOrEmpty(plaintext) || _protector is null || !SensitiveKeys.Contains(key))
        {
            return plaintext;
        }

        return ProtectedValuePrefix + _protector.Protect(plaintext);
    }

    private string UnprotectIfNeeded(string key, string? stored)
    {
        if (string.IsNullOrEmpty(stored))
        {
            return string.Empty;
        }

        if (!SensitiveKeys.Contains(key) || !stored.StartsWith(ProtectedValuePrefix, StringComparison.Ordinal))
        {
            return stored;
        }

        if (_protector is null)
        {
            return string.Empty;
        }

        return _protector.Unprotect(stored[ProtectedValuePrefix.Length..]);
    }

    private async Task AuditSettingChangedAsync(string key, string? oldValue, string newValue, CancellationToken cancellationToken)
    {
        if (_auditLog is null)
        {
            return;
        }

        var isSensitive = SensitiveKeys.Contains(key);
        await _auditLog.RecordAsync(new AuditLogEntry
        {
            Category = AuditCategories.Admin,
            Action = AuditActions.ApplicationSettingChanged,
            Outcome = AuditOutcomes.Success,
            TargetType = "ApplicationSetting",
            TargetId = key,
            TargetName = key,
            Changes = AuditLogService.Changes((
                "Value",
                isSensitive ? AuditLogService.ValueState(oldValue) : oldValue,
                isSensitive ? AuditLogService.ValueState(newValue) : newValue)),
            Metadata = new
            {
                sensitive = isSensitive,
                source = "ApplicationSettings"
            }
        }, cancellationToken);
    }
}
