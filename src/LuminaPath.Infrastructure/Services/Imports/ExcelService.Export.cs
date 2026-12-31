using ClosedXML.Excel;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Extensions;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.Base;
using LuminaPath.Infrastructure.Identity;
using Microsoft.EntityFrameworkCore;
using System.Globalization;

namespace LuminaPath.Infrastructure.Services.Imports;

public partial class ExcelService
{
    private static readonly string[] GameHeaders =
    [
        "Id",
        "Name",
        "Status",
        "Priority",
        "Release Date",
        "Platform",
        "Genre",
        "Source",
        "Description",
        "Playtime",
        "PSNId",
        "SteamId",
        "IGDBId",
        "RAWGId",
        "Parent Game Id",
        "Image Url",
        "Rating",
        "Start Date",
        "End Date",
        "Time Spent",
        "First Played",
        "Last Played",
        "Tracked Hours",
        "Personal Notes"
    ];

    private static readonly string[] AnimeHeaders =
    [
        "Id",
        "Name",
        "Status",
        "Priority",
        "Release Date",
        "Genre",
        "Source",
        "Description",
        "AniListId",
        "MALId",
        "Episode Count",
        "Expected Minutes Per Episode",
        "Expected Watch Time Minutes",
        "Parent Anime Id",
        "Image Url",
        "Rating",
        "Start Date",
        "End Date",
        "Time Spent",
        "Current Episode",
        "Current Watch Time Minutes"
    ];

    private static readonly string[] MovieHeaders =
    [
        "Id",
        "Name",
        "Status",
        "Priority",
        "Release Date",
        "Genre",
        "Source",
        "Description",
        "TMDBId",
        "Expected Watch Time Minutes",
        "Image Url",
        "Rating",
        "Start Date",
        "End Date",
        "Time Spent",
        "Current Watch Time Minutes"
    ];

    private static readonly string[] SeriesHeaders =
    [
        "Id",
        "Name",
        "Status",
        "Priority",
        "Release Date",
        "Genre",
        "Source",
        "Description",
        "TMDBId",
        "Episode Count",
        "Expected Minutes Per Episode",
        "Expected Watch Time Minutes",
        "Parent Series Id",
        "Image Url",
        "Rating",
        "Start Date",
        "End Date",
        "Time Spent",
        "Current Episode",
        "Current Watch Time Minutes"
    ];

    public async Task<byte[]> ExportLibraryWorkbookAsync(LuminaUser user)
    {
        await using var context = await _dbContextFactory.CreateDbContextAsync();
        var myGames = await context.MyGames.AsNoTracking()
            .Where(g => g.LuminaUserId == user.Id)
            .Include(g => g.MyGameInfo)
            .Include(g => g.Game)
                .ThenInclude(g => g!.ExternalIds)
            .Include(g => g.Game)
                .ThenInclude(g => g!.Image)
            .OrderBy(g => g.Game!.Name)
            .ToListAsync();

        var myAnimes = await context.MyAnimes.AsNoTracking()
            .Where(anime => anime.LuminaUserId == user.Id)
            .Include(anime => anime.Anime)
                .ThenInclude(anime => anime!.ExternalIds)
            .Include(anime => anime.Anime)
                .ThenInclude(anime => anime!.Image)
            .OrderBy(anime => anime.Anime!.Name)
            .ToListAsync();

        var myMovies = await context.MyMovies.AsNoTracking()
            .Where(movie => movie.LuminaUserId == user.Id)
            .Include(movie => movie.Movie)
                .ThenInclude(movie => movie!.ExternalIds)
            .Include(movie => movie.Movie)
                .ThenInclude(movie => movie!.Image)
            .OrderBy(movie => movie.Movie!.Name)
            .ToListAsync();

        var mySeries = await context.MySeries.AsNoTracking()
            .Where(series => series.LuminaUserId == user.Id)
            .Include(series => series.Series)
                .ThenInclude(series => series!.ExternalIds)
            .Include(series => series.Series)
                .ThenInclude(series => series!.Image)
            .OrderBy(series => series.Series!.Name)
            .ToListAsync();

        using var workbook = new XLWorkbook();
        AddGamesWorksheet(workbook, myGames);
        AddAnimesWorksheet(workbook, myAnimes);
        AddMoviesWorksheet(workbook, myMovies);
        AddSeriesWorksheet(workbook, mySeries);

        using var stream = new MemoryStream();
        workbook.SaveAs(stream);
        return stream.ToArray();
    }

