using LuminaPath.Core.Models;
using LuminaPath.Core.Enums;
using LuminaPath.Infrastructure.Services.ModelServices;

namespace LuminaPath.Features.Pages;

public partial class Statistics
{
    private readonly string _placeholderCover = "/Images/Placeholder.png";
    private readonly string[] DayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    private static readonly IReadOnlyList<CalendarRelease> EmptyReleases = [];

    private List<MyGame> _myGames = [];
    private DateTime CalendarMonth = new(DateTime.Today.Year, DateTime.Today.Month, 1);
    private bool _loading = true;
    private bool _failed;
    private bool _calendarLoading;
    private bool _calendarFailed;
    private int _calendarRequest;

    private double TotalPlayedHours;
    private double ManualPlayedHours;
    private double ThirdPartyPlayedHours;
    private double RemainingHours;
    private List<MyGame> CompletedGames = [];
    private List<CompletionWeek> CompletionWeeks = [];
    private int _maxCompletionsPerWeek = 1;
    private double AverageCompletedPerWeek;
    private List<MyGame> BacklogGames = [];
    private Dictionary<DateTime, List<CalendarRelease>> _releasesByDate = [];
    private List<DateTime?> CalendarDays = [];

    protected override async Task OnInitializedAsync()
    {
        await base.OnInitializedAsync();

        await LoadAsync();
    }

    private async Task LoadAsync()
    {
        _loading = true;
        _failed = false;
        try
        {
            _myGames = !string.IsNullOrWhiteSpace(UserId) ? await MyGameService.GetMyMedia(UserId) : [];
            RebuildStatistics();
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Could not load statistics");
            _failed = true;
            return;
        }
        finally
        {
            _loading = false;
        }
        await RebuildCalendarDays();
    }

    private void RebuildStatistics()
    {
        ManualPlayedHours = _myGames.Sum(ManualHours);
        ThirdPartyPlayedHours = _myGames.Sum(ThirdPartyHours);
        TotalPlayedHours = ManualPlayedHours + ThirdPartyPlayedHours;
        RemainingHours = _myGames
            .Where(game => !IsCompleted(game))
            .Sum(RemainingFor);

        CompletedGames = _myGames.Where(IsCompleted).ToList();
        var firstWeek = StartOfWeek(DateTime.Today).AddDays(-11 * 7);
        var counts = CompletedGames
            .Where(game => game.EndDate is { } date && date >= firstWeek && date.Date <= DateTime.Today)
            .GroupBy(game => StartOfWeek(game.EndDate!.Value))
            .ToDictionary(group => group.Key, group => group.Count());
        CompletionWeeks = counts.Count == 0 ? [] : Enumerable.Range(0, 12)
            .Select(i => firstWeek.AddDays(i * 7))
            .Select(week => new CompletionWeek(week, counts.GetValueOrDefault(week))).ToList();

        _maxCompletionsPerWeek = CompletionWeeks.Count == 0
            ? 1
            : CompletionWeeks.Max(week => week.Count);

        AverageCompletedPerWeek = CompletionWeeks.Count == 0
            ? 0
            : CompletionWeeks.Average(week => week.Count);

        BacklogGames = _myGames
            .Where(game => !IsCompleted(game) && RemainingFor(game) > 0)
            .OrderByDescending(RemainingFor)
            .ToList();
    }

    private async Task RebuildCalendarDays()
    {
        var month = CalendarMonth;
        var request = ++_calendarRequest;
        _calendarLoading = true;
        _calendarFailed = false;
        var start = DateTime.SpecifyKind(month, DateTimeKind.Utc);
        try
        {
            var releases = await LibraryQueries.ReleasesAsync(start, start.AddMonths(1), default, includeChildren: true);
            if (request != _calendarRequest) return;
            _releasesByDate = releases.GroupBy(game => game.ReleaseDate.Date)
                .ToDictionary(group => group.Key, group => group.OrderBy(game => game.Name).ToList());
        }
        catch (Exception ex)
        {
            if (request != _calendarRequest) return;
            Logger.LogWarning(ex, "Could not load releases for {Month}", month);
            _calendarFailed = true;
            return;
        }
        finally
        {
            if (request == _calendarRequest) _calendarLoading = false;
        }
        var days = new List<DateTime?>();
        var offset = ((int)CalendarMonth.DayOfWeek + 6) % 7;
        days.AddRange(Enumerable.Repeat<DateTime?>(null, offset));
        days.AddRange(Enumerable.Range(1, DateTime.DaysInMonth(CalendarMonth.Year, CalendarMonth.Month))
            .Select(day => (DateTime?)new DateTime(CalendarMonth.Year, CalendarMonth.Month, day)));

        while (days.Count % 7 != 0)
        {
            days.Add(null);
        }

        CalendarDays = days;
    }

    private async Task PreviousMonth()
    {
        CalendarMonth = CalendarMonth.AddMonths(-1);
        await RebuildCalendarDays();
    }

    private async Task CurrentMonth()
    {
        CalendarMonth = new DateTime(DateTime.Today.Year, DateTime.Today.Month, 1);
        await RebuildCalendarDays();
    }

    private async Task NextMonth()
    {
        CalendarMonth = CalendarMonth.AddMonths(1);
        await RebuildCalendarDays();
    }

    private IReadOnlyList<CalendarRelease> ReleasesFor(DateTime day)
    {
        return _releasesByDate.TryGetValue(day.Date, out var games) ? games : EmptyReleases;
    }

    private double WeekWidth(int count)
    {
        return count == 0 ? 0 : Math.Max(8, (double)count / _maxCompletionsPerWeek * 100);
    }

    private string Cover(Game? game)
    {
        return string.IsNullOrWhiteSpace(game?.Image?.Url)
            ? _placeholderCover
            : NormalizeUrl(game.Image.Url);
    }

    private static string NormalizeUrl(string url)
    {
        return url.StartsWith("http", StringComparison.OrdinalIgnoreCase) || url.StartsWith("/")
            ? url
            : $"/{url}";
    }

    private static double ManualHours(MyGame game)
    {
        return game.TimeSpend ?? 0;
    }

    private static double ThirdPartyHours(MyGame game)
    {
        return game.MyGameInfo?.TrackedHours ?? 0;
    }

    private static double TotalHours(MyGame game)
    {
        return ManualHours(game) + ThirdPartyHours(game);
    }

    private static double RemainingFor(MyGame game)
    {
        var estimate = game.Game?.Playtime ?? 0;
        return Math.Max(0, estimate - TotalHours(game));
    }

    private static bool IsCompleted(MyGame game)
    {
        return game.Status is GameStatus.Completed or GameStatus.StoryComplete;
    }

    private static DateTime StartOfWeek(DateTime date)
    {
        var diff = ((int)date.DayOfWeek + 6) % 7;
        return date.Date.AddDays(-diff);
    }

    private static string FormatHours(double hours)
    {
        return hours <= 0 ? "0" : hours.ToString("0.##");
    }

    private sealed record CompletionWeek(DateTime Start, int Count);
}
