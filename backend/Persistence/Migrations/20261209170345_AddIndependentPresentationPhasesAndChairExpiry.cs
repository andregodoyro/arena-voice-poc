using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ArenaVoicePocBackend.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddIndependentPresentationPhasesAndChairExpiry : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "allow_chair_press_after_timer_expired",
                table: "events",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "enable_voting_closed",
                table: "events",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "enable_voting_open",
                table: "events",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.Sql(
                """
                UPDATE events
                SET enable_voting_open = enable_voting_stage,
                    enable_voting_closed = enable_voting_stage;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "allow_chair_press_after_timer_expired",
                table: "events");

            migrationBuilder.DropColumn(
                name: "enable_voting_closed",
                table: "events");

            migrationBuilder.DropColumn(
                name: "enable_voting_open",
                table: "events");
        }
    }
}
