using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LuminaPath.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddBackgroundJobLeasing : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "AttemptCount",
                table: "BackgroundJobs",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<DateTime>(
                name: "LeaseExpiresAt",
                table: "BackgroundJobs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "WorkerId",
                table: "BackgroundJobs",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_BackgroundJobs_Status_LeaseExpiresAt",
                table: "BackgroundJobs",
                columns: new[] { "Status", "LeaseExpiresAt" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_BackgroundJobs_Status_LeaseExpiresAt",
                table: "BackgroundJobs");

            migrationBuilder.DropColumn(
                name: "AttemptCount",
                table: "BackgroundJobs");

            migrationBuilder.DropColumn(
                name: "LeaseExpiresAt",
                table: "BackgroundJobs");

            migrationBuilder.DropColumn(
                name: "WorkerId",
                table: "BackgroundJobs");
        }
    }
}
