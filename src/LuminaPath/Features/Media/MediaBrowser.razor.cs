using LuminaPath.Features.Media.Models;
using LuminaPath.Features.Media.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using MudBlazor;

namespace LuminaPath.Features.Media;

public partial class MediaBrowser
{
    [Parameter, EditorRequired] public bool IsLibrary { get; set; }
    [SupplyParameterFromQuery(Name = "type")] public string? QueryType { get; set; }
    [SupplyParameterFromQuery(Name = "q")] public string? QuerySearch { get; set; }
    [SupplyParameterFromQuery(Name = "view")] public string? QueryView { get; set; }

    private const string ViewKey = "luminapath-media-view";
    private string _viewMode = "grid";
    private string? _route;
    private bool _exporting;
    private bool _loading = true;
    private bool _failed;
    private bool _prefetch;
    private int _requestedPage = 1;
    private MediaBrowseFilter _filter = new();
    private MediaResults? _results;
    private LibraryReader? _library;
    private CatalogPageCache? _catalog;
    private CancellationTokenSource? _request;
    private bool _disposed;

    private string Label => IsLibrary ? "Library" : "Catalog";
    private bool HasFilters => _filter.HasText || _filter.Status != "all" || _filter.Ownership != "all"
        || _filter.FromYear.HasValue || _filter.ToYear.HasValue || _filter.Priorities.Length > 0;

    private string EmptyMessage
    {
        get
        {
            if (HasFilters) return "No titles match your filters";
            if (_results?.Counts["all"] == 0) return IsLibrary ? "Your library is empty" : "The catalog is empty";
            var titles = _filter.Kind is "movie" or "game" ? _filter.Kind + "s" : _filter.Kind;
            return IsLibrary ? $"No {titles} in your library yet" : $"No {titles} in the catalog yet";
        }
    }
    private string KindLabel => _filter.Kind switch
    {
        "dlc" => "DLC",
        "all" => "game",
        _ => _filter.Kind
    };

    protected override Task OnParametersSetAsync()
    {
        if (_route == Navigation.Uri) return Task.CompletedTask;
        CloseDetail();
        _route = Navigation.Uri;
        if (QueryView is "grid" or "table") _viewMode = QueryView;
        var path = Navigation.ToAbsoluteUri(_route).AbsolutePath.TrimEnd('/').Split('/').Last();
        var kind = string.IsNullOrWhiteSpace(QueryType) ? path : QueryType;
        _filter = _filter with
        {
            Kind = kind.Trim().ToLowerInvariant() switch
            {
                "game" or "games" or "mygames" => "game",
                "dlc" or "dlcs" => "dlc",
                "movie" or "movies" or "mymovies" => "movie",
                "series" or "myseries" => "series",
                "anime" or "animes" or "myanimes" => "anime",
                _ => "all"
            },
            Search = QuerySearch ?? ""
        };
        return LoadAsync(1);
    }

    private Task ChangeFilterAsync(MediaBrowseFilter next)
    {
        var typing = next.Search != _filter.Search || next.Genre != _filter.Genre || next.Source != _filter.Source;
        _filter = next;
        return LoadAsync(1, debounce: !IsLibrary && typing && next.HasText);
    }

    private Task ChangePageAsync(int page) => LoadAsync(page);
    private Task ClearFiltersAsync() => ChangeFilterAsync(new MediaBrowseFilter { Kind = _filter.Kind, Sort = _filter.Sort });
    private Task RetryAsync() => LoadAsync(_requestedPage);

    private async Task LoadAsync(int page, bool debounce = false)
    {
        if (_disposed || _route is null) return;
        _request?.Cancel();
        using var request = new CancellationTokenSource();
        _request = request;
        var token = request.Token;
        _requestedPage = page;
        _failed = false;
        _prefetch = false;
        _loading = true;
        try
        {
            if (IsLibrary)
            {
                var library = _library ?? await LibraryReader.LoadAsync(UserId, MyGameService, MyMovieService,
                    MySeriesService, MyAnimeService, token);
                token.ThrowIfCancellationRequested();
                _library = library;
                _results = library.Read(_filter, page);
            }
            else
            {
                _catalog ??= new CatalogPageCache(Reader, UserId, Logger, TimeProvider.System);
                if (debounce)
                {
                    // Stop outdated reads immediately, before waiting for typing to pause.
                    _catalog.ChangeFilter(_filter);
                    await Task.Delay(250, token);
                }
                var result = await _catalog.ReadAsync(_filter, page);
                token.ThrowIfCancellationRequested();
                _results = result;
                _prefetch = true;
            }
            _requestedPage = _results.Pagination.Number;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception ex)
        {
            if (token.IsCancellationRequested) return;
            Logger.LogError(ex, "Failed to load {Label} page {Page}", Label, page);
            _results = null;
            _failed = true;
        }
        finally
        {
            if (_request == request)
            {
                _request = null;
                _loading = false;
            }
        }
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (_prefetch && _catalog is not null && _results is not null)
        {
            _prefetch = false;
            _ = _catalog.PrefetchAsync(_results.Pagination);
        }
        if (!firstRender || !string.IsNullOrWhiteSpace(QueryView)) return;
        try
        {
            var stored = await JS.InvokeAsync<string?>("localStorage.getItem", ViewKey);
            if (stored is "grid" or "table" && stored != _viewMode)
            {
                _viewMode = stored;
                StateHasChanged();
            }
        }
        catch (JSException) { /* Storage may be disabled. */ }
    }

    private async Task HandleViewModeChanged(string mode)
    {
        _viewMode = mode;
        try
        {
            await JS.InvokeVoidAsync("localStorage.setItem", ViewKey, mode);
        }
        catch (JSException) { /* The view remains available for this visit. */ }
    }

    protected override async Task OnMediaDataMutatedAsync()
    {
        if (_disposed) return;
        _request?.Cancel();
        _catalog?.Invalidate();
        _library = null;
        _results = null;
        await LoadAsync(_requestedPage);
        if (_disposed) return;
        if (!_failed && ActiveDetailItem is { } item)
        {
            var refreshed = IsLibrary ? _library?.Find(item.MediaId)
                : _results?.Items.Find(i => i.MediaId == item.MediaId);
            // A DLC or its parent may be open outside the current page or filter.
            if (refreshed is not null) ActiveDetailItem = refreshed;
        }
        StateHasChanged();
    }

    public void Dispose()
    {
        _disposed = true;
        _request?.Cancel();
        _catalog?.Dispose();
    }

    private async Task ExportLibraryAsync()
    {
        if (User is null)
        {
            Snackbar.Add("Please sign in before exporting your library", Severity.Info);
            return;
        }

        _exporting = true;
        try
        {
            var bytes = await ExcelService.ExportLibraryWorkbookAsync(User);
            await using var fileStream = new MemoryStream(bytes);
            using var streamRef = new DotNetStreamReference(stream: fileStream);
            await JS.InvokeVoidAsync("downloadFileFromStream", "LuminaLibrary.xlsx", streamRef);
            Snackbar.Add("Exported LuminaLibrary.xlsx", Severity.Success);
        }
        catch (Exception ex)
        {
            Snackbar.Add($"Export failed: {ex.Message}", Severity.Error);
        }
        finally
        {
            _exporting = false;
        }
    }
}
