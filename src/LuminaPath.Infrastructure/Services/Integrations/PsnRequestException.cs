using System.Net;

namespace LuminaPath.Infrastructure.Services.Integrations;

public sealed class PsnRequestException(string message, HttpStatusCode? statusCode = null, Exception? inner = null)
    : Exception(message, inner)
{
    public HttpStatusCode? StatusCode { get; } = statusCode;
}
