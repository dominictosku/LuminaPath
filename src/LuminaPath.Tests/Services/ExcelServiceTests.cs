using ClosedXML.Excel;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Extensions;
using LuminaPath.Core.Models;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services;
using LuminaPath.Infrastructure.Services.Imports;
using Microsoft.EntityFrameworkCore;
using System.IO.Compression;
using Test.Utilities;

namespace Test.Services
{
    public class ExcelServiceTests
    {
        [Theory]
        [InlineData(true)]
        [InlineData(false)]
        public async Task WorkbookReading_RejectsAnOversizedExpandedPart(bool preview)
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = new MemoryStream();
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Create, leaveOpen: true))
            using (var part = archive.CreateEntry("padding.dat").Open())
            {
                var block = new byte[1024 * 1024];
                for (var i = 0; i < 33; i++)
                {
                    part.Write(block);
                }
            }

            Assert.True(stream.Length < ExcelService.MaxWorkbookBytes);
            var error = await Assert.ThrowsAsync<WorkbookValidationException>(async () =>
            {
                if (preview)
                {
                    await service.PreviewLibraryWorkbookAsync(stream, user);
                }
                else
                {
                    await service.ImportLibraryWorkbookAsync(stream, user);
                }
            });
            Assert.Contains("too large after decompression", error.Message);
        }

        [Fact]
        public async Task PreviewLibraryWorkbookAsync_RejectsAnOutOfRangeWorksheetRow()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var workbook = new XLWorkbook();
            var worksheet = workbook.Worksheets.Add("Games");
            worksheet.Cell("A1").Value = "Name";
            worksheet.Cell("A25001").Value = "Out of range";
            using var stream = new MemoryStream();
            workbook.SaveAs(stream);

            var error = await Assert.ThrowsAsync<WorkbookValidationException>(
                () => service.PreviewLibraryWorkbookAsync(stream, user));
            Assert.Contains("worksheet exceeds the workbook row limit", error.Message);
        }

        [Fact]
        public async Task ImportLibraryWorkbookAsync_CreatesGameAndMyGame_FromWorkbook()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = CreateWorkbookStream();
            var result = await service.ImportLibraryWorkbookAsync(stream, user);

            await using var assertContext = new LuminaPathDbContext(options);
            var game = await assertContext.Games
                .Include(g => g.ExternalIds)
                .Include(g => g.MyGames!)
                    .ThenInclude(g => g.MyGameInfo)
                .SingleAsync();
            var myGame = game.MyGames!.Single();
            Assert.Empty(result.Errors);
            Assert.Equal(1, result.RowsImported);
            Assert.Equal(1, result.CreatedMedia);
            Assert.Equal(1, result.CreatedLibraryItems);
            Assert.Equal("Test Game", game.Name);
            Assert.Equal("PSN-123", game.ExternalIds.GetExternalId(ExternalMediaProvider.Psn));
            Assert.Equal(GameStatus.Playing, myGame.Status);
            Assert.Equal(user.Id, myGame.LuminaUserId);
            Assert.NotNull(myGame.MyGameInfo);
            Assert.Equal(DateTimeKind.Utc, game.ReleaseDate!.Value.Kind);
            Assert.Equal(DateTimeKind.Utc, myGame.StartDate!.Value.Kind);
            Assert.Equal(DateTimeKind.Utc, myGame.MyGameInfo!.FirstPlayed.Kind);
            Assert.Equal(DateTimeKind.Utc, myGame.MyGameInfo.LastPlayed.Kind);
        }

        [Fact]
        public async Task PreviewLibraryWorkbookAsync_MarksDuplicateRows_FromWorkbook()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = CreateWorkbookStream(includeDuplicate: true);

            var preview = await service.PreviewLibraryWorkbookAsync(stream, user);

            Assert.Equal(2, preview.RowsDetected);
            Assert.Equal(1, preview.DuplicateRows);
            Assert.Contains(preview.Rows, row => row.ChangeType == "New");
            Assert.Contains(preview.Rows, row => row.ChangeType == "Duplicate");
        }

        [Fact]
        public async Task ImportLibraryWorkbookAsync_SkipsDuplicateRows_FromWorkbook()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = CreateWorkbookStream(includeDuplicate: true);

            var result = await service.ImportLibraryWorkbookAsync(stream, user);

            await using var assertContext = new LuminaPathDbContext(options);
            Assert.Equal(1, result.RowsImported);
            Assert.Single(await assertContext.Games.ToListAsync());
            Assert.Contains(result.Errors, error => error.Contains("duplicate import row skipped", StringComparison.OrdinalIgnoreCase));
        }

        [Fact]
        public async Task ExportLibraryWorkbookAsync_WritesCurrentLibraryWorkbook()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);

            await using (var context = new LuminaPathDbContext(options))
            {
                context.MyGames.Add(new MyGame
                {
                    LuminaUserId = user.Id,
                    Status = GameStatus.Playing,
                    Priority = 2,
                    Rating = 9,
                    PersonalNotes = "Try heat 16",
                    StartDate = new DateTime(2024, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                    TimeSpend = 14.5,
                    MyGameInfo = new MyGameInfo
                    {
                        TrackedHours = 12.25,
                        FirstPlayed = new DateTime(2024, 1, 2, 0, 0, 0, DateTimeKind.Utc),
                        LastPlayed = new DateTime(2024, 1, 3, 0, 0, 0, DateTimeKind.Utc)
                    },
                    Game = new Game
                    {
                        Name = "Hades",
                        Source = "Steam",
                        Genres = ["Action", "Roguelike"],
                        Platforms = Platforms.PC | Platforms.Switch,
                        Playtime = 30,
                        ParentGameId = 99,
                        Image = new MediaDocument { StorageName = "hades.png" },
                        ExternalIds =
                        [
                            new MediaExternalId { Provider = ExternalMediaProvider.Psn, ExternalId = "PSN-HADES" },
                            new MediaExternalId { Provider = ExternalMediaProvider.Steam, ExternalId = "1145360" },
                            new MediaExternalId { Provider = ExternalMediaProvider.Igdb, ExternalId = "IGDB-HADES" },
                            new MediaExternalId { Provider = ExternalMediaProvider.Rawg, ExternalId = "RAWG-HADES" }
                        ]
                    }
                });
                context.MyAnimes.Add(new MyAnime
                {
                    LuminaUserId = user.Id,
                    Status = MediaStatus.Watching,
                    Priority = 3,
                    Rating = 10,
                    CurrentEpisode = 4,
                    CurrentWatchTimeMinutes = 100,
                    Anime = new Anime
                    {
                        Name = "Frieren",
                        Source = "AniList",
                        Genres = ["Fantasy"],
                        EpisodeCount = 28,
                        ExpectedWatchTimePerEpisodeMinutes = 25,
                        ParentAnimeId = 7,
                        Image = new MediaDocument { StorageName = "frieren.jpg" },
                        ExternalIds =
                        [
                            new MediaExternalId { Provider = ExternalMediaProvider.Anilist, ExternalId = "154587" },
                            new MediaExternalId { Provider = ExternalMediaProvider.Mal, ExternalId = "52991" }
                        ]
                    }
                });
                context.MyMovies.Add(new MyMovie
                {
                    LuminaUserId = user.Id,
                    Status = MediaStatus.Planned,
                    CurrentWatchTimeMinutes = 45,
                    Movie = new Movie
                    {
                        Name = "Dune",
                        Source = "TMDB",
                        ExpectedWatchTimeMinutes = 155,
                        ExternalIds = [new MediaExternalId { Provider = ExternalMediaProvider.Tmdb, ExternalId = "438631" }]
                    }
                });
                context.MySeries.Add(new MySeries
                {
                    LuminaUserId = user.Id,
                    Status = MediaStatus.Watching,
                    CurrentEpisode = 5,
                    CurrentWatchTimeMinutes = 250,
                    Series = new Series
                    {
                        Name = "Severance",
                        Source = "TMDB",
                        EpisodeCount = 9,
                        ExpectedWatchTimePerEpisodeMinutes = 50,
                        ParentSeriesId = 12,
                        ExternalIds = [new MediaExternalId { Provider = ExternalMediaProvider.Tmdb, ExternalId = "95396" }]
                    }
                });
                context.MyGames.Add(new MyGame
                {
                    LuminaUserId = "other-user",
                    Game = new Game { Name = "Other user game", Source = "Manual" }
                });
                await context.SaveChangesAsync();
            }

            var bytes = await service.ExportLibraryWorkbookAsync(user);

            using var workbook = new XLWorkbook(new MemoryStream(bytes));
            Assert.Contains("Games", workbook.Worksheets.Select(sheet => sheet.Name));
            Assert.Contains("Animes", workbook.Worksheets.Select(sheet => sheet.Name));
            Assert.Contains("Movies", workbook.Worksheets.Select(sheet => sheet.Name));
            Assert.Contains("Series", workbook.Worksheets.Select(sheet => sheet.Name));

            var games = workbook.Worksheet("Games");
            var gameHeaders = HeaderMap(games);
            Assert.Equal("Hades", games.Cell(2, gameHeaders["Name"]).GetString());
            Assert.Equal("Try heat 16", games.Cell(2, gameHeaders["Personal Notes"]).GetString());
            Assert.Equal("1145360", games.Cell(2, gameHeaders["SteamId"]).GetString());
            Assert.Equal("IGDB-HADES", games.Cell(2, gameHeaders["IGDBId"]).GetString());
            Assert.Equal("RAWG-HADES", games.Cell(2, gameHeaders["RAWGId"]).GetString());
            Assert.Equal("api/files/hades.png", games.Cell(2, gameHeaders["Image Url"]).GetString());
            Assert.Equal(99, games.Cell(2, gameHeaders["Parent Game Id"]).GetValue<int>());
            Assert.True(games.Cell(3, gameHeaders["Name"]).IsEmpty());

            var animes = workbook.Worksheet("Animes");
            var animeHeaders = HeaderMap(animes);
            Assert.Equal("Frieren", animes.Cell(2, animeHeaders["Name"]).GetString());
            Assert.Equal("154587", animes.Cell(2, animeHeaders["AniListId"]).GetString());
            Assert.Equal("52991", animes.Cell(2, animeHeaders["MALId"]).GetString());
            Assert.Equal(28, animes.Cell(2, animeHeaders["Episode Count"]).GetValue<int>());
            Assert.Equal(700, animes.Cell(2, animeHeaders["Expected Watch Time Minutes"]).GetValue<int>());
            Assert.Equal(4, animes.Cell(2, animeHeaders["Current Episode"]).GetValue<int>());
            Assert.Equal(100, animes.Cell(2, animeHeaders["Current Watch Time Minutes"]).GetValue<int>());

            var movies = workbook.Worksheet("Movies");
            var movieHeaders = HeaderMap(movies);
            Assert.Equal("Dune", movies.Cell(2, movieHeaders["Name"]).GetString());
            Assert.Equal("438631", movies.Cell(2, movieHeaders["TMDBId"]).GetString());
            Assert.Equal(155, movies.Cell(2, movieHeaders["Expected Watch Time Minutes"]).GetValue<int>());
            Assert.Equal(45, movies.Cell(2, movieHeaders["Current Watch Time Minutes"]).GetValue<int>());

            var series = workbook.Worksheet("Series");
            var seriesHeaders = HeaderMap(series);
            Assert.Equal("Severance", series.Cell(2, seriesHeaders["Name"]).GetString());
            Assert.Equal("95396", series.Cell(2, seriesHeaders["TMDBId"]).GetString());
            Assert.Equal(9, series.Cell(2, seriesHeaders["Episode Count"]).GetValue<int>());
            Assert.Equal(450, series.Cell(2, seriesHeaders["Expected Watch Time Minutes"]).GetValue<int>());
            Assert.Equal(5, series.Cell(2, seriesHeaders["Current Episode"]).GetValue<int>());
            Assert.Equal(250, series.Cell(2, seriesHeaders["Current Watch Time Minutes"]).GetValue<int>());
        }

        [Fact]
        public async Task PreviewLibraryWorkbookAsync_ReadsCurrentLibrarySheets()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = CreateLibraryWorkbookStream();

            var preview = await service.PreviewLibraryWorkbookAsync(stream, user);

            Assert.Empty(preview.Errors);
            Assert.Equal(4, preview.RowsDetected);
            Assert.Equal(4, preview.CreatedMedia);
            Assert.Equal(4, preview.CreatedLibraryItems);
            Assert.Contains(preview.Rows, row => row.MediaType == "Game" && row.ExternalId == "Psn:PSN-ROUNDTRIP");
            Assert.Contains(preview.Rows, row => row.MediaType == "Anime" && row.ExternalId == "Anilist:154587");
            Assert.Contains(preview.Rows, row => row.MediaType == "Movie" && row.ExternalId == "Tmdb:438631");
            Assert.Contains(preview.Rows, row => row.MediaType == "Series" && row.ExternalId == "Tmdb:95396");
        }

        [Fact]
        public async Task ImportLibraryWorkbookAsync_CreatesCurrentLibraryMedia()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = CreateLibraryWorkbookStream();

            var result = await service.ImportLibraryWorkbookAsync(stream, user);

            Assert.Empty(result.Errors);
            Assert.Equal(4, result.RowsImported);
            Assert.Equal(4, result.CreatedMedia);
            Assert.Equal(4, result.CreatedLibraryItems);

            await using var assertContext = new LuminaPathDbContext(options);
            var game = await assertContext.Games
                .Include(item => item.ExternalIds)
                .Include(item => item.MyGames!)
                    .ThenInclude(item => item.MyGameInfo)
                .SingleAsync(item => item.Name == "Roundtrip Game");
            var myGame = game.MyGames!.Single();
            Assert.Equal("PSN-ROUNDTRIP", game.ExternalIds.GetExternalId(ExternalMediaProvider.Psn));
            Assert.Equal("12345", game.ExternalIds.GetExternalId(ExternalMediaProvider.Steam));
            Assert.Equal("IGDB-ROUNDTRIP", game.ExternalIds.GetExternalId(ExternalMediaProvider.Igdb));
            Assert.Equal("RAWG-ROUNDTRIP", game.ExternalIds.GetExternalId(ExternalMediaProvider.Rawg));
            Assert.Equal(GameStatus.Playing, myGame.Status);
            Assert.Equal((short)8, myGame.Rating);
            Assert.Equal(11.5, myGame.MyGameInfo!.TrackedHours);

            var anime = await assertContext.Animes
                .Include(item => item.ExternalIds)
                .Include(item => item.MyAnimes)
                .SingleAsync(item => item.Name == "Frieren");
            var myAnime = anime.MyAnimes!.Single();
            Assert.Equal("154587", anime.ExternalIds.GetExternalId(ExternalMediaProvider.Anilist));
            Assert.Equal("52991", anime.ExternalIds.GetExternalId(ExternalMediaProvider.Mal));
            Assert.Equal(28, anime.EpisodeCount);
            Assert.Equal(25, anime.ExpectedWatchTimePerEpisodeMinutes);
            Assert.Equal(MediaStatus.Watching, myAnime.Status);
            Assert.Equal(4, myAnime.CurrentEpisode);
            Assert.Equal(100, myAnime.CurrentWatchTimeMinutes);

            var movie = await assertContext.Movies
                .Include(item => item.ExternalIds)
                .Include(item => item.MyMovies)
                .SingleAsync(item => item.Name == "Dune");
            var myMovie = movie.MyMovies!.Single();
            Assert.Equal("438631", movie.ExternalIds.GetExternalId(ExternalMediaProvider.Tmdb));
            Assert.Equal(155, movie.ExpectedWatchTimeMinutes);
            Assert.Equal(MediaStatus.Planned, myMovie.Status);
            Assert.Equal(45, myMovie.CurrentWatchTimeMinutes);

            var series = await assertContext.Series
                .Include(item => item.ExternalIds)
                .Include(item => item.MySeries)
                .SingleAsync(item => item.Name == "Severance");
            var mySeries = series.MySeries!.Single();
            Assert.Equal("95396", series.ExternalIds.GetExternalId(ExternalMediaProvider.Tmdb));
            Assert.Equal(9, series.EpisodeCount);
            Assert.Equal(50, series.ExpectedWatchTimePerEpisodeMinutes);
            Assert.Equal(MediaStatus.Watching, mySeries.Status);
            Assert.Equal(5, mySeries.CurrentEpisode);
            Assert.Equal(250, mySeries.CurrentWatchTimeMinutes);
        }

        [Fact]
        public async Task ImportLibraryWorkbookAsync_RestoresGameParentAndPersonalNotes()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = CreateGameParentWorkbookStream();

            var result = await service.ImportLibraryWorkbookAsync(stream, user);

            Assert.Empty(result.Errors);
            Assert.Equal(2, result.RowsImported);

            await using var assertContext = new LuminaPathDbContext(options);
            var child = await assertContext.Games
                .Include(game => game.ParentGame)
                .Include(game => game.MyGames!)
                .SingleAsync(game => game.Name == "Imported Expansion");

            Assert.Equal("Imported Base Game", child.ParentGame?.Name);
            Assert.Equal("Bring snacks", child.MyGames!.Single().PersonalNotes);
        }

        [Fact]
        public async Task ExportPreviewAndImport_RoundTripsAllSheetsWithoutDuplicatingLibraryEntries()
        {
            var sourceOptions = CreateOptions();
            var sourceUser = await SeedUser(sourceOptions);
            var source = CreateService(sourceOptions);
            using var original = CreateLibraryWorkbookStream();
            Assert.Empty((await source.ImportLibraryWorkbookAsync(original, sourceUser)).Errors);
            var played = new DateTime(2025, 3, 30, 8, 15, 42, DateTimeKind.Utc);
            await using (var db = new LuminaPathDbContext(sourceOptions))
            {
                var game = await db.MyGames.Include(g => g.MyGameInfo).Include(g => g.Game).ThenInclude(g => g!.ExternalIds).SingleAsync();
                game.Game!.ExternalIds.SetExternalId(ExternalMediaProvider.Steam, "00123456789012345678");
                game.Game.Description = new string('a', 6000);
                game.Game.Genres = ["Action", "Adventure, puzzle", "Rock \"n\" roll", "Arts | Music"];
                game.MyGameInfo!.FirstPlayed = DateTime.MinValue;
                game.MyGameInfo.LastPlayed = played;
                game.PersonalNotes = "'A literal note  ";
                var anime = await db.Animes.SingleAsync();
                anime.ParentAnime = new Anime { Name = "Parent anime" };
                db.MyAnimes.Add(new MyAnime { Anime = anime.ParentAnime, LuminaUserId = sourceUser.Id, Status = MediaStatus.OnHold });
                var series = await db.Series.SingleAsync();
                series.ParentSeries = new Series { Name = "Another series" };
                db.MySeries.Add(new MySeries { Series = series.ParentSeries, LuminaUserId = sourceUser.Id, Status = MediaStatus.Dropped });
                await db.SaveChangesAsync();
            }

            using var exported = new MemoryStream(await source.ExportLibraryWorkbookAsync(sourceUser));
            using (var workbook = new XLWorkbook(exported))
            {
                var games = workbook.Worksheet("Games");
                var headers = HeaderMap(games);
                Assert.Equal(XLDataType.Text, games.Cell(2, headers["SteamId"]).DataType);
                Assert.Equal(XLDataType.Number, games.Cell(2, headers["Time Spent"]).DataType);
                Assert.Equal(XLDataType.DateTime, games.Cell(2, headers["Last Played"]).DataType);
                Assert.True(games.Cell(2, headers["First Played"]).IsEmpty());
                Assert.True(games.Column(headers["Description"]).Width < 80);
                Assert.True(games.AutoFilter.IsEnabled);
            }

            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            var preview = await service.PreviewLibraryWorkbookAsync(exported, user);
            Assert.Empty(preview.Errors);
            Assert.Equal(6, preview.CreatedLibraryItems);
            await using var check = new LuminaPathDbContext(options);
            Assert.Empty(await check.MyGames.ToListAsync());
            Assert.Empty(await check.MyMovies.ToListAsync());
            var imported = await service.ImportLibraryWorkbookAsync(exported, user);
            Assert.Empty(imported.Errors);
            Assert.Equal(preview.RowsDetected, imported.RowsImported);
            Assert.Equal(preview.CreatedMedia, imported.CreatedMedia);
            var repeated = await service.ImportLibraryWorkbookAsync(exported, user);
            Assert.Empty(repeated.Errors);
            Assert.Equal(0, repeated.CreatedMedia);
            Assert.Equal(6, repeated.UpdatedLibraryItems);
            var saved = await check.MyGames.Include(g => g.MyGameInfo).Include(g => g.Game).ThenInclude(g => g!.ExternalIds).SingleAsync();
            Assert.Equal("00123456789012345678", saved.Game!.ExternalIds.GetExternalId(ExternalMediaProvider.Steam));
            Assert.Equal(Platforms.PC | Platforms.Switch, saved.Game.Platforms);
            Assert.Equal(6000, saved.Game.Description!.Length);
            Assert.Equal(["Action", "Adventure, puzzle", "Rock \"n\" roll", "Arts | Music"], saved.Game.Genres);
            Assert.Equal("'A literal note  ", saved.PersonalNotes);
            Assert.Equal(played, saved.MyGameInfo!.LastPlayed);
            Assert.Equal(12.75, saved.TimeSpend);
            Assert.Equal("Parent anime", (await check.Animes.Include(a => a.ParentAnime).SingleAsync(a => a.Name == "Frieren")).ParentAnime?.Name);
            Assert.Equal("Another series", (await check.Series.Include(s => s.ParentSeries).SingleAsync(s => s.Name == "Severance")).ParentSeries?.Name);
            Assert.Equal(45, (await check.MyMovies.SingleAsync()).CurrentWatchTimeMinutes);
        }

        [Fact]
        public async Task PartialSheets_PreserveMissingFieldsAndParseDecimalCommasAndDates()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var initial = CreateLibraryWorkbookStream();
            await service.ImportLibraryWorkbookAsync(initial, user);
            using var workbook = new XLWorkbook();
            AddWorksheet(workbook, "games", ["Time Spent", "Name", "Status", "Priority", "Start Date"],
                ["2,75", "Roundtrip Game", null, null, "23.04.2025"]);
            AddWorksheet(workbook, "Animes", ["Name", "Rating"], ["Frieren", 8]);
            using var stream = new MemoryStream();
            workbook.SaveAs(stream);
            var result = await service.ImportLibraryWorkbookAsync(stream, user);
            Assert.Empty(result.Errors);
            Assert.Equal(2, result.UpdatedLibraryItems);
            await using var db = new LuminaPathDbContext(options);
            var game = await db.MyGames.SingleAsync();
            Assert.Equal(2.75, game.TimeSpend);
            Assert.Equal(GameStatus.Playing, game.Status);
            Assert.Equal(2, game.Priority);
            Assert.Equal(new DateTime(2025, 4, 23, 0, 0, 0, DateTimeKind.Utc), game.StartDate);
            var anime = await db.MyAnimes.Include(a => a.Anime).SingleAsync();
            Assert.Equal((short)8, anime.Rating);
            Assert.Equal(3, anime.Priority);
            Assert.Equal(MediaStatus.Watching, anime.Status);
            Assert.Equal("AniList", anime.Anime!.Source);
        }

        [Fact]
        public async Task InvalidRows_AreReportedAndSkippedConsistently()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var workbook = new XLWorkbook();
            AddWorksheet(workbook, "Movies", ["Name", "Status", "Rating", "Release Date", "Time Spent"],
                ["Bad status", "Unknown", null, null, null]);
            var movies = workbook.Worksheet("Movies");
            movies.Cell("A3").Value = "Bad rating";
            movies.Cell("C3").Value = 8.5;
            movies.Cell("A4").Value = "Bad date";
            movies.Cell("D4").Value = "2025-02-31";
            movies.Cell("A5").Value = "Bad hours";
            movies.Cell("E5").Value = "NaN";
            movies.Cell("B6").Value = "Watching";
            movies.Cell("A7").Value = "Valid movie";
            movies.Cell("A8").Value = "Formula";
            movies.Cell("C8").FormulaA1 = "1+1";
            AddWorksheet(workbook, "Games", ["Name", "Platform"], ["Bad platform", "PC, unknown"]);
            using var stream = new MemoryStream();
            workbook.SaveAs(stream);
            var preview = await service.PreviewLibraryWorkbookAsync(stream, user);
            Assert.Equal(8, preview.RowsDetected);
            Assert.Equal(7, preview.Rows.Count(row => row.ChangeType == "Error"));
            Assert.Equal(7, preview.Errors.Count);
            Assert.Contains(preview.Errors, error => error.Contains("Movies row 3: Rating"));
            var result = await service.ImportLibraryWorkbookAsync(stream, user);
            Assert.Equal(preview.Errors, result.Errors);
            Assert.Equal(1, result.RowsImported);
            await using var db = new LuminaPathDbContext(options);
            Assert.Equal("Valid movie", (await db.Movies.SingleAsync()).Name);
            Assert.Empty(await db.Games.ToListAsync());
        }

        [Theory]
        [InlineData("Sheet1", "Name")]
        [InlineData("Movies", "Title")]
        [InlineData("Series", "Name")]
        [InlineData("Animes", "Name")]
        public async Task InvalidWorkbookStructure_NeverCommitsEarlierSheets(string sheet, string header)
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var workbook = new XLWorkbook();
            if (sheet != "Sheet1") AddWorksheet(workbook, "Games", ["Name"], ["Valid game"]);
            AddWorksheet(workbook, sheet, [header], ["Some title"]);
            if (sheet == "Series") workbook.Worksheet(sheet).Cell("B1").Value = " NAME ";
            if (sheet == "Animes")
            {
                var anime = workbook.Worksheet(sheet);
                anime.Cell("B1").Value = "Id";
                anime.Cell("C1").Value = "Parent Anime Id";
                anime.Cell("B2").Value = 1;
                anime.Cell("C2").Value = 1;
            }
            using var stream = new MemoryStream();
            workbook.SaveAs(stream);
            await Assert.ThrowsAsync<WorkbookValidationException>(() => service.PreviewLibraryWorkbookAsync(stream, user));
            await Assert.ThrowsAsync<WorkbookValidationException>(() => service.ImportLibraryWorkbookAsync(stream, user));
            await using var db = new LuminaPathDbContext(options);
            Assert.Empty(await db.Games.ToListAsync());
        }

        [Fact]
        public async Task DuplicateSecondaryIdsAndConflictingIds_CannotOverwriteAnotherTitle()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var workbook = new XLWorkbook();
            AddWorksheet(workbook, "Games", ["Name", "PSNId", "SteamId", "Rating"], ["First", "AAA", "10", 9]);
            var games = workbook.Worksheet("Games");
            games.Cell("A3").Value = "Duplicate";
            games.Cell("C3").Value = "10";
            games.Cell("D3").Value = 2;
            games.Cell("A4").Value = "Second";
            games.Cell("C4").Value = "20";
            games.Cell("A5").Value = "Conflict";
            games.Cell("B5").Value = "AAA";
            games.Cell("C5").Value = "20";
            using var stream = new MemoryStream();
            workbook.SaveAs(stream);
            var preview = await service.PreviewLibraryWorkbookAsync(stream, user);
            var result = await service.ImportLibraryWorkbookAsync(stream, user);
            Assert.Single(preview.Errors);
            Assert.Equal(1, preview.DuplicateRows);
            Assert.Equal(preview.DuplicateRows, result.DuplicateRows);
            Assert.Equal(1, Assert.Single(result.Sheets).DuplicateRows);
            Assert.Equal(2, result.RowsImported);
            await using var db = new LuminaPathDbContext(options);
            Assert.Equal((short)9, (await db.MyGames.SingleAsync(g => g.Game!.Name == "First")).Rating);
        }

        [Fact]
        public async Task PreviewAndImport_DetectCrossSheetConflictsAndPreserveFormattedIdentifiers()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var workbook = new XLWorkbook();
            AddWorksheet(workbook, "Movies", ["Name", "TMDBId"], ["Movie title", 42]);
            workbook.Worksheet("Movies").Cell("B2").Style.NumberFormat.Format = "0000";
            AddWorksheet(workbook, "Series", ["Name", "TMDBId"], ["Series title", "0042"]);
            using var stream = new MemoryStream();
            workbook.SaveAs(stream);
            var preview = await service.PreviewLibraryWorkbookAsync(stream, user);
            Assert.Contains("TMDBId 0042", Assert.Single(preview.Errors));
            var result = await service.ImportLibraryWorkbookAsync(stream, user);
            Assert.Equal(preview.Errors, result.Errors);
            Assert.Equal(1, result.RowsImported);
            var repeated = await service.PreviewLibraryWorkbookAsync(stream, user);
            Assert.Equal(preview.Errors, repeated.Errors);
            await using var db = new LuminaPathDbContext(options);
            Assert.Equal("0042", (await db.MediaExternalIds.SingleAsync()).ExternalId);
            Assert.Empty(await db.Series.ToListAsync());
        }

        [Fact]
        public async Task EmptyExport_IsAValidTemplateAndInvalidArchivesAreRejected()
        {
            var options = CreateOptions();
            var user = await SeedUser(options);
            var service = CreateService(options);
            using var stream = new MemoryStream(await service.ExportLibraryWorkbookAsync(user));
            var preview = await service.PreviewLibraryWorkbookAsync(stream, user);
            Assert.Empty(preview.Errors);
            Assert.Equal(4, preview.Sheets.Count);
            Assert.Empty(preview.Rows);
            using var invalid = new MemoryStream("Not an xlsx workbook"u8.ToArray());
            await Assert.ThrowsAsync<WorkbookValidationException>(() => service.PreviewLibraryWorkbookAsync(invalid, user));
            using var archive = new MemoryStream();
            using (var zip = new ZipArchive(archive, ZipArchiveMode.Create, leaveOpen: true))
            {
                zip.CreateEntry("other.txt");
            }
            await Assert.ThrowsAsync<WorkbookValidationException>(() => service.ImportLibraryWorkbookAsync(archive, user));
        }

        private static DbContextOptions<LuminaPathDbContext> CreateOptions()
        {
            return new DbContextOptionsBuilder<LuminaPathDbContext>()
                .UseInMemoryDatabase(Guid.NewGuid().ToString())
                .Options;
        }

        private static ExcelService CreateService(DbContextOptions<LuminaPathDbContext> options)
        {
            var dbContextFactory = new TestDbContextFactory(options);
            return new ExcelService(dbContextFactory, new GameImportPipeline(dbContextFactory));
        }

        private static async Task<LuminaUser> SeedUser(DbContextOptions<LuminaPathDbContext> options)
        {
            var user = new LuminaUser
            {
                Id = "user-1",
                UserName = "test@example.com",
                FullName = "Test User"
            };

            await using var context = new LuminaPathDbContext(options);
            context.Users.Add(user);
            await context.SaveChangesAsync();
            return user;
        }

        private static MemoryStream CreateWorkbookStream(bool includeDuplicate = false)
        {
            using var workbook = new XLWorkbook();
            var worksheet = workbook.Worksheets.Add("Games");

            var headers = new[]
            {
                "Name",
                "Status",
                "Release Date",
                "PSNId",
                "Start Date",
                "First Played",
                "Last Played",
                "Tracked Hours"
            };

            for (var index = 0; index < headers.Length; index++)
            {
                worksheet.Cell(1, index + 1).Value = headers[index];
            }

            worksheet.Cell(2, 1).Value = "Test Game";
            worksheet.Cell(2, 2).Value = "In-Progress";
            worksheet.Cell(2, 3).Value = new DateTime(2024, 1, 5);
            worksheet.Cell(2, 4).Value = "PSN-123";
            worksheet.Cell(2, 5).Value = new DateTime(2024, 1, 6);
            worksheet.Cell(2, 6).Value = new DateTime(2024, 1, 7);
            worksheet.Cell(2, 7).Value = new DateTime(2024, 1, 8);
            worksheet.Cell(2, 8).Value = 4.5;

            if (includeDuplicate)
            {
                worksheet.Cell(3, 1).Value = "Test Game Duplicate";
                worksheet.Cell(3, 2).Value = "Planned";
                worksheet.Cell(3, 4).Value = "PSN-123";
            }

            var stream = new MemoryStream();
            workbook.SaveAs(stream);
            stream.Position = 0;
            return stream;
        }

        private static MemoryStream CreateLibraryWorkbookStream()
        {
            using var workbook = new XLWorkbook();
            AddWorksheet(workbook, "Games",
            [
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
                "Rating",
                "Start Date",
                "End Date",
                "Time Spend",
                "First Played",
                "Last Played",
                "Tracked Hours"
            ],
            [
                "Roundtrip Game",
                "In-Progress",
                2,
                new DateTime(2024, 1, 5),
                "PC, Switch",
                "Action, Roguelike",
                "Excel",
                "Roundtrip description",
                30,
                "PSN-ROUNDTRIP",
                "12345",
                "IGDB-ROUNDTRIP",
                "RAWG-ROUNDTRIP",
                8,
                new DateTime(2024, 1, 6),
                new DateTime(2024, 1, 7),
                12.75,
                new DateTime(2024, 1, 8),
                new DateTime(2024, 1, 9),
                11.5
            ]);

            AddWorksheet(workbook, "Animes",
            [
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
                "Rating",
                "Start Date",
                "End Date",
                "Time Spend",
                "Current Episode",
                "Current Watch Time Minutes"
            ],
            [
                "Frieren",
                "Watching",
                3,
                new DateTime(2023, 9, 29),
                "Fantasy",
                "AniList",
                "Beyond journey's end",
                "154587",
                "52991",
                28,
                25,
                700,
                10,
                new DateTime(2024, 2, 1),
                null,
                1.7,
                4,
                100
            ]);

            AddWorksheet(workbook, "Movies",
            [
                "Name",
                "Status",
                "Priority",
                "Release Date",
                "Genre",
                "Source",
                "Description",
                "TMDBId",
                "Expected Watch Time Minutes",
                "Rating",
                "Start Date",
                "End Date",
                "Time Spend",
                "Current Watch Time Minutes"
            ],
            [
                "Dune",
                "Planned",
                1,
                new DateTime(2021, 9, 3),
                "Sci-Fi",
                "TMDB",
                "Arrakis awaits",
                "438631",
                155,
                null,
                null,
                null,
                0.75,
                45
            ]);

            AddWorksheet(workbook, "Series",
            [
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
                "Rating",
                "Start Date",
                "End Date",
                "Time Spend",
                "Current Episode",
                "Current Watch Time Minutes"
            ],
            [
                "Severance",
                "Watching",
                4,
                new DateTime(2022, 2, 18),
                "Drama, Mystery",
                "TMDB",
                "Work-life balance",
                "95396",
                9,
                50,
                450,
                9,
                new DateTime(2024, 3, 1),
                null,
                4.2,
                5,
                250
            ]);

            var stream = new MemoryStream();
            workbook.SaveAs(stream);
            stream.Position = 0;
            return stream;
        }

        private static MemoryStream CreateGameParentWorkbookStream()
        {
            using var workbook = new XLWorkbook();
            var worksheet = workbook.Worksheets.Add("Games");
            var headers = new[]
            {
                "Id",
                "Name",
                "Status",
                "Parent Game Id",
                "Personal Notes"
            };

            for (var index = 0; index < headers.Length; index++)
            {
                worksheet.Cell(1, index + 1).Value = headers[index];
            }

            worksheet.Cell(2, 1).Value = 10;
            worksheet.Cell(2, 2).Value = "Imported Base Game";
            worksheet.Cell(2, 3).Value = "Planned";

            worksheet.Cell(3, 1).Value = 11;
            worksheet.Cell(3, 2).Value = "Imported Expansion";
            worksheet.Cell(3, 3).Value = "Playing";
            worksheet.Cell(3, 4).Value = 10;
            worksheet.Cell(3, 5).Value = "Bring snacks";

            var stream = new MemoryStream();
            workbook.SaveAs(stream);
            stream.Position = 0;
            return stream;
        }

        private static void AddWorksheet(XLWorkbook workbook, string name, IReadOnlyList<string> headers, IReadOnlyList<object?> values)
        {
            var worksheet = workbook.Worksheets.Add(name);
            for (var index = 0; index < headers.Count; index++)
            {
                worksheet.Cell(1, index + 1).Value = headers[index];
                worksheet.Cell(2, index + 1).Value = values[index] switch
                {
                    null => Blank.Value,
                    DateTime date => date,
                    _ => XLCellValue.FromObject(values[index])
                };
            }
        }

        private static Dictionary<string, int> HeaderMap(IXLWorksheet worksheet)
        {
            return worksheet.Row(1)
                .CellsUsed()
                .ToDictionary(cell => cell.GetString(), cell => cell.Address.ColumnNumber);
        }
    }
}
