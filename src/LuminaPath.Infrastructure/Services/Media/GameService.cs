using System.Linq.Expressions;
using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities;
using LuminaPath.Core.Entities.Results;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Extensions;
using LuminaPath.Core.Mapping;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Auditing;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Media.Base;
using Microsoft.EntityFrameworkCore;

namespace LuminaPath.Infrastructure.Services.Media
{
    public class GameService : MediaModelService<Game, MyGame>
    {
        public override string[] Includes { get; set; } = [nameof(Game.ExternalIds), nameof(Game.MyGames), nameof(Game.Image)];
        protected override string UserLibraryNavigationName => nameof(Game.MyGames);

        public GameService(
            IDbContextFactory<LuminaPathDbContext> dbContextFactory,
            DocumentService documentService,
            IObjectMapper mapper,
            AuditLogService? auditLog = null)
            : base(dbContextFactory, documentService, mapper, auditLog)
        {
        }

        protected override IQueryable<Game> IncludeUserLibrary(IQueryable<Game> query, string userId)
        {
            return query
                .Include(g => g.MyGames!.Where(p => p.LuminaUserId == userId))
                    .ThenInclude(myGame => myGame.MyGameInfo);
        }

        protected override Expression<Func<Game, bool>> IsInUserLibrary(string userId)
        {
            return game => game.MyGames != null && game.MyGames.Any(myGame => myGame.LuminaUserId == userId);
        }

