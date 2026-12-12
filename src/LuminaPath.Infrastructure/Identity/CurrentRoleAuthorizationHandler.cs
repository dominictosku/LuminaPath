using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace LuminaPath.Infrastructure.Identity;

internal sealed record CurrentRoleRequirement(params string[] Roles) : IAuthorizationRequirement;

internal sealed class CurrentRoleAuthorizationHandler(
    IDbContextFactory<LuminaPathDbContext> contextFactory,
    IOptions<IdentityOptions> options) : AuthorizationHandler<CurrentRoleRequirement>
{
    protected override async Task HandleRequirementAsync(
        AuthorizationHandlerContext context, CurrentRoleRequirement requirement)
    {
        var userId = context.User.FindFirst(options.Value.ClaimsIdentity.UserIdClaimType)?.Value;
        var claimedRoles = requirement.Roles.Where(context.User.IsInRole).ToArray();
        if (context.User.Identity?.IsAuthenticated != true || userId is null || claimedRoles.Length == 0)
        {
            return;
        }

        var stamp = context.User.FindFirst(options.Value.ClaimsIdentity.SecurityStampClaimType)?.Value;
        await using var db = await contextFactory.CreateDbContextAsync();
        var currentRoles =
            from user in db.Users
            join membership in db.UserRoles on user.Id equals membership.UserId
            join role in db.Roles on membership.RoleId equals role.Id
            where user.Id == userId && user.IsActive && user.SecurityStamp == stamp
                && claimedRoles.Contains(role.Name!)
            select role.Id;

        if (await currentRoles.AnyAsync())
        {
            context.Succeed(requirement);
        }
    }
}
