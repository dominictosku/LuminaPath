namespace LuminaPath.Infrastructure.Helper;

/// <summary>
/// Adapts legacy <see cref="Func{DateTime}"/> clock delegates (used in older unit tests)
/// to .NET's built-in <see cref="TimeProvider"/> abstraction.
/// </summary>
internal sealed class DelegateTimeProvider(Func<DateTime> utcNow) : TimeProvider
{
    public override DateTimeOffset GetUtcNow()
    {
        var value = utcNow();
        var utc = value.Kind == DateTimeKind.Utc
            ? value
            : DateTime.SpecifyKind(value, DateTimeKind.Utc);
        return new DateTimeOffset(utc, TimeSpan.Zero);
    }
}
