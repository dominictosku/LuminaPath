using LuminaPath.Core.Interfaces;
using LuminaPath.Core.Models;
using LuminaPath.Infrastructure.Services.Accounts;
using LuminaPath.Infrastructure.Services.Documents;
using LuminaPath.Infrastructure.Services.Media;
using LuminaPath.Infrastructure.Services.Planning;
using LuminaPath.Infrastructure.Services.Quests;
using LuminaPath.Infrastructure.Services.Search;
using LuminaPath.Infrastructure.Services.Social;
using LuminaPath.Infrastructure.Services.Statistics;
using Microsoft.Extensions.DependencyInjection;

namespace LuminaPath.Infrastructure.Services;

internal static class ModelServiceCollectionExtensions
{
    public static IServiceCollection AddModelServices(this IServiceCollection services)
    {
        services.AddScoped<LibraryQueryService>();
        services.AddScoped<GameService>();
        services.AddScoped<IGenericModelService<Game>>(sp => sp.GetRequiredService<GameService>());
        services.AddScoped<MyGameService>();
        services.AddScoped<IGenericMyModelService<MyGame>>(sp => sp.GetRequiredService<MyGameService>());

        services.AddScoped<AnimeService>();
        services.AddScoped<IGenericModelService<Anime>>(sp => sp.GetRequiredService<AnimeService>());
        services.AddScoped<MyAnimeService>();
        services.AddScoped<IGenericMyModelService<MyAnime>>(sp => sp.GetRequiredService<MyAnimeService>());

        services.AddScoped<MovieService>();
        services.AddScoped<IGenericModelService<Movie>>(sp => sp.GetRequiredService<MovieService>());
        services.AddScoped<MyMovieService>();
        services.AddScoped<IGenericMyModelService<MyMovie>>(sp => sp.GetRequiredService<MyMovieService>());

        services.AddScoped<SeriesService>();
        services.AddScoped<IGenericModelService<Series>>(sp => sp.GetRequiredService<SeriesService>());
        services.AddScoped<MySeriesService>();
        services.AddScoped<IGenericMyModelService<MySeries>>(sp => sp.GetRequiredService<MySeriesService>());

        services.AddScoped<QuestService>();
        services.AddScoped<IQuestService>(sp => sp.GetRequiredService<QuestService>());
        services.AddScoped<IQuestSubtaskService, QuestSubtaskService>();
        services.AddScoped<QuestFolderService>();
        services.AddScoped<IQuestFolderService>(sp => sp.GetRequiredService<QuestFolderService>());

        services.AddScoped<GamingSessionService>();
        services.AddScoped<IGamingSessionService>(sp => sp.GetRequiredService<GamingSessionService>());

        services.AddScoped<DocumentService>();
        services.AddScoped<MediaVideoService>();

        services.AddScoped<UserDataExportService>();
        services.AddScoped<IUserDataExportService>(sp => sp.GetRequiredService<UserDataExportService>());

        services.AddScoped<GlobalSearchService>();
        services.AddScoped<IGlobalSearchService>(sp => sp.GetRequiredService<GlobalSearchService>());

        services.AddScoped<LuminaUserService>();

        services.AddScoped<FriendsService>();
        services.AddScoped<IFriendsService>(sp => sp.GetRequiredService<FriendsService>());

        services.AddScoped<DirectMessageService>();
        services.AddScoped<IDirectMessageService>(sp => sp.GetRequiredService<DirectMessageService>());

        services.AddScoped<StatisticsService>();
        services.AddScoped<IStatisticsService>(sp => sp.GetRequiredService<StatisticsService>());

        return services;
    }
}
