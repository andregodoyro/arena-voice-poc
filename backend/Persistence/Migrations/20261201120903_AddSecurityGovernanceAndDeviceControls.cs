using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ArenaVoicePocBackend.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddSecurityGovernanceAndDeviceControls : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "AuthStatus",
                table: "device_registrations",
                type: "character varying(30)",
                maxLength: 30,
                nullable: false,
                defaultValue: "PENDING");

            migrationBuilder.AddColumn<bool>(
                name: "IsRevoked",
                table: "device_registrations",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "LastHandshakeAt",
                table: "device_registrations",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Notes",
                table: "device_registrations",
                type: "character varying(250)",
                maxLength: 250,
                nullable: true);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "UpdatedAt",
                table: "device_registrations",
                type: "timestamp with time zone",
                nullable: false,
                defaultValue: new DateTimeOffset(new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)));

            migrationBuilder.CreateTable(
                name: "security_api_keys",
                columns: table => new
                {
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    label = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    key_hash = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    key_hint = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    is_grace_previous = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    is_revoked = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    rotated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    created_by = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_security_api_keys", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "idx_security_api_keys_active",
                table: "security_api_keys",
                column: "is_active");

            migrationBuilder.CreateIndex(
                name: "idx_security_api_keys_hash",
                table: "security_api_keys",
                column: "key_hash",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "security_api_keys");

            migrationBuilder.DropColumn(
                name: "AuthStatus",
                table: "device_registrations");

            migrationBuilder.DropColumn(
                name: "IsRevoked",
                table: "device_registrations");

            migrationBuilder.DropColumn(
                name: "LastHandshakeAt",
                table: "device_registrations");

            migrationBuilder.DropColumn(
                name: "Notes",
                table: "device_registrations");

            migrationBuilder.DropColumn(
                name: "UpdatedAt",
                table: "device_registrations");
        }
    }
}
