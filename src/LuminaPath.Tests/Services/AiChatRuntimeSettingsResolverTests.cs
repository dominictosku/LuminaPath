using LuminaPath.Core.Models;
using LuminaPath.Infrastructure;
using LuminaPath.Infrastructure.Services.AiChat;
using LuminaPath.Infrastructure.Services.Settings;
using LuminaPath.Tests.Utilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace LuminaPath.Tests.Services;

public class AiChatRuntimeSettingsResolverTests
{
    [Fact]
    public async Task GetAsync_UsesStoredValuesWhenPresent()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        await using (var context = new LuminaPathDbContext(options))
        {
            context.ApplicationSettings.AddRange(
                new ApplicationSetting { Key = ApplicationSettingsService.AiChatEnabled, Value = "false" },
                new ApplicationSetting { Key = ApplicationSettingsService.AiChatProvider, Value = "openai" },
                new ApplicationSetting { Key = ApplicationSettingsService.AiChatMaxToolIterations, Value = "64" },
                new ApplicationSetting { Key = ApplicationSettingsService.AiChatEnableMcpTools, Value = "false" },
                new ApplicationSetting { Key = ApplicationSettingsService.AiChatEnableWriteTools, Value = "false" },
                new ApplicationSetting { Key = ApplicationSettingsService.OpenAiBaseUrl, Value = "http://localhost:1234/v1" },
                new ApplicationSetting { Key = ApplicationSettingsService.OpenAiModel, Value = "local-model" },
                new ApplicationSetting { Key = ApplicationSettingsService.OpenAiMaxTokens, Value = "128" });
            await context.SaveChangesAsync();
        }

        var resolver = CreateResolver(options);

        var settings = await resolver.GetAsync();

        Assert.False(settings.Enabled);
        Assert.Equal("openai", settings.Provider);
        Assert.Equal(32, settings.MaxToolIterations);
        Assert.False(settings.EnableMcpTools);
        Assert.False(settings.EnableWriteTools);
        Assert.Equal("http://localhost:1234/v1", settings.OpenAi.BaseUrl);
        Assert.Equal("local-model", settings.OpenAi.Model);
        Assert.Equal(256, settings.OpenAi.MaxTokens);
    }

    [Fact]
    public async Task GetAsync_FallsBackToConfiguredOptionsWhenDatabaseIsEmpty()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        var resolver = CreateResolver(options);

        var settings = await resolver.GetAsync();

        Assert.True(settings.Enabled);
        Assert.Equal("anthropic", settings.Provider);
        Assert.True(settings.EnableMcpTools);
        Assert.True(settings.EnableWriteTools);
        Assert.Equal("claude-test", settings.Anthropic.Model);
        Assert.Equal("openai-test", settings.OpenAi.Model);
    }

    [Fact]
    public async Task GetAsync_CachesValuesUntilCacheIsCleared()
    {
        var options = Utilities.DbContext.TestDbContextOptions();
        await using (var context = new LuminaPathDbContext(options))
        {
            context.ApplicationSettings.Add(new ApplicationSetting
            {
                Key = ApplicationSettingsService.AiChatProvider,
                Value = "anthropic"
            });
            await context.SaveChangesAsync();
        }

        var resolver = CreateResolver(options);
        var first = await resolver.GetAsync();

        await using (var context = new LuminaPathDbContext(options))
        {
            var setting = await context.ApplicationSettings.SingleAsync();
            setting.Value = "openai";
            await context.SaveChangesAsync();
        }

        var cached = await resolver.GetAsync();
        resolver.ClearCache();
        var refreshed = await resolver.GetAsync();

        Assert.Equal("anthropic", first.Provider);
        Assert.Equal("anthropic", cached.Provider);
        Assert.Equal("openai", refreshed.Provider);
    }

    private static AiChatRuntimeSettingsResolver CreateResolver(
        Microsoft.EntityFrameworkCore.DbContextOptions<LuminaPathDbContext> options)
    {
        var settingsService = new ApplicationSettingsService(new TestDbContextFactory(options));
        return new AiChatRuntimeSettingsResolver(
            Options.Create(new AiChatOptions { Provider = "anthropic", MaxToolIterations = 4 }),
            Options.Create(new AnthropicOptions { ApiKey = "anthropic-key", Model = "claude-test" }),
            Options.Create(new OpenAiOptions { ApiKey = "openai-key", Model = "openai-test" }),
            settingsService);
    }
}
