using System.Collections.Concurrent;

namespace Codex.Api.Documents;

/// <summary>
/// Implementação em memória de <see cref="IPhaseSetDocumentStore"/> para testes unitários e
/// desenvolvimento local sem MongoDB configurado.
/// </summary>
public sealed class InMemoryPhaseSetDocumentStore : IPhaseSetDocumentStore
{
    private readonly ConcurrentDictionary<Guid, UserWorkspaceDocument> _workspaces = new();
    private readonly ConcurrentDictionary<Guid, PrivatePhaseSetDocument> _privateSets = new();
    private readonly Lock _gate = new();

    public Task<UserWorkspaceDocument> GetOrCreateWorkspaceAsync(Guid userId, CancellationToken ct)
    {
        var workspace = _workspaces.GetOrAdd(userId, id => new UserWorkspaceDocument { UserId = id });
        return Task.FromResult(Clone(workspace));
    }

    public Task UpsertWorkspaceAsync(UserWorkspaceDocument workspace, CancellationToken ct)
    {
        _workspaces[workspace.UserId] = Clone(workspace);
        return Task.CompletedTask;
    }

    public Task<PrivatePhaseSetDocument?> GetPrivateSetAsync(Guid setId, CancellationToken ct)
        => Task.FromResult(_privateSets.TryGetValue(setId, out var doc) ? Clone(doc, includePhases: true) : null);

    public Task<IReadOnlyList<PrivatePhaseSetDocument>> ListPrivateSetsByOwnerAsync(
        Guid ownerId,
        string? q,
        int limit,
        CancellationToken ct)
    {
        var search = q?.Trim();
        IEnumerable<PrivatePhaseSetDocument> query = _privateSets.Values.Where(d => d.OwnerId == ownerId);

        if (!string.IsNullOrEmpty(search))
        {
            query = query.Where(d => d.Title.Contains(search, StringComparison.OrdinalIgnoreCase));
        }

        var result = query
            .OrderByDescending(d => d.UpdatedAt)
            .Take(limit)
            .Select(d => Clone(d, includePhases: false))
            .ToList();

        return Task.FromResult<IReadOnlyList<PrivatePhaseSetDocument>>(result);
    }

    public Task UpsertPrivateSetAsync(PrivatePhaseSetDocument doc, CancellationToken ct)
    {
        _privateSets[doc.Id] = Clone(doc, includePhases: true);
        return Task.CompletedTask;
    }

    public Task DeletePrivateSetAsync(Guid setId, Guid ownerId, CancellationToken ct)
    {
        if (_privateSets.TryGetValue(setId, out var existing) && existing.OwnerId == ownerId)
        {
            _privateSets.TryRemove(setId, out _);
        }

        return Task.CompletedTask;
    }

    public Task IncrementPrivateSetUseCountAsync(Guid setId, CancellationToken ct)
    {
        lock (_gate)
        {
            if (_privateSets.TryGetValue(setId, out var privateDoc))
            {
                privateDoc.Summary.UseCount += 1;
            }
        }

        return Task.CompletedTask;
    }

    private static UserWorkspaceDocument Clone(UserWorkspaceDocument doc) => new()
    {
        UserId = doc.UserId,
        Folders = [.. doc.Folders],
        Subjects = [.. doc.Subjects],
        CoverUrl = doc.CoverUrl,
        SavedCommunitySetIds = [.. doc.SavedCommunitySetIds],
        UpdatedAt = doc.UpdatedAt,
    };

    private static PhaseSetSummarySubdocument Clone(PhaseSetSummarySubdocument summary) => new()
    {
        PhaseCount = summary.PhaseCount,
        PhaseKindCounts = new Dictionary<string, int>(summary.PhaseKindCounts, StringComparer.Ordinal),
        Kinds = [.. summary.Kinds],
        TotalTimeSeconds = summary.TotalTimeSeconds,
        UseCount = summary.UseCount,
        SubmissionsCount = summary.SubmissionsCount,
        CorrectSubmissionsCount = summary.CorrectSubmissionsCount,
        AccuracyRate = summary.AccuracyRate,
    };

    private static PrivatePhaseSetDocument Clone(PrivatePhaseSetDocument doc, bool includePhases) => new()
    {
        Id = doc.Id,
        OwnerId = doc.OwnerId,
        Title = doc.Title,
        Subject = doc.Subject,
        Folder = doc.Folder,
        CoverUrl = doc.CoverUrl,
        CreatedAt = doc.CreatedAt,
        UpdatedAt = doc.UpdatedAt,
        PublishedSetId = doc.PublishedSetId,
        PublishedVersion = doc.PublishedVersion,
        Summary = Clone(doc.Summary),
        Phases = includePhases ? [.. doc.Phases.Select(p => p with { Content = p.Content with { } })] : [],
    };
}
