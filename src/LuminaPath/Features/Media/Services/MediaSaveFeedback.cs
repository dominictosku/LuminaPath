using LuminaPath.Core.Entities.Results;
using MudBlazor;

namespace LuminaPath.Features.Media.Services;

internal static class MediaSaveFeedback
{
    // The dialog renders validation failures beside Save and retains the user's draft.
    public static FailedResult? NotifySaved<T>(this Result<T, FailedResult> result, ISnackbar snackbar, string message)
        => result.Match<FailedResult?>(_ =>
        {
            snackbar.Add(message, Severity.Success);
            return null;
        }, failure => failure);

    public static Task<bool> CheckMutationAsync<T>(this Result<T, FailedResult> result, ISnackbar snackbar,
        Action closeDetail, Func<Task> refresh) => result.Match(_ => Task.FromResult(true), async error =>
    {
        if (error.Kind == FailureKind.NotFound)
        {
            closeDetail();
            snackbar.Add("This entry is no longer available.", Severity.Warning);
            await refresh();
        }
        else
        {
            snackbar.Add(string.Join(", ", error.errorMessage), Severity.Error);
        }
        return false;
    });
}
