using Microsoft.Extensions.Logging;
using Npgsql;

namespace ArenaVoicePocBackend.Persistence.Startup;

/// <summary>
/// Provisiona idempotentemente a role operacional mínima (arena_app) e as políticas de RLS
/// nas tabelas sensíveis do PostgreSQL utilizando a conexão administrativa/migração.
/// </summary>
public static class PostgresRlsProvisioner
{
    public const string OperationalRoleName = "arena_app";

    public static void EnsureRolesAndRls(
        string adminConnectionString,
        string operationalPassword,
        ILogger logger)
    {
        using var conn = new NpgsqlConnection(adminConnectionString);
        conn.Open();

        // 1. Role operacional sem privilégios administrativos (NOSUPERUSER, NOBYPASSRLS)
        var escapedPwd = operationalPassword.Replace("'", "''");
        var roleSql = $"""
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{OperationalRoleName}') THEN
                    CREATE ROLE {OperationalRoleName} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD '{escapedPwd}';
                ELSE
                    ALTER ROLE {OperationalRoleName} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD '{escapedPwd}';
                END IF;
            END
            $$;
            """;
        using (var cmd = new NpgsqlCommand(roleSql, conn))
        {
            cmd.ExecuteNonQuery();
        }

        // 2. Privilégios mínimos na base e no schema public (sem ownership das tabelas)
        var dbName = conn.Database.Replace("\"", "\"\"");
        var grantsSql = $"""
            GRANT CONNECT ON DATABASE "{dbName}" TO {OperationalRoleName};
            GRANT USAGE ON SCHEMA public TO {OperationalRoleName};
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {OperationalRoleName};
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {OperationalRoleName};
            ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {OperationalRoleName};
            ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO {OperationalRoleName};
            """;
        using (var cmd = new NpgsqlCommand(grantsSql, conn))
        {
            cmd.ExecuteNonQuery();
        }

        // 3. Políticas RLS nas tabelas sensíveis: users, security_api_keys, audit_events, device_registrations
        const string rlsSql = """
            -- USERS
            ALTER TABLE users ENABLE ROW LEVEL SECURITY;
            ALTER TABLE users FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS arena_users_policy ON users;
            CREATE POLICY arena_users_policy ON users
                USING (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin')
                    OR (
                        current_setting('app.arena_role', true) IN ('Operator', 'Viewer')
                        AND id = current_setting('app.arena_user_id', true)
                    )
                )
                WITH CHECK (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin')
                );

            -- SECURITY_API_KEYS
            ALTER TABLE security_api_keys ENABLE ROW LEVEL SECURITY;
            ALTER TABLE security_api_keys FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS arena_security_keys_policy ON security_api_keys;
            CREATE POLICY arena_security_keys_policy ON security_api_keys
                USING (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin')
                )
                WITH CHECK (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin')
                );

            -- AUDIT_EVENTS
            ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
            ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS arena_audit_select_policy ON audit_events;
            CREATE POLICY arena_audit_select_policy ON audit_events
                FOR SELECT
                USING (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin')
                    OR (
                        current_setting('app.arena_role', true) = 'Operator'
                        AND event_type NOT LIKE 'SECURITY_%'
                    )
                );
            DROP POLICY IF EXISTS arena_audit_insert_policy ON audit_events;
            CREATE POLICY arena_audit_insert_policy ON audit_events
                FOR INSERT
                WITH CHECK (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin', 'Operator')
                );

            -- DEVICE_REGISTRATIONS
            ALTER TABLE device_registrations ENABLE ROW LEVEL SECURITY;
            ALTER TABLE device_registrations FORCE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS arena_devices_select_policy ON device_registrations;
            CREATE POLICY arena_devices_select_policy ON device_registrations
                FOR SELECT
                USING (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin', 'Operator', 'Device')
                );
            DROP POLICY IF EXISTS arena_devices_write_policy ON device_registrations;
            CREATE POLICY arena_devices_write_policy ON device_registrations
                FOR INSERT
                WITH CHECK (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin', 'Operator', 'Device')
                );
            DROP POLICY IF EXISTS arena_devices_update_policy ON device_registrations;
            CREATE POLICY arena_devices_update_policy ON device_registrations
                FOR UPDATE
                USING (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin', 'Operator', 'Device')
                )
                WITH CHECK (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin', 'Operator', 'Device')
                );
            DROP POLICY IF EXISTS arena_devices_delete_policy ON device_registrations;
            CREATE POLICY arena_devices_delete_policy ON device_registrations
                FOR DELETE
                USING (
                    current_setting('app.arena_role', true) IN ('SystemAuth', 'Admin')
                );
            """;

        using (var cmd = new NpgsqlCommand(rlsSql, conn))
        {
            cmd.ExecuteNonQuery();
        }

        logger.LogInformation(
            "PostgreSQL Roles e RLS configurados com sucesso (role={Role}, tabelas=users,security_api_keys,audit_events,device_registrations).",
            OperationalRoleName);
    }

    public static string BuildOperationalConnectionString(string adminConnectionString, string operationalPassword)
    {
        var builder = new NpgsqlConnectionStringBuilder(adminConnectionString)
        {
            Username = OperationalRoleName,
            Password = operationalPassword
        };
        return builder.ConnectionString;
    }
}
