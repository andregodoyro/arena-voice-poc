using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ArenaVoicePocBackend.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddStageExperienceState : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "active_experience_id",
                table: "active_session_state",
                type: "character varying(64)",
                maxLength: 64,
                nullable: false,
                defaultValue: "live-show");

            migrationBuilder.AddColumn<string>(
                name: "experience_control_mode",
                table: "active_session_state",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "manual");

            migrationBuilder.AddColumn<string>(
                name: "experience_policy_json",
                table: "active_session_state",
                type: "text",
                nullable: false,
                defaultValue: "{}");

            migrationBuilder.AddColumn<string>(
                name: "standby_headline",
                table: "active_session_state",
                type: "character varying(160)",
                maxLength: 160,
                nullable: false,
                defaultValue: "BEM-VINDO À ARENA VOICE");

            migrationBuilder.AddColumn<string>(
                name: "standby_preset",
                table: "active_session_state",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "welcome");

            migrationBuilder.AddColumn<string>(
                name: "standby_subtext",
                table: "active_session_state",
                type: "character varying(300)",
                maxLength: 300,
                nullable: false,
                defaultValue: "As apresentações ao vivo começarão em instantes.");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "active_experience_id",
                table: "active_session_state");

            migrationBuilder.DropColumn(
                name: "experience_control_mode",
                table: "active_session_state");

            migrationBuilder.DropColumn(
                name: "experience_policy_json",
                table: "active_session_state");

            migrationBuilder.DropColumn(
                name: "standby_headline",
                table: "active_session_state");

            migrationBuilder.DropColumn(
                name: "standby_preset",
                table: "active_session_state");

            migrationBuilder.DropColumn(
                name: "standby_subtext",
                table: "active_session_state");
        }
    }
}
