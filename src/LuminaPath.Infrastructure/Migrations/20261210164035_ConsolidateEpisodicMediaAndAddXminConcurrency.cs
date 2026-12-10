using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LuminaPath.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ConsolidateEpisodicMediaAndAddXminConcurrency : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Preserve existing Series episode metadata before dropping the
            // duplicate TPH columns created prior to introducing EpisodicMedia.
            migrationBuilder.Sql("""
                UPDATE "Media"
                SET "EpisodeCount" = "Series_EpisodeCount",
                    "ExpectedWatchTimePerEpisodeMinutes" = "Series_ExpectedWatchTimePerEpisodeMinutes"
                WHERE "Discriminator" = 'Series'
                  AND ("Series_EpisodeCount" IS NOT NULL OR "Series_ExpectedWatchTimePerEpisodeMinutes" IS NOT NULL);
                """);

            migrationBuilder.DropColumn(
                name: "Series_EpisodeCount",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "Series_ExpectedWatchTimePerEpisodeMinutes",
                table: "Media");

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "Quests",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "QuestProfiles",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "MySeries",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "MyMovies",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "MyGames",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "MyAnimes",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AlterColumn<string>(
                name: "Discriminator",
                table: "Media",
                type: "character varying(13)",
                maxLength: 13,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(8)",
                oldMaxLength: 8);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "Media",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);

            migrationBuilder.AddColumn<uint>(
                name: "xmin",
                table: "BackgroundJobs",
                type: "xid",
                rowVersion: true,
                nullable: false,
                defaultValue: 0u);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "xmin",
                table: "Quests");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "QuestProfiles");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "MySeries");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "MyMovies");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "MyGames");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "MyAnimes");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "Media");

            migrationBuilder.DropColumn(
                name: "xmin",
                table: "BackgroundJobs");

            migrationBuilder.AlterColumn<string>(
                name: "Discriminator",
                table: "Media",
                type: "character varying(8)",
                maxLength: 8,
                nullable: false,
                oldClrType: typeof(string),
                oldType: "character varying(13)",
                oldMaxLength: 13);

            migrationBuilder.AddColumn<int>(
                name: "Series_EpisodeCount",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Series_ExpectedWatchTimePerEpisodeMinutes",
                table: "Media",
                type: "integer",
                nullable: true);

            migrationBuilder.Sql("""
                UPDATE "Media"
                SET "Series_EpisodeCount" = "EpisodeCount",
                    "Series_ExpectedWatchTimePerEpisodeMinutes" = "ExpectedWatchTimePerEpisodeMinutes",
                    "EpisodeCount" = NULL,
                    "ExpectedWatchTimePerEpisodeMinutes" = NULL
                WHERE "Discriminator" = 'Series'
                  AND ("EpisodeCount" IS NOT NULL OR "ExpectedWatchTimePerEpisodeMinutes" IS NOT NULL);
                """);
        }
    }
}