    private static void AddGamesWorksheet(XLWorkbook workbook, IReadOnlyCollection<MyGame> myGames)
    {
        var worksheet = CreateWorksheet(workbook, "Games", GameHeaders);
        var row = 2;

        foreach (var myGame in myGames)
        {
            var game = myGame.Game;
            if (game is null)
            {
                continue;
            }

            var column = WriteCommonLibraryColumns(worksheet, row, game, FormatStatus(myGame.Status), myGame.Priority);
            SetInt(worksheet.Cell(row, column++), game.Playtime);
            SetText(worksheet.Cell(row, column++), game.ExternalIds.GetExternalId(ExternalMediaProvider.Psn));
            SetText(worksheet.Cell(row, column++), game.ExternalIds.GetExternalId(ExternalMediaProvider.Steam));
            SetText(worksheet.Cell(row, column++), game.ExternalIds.GetExternalId(ExternalMediaProvider.Igdb));
            SetText(worksheet.Cell(row, column++), game.ExternalIds.GetExternalId(ExternalMediaProvider.Rawg));
            SetInt(worksheet.Cell(row, column++), game.ParentGameId);
            worksheet.Cell(row, column++).Value = game.Image?.Url;
            WriteCommonUserMediaColumns(worksheet, row, column, myGame.Rating, myGame.StartDate, myGame.EndDate, myGame.TimeSpend);
            column += 4;
            SetDate(worksheet.Cell(row, column++), myGame.MyGameInfo?.FirstPlayed);
            SetDate(worksheet.Cell(row, column++), myGame.MyGameInfo?.LastPlayed);
            if (myGame.MyGameInfo is not null)
            {
                worksheet.Cell(row, column).Value = myGame.MyGameInfo.TrackedHours;
            }
            column++;
            SetText(worksheet.Cell(row, column), myGame.PersonalNotes);

            row++;
        }

        FinalizeWorksheet(worksheet);
    }

    private static void AddAnimesWorksheet(XLWorkbook workbook, IReadOnlyCollection<MyAnime> myAnimes)
    {
        var worksheet = CreateWorksheet(workbook, "Animes", AnimeHeaders);
        var row = 2;

        foreach (var myAnime in myAnimes)
        {
            var anime = myAnime.Anime;
            if (anime is null)
            {
                continue;
            }

            var column = WriteCommonLibraryColumns(worksheet, row, anime, FormatStatus(myAnime.Status), myAnime.Priority);
            SetText(worksheet.Cell(row, column++), anime.ExternalIds.GetExternalId(ExternalMediaProvider.Anilist));
            SetText(worksheet.Cell(row, column++), anime.ExternalIds.GetExternalId(ExternalMediaProvider.Mal));
            SetInt(worksheet.Cell(row, column++), anime.EpisodeCount);
            SetInt(worksheet.Cell(row, column++), anime.ExpectedWatchTimePerEpisodeMinutes);
            SetInt(worksheet.Cell(row, column++), anime.ExpectedWatchTimeMinutes);
            SetInt(worksheet.Cell(row, column++), anime.ParentAnimeId);
            worksheet.Cell(row, column++).Value = anime.Image?.Url;
            WriteCommonUserMediaColumns(worksheet, row, column, myAnime.Rating, myAnime.StartDate, myAnime.EndDate, myAnime.TimeSpend);
            column += 4;
            SetInt(worksheet.Cell(row, column++), myAnime.CurrentEpisode);
            SetInt(worksheet.Cell(row, column), myAnime.CurrentWatchTimeMinutes);
            row++;
        }

        FinalizeWorksheet(worksheet);
    }

    private static void AddMoviesWorksheet(XLWorkbook workbook, IReadOnlyCollection<MyMovie> myMovies)
    {
        var worksheet = CreateWorksheet(workbook, "Movies", MovieHeaders);
        var row = 2;

        foreach (var myMovie in myMovies)
        {
            var movie = myMovie.Movie;
            if (movie is null)
            {
                continue;
            }

            var column = WriteCommonLibraryColumns(worksheet, row, movie, FormatStatus(myMovie.Status), myMovie.Priority);
            SetText(worksheet.Cell(row, column++), movie.ExternalIds.GetExternalId(ExternalMediaProvider.Tmdb));
            SetInt(worksheet.Cell(row, column++), movie.ExpectedWatchTimeMinutes);
            worksheet.Cell(row, column++).Value = movie.Image?.Url;
            WriteCommonUserMediaColumns(worksheet, row, column, myMovie.Rating, myMovie.StartDate, myMovie.EndDate, myMovie.TimeSpend);
            column += 4;
            SetInt(worksheet.Cell(row, column), myMovie.CurrentWatchTimeMinutes);
            row++;
        }

        FinalizeWorksheet(worksheet);
    }

