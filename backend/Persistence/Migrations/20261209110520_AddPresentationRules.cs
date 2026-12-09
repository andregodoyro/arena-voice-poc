using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ArenaVoicePocBackend.Persistence.Migrations;

public partial class AddPresentationRules : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "enable_qa",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "enable_voting_stage",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "allow_chair_press_during_pitch",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "allow_chair_press_during_qa",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "allow_chair_press_during_voting_open",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "allow_chair_press_during_voting_closed",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "allow_chair_press_while_paused",
            table: "events",
            type: "boolean",
            nullable: true);

        migrationBuilder.Sql(
            """
            UPDATE events
            SET enable_qa = TRUE,
                enable_voting_stage = TRUE,
                allow_chair_press_during_pitch = NOT lockout_enabled,
                allow_chair_press_during_qa = NOT lockout_enabled,
                allow_chair_press_during_voting_open = TRUE,
                allow_chair_press_during_voting_closed = NOT lockout_enabled,
                allow_chair_press_while_paused = NOT lockout_enabled;
            """);

        migrationBuilder.AlterColumn<bool>(
            name: "enable_qa",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);

        migrationBuilder.AlterColumn<bool>(
            name: "enable_voting_stage",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);

        migrationBuilder.AlterColumn<bool>(
            name: "allow_chair_press_during_pitch",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);

        migrationBuilder.AlterColumn<bool>(
            name: "allow_chair_press_during_qa",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);

        migrationBuilder.AlterColumn<bool>(
            name: "allow_chair_press_during_voting_open",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);

        migrationBuilder.AlterColumn<bool>(
            name: "allow_chair_press_during_voting_closed",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);

        migrationBuilder.AlterColumn<bool>(
            name: "allow_chair_press_while_paused",
            table: "events",
            type: "boolean",
            nullable: false,
            oldClrType: typeof(bool),
            oldType: "boolean",
            oldNullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "allow_chair_press_while_paused", table: "events");
        migrationBuilder.DropColumn(name: "allow_chair_press_during_voting_closed", table: "events");
        migrationBuilder.DropColumn(name: "allow_chair_press_during_voting_open", table: "events");
        migrationBuilder.DropColumn(name: "allow_chair_press_during_qa", table: "events");
        migrationBuilder.DropColumn(name: "allow_chair_press_during_pitch", table: "events");
        migrationBuilder.DropColumn(name: "enable_voting_stage", table: "events");
        migrationBuilder.DropColumn(name: "enable_qa", table: "events");
    }
}
