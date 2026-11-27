namespace Codex.Api.Documents;

/// <summary>
/// Repositório de documentos da biblioteca privada do usuário no MongoDB:
/// <c>user_workspaces</c> e <c>private_phase_sets</c>.
/// Conjuntos da comunidade (<c>community_phase_sets</c>) residem no PostgreSQL.
/// </summary>
public interface IPhaseSetDocumentStore
{
    Task<UserWorkspaceDocument> GetOrCreateWorkspaceAsync(Guid userId, CancellationToken ct);
    Task UpsertWorkspaceAsync(UserWorkspaceDocument workspace, CancellationToken ct);

    Task<PrivatePhaseSetDocument?> GetPrivateSetAsync(Guid setId, CancellationToken ct);
    Task<IReadOnlyList<PrivatePhaseSetDocument>> ListPrivateSetsByOwnerAsync(Guid ownerId, string? q, int limit, CancellationToken ct);
    Task UpsertPrivateSetAsync(PrivatePhaseSetDocument doc, CancellationToken ct);
    Task DeletePrivateSetAsync(Guid setId, Guid ownerId, CancellationToken ct);
    Task IncrementPrivateSetUseCountAsync(Guid setId, CancellationToken ct);
}
