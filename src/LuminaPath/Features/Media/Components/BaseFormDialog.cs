using LuminaPath.Core.Entities.Results;
using Microsoft.AspNetCore.Components;
using MudBlazor;

namespace LuminaPath.Features.Media.Components
{
    public abstract class BaseFormDialog<TEntity> : MudComponentBase
    {
        [Inject]
        public IDialogService DialogService { get; set; } = default!;

        [CascadingParameter]
        public IMudDialogInstance MudDialog { get; set; } = default!;

        [EditorRequired]
        [Parameter]
        public TEntity Model { get; set; } = default!;

        [EditorRequired]
        [Parameter]
        public Func<TEntity, Task<FailedResult?>> SaveAsync { get; set; } = default!;

        protected bool IsSaving { get; private set; }
        protected string? ErrorMessage { get; private set; }
        protected bool _uploading;
        private bool _saved;

        protected abstract Task<bool> PrepareForSaveAsync();

        public async Task Submit()
        {
            if (IsSaving || _uploading || _saved) return;
            IsSaving = true;
            ErrorMessage = null;
            try
            {
                if (!await PrepareForSaveAsync()) return;
                var failure = await SaveAsync(Model);
                if (failure is not null)
                {
                    ErrorMessage = string.Join(" ", failure.errorMessage);
                    return;
                }
                _saved = true;
                MudDialog.Close(DialogResult.Ok(true));
            }
            catch (Exception ex)
            {
                Logger.LogError(ex, "Failed to save {MediaType}", typeof(TEntity).Name);
                ErrorMessage = "Could not save your changes. Please try again.";
            }
            finally
            {
                IsSaving = false;
            }
        }

        public void Cancel()
        {
            if (!IsSaving) MudDialog.Cancel();
        }
    }
}
