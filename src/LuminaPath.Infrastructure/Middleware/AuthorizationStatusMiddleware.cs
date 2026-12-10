using System.Text.Json;
using LuminaPath.Infrastructure.Routing;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace LuminaPath.Infrastructure.Middleware;

public sealed class AuthorizationStatusMiddleware
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly RequestDelegate _next;

    public AuthorizationStatusMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        await _next(context);

        if (context.Response.HasStarted)
        {
            return;
        }

        if (context.Response.StatusCode == StatusCodes.Status401Unauthorized)
        {
            if (ShouldReturnStatusBody(context.Request))
            {
                await WriteProblemResponseAsync(
                    context,
                    StatusCodes.Status401Unauthorized,
                    "Unauthorized",
                    "Session expired, please login");
                return;
            }

            RedirectToAccountPage(context, "/Account/Login");
            return;
        }

        if (context.Response.StatusCode == StatusCodes.Status403Forbidden)
        {
            if (ShouldReturnStatusBody(context.Request))
            {
                await WriteProblemResponseAsync(
                    context,
                    StatusCodes.Status403Forbidden,
                    "Forbidden",
                    "You do not have permission to access this resource.");
                return;
            }

            RedirectToAccountPage(context, "/Account/AccessDenied");
        }
    }

    internal static bool ShouldReturnStatusBody(HttpRequest request)
    {
        return RequestPathClassifier.IsApiOrSystemPath(request.Path);
    }

    private static Task WriteProblemResponseAsync(HttpContext context, int statusCode, string title, string detail)
    {
        context.Response.ContentType = "application/problem+json; charset=utf-8";
        var problem = new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = detail,
            Instance = context.Request.Path
        };
        return context.Response.WriteAsync(JsonSerializer.Serialize(problem, JsonOptions));
    }

    private static void RedirectToAccountPage(HttpContext context, string accountPath)
    {
        var returnUrl = BuildReturnUrl(context.Request);
        var redirectUrl = $"{accountPath}?returnUrl={Uri.EscapeDataString(returnUrl)}";
        context.Response.Redirect(redirectUrl);
    }

    private static string BuildReturnUrl(HttpRequest request)
    {
        var returnUrl = (request.PathBase + request.Path).Value;
        if (string.IsNullOrWhiteSpace(returnUrl))
        {
            returnUrl = "/";
        }

        if (request.QueryString.HasValue)
        {
            returnUrl += request.QueryString.Value;
        }

        return returnUrl;
    }
}
