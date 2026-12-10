namespace LuminaPath.Core.Entities.Results
{
    public enum FailureKind
    {
        BadRequest = 0,
        NotFound = 1,
        Conflict = 2,
        Forbidden = 3,
        Validation = 4
    }

    public record FailedResult(IEnumerable<string> errorMessage, FailureKind Kind = FailureKind.BadRequest)
    {
        public FailedResult(string error, FailureKind kind = FailureKind.BadRequest)
            : this(new[] { error }, kind)
        {
        }

        public static FailedResult NotFound(string error) => new(error, FailureKind.NotFound);
        public static FailedResult Conflict(string error) => new(error, FailureKind.Conflict);
        public static FailedResult Forbidden(string error) => new(error, FailureKind.Forbidden);
    }
}