        protected override Expression<Func<Game, bool>> BuildFilterExpression(MediaFilter mediaFilter, string? userId = null)
        {
            var filter = base.BuildFilterExpression(mediaFilter, userId);

            if (!mediaFilter.IncludeChildren)
            {
                filter = filter.And(game => game.ParentGameId == null);
            }

            if (string.Equals(mediaFilter.SmartFilter, "dlc-candidates", StringComparison.OrdinalIgnoreCase))
            {
                filter = filter.And(game => game.ParentGameId == null && !game.Dlcs!.Any());
            }

            if (mediaFilter.Platform != null)
            {
                var platform = mediaFilter.Platform.Value;
                filter = filter.And(game => game.Platforms.HasFlag(platform));
            }

            if (mediaFilter.MinPlaytime != null)
            {
                var minPlaytime = mediaFilter.MinPlaytime.Value;
                filter = filter.And(game => game.Playtime >= minPlaytime);
            }

            if (mediaFilter.MaxPlaytime != null)
            {
                var maxPlaytime = mediaFilter.MaxPlaytime.Value;
                filter = filter.And(game => game.Playtime <= maxPlaytime);
            }

            if (mediaFilter.Status != null && userId != null)
            {
                var status = mediaFilter.Status.Value;
                filter = filter.And(game => game.MyGames != null
                    && game.MyGames.Any(myGame => myGame.LuminaUserId == userId && myGame.Status == status));
            }

            if (userId != null)
            {
                filter = mediaFilter.SmartFilter?.ToLowerInvariant() switch
                {
                    "short" => filter.And(game => game.MyGames != null
                        && game.MyGames.Any(myGame =>
                            myGame.LuminaUserId == userId
                            && myGame.Status != Core.Enums.GameStatus.Completed
                            && game.Playtime != null
                            && game.Playtime - ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)) > 0
                            && game.Playtime - ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)) <= 10)),
                    "abandoned" => filter.And(game => game.MyGames != null
                        && game.MyGames.Any(myGame =>
                            myGame.LuminaUserId == userId
                            && myGame.Status != Core.Enums.GameStatus.Playing
                            && myGame.Status != Core.Enums.GameStatus.Completed
                            && ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)) > 0
                            && game.Playtime != null
                            && game.Playtime - ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)) > 0)),
                    "best" => filter.And(game => game.MyGames != null
                        && game.MyGames.Any(myGame =>
                            myGame.LuminaUserId == userId
                            && myGame.Status != Core.Enums.GameStatus.Completed
                            && game.Playtime != null
                            && game.Playtime - ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)) > 0)),
                    _ => filter
                };
            }

            return filter;
        }

        protected override IOrderedQueryable<Game> ApplyOrdering(IQueryable<Game> query, MediaFilter mediaFilter, string? userId)
        {
            if (userId is null)
            {
                return base.ApplyOrdering(query, mediaFilter, userId);
            }

            return mediaFilter.SortBy?.ToLowerInvariant() switch
            {
                "remaining-asc" => query
                    .OrderBy(game => game.MyGames!
                        .Where(myGame => myGame.LuminaUserId == userId)
                        .Select(myGame => (game.Playtime ?? 0) - ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)))
                        .FirstOrDefault())
                    .ThenBy(game => game.Name),
                "best-finish" => query
                    .OrderBy(game => game.MyGames!
                        .Where(myGame => myGame.LuminaUserId == userId)
                        .Select(myGame =>
                            ((game.Playtime ?? 0) - ((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)))
                            - (myGame.Status == Core.Enums.GameStatus.Playing ? 5 : 0)
                            - (((myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0)) > 0 ? 3 : 0)
                            - ((myGame.Rating ?? 0) / 3.0))
                        .FirstOrDefault())
                    .ThenBy(game => game.Name),
                // "Most tracked hours" — manual TimeSpend plus the
                // third-party tracker total (Steam / PSN sync writes
                // into MyGameInfo.TrackedHours). Games not in the
                // user's library get a 0 from FirstOrDefault, so they
                // sort to the bottom — which matches the user's mental
                // model of "show me what I've sunk the most time into".
                "tracked-desc" => query
                    .OrderByDescending(game => game.MyGames!
                        .Where(myGame => myGame.LuminaUserId == userId)
                        .Select(myGame => (myGame.TimeSpend ?? 0) + (myGame.MyGameInfo != null ? myGame.MyGameInfo.TrackedHours : 0))
                        .FirstOrDefault())
                    .ThenBy(game => game.Name),
                _ => base.ApplyOrdering(query, mediaFilter, userId),
            };
        }

        public Task<List<Game>> GetDropdownGames(string? searchName = null)
        {
            return GetDropdownMedia(searchName);
        }

        public Task<List<Game>> GetDropdownParentGames(string? searchName = null, int? excludeId = null)
        {
            return GetDropdownParentMedia(game => game.ParentGameId == null, searchName, excludeId);
        }

        public async Task<List<GamesNoIncludeDto>> GetDlcsAsync(
            int parentGameId, string? userId, CancellationToken cancellationToken = default)
        {
            await using var db = await GetDbContextAsync();
            var rows = await db.Games.AsNoTracking()
                .Where(game => game.ParentGameId == parentGameId)
                .OrderByDescending(game => game.ReleaseDate).ThenBy(game => game.Name)
                .Include(game => game.Image)
                .Select(game => new
                {
                    Game = game,
                    Status = game.MyGames!.Where(entry => userId != null && entry.LuminaUserId == userId)
                        .Select(entry => (GameStatus?)entry.Status).FirstOrDefault()
                })
                .ToListAsync(cancellationToken);

            return rows.Select(row =>
            {
                var dto = _mapper.Map<GamesNoIncludeDto>(row.Game);
                dto.LibraryStatus = row.Status;
                return dto;
            }).ToList();
        }

        protected override async Task<ValidationFailed?> ValidateCatalogEntryAsync(LuminaPathDbContext db, Game game)
        {
            return await base.ValidateCatalogEntryAsync(db, game)
                ?? await ValidateParentAsync(db, game.Id, game.ParentGameId);
        }

        private static async Task<ValidationFailed?> ValidateParentAsync(LuminaPathDbContext db, int id, int? parentId)
        {
            if (parentId is null) return null;
            if (parentId == id || !await db.Games.AnyAsync(g => g.Id == parentId && g.ParentGameId == null))
                return new ValidationFailed(new ValidationFailure(nameof(Game.ParentGameId), "Choose another base game as the parent."));
            if (id > 0 && await db.Games.AnyAsync(g => g.ParentGameId == id))
                return new ValidationFailed(new ValidationFailure(nameof(Game.ParentGameId), "Unlink this game's DLCs before making it a DLC."));
            return null;
        }

        // Update only the relationship. A stale search result must never move another game's DLC.
        public async Task<Result<int, FailedResult>> SetParentAsync(int id, int? expectedParentId, int? parentId)
        {
            await using var db = await GetDbContextAsync();
            var game = await db.Games.FindAsync(id);
            if (game is null) return FailedResult.NotFound("Game not found.");
            if (game.ParentGameId != expectedParentId)
                return FailedResult.Conflict("The parent game has changed. Refresh and try again.");
            var validation = await ValidateParentAsync(db, id, parentId);
            if (validation is not null) return validation;

            game.ParentGameId = parentId;
            try
            {
                await db.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                return FailedResult.Conflict("The game has changed. Refresh and try again.");
            }
            await AuditMediaAsync(AuditActions.MediaUpdated, AuditOutcomes.Success, game,
                changes: AuditLogService.Changes((nameof(Game.ParentGameId), expectedParentId, parentId)));
            return id;
        }
    }
}
