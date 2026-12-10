namespace LuminaPath.Core.Interfaces;

/// <summary>
/// Generic persistence store for runtime application settings stored in the database,
/// handling transparent encryption for sensitive keys and audit logging.
/// </summary>
public interface ISettingsStore
{
    Task<string> GetAsync(string key, CancellationToken cancellationToken = default);

    Task<Dictionary<string, string>> GetManyAsync(IEnumerable<string> keys, CancellationToken cancellationToken = default);

    Task SaveAsync(string key, string value, CancellationToken cancellationToken = default);

    Task SaveManyAsync(IReadOnlyDictionary<string, string> values, CancellationToken cancellationToken = default);
}