    private static void AddSeriesWorksheet(XLWorkbook workbook, IReadOnlyCollection<MySeries> mySeries)
    {
        var worksheet = CreateWorksheet(workbook, "Series", SeriesHeaders);
        var row = 2;

        foreach (var mySeriesEntry in mySeries)
        {
            var series = mySeriesEntry.Series;
            if (series is null)
            {
                continue;
            }

            var column = WriteCommonLibraryColumns(worksheet, row, series, FormatStatus(mySeriesEntry.Status), mySeriesEntry.Priority);
            SetText(worksheet.Cell(row, column++), series.ExternalIds.GetExternalId(ExternalMediaProvider.Tmdb));
            SetInt(worksheet.Cell(row, column++), series.EpisodeCount);
            SetInt(worksheet.Cell(row, column++), series.ExpectedWatchTimePerEpisodeMinutes);
            SetInt(worksheet.Cell(row, column++), series.ExpectedWatchTimeMinutes);
            SetInt(worksheet.Cell(row, column++), series.ParentSeriesId);
            worksheet.Cell(row, column++).Value = series.Image?.Url;
            WriteCommonUserMediaColumns(worksheet, row, column, mySeriesEntry.Rating, mySeriesEntry.StartDate, mySeriesEntry.EndDate, mySeriesEntry.TimeSpend);
            column += 4;
            SetInt(worksheet.Cell(row, column++), mySeriesEntry.CurrentEpisode);
            SetInt(worksheet.Cell(row, column), mySeriesEntry.CurrentWatchTimeMinutes);
            row++;
        }

        FinalizeWorksheet(worksheet);
    }

    private static IXLWorksheet CreateWorksheet(XLWorkbook workbook, string name, IReadOnlyList<string> headers)
    {
        var worksheet = workbook.Worksheets.Add(name);

        for (var index = 0; index < headers.Count; index++)
        {
            worksheet.Cell(1, index + 1).Value = headers[index];
        }

        var header = worksheet.Range(1, 1, 1, headers.Count);
        header.Style.Font.Bold = true;
        header.Style.Fill.BackgroundColor = XLColor.FromHtml("#D9EAF7");
        return worksheet;
    }

    private static int WriteCommonLibraryColumns(
        IXLWorksheet worksheet,
        int row,
        Core.Models.Base.Media media,
        string status,
        int priority)
    {
        var column = 1;
        worksheet.Cell(row, column++).Value = media.Id;
        SetText(worksheet.Cell(row, column++), media.Name);
        worksheet.Cell(row, column++).Value = status;
        if (priority != 0)
        {
            worksheet.Cell(row, column).Value = priority;
        }
        column++;
        SetDate(worksheet.Cell(row, column++), media.ReleaseDate);
        if (media is Game game)
        {
            worksheet.Cell(row, column++).Value = FormatPlatforms(game.Platforms);
        }
        SetText(worksheet.Cell(row, column++), FormatGenres(media.Genres));
        SetText(worksheet.Cell(row, column++), media.Source);
        SetText(worksheet.Cell(row, column++), media.Description);
        return column;
    }

    private static void WriteCommonUserMediaColumns(
        IXLWorksheet worksheet,
        int row,
        int column,
        short? rating,
        DateTime? startDate,
        DateTime? endDate,
        double? timeSpend)
    {
        if (rating.HasValue)
        {
            worksheet.Cell(row, column).Value = rating.Value;
        }
        column++;
        SetDate(worksheet.Cell(row, column++), startDate);
        SetDate(worksheet.Cell(row, column++), endDate);
        if (timeSpend.HasValue)
        {
            worksheet.Cell(row, column).Value = timeSpend.Value;
        }
    }

    private static void FinalizeWorksheet(IXLWorksheet worksheet)
    {
        // Limit widths even for long descriptions and keep identifiers editable as text.
        foreach (var cell in worksheet.Row(1).CellsUsed())
        {
            var column = worksheet.Column(cell.Address.ColumnNumber);
            var header = cell.GetString();
            column.Width = header switch
            {
                "Description" or "Personal Notes" => 52,
                "Name" or "Image Url" or "Genre" or "Platform" => 32,
                "First Played" or "Last Played" or "Start Date" or "End Date" or "Release Date" => 23,
                _ => Math.Max(16, header.Length + 5)
            };
            if (header is "PSNId" or "SteamId" or "IGDBId" or "RAWGId" or "AniListId" or "MALId" or "TMDBId")
                column.Style.NumberFormat.Format = "@";
        }
        worksheet.RangeUsed()!.SetAutoFilter();
        worksheet.SheetView.FreezeRows(1);
    }

    private static void SetDate(IXLCell cell, DateTime? date)
    {
        if (!date.HasValue || date.Value == DateTime.MinValue)
        {
            return;
        }

        if (date.Value.Year < 1900)
        {
            cell.Value = date.Value.ToString("O", CultureInfo.InvariantCulture);
            return;
        }

        cell.Value = date.Value;
        cell.Style.DateFormat.Format = date.Value.TimeOfDay == TimeSpan.Zero ? "yyyy-mm-dd" : "yyyy-mm-dd hh:mm:ss";
    }

    private static void SetText(IXLCell cell, string? value)
    {
        if (value?.Length > 32_767)
            throw new WorkbookValidationException($"{cell.Worksheet.Name} row {cell.Address.RowNumber}: {cell.Worksheet.Cell(1, cell.Address.ColumnNumber).GetString()} exceeds Excel's 32,767 character limit.");

        // ClosedXML treats a leading apostrophe as Excel's quote prefix.
        cell.Value = value?.StartsWith('\'') == true ? "'" + value : value;
    }

    private static void SetInt(IXLCell cell, int? value)
    {
        if (value.HasValue)
        {
            cell.Value = value.Value;
        }
    }
}
