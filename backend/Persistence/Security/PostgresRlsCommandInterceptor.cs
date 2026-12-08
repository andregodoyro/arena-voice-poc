using System.Data.Common;
using System.Runtime.CompilerServices;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace ArenaVoicePocBackend.Persistence.Security;

/// <summary>
/// Interceptor EF Core que injeta SET LOCAL app.current_role e app.current_user_id
/// dentro de transações PostgreSQL, garantindo isolamento total no pool do Npgsql.
/// </summary>
public sealed class PostgresRlsCommandInterceptor : DbCommandInterceptor
{
    private readonly ConditionalWeakTable<DbCommand, DbTransaction> _transientTransactions = new();

    public override InterceptionResult<DbDataReader> ReaderExecuting(
        DbCommand command,
        CommandEventData eventData,
        InterceptionResult<DbDataReader> result)
    {
        EnsureRlsContextSync(command);
        return base.ReaderExecuting(command, eventData, result);
    }

    public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
        DbCommand command,
        CommandEventData eventData,
        InterceptionResult<DbDataReader> result,
        CancellationToken cancellationToken = default)
    {
        await EnsureRlsContextAsync(command, cancellationToken);
        return await base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
    }

    public override InterceptionResult<object> ScalarExecuting(
        DbCommand command,
        CommandEventData eventData,
        InterceptionResult<object> result)
    {
        EnsureRlsContextSync(command);
        return base.ScalarExecuting(command, eventData, result);
    }

    public override async ValueTask<InterceptionResult<object>> ScalarExecutingAsync(
        DbCommand command,
        CommandEventData eventData,
        InterceptionResult<object> result,
        CancellationToken cancellationToken = default)
    {
        await EnsureRlsContextAsync(command, cancellationToken);
        return await base.ScalarExecutingAsync(command, eventData, result, cancellationToken);
    }

    public override InterceptionResult<int> NonQueryExecuting(
        DbCommand command,
        CommandEventData eventData,
        InterceptionResult<int> result)
    {
        EnsureRlsContextSync(command);
        return base.NonQueryExecuting(command, eventData, result);
    }

    public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
        DbCommand command,
        CommandEventData eventData,
        InterceptionResult<int> result,
        CancellationToken cancellationToken = default)
    {
        await EnsureRlsContextAsync(command, cancellationToken);
        return await base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
    }

    public override DbDataReader ReaderExecuted(
        DbCommand command,
        CommandExecutedEventData eventData,
        DbDataReader result)
    {
        return base.ReaderExecuted(command, eventData, result);
    }

    public override InterceptionResult DataReaderDisposing(
        DbCommand command,
        DataReaderDisposingEventData eventData,
        InterceptionResult result)
    {
        CommitTransientSync(command);
        return base.DataReaderDisposing(command, eventData, result);
    }

    public override object? ScalarExecuted(
        DbCommand command,
        CommandExecutedEventData eventData,
        object? result)
    {
        CommitTransientSync(command);
        return base.ScalarExecuted(command, eventData, result);
    }

    public override async ValueTask<object?> ScalarExecutedAsync(
        DbCommand command,
        CommandExecutedEventData eventData,
        object? result,
        CancellationToken cancellationToken = default)
    {
        await CommitTransientAsync(command, cancellationToken);
        return await base.ScalarExecutedAsync(command, eventData, result, cancellationToken);
    }

    public override int NonQueryExecuted(
        DbCommand command,
        CommandExecutedEventData eventData,
        int result)
    {
        CommitTransientSync(command);
        return base.NonQueryExecuted(command, eventData, result);
    }

    public override async ValueTask<int> NonQueryExecutedAsync(
        DbCommand command,
        CommandExecutedEventData eventData,
        int result,
        CancellationToken cancellationToken = default)
    {
        await CommitTransientAsync(command, cancellationToken);
        return await base.NonQueryExecutedAsync(command, eventData, result, cancellationToken);
    }

    public override void CommandFailed(DbCommand command, CommandErrorEventData eventData)
    {
        RollbackTransientSync(command);
        base.CommandFailed(command, eventData);
    }

    public override async Task CommandFailedAsync(
        DbCommand command,
        CommandErrorEventData eventData,
        CancellationToken cancellationToken = default)
    {
        await RollbackTransientAsync(command, cancellationToken);
        await base.CommandFailedAsync(command, eventData, cancellationToken);
    }

    private void EnsureRlsContextSync(DbCommand command)
    {
        var conn = command.Connection;
        if (conn is null || ShouldSkipCommand(command.CommandText)) return;

        if (command.Transaction is not null)
        {
            // Transações explícitas do EF Core já são configuradas por PostgresRlsTransactionInterceptor
            return;
        }

        var tx = conn.BeginTransaction();
        command.Transaction = tx;
        _transientTransactions.AddOrUpdate(command, tx);

        var principal = ArenaDbSecurityContext.Current;
        using var setCmd = conn.CreateCommand();
        setCmd.Transaction = tx;
        setCmd.CommandText = "SELECT set_config('app.arena_role', @r, true), set_config('app.arena_user_id', @u, true);";
        var pRole = setCmd.CreateParameter();
        pRole.ParameterName = "@r";
        pRole.Value = principal.Role;
        setCmd.Parameters.Add(pRole);
        var pUser = setCmd.CreateParameter();
        pUser.ParameterName = "@u";
        pUser.Value = principal.UserId;
        setCmd.Parameters.Add(pUser);
        setCmd.ExecuteScalar();
    }

    private async Task EnsureRlsContextAsync(DbCommand command, CancellationToken ct)
    {
        var conn = command.Connection;
        if (conn is null || ShouldSkipCommand(command.CommandText)) return;

        if (command.Transaction is not null)
        {
            // Transações explícitas do EF Core já são configuradas por PostgresRlsTransactionInterceptor
            return;
        }

        var tx = await conn.BeginTransactionAsync(ct);
        command.Transaction = tx;
        _transientTransactions.AddOrUpdate(command, tx);

        var principal = ArenaDbSecurityContext.Current;
        await using var setCmd = conn.CreateCommand();
        setCmd.Transaction = tx;
        setCmd.CommandText = "SELECT set_config('app.arena_role', @r, true), set_config('app.arena_user_id', @u, true);";
        var pRole = setCmd.CreateParameter();
        pRole.ParameterName = "@r";
        pRole.Value = principal.Role;
        setCmd.Parameters.Add(pRole);
        var pUser = setCmd.CreateParameter();
        pUser.ParameterName = "@u";
        pUser.Value = principal.UserId;
        setCmd.Parameters.Add(pUser);
        await setCmd.ExecuteScalarAsync(ct);
    }

    private void CommitTransientSync(DbCommand command)
    {
        if (_transientTransactions.TryGetValue(command, out var tx))
        {
            _transientTransactions.Remove(command);
            try { tx.Commit(); } catch { }
            tx.Dispose();
        }
    }

    private async Task CommitTransientAsync(DbCommand command, CancellationToken ct)
    {
        if (_transientTransactions.TryGetValue(command, out var tx))
        {
            _transientTransactions.Remove(command);
            try { await tx.CommitAsync(ct); } catch { }
            await tx.DisposeAsync();
        }
    }

    private void RollbackTransientSync(DbCommand command)
    {
        if (_transientTransactions.TryGetValue(command, out var tx))
        {
            _transientTransactions.Remove(command);
            try { tx.Rollback(); } catch { }
            tx.Dispose();
        }
    }

    private async Task RollbackTransientAsync(DbCommand command, CancellationToken ct)
    {
        if (_transientTransactions.TryGetValue(command, out var tx))
        {
            _transientTransactions.Remove(command);
            try { await tx.RollbackAsync(ct); } catch { }
            await tx.DisposeAsync();
        }
    }

    private static bool ShouldSkipCommand(string sql)
    {
        if (string.IsNullOrWhiteSpace(sql)) return true;
        var trimmed = sql.TrimStart();
        return trimmed.StartsWith("SET LOCAL", StringComparison.OrdinalIgnoreCase)
            || trimmed.StartsWith("--", StringComparison.Ordinal)
            || trimmed.Contains("__EFMigrationsHistory", StringComparison.OrdinalIgnoreCase);
    }
}
