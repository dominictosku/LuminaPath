using LuminaPath.Infrastructure.Configuration;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Identity;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaPath.Infrastructure.Identity;

internal static class IdentityServiceCollectionExtensions
{
    public static IServiceCollection AddLuminaIdentity(this IServiceCollection services, IConfiguration config)
    {
        services.AddOptions<AuthCookieOptions>()
            .Bind(config.GetSection(AuthCookieOptions.SectionName))
            .Validate(AuthCookieOptions.HasValidSameSiteMode, "Auth:CookieSameSite must be a valid SameSiteMode value.")
            .Validate(AuthCookieOptions.HasValidCookieSecurePolicy, "Auth:CookieSecurePolicy must be a valid CookieSecurePolicy value.")
            .Validate(
                AuthCookieOptions.HasSecureCrossSiteCookiePolicy,
                "Auth:CookieSecurePolicy must be Always when Auth:CookieSameSite is None.")
            .ValidateOnStart();

        // Self-registration knobs. Reads Auth:RequireAdminApproval from
        // config / env (Auth__RequireAdminApproval=true). Consumed by
        // LuminaUserManager when a new user comes in via an anonymous
        // request.
        services.AddOptions<AuthRegistrationOptions>()
            .Bind(config.GetSection(AuthRegistrationOptions.SectionName));

        // Optional SMTP email delivery. Validation only fires once an SMTP
        // host is set, so the default (no email) configuration still boots.
        services.AddOptions<EmailOptions>()
            .Bind(config.GetSection(EmailOptions.SectionName))
            .Validate(
                EmailOptions.HasValidFromAddressWhenConfigured,
                "Email:FromAddress must be a valid email address when Email:Smtp:Host is set.")
            .Validate(
                EmailOptions.HasValidPortWhenConfigured,
                "Email:Smtp:Port must be between 1 and 65535 when Email:Smtp:Host is set.")
            .ValidateOnStart();

        // Wire a real SMTP sender only when configured; otherwise the web
        // app's TryAddSingleton fallback keeps the on-screen-link no-op
        // sender. This is what makes self-service password reset actually
        // deliver mail.
        if (EmailOptions.FromConfiguration(config).IsConfigured)
        {
            services.AddSingleton<IEmailSender<LuminaUser>, SmtpEmailSender>();
        }

        services.AddAuthorization(options =>
        {
            // Used by the catalog controllers' mutation endpoints (Games,
            // Animes, Series, Movies) — POST/PUT/DELETE require an
            // Administrator or Editor role. Mirrors the Blazor app's
            // BaseAuth.CanUserEdit check.
            options.AddPolicy(AuthorizationPolicies.CatalogEditors, policy => policy
                .RequireAuthenticatedUser()
                .RequireRole("Administrator", "Editor")
                .AddRequirements(new CurrentRoleRequirement("Administrator", "Editor")));
            options.AddPolicy(AuthorizationPolicies.Administrators, policy => policy
                .RequireAuthenticatedUser()
                .RequireRole("Administrator")
                .AddRequirements(new CurrentRoleRequirement("Administrator")));
        });
        services.AddSingleton<IAuthorizationHandler, CurrentRoleAuthorizationHandler>();
        services.AddIdentityApiEndpoints<LuminaUser>(options =>
        {
            // Hardened production password policy. RequireConfirmedAccount
            // stays off because we ship without an SMTP sender; the
            // RequireAdminApproval gate is the human-in-the-loop check.
            options.Password.RequireDigit = true;
            options.Password.RequireLowercase = true;
            options.Password.RequireNonAlphanumeric = true;
            options.Password.RequireUppercase = true;
            options.Password.RequiredLength = 10;
            options.Password.RequiredUniqueChars = 4;

            options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
            options.Lockout.MaxFailedAccessAttempts = 5;
            // Critical for the lockout policy to take effect on NEW users —
            // without this every freshly-created user has LockoutEnabled=false
            // and would never be auto-locked on failed attempts.
            options.Lockout.AllowedForNewUsers = true;

            options.SignIn.RequireConfirmedAccount = false;
            options.User.AllowedUserNameCharacters =
                "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._@+";
            options.User.RequireUniqueEmail = true;
        })
            .AddRoles<IdentityRole>()
            .AddEntityFrameworkStores<LuminaPathDbContext>()
            .AddUserManager<LuminaUserManager>()
            .AddSignInManager<LuminaSignInManager>()
            .AddDefaultTokenProviders();

        var authCookieOptions = AuthCookieOptions.FromConfiguration(config);
        services.ConfigureApplicationCookie(options =>
        {
            options.LoginPath = "/Account/Login";
            options.AccessDeniedPath = "/Account/AccessDenied";
            options.Cookie.SameSite = authCookieOptions.GetSameSiteMode();
            options.Cookie.SecurePolicy = authCookieOptions.GetCookieSecurePolicy();
            options.Events.OnRedirectToLogin = context =>
            {
                if (ShouldReturnStatusCode(context.Request))
                {
                    context.Response.StatusCode = StatusCodes.Status401Unauthorized;
                    return Task.CompletedTask;
                }

                context.Response.Redirect(context.RedirectUri);
                return Task.CompletedTask;
            };
            options.Events.OnRedirectToAccessDenied = context =>
            {
                if (ShouldReturnStatusCode(context.Request))
                {
                    context.Response.StatusCode = StatusCodes.Status403Forbidden;
                    return Task.CompletedTask;
                }

                context.Response.Redirect(context.RedirectUri);
                return Task.CompletedTask;
            };
        });

        return services;
    }

    private static bool ShouldReturnStatusCode(HttpRequest request)
    {
        return Routing.RequestPathClassifier.IsApiOrSystemPath(request.Path);
    }
}
