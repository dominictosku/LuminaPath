using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LuminaPath.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class FixMediaAndUserLibraryUniqueIndexes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_MySeries_LuminaUserId",
                table: "MySeries");

            migrationBuilder.DropIndex(
                name: "IX_MyMovies_LuminaUserId",
                table: "MyMovies");

            migrationBuilder.DropIndex(
                name: "IX_MyGames_LuminaUserId",
                table: "MyGames");

            migrationBuilder.DropIndex(
                name: "IX_MyAnimes_LuminaUserId",
                table: "MyAnimes");

            migrationBuilder.DropIndex(
                name: "IX_Media_Name",
                table: "Media");

            migrationBuilder.CreateIndex(
                name: "IX_MySeries_LuminaUserId_SeriesId",
                table: "MySeries",
                columns: new[] { "LuminaUserId", "SeriesId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_MyMovies_LuminaUserId_MovieId",
                table: "MyMovies",
                columns: new[] { "LuminaUserId", "MovieId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_MyGames_LuminaUserId_GameId",
                table: "MyGames",
                columns: new[] { "LuminaUserId", "GameId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_MyAnimes_LuminaUserId_AnimeId",
                table: "MyAnimes",
                columns: new[] { "LuminaUserId", "AnimeId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Media_Discriminator_Name",
                table: "Media",
                columns: new[] { "Discriminator", "Name" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_MySeries_LuminaUserId_SeriesId",
                table: "MySeries");

            migrationBuilder.DropIndex(
                name: "IX_MyMovies_LuminaUserId_MovieId",
                table: "MyMovies");

            migrationBuilder.DropIndex(
                name: "IX_MyGames_LuminaUserId_GameId",
                table: "MyGames");

            migrationBuilder.DropIndex(
                name: "IX_MyAnimes_LuminaUserId_AnimeId",
                table: "MyAnimes");

            migrationBuilder.DropIndex(
                name: "IX_Media_Discriminator_Name",
                table: "Media");

            migrationBuilder.CreateIndex(
                name: "IX_MySeries_LuminaUserId",
                table: "MySeries",
                column: "LuminaUserId");

            migrationBuilder.CreateIndex(
                name: "IX_MyMovies_LuminaUserId",
                table: "MyMovies",
                column: "LuminaUserId");

            migrationBuilder.CreateIndex(
                name: "IX_MyGames_LuminaUserId",
                table: "MyGames",
                column: "LuminaUserId");

            migrationBuilder.CreateIndex(
                name: "IX_MyAnimes_LuminaUserId",
                table: "MyAnimes",
                column: "LuminaUserId");

            migrationBuilder.CreateIndex(
                name: "IX_Media_Name",
                table: "Media",
                column: "Name",
                unique: true);
        }
    }
}
