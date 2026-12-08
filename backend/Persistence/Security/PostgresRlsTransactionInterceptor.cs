using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace ArenaVoicePocBackend.Persistence.Security;

/// <summary>
/// Garante que toda transação iniciada pelo EF Core (incluindo batches de SaveChangesAsync)
/// receba imediatamente o contexto RLS via set_config(..., is_local = true).
/// </summary>
public sealed class PostgresRlsTransactionInterceptor : DbTransactionInterceptor
{
    public override DbTransaction TransactionStarted(
        DbConnection connection,
        TransactionEndEventData eventData,
        DbTransaction result)
    {
        ApplyRlsContextSync(connection, result);
        return base.TransactionStarted(connection, eventData, result);
    }

    public override async ValueTask<DbTransaction> TransactionStartedAsync(
        DbConnection connection,
        TransactionEndEventData eventData,
        DbTransaction result,
        CancellationToken cancellationToken = default)
    {
        await ApplyRlsContextAsync(connection, result, cancellationToken);
        return await base.TransactionStartedAsync(connection, eventData, result, cancellationToken);
    }

    private static void ApplyRlsContextSync(DbConnection connection, DbTransaction transaction)
    {
        var principal = ArenaDbSecurityContext.Current;
        using var cmd = connection.CreateCommand();
        cmd.Transaction = transaction;
        cmd.CommandText = "SELECT set_config('app.arena_role', @r, true), set_config('app.arena_user_id', @u, true);";
        var pRole = cmd.CreateParameter();
        pRole.ParameterName = "@r";
        pRole.Value = principal.Role;
        cmd.Parameters.Add(pRole);
        var pUser = cmd.CreateParameter();
        pUser.ParameterName = "@u";
        pUser.Value = principal.UserId;
        cmd.Parameters.Add(pUser);
        cmd.ExecuteNonQuery();
    }

    private static async Task ApplyRlsContextAsync(DbConnection connection, DbTransaction transaction, CancellationToken ct)
    {
        var principal = ArenaDbSecurityContext.Current;
        await using var cmd = connection.CreateCommand();
        cmd.Transaction = transaction;
        cmd.CommandText = "SELECT set_config('app.arena_role', @r, true), set_config('app.arena_user_id', @u, true);";
        var pRole = cmd.CreateParameter();
        pRole.ParameterName = "@r";
        pRole.Value = principal.Role;
        cmd.Parameters.Add(pRole);
        var pUser = cmd.CreateParameter();
        pUser.ParameterName = "@u";
        pUser.Value = principal.UserId;
        cmd.Parameters.Add(pUser);
        await cmd.ExecuteNonQueryAsync(ct);
    }
}
