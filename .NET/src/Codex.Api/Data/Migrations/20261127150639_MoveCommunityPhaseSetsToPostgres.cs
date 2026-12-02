using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Codex.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class MoveCommunityPhaseSetsToPostgres : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "community_phase_sets",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    SourcePrivateSetId = table.Column<Guid>(type: "uuid", nullable: true),
                    Version = table.Column<int>(type: "integer", nullable: false),
                    AuthorId = table.Column<Guid>(type: "uuid", nullable: false),
                    AuthorName = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    Title = table.Column<string>(type: "character varying(160)", maxLength: 160, nullable: false),
                    Subject = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    CoverUrl = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    Status = table.Column<string>(type: "character varying(16)", maxLength: 16, nullable: false),
                    PublishedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    PhaseCount = table.Column<int>(type: "integer", nullable: false),
                    QuizCount = table.Column<int>(type: "integer", nullable: false),
                    FillCount = table.Column<int>(type: "integer", nullable: false),
                    TextCount = table.Column<int>(type: "integer", nullable: false),
                    CodeCount = table.Column<int>(type: "integer", nullable: false),
                    TotalTimeSeconds = table.Column<int>(type: "integer", nullable: false),
                    UseCount = table.Column<long>(type: "bigint", nullable: false),
                    SubmissionsCount = table.Column<long>(type: "bigint", nullable: false),
                    CorrectSubmissionsCount = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_community_phase_sets", x => x.Id);
                    table.ForeignKey(
                        name: "FK_community_phase_sets_users_AuthorId",
                        column: x => x.AuthorId,
                        principalTable: "users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "community_phase_set_phases",
                columns: table => new
                {
                    CommunityPhaseSetId = table.Column<Guid>(type: "uuid", nullable: false),
                    OrderIndex = table.Column<int>(type: "integer", nullable: false),
                    CommunityPhaseId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_community_phase_set_phases", x => new { x.CommunityPhaseSetId, x.OrderIndex });
                    table.ForeignKey(
                        name: "FK_community_phase_set_phases_community_phase_sets_CommunityPh~",
                        column: x => x.CommunityPhaseSetId,
                        principalTable: "community_phase_sets",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_community_phase_set_phases_community_phases_CommunityPhaseId",
                        column: x => x.CommunityPhaseId,
                        principalTable: "community_phases",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_community_phase_set_phases_CommunityPhaseId",
                table: "community_phase_set_phases",
                column: "CommunityPhaseId");

            migrationBuilder.CreateIndex(
                name: "IX_community_phase_sets_AuthorId_Status_PublishedAt",
                table: "community_phase_sets",
                columns: new[] { "AuthorId", "Status", "PublishedAt" },
                descending: new[] { false, false, true });

            migrationBuilder.CreateIndex(
                name: "IX_community_phase_sets_Catalog_Popular",
                table: "community_phase_sets",
                columns: new[] { "Status", "Subject", "UseCount", "PublishedAt" },
                descending: new[] { false, false, true, true });

            migrationBuilder.CreateIndex(
                name: "IX_community_phase_sets_Catalog_Recent",
                table: "community_phase_sets",
                columns: new[] { "Status", "Subject", "PublishedAt" },
                descending: new[] { false, false, true });

            migrationBuilder.CreateIndex(
                name: "IX_community_phase_sets_SourcePrivateSetId_Version",
                table: "community_phase_sets",
                columns: new[] { "SourcePrivateSetId", "Version" },
                descending: new[] { false, true });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "community_phase_set_phases");

            migrationBuilder.DropTable(
                name: "community_phase_sets");
        }
    }
}
