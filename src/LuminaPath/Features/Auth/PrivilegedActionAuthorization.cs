using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Components.Authorization;
using MudBlazor;

namespace LuminaPath.Features.Auth;

public sealed class PrivilegedActionAuthorization(
    AuthenticationStateProvider authenticationState,
    IAuthorizationService authorization,
    ISnackbar snackbar)
{
    public async Task<bool> CheckAsync(string policy)
    {
        var state = await authenticationState.GetAuthenticationStateAsync();
        if ((await authorization.AuthorizeAsync(state.User, policy)).Succeeded)
        {
            return true;
        }

        snackbar.Add("You no longer have permission for this action.", Severity.Warning);
        return false;
    }
}
