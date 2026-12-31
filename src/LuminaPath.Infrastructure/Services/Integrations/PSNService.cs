using LuminaPath.Core.Dtos;
using LuminaPath.Core.Entities.PSN;
using LuminaPath.Core.Enums;
using LuminaPath.Core.Models.ThirdParty;
using LuminaPath.Infrastructure.Identity;
using LuminaPath.Infrastructure.Services.Imports;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Polly;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net;
using System.Text.Json.Serialization;
using System.Text.Json;
using System.Web;
using System.Xml;
using static LuminaPath.Core.Entities.PSN.PSNProfile;
using static LuminaPath.Core.Entities.PSN.PSNTitles;
using static LuminaPath.Core.Entities.PSN.PSNTrophy;

namespace LuminaPath.Infrastructure.Services.Integrations
{
    public class PSNService(
        HttpClient httpClient,
        GameImportPipeline importPipeline,
        IOptions<PsnOptions> options,
        ILogger<PSNService> logger) : IPsnTrophyClient
    {
        private readonly HttpClient _httpClient = httpClient;
        private readonly GameImportPipeline _importPipeline = importPipeline;
        private readonly PsnOptions _options = options.Value;
        private readonly ILogger<PSNService> _logger = logger;

        public async Task<string> GetAuthenticationToken(string npsso)
        {
            // login and get token from https://ca.account.sony.com/api/v1/ssocookie
            if (string.IsNullOrWhiteSpace(npsso))
            {
                _logger.LogWarning("NPSSO token is required.");
                return string.Empty;
            }

            var authorizationUrl = $"{_options.AuthorizationBaseUrl.TrimEnd('/')}/oauth/authorize";
            var tokenUrl = $"{_options.AuthorizationBaseUrl.TrimEnd('/')}/oauth/token";

            var queryParams = new Dictionary<string, string>
            {
                { "access_type", "offline" },
                { "client_id", _options.ClientId },
                { "response_type", "code" },
                { "scope", _options.Scope },
                { "redirect_uri", _options.RedirectUri }
            };

            var requestUri = authorizationUrl + "?" + string.Join("&", queryParams.Select(kvp => $"{kvp.Key}={HttpUtility.UrlEncode(kvp.Value)}"));

            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, requestUri);
                request.Headers.Add("Cookie", $"npsso={npsso}");

                using var response = await _httpClient.SendAsync(request);

                var location = response.Headers.Location;
                if (location?.Query.StartsWith("?code=v3") != true)
                {
                    _logger.LogWarning("Could not authenticate with the provided NPSSO token.");
                    return string.Empty;
                }

                var queryParamsFromResponse = HttpUtility.ParseQueryString(location.Query);
                string code = queryParamsFromResponse["code"] ?? string.Empty;
                if (string.IsNullOrWhiteSpace(code))
                {
                    _logger.LogWarning("PlayStation authentication response did not contain an authorization code.");
                    return string.Empty;
                }

                var formContent = new FormUrlEncodedContent(new[]
                {
                new KeyValuePair<string, string>("code", code),
                new KeyValuePair<string, string>("redirect_uri", _options.RedirectUri),
                new KeyValuePair<string, string>("grant_type", "authorization_code"),
                new KeyValuePair<string, string>("token_format", "jwt")
                });

                using var tokenRequest = new HttpRequestMessage(HttpMethod.Post, tokenUrl)
                {
                    Content = formContent
                };

                tokenRequest.Headers.Add("Authorization", _options.TokenAuthorizationHeader);

                using var tokenResponse = await _httpClient.SendAsync(tokenRequest);

                if (!tokenResponse.IsSuccessStatusCode)
                {
                    _logger.LogWarning("Unable to obtain PlayStation authentication token. Status code: {StatusCode}", tokenResponse.StatusCode);
                    return string.Empty;
                }

                var jsonResponse = await tokenResponse.Content.ReadAsStringAsync();
                var tokenObject = System.Text.Json.JsonSerializer.Deserialize<TokenResponse>(jsonResponse);

                if (!string.IsNullOrWhiteSpace(tokenObject?.AccessToken))
                {
                    _logger.LogInformation("PlayStation authentication token granted.");
                    return tokenObject.AccessToken;
                }
                else
                {
                    _logger.LogWarning("PlayStation token response did not contain an access token.");
                    return string.Empty;
                }
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "PlayStation authentication failed.");
                return string.Empty;
            }
        }

        public List<MyGameDto> ConvertPSNTitles(GameData gameData)
        {
            var games = new List<MyGameDto>(gameData.Titles.Count);
            foreach (var title in gameData.Titles)
            {
                var platform = title.Category?.Trim().ToLowerInvariant() switch
                {
                    "ps4_game" or "ps4" => Platforms.Playstation4,
                    "ps5_native_game" or "ps5_game" or "ps5" => Platforms.Playstation5,
                    "pspc_game" => Platforms.PC,
                    _ => (Platforms)0
                };
                var name = (string.IsNullOrWhiteSpace(title.Name) ? title.LocalizedName : title.Name)?.Trim() ?? string.Empty;
                if (platform == Platforms.Playstation4 && name.Length > 0 && !name.EndsWith(" PS4", StringComparison.OrdinalIgnoreCase))
                    name += " PS4";

                games.Add(new MyGameDto
                {
                    Status = GameStatus.Planned,
                    MyGameInfo = new()
                    {
                        FirstPlayed = title.FirstPlayedDateTime.GetValueOrDefault(),
                        LastPlayed = title.LastPlayedDateTime.GetValueOrDefault(),
                        TrackedHours = DurationToHours(title.PlayDuration)
                    },
                    Game = new()
                    {
                        Name = name,
                        Source = "PSN",
                        Platforms = platform,
                        PsnId = title.TitleId?.Trim()
                    }
                });
            }
            return games;
        }

        public async Task<LuminaUserInfo> LoadProfileAsync(
            string userId, string onlineId, string bearerToken, LuminaUserInfo? existing, CancellationToken token = default)
        {
            onlineId = onlineId.Trim();
            var profile = await GetProfile(onlineId, bearerToken, token);
            var accountId = profile.Profile?.AccountId;
            if (string.IsNullOrWhiteSpace(accountId))
                throw new PsnRequestException("PlayStation Network profile could not be found.", HttpStatusCode.NotFound);

            var summary = await GetUserProfileTrophy(accountId, bearerToken, token);
            if (summary.EarnedTrophies is null || (!string.IsNullOrEmpty(summary.AccountId) && summary.AccountId != accountId))
                throw new PsnRequestException("PlayStation returned an invalid trophy summary.");

            return new LuminaUserInfo
            {
                Id = existing?.Id ?? 0,
                UserId = userId,
                PSNOnlineId = onlineId,
                PSNAccountId = accountId,
                PSNTrophyLevel = summary.TrophyLevel,
                PSNPlatinum = summary.EarnedTrophies.Platinum,
                PSNGold = summary.EarnedTrophies.Gold,
                PSNSilver = summary.EarnedTrophies.Silver,
                PSNBronze = summary.EarnedTrophies.Bronze,
                SteamId = existing?.SteamId ?? string.Empty,
                SteamPersonaName = existing?.SteamPersonaName ?? string.Empty,
                SteamProfileUrl = existing?.SteamProfileUrl ?? string.Empty,
                SteamAvatarUrl = existing?.SteamAvatarUrl ?? string.Empty
            };
        }

        public Task<ProfileData> GetProfile(string userName, string bearerToken, CancellationToken token = default)
        {
            var apiUrl = $"{_options.ProfileBaseUrl.TrimEnd('/')}/userProfile/v1/users/{Uri.EscapeDataString(userName)}/profile2?fields=accountId,onlineId";
            return GetJsonAsync<ProfileData>(apiUrl, bearerToken, token);
        }

        public Task<ProfileData> GetMyProfile(string bearerToken) => GetProfile("me", bearerToken);

        public Task<GameData> GetTitles(int offset, string accountId, string bearerToken, CancellationToken token = default)
        {
            var url = $"{_options.ApiBaseUrl.TrimEnd('/')}/gamelist/v2/users/{Uri.EscapeDataString(accountId)}/titles?limit=200&offset={offset}";
            return GetJsonAsync<GameData>(url, bearerToken, token);
        }

        public async Task<List<MyGameDto>> LoadGamesAsync(string accountId, string bearerToken, CancellationToken token = default)
        {
            var data = await ReadPagesAsync<GameData, Title>(
                offset => GetTitles(offset, accountId, bearerToken, token), page => page.Titles);
            return ConvertPSNTitles(data);
        }

        public Task<TrophyProfileData> GetUserProfileTrophy(string accountId, string bearerToken, CancellationToken token = default)
        {
            var apiUrl = $"{_options.ApiBaseUrl.TrimEnd('/')}/trophy/v1/users/{Uri.EscapeDataString(accountId)}/trophySummary";
            return GetJsonAsync<TrophyProfileData>(apiUrl, bearerToken, token);
        }

        public Task<TrophyData> GetUserTrophyTitles(string accountId, string bearerToken, CancellationToken token = default)
        {
            var url = $"{_options.ApiBaseUrl.TrimEnd('/')}/trophy/v1/users/{Uri.EscapeDataString(accountId)}/trophyTitles";
            return ReadPagesAsync<TrophyData, TrophyTitle>(
                offset => GetJsonAsync<TrophyData>($"{url}?offset={offset}", bearerToken, token), page => page.TrophyTitles);
        }

        public Task<TitleTrophyData> GetTitleTrophies(string npCommunicationId, string bearerToken, string? npServiceName = null, CancellationToken token = default)
        {
            var url = $"{_options.ApiBaseUrl.TrimEnd('/')}/trophy/v1/npCommunicationIds/{Uri.EscapeDataString(npCommunicationId)}/trophyGroups/all/trophies";
            return ReadPagesAsync<TitleTrophyData, TitleTrophy>(
                offset => GetJsonAsync<TitleTrophyData>(TrophyPageUrl(url, npServiceName, offset), bearerToken, token), page => page.Trophies);
        }

        public Task<UserTrophyData> GetUserTrophiesEarnedForTitle(string accountId, string npCommunicationId, string bearerToken, string? npServiceName = null, CancellationToken token = default)
        {
            var url = $"{_options.ApiBaseUrl.TrimEnd('/')}/trophy/v1/users/{Uri.EscapeDataString(accountId)}/npCommunicationIds/{Uri.EscapeDataString(npCommunicationId)}/trophyGroups/all/trophies";
            return ReadPagesAsync<UserTrophyData, UserTrophy>(
                offset => GetJsonAsync<UserTrophyData>(TrophyPageUrl(url, npServiceName, offset), bearerToken, token), page => page.Trophies);
        }

        private static string TrophyPageUrl(string url, string? service, int offset) =>
            string.IsNullOrWhiteSpace(service)
                ? $"{url}?offset={offset}"
                : $"{url}?offset={offset}&npServiceName={Uri.EscapeDataString(service)}";

        private static async Task<TPage> ReadPagesAsync<TPage, TItem>(
            Func<int, Task<TPage>> fetch, Func<TPage, List<TItem>> items) where TPage : PsnPage, new()
        {
            const int maxPages = 100;
            var combined = new TPage();
            var allItems = items(combined);
            var offset = 0;
            for (var page = 0; page < maxPages; page++)
            {
                var response = await fetch(offset);
                var batch = items(response);
                if (batch is null || batch.Any(item => item is null))
                    throw new PsnRequestException("PlayStation returned an invalid list.");

                allItems.AddRange(batch);
                combined.TotalItemCount = Math.Max(combined.TotalItemCount, response.TotalItemCount);
                if (response.NextOffset is not > 0)
                {
                    if (allItems.Count < combined.TotalItemCount)
                        throw new PsnRequestException("PlayStation returned an incomplete list. Please retry.");
                    return combined;
                }

                if (batch.Count == 0 || response.NextOffset <= offset)
                    throw new PsnRequestException("PlayStation returned an invalid page offset. Please retry.");
                offset = response.NextOffset.Value;
            }
            throw new PsnRequestException("PlayStation returned too many pages to import safely.");
        }

        private static readonly JsonSerializerOptions PsnJson = new()
        {
            NumberHandling = JsonNumberHandling.AllowReadingFromString
        };

        private async Task<T> GetJsonAsync<T>(string apiUrl, string bearerToken, CancellationToken token = default) where T : class
        {
            if (string.IsNullOrWhiteSpace(bearerToken))
                throw new PsnRequestException("PlayStation Network bearer token is not configured.");

            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, apiUrl);
                var credential = bearerToken.Trim();
                if (credential.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
                    credential = credential["Bearer ".Length..].Trim();
                if (credential.Length == 0 || credential.Any(char.IsWhiteSpace))
                    throw new PsnRequestException("The configured PlayStation bearer token is invalid.");
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", credential);
                using var response = await _httpClient.SendAsync(request, token);
                if (!response.IsSuccessStatusCode)
                {
                    var message = response.StatusCode switch
                    {
                        HttpStatusCode.Unauthorized => "PlayStation rejected the server token. Ask an administrator to refresh it.",
                        HttpStatusCode.Forbidden => "PlayStation denied access. Check the profile's privacy settings.",
                        HttpStatusCode.NotFound => "PlayStation could not find the requested profile or data.",
                        HttpStatusCode.TooManyRequests => "PlayStation is limiting requests. Please try again later.",
                        _ => "PlayStation is unavailable. Please try again later."
                    };
                    throw new PsnRequestException(message, response.StatusCode);
                }

                return await response.Content.ReadFromJsonAsync<T>(PsnJson, token)
                    ?? throw new PsnRequestException("PlayStation returned an empty response.");
            }
            catch (JsonException ex)
            {
                throw new PsnRequestException("PlayStation returned an invalid response. Please retry.", inner: ex);
            }
            catch (Exception ex) when (!token.IsCancellationRequested &&
                ex is HttpRequestException or OperationCanceledException or ExecutionRejectedException or IOException)
            {
                throw new PsnRequestException("Could not reach PlayStation. Please try again later.", inner: ex);
            }
        }

        private static double DurationToHours(string? duration)
        {
            if (string.IsNullOrWhiteSpace(duration)) return 0;
            try
            {
                return Math.Max(0, Math.Round(XmlConvert.ToTimeSpan(duration).TotalHours, 2));
            }
            catch (Exception ex) when (ex is FormatException or OverflowException)
            {
                return 0;
            }
        }

        public Task<GameImportResult> ImportGames(LuminaUser user, List<MyGameDto> games, CancellationToken token = default)
            => _importPipeline.ImportAsync(user, games.Select(ToImportItem), token);

        public Task<GameImportPreviewResult> PreviewGames(LuminaUser user, List<MyGameDto> games, CancellationToken token = default)
            => _importPipeline.PreviewAsync(user, games.Select(ToImportItem), token);

        private static GameImportItem ToImportItem(MyGameDto dto, int index)
        {
            var info = dto.MyGameInfo;
            return new GameImportItem
            {
                RowNumber = index + 1,
                Name = dto.Game?.Name ?? string.Empty,
                Source = "PSN",
                Platforms = dto.Game?.Platforms ?? 0,
                ExternalProvider = ExternalMediaProvider.Psn,
                ExternalId = dto.Game?.PsnId,
                // PSN play history has no LuminaPath status or priority.
                Status = null,
                Priority = null,
                FirstPlayed = info is null || info.FirstPlayed == default ? null : info.FirstPlayed,
                LastPlayed = info is null || info.LastPlayed == default ? null : info.LastPlayed,
                TrackedHours = info?.TrackedHours > 0 ? info.TrackedHours : null
            };
        }

        public class TokenResponse
        {
            [JsonPropertyName("access_token")]
            public string AccessToken { get; set; } = string.Empty;
        }
    }
}
