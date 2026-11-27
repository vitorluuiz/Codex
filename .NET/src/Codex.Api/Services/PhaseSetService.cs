using System.Security.Claims;
using Codex.Api.Common.Auth;
using Codex.Api.Common.Errors;
using Codex.Api.Common.Formatting;
using Codex.Api.Contracts.PhaseSets;
using Codex.Api.Data;
using Codex.Api.Documents;
using Codex.Api.Domain;
using Codex.Api.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace Codex.Api.Services;

/// <summary>
/// Gerencia conjuntos privados (<c>private_phase_sets</c>), biblioteca (<c>user_workspaces</c>),
/// publicação imutável na comunidade (<c>community_phase_sets</c> + <c>community_phases</c>)
/// e clonagem com isolamento por cópia.
/// </summary>
public class PhaseSetService(AppDbContext db, IPhaseSetDocumentStore store, LabelFormatter labels)
{
    public const int MaxResults = 50;

    private const int MaxTitleLength = PhaseLimits.MaxNameLength;
    private const int MaxMetadataLength = 64;
    private const int MaxCoverUrlLength = 512;
    private const string DefaultSubject = "Geral";

    public sealed record ResolvedQueuePhase(
        Guid SourcePhaseId,
        PhaseKind Kind,
        string Name,
        int BasePoints,
        decimal PointsMultiplier,
        int TimeSeconds,
        string ContentJson);

    public sealed record ResolvedQueueSet(
        Guid SourceSetId,
        string Title,
        bool IsCommunity,
        IReadOnlyList<ResolvedQueuePhase> Phases);

    /// <summary>
    /// <c>GET /phase-sets?scope=owned|community&amp;q=</c> — lê conjuntos privados do MongoDB e
    /// conjuntos da comunidade do PostgreSQL.
    /// </summary>
    public async Task<IReadOnlyList<PhaseSetSummaryDto>> ListAsync(
        string? scope,
        string? q,
        ClaimsPrincipal principal,
        CancellationToken ct)
    {
        var source = ParseScope(scope);
        var viewerId = principal.GetUserId();

        if (source is PhaseSetSource.Owned)
        {
            var ownerId = viewerId ?? throw AccountRequired();
            var sets = await store.ListPrivateSetsByOwnerAsync(ownerId, q, MaxResults, ct);

            return
            [
                .. sets.Select(s => new PhaseSetSummaryDto(
                    s.Id,
                    s.Title,
                    s.Summary.PhaseCount,
                    PhaseSetSource.Owned,
                    labels.EditedLabel(ToUtcOffset(s.UpdatedAt)),
                    null)),
            ];
        }

        var query = db.CommunityPhaseSets
            .AsNoTracking()
            .Where(s => s.Status == CommunityResourceStatus.Published);

        if (viewerId is { } excluded)
        {
            query = query.Where(s => s.AuthorId != excluded);
        }

        query = ApplyTitleSearch(query, q);

        var communitySets = await query
            .OrderByDescending(s => s.PublishedAt)
            .ToListAsync(ct);

        var latest = communitySets
            .GroupBy(s => s.SourcePrivateSetId ?? s.Id)
            .Select(g => g.MaxBy(s => s.Version)!)
            .Take(MaxResults);

        return
        [
            .. latest.Select(s => new PhaseSetSummaryDto(
                s.Id,
                s.Title,
                s.PhaseCount,
                PhaseSetSource.Community,
                null,
                s.AuthorName)),
        ];
    }

    /// <summary>
    /// <c>GET /phase-sets/owned</c> — conjuntos privados do usuário para a aba "Meus conjuntos" de
    /// <c>/conjuntos</c>, junto com as disciplinas, pastas e capa do workspace. Leitura exclusiva ao MongoDB.
    /// </summary>
    public async Task<OwnedPhaseSetListResponse> ListOwnedAsync(ClaimsPrincipal principal, CancellationToken ct)
    {
        var userId = principal.GetUserId() ?? throw AccountRequired();
        var workspace = await store.GetOrCreateWorkspaceAsync(userId, ct);
        var privateSets = await store.ListPrivateSetsByOwnerAsync(userId, null, MaxResults, ct);

        var subjects = workspace.Subjects
            .Concat(privateSets.Select(s => s.Subject))
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(s => s, StringComparer.OrdinalIgnoreCase)
            .ToList();

        // Pastas vêm também do workspace: uma pasta recém-esvaziada continua clicável no filtro.
        var folders = workspace.Folders
            .Concat(privateSets.Where(s => !string.IsNullOrWhiteSpace(s.Folder)).Select(s => s.Folder!))
            .Select(f => f.Trim())
            .Where(f => f.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(f => f, StringComparer.OrdinalIgnoreCase)
            .ToList();

        return new OwnedPhaseSetListResponse(
            [.. privateSets.Select(ToLibraryEntry)],
            subjects,
            folders,
            workspace.CoverUrl);
    }

    /// <summary>
    /// <c>GET /phase-sets/community?q=&amp;subject=&amp;kind=&amp;sort=recent|popular</c> — busca conjuntos
    /// publicados na comunidade para a aba "Comunidade" de <c>/conjuntos</c>. Leitura em tabela única
    /// indexada (<c>community_phase_sets</c>) no PostgreSQL, sem JOIN na tabela N:N.
    ///
    /// Inclui o que o próprio usuário publicou: a aba mostra a comunidade como os outros a veem.
    /// Cada publicação gera uma versão imutável, então só a versão mais recente ativa de cada conjunto
    /// de origem entra no resultado.
    /// </summary>
    public async Task<CommunityPhaseSetSearchResponse> SearchCommunityAsync(
        string? q,
        string? subject,
        string? kind,
        string? sort,
        CancellationToken ct)
    {
        PhaseKind? parsedKind = null;
        if (!string.IsNullOrWhiteSpace(kind))
        {
            if (!Enum.TryParse<PhaseKind>(kind.Trim(), ignoreCase: true, out var k) || !Enum.IsDefined(k))
            {
                throw Validation("kind deve ser quiz, fill, text ou code.");
            }

            parsedKind = k;
        }

        var sortMode = sort?.Trim().ToLowerInvariant() switch
        {
            null or "" or "recent" => "recent",
            "popular" => "popular",
            _ => throw Validation("sort deve ser recent ou popular."),
        };

        var query = db.CommunityPhaseSets
            .AsNoTracking()
            .Where(s => s.Status == CommunityResourceStatus.Published);

        if (!string.IsNullOrWhiteSpace(subject))
        {
            var normalizedSubject = subject.Trim();
            query = IsNpgsql()
                ? query.Where(s => EF.Functions.ILike(s.Subject, normalizedSubject))
                : query.Where(s => s.Subject.Equals(normalizedSubject, StringComparison.OrdinalIgnoreCase));
        }

        if (parsedKind is { } kFilter)
        {
            query = kFilter switch
            {
                PhaseKind.Quiz => query.Where(s => s.QuizCount > 0),
                PhaseKind.Fill => query.Where(s => s.FillCount > 0),
                PhaseKind.Text => query.Where(s => s.TextCount > 0),
                PhaseKind.Code => query.Where(s => s.CodeCount > 0),
                _ => query,
            };
        }

        query = ApplyTitleSearch(query, q);

        query = sortMode == "popular"
            ? query.OrderByDescending(s => s.UseCount).ThenByDescending(s => s.PublishedAt)
            : query.OrderByDescending(s => s.PublishedAt);

        var found = await query.ToListAsync(ct);

        // GroupBy preserva a ordem da primeira ocorrência, então a ordenação do banco se mantém.
        var latest = found
            .GroupBy(s => s.SourcePrivateSetId ?? s.Id)
            .Select(g => g.MaxBy(s => s.Version)!)
            .Take(MaxResults)
            .Select(ToLibraryEntry)
            .ToList();

        return new CommunityPhaseSetSearchResponse(latest);
    }

    /// <summary>GET /phase-sets/{setId} — detalhe completo para visualização de conjunto privado ou público.</summary>
    public async Task<PhaseSetDetailResponse> GetDetailAsync(string setId, ClaimsPrincipal principal, CancellationToken ct)
    {
        if (!Guid.TryParse(setId, out var id))
        {
            throw NotFound();
        }

        var viewerId = principal.GetUserId();
        var privateDoc = await store.GetPrivateSetAsync(id, ct);
        if (privateDoc is not null)
        {
            if (viewerId is not { } ownerId || privateDoc.OwnerId != ownerId)
            {
                throw NotFound();
            }

            var owner = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == privateDoc.OwnerId, ct);
            var publishedVersionsCount = await db.CommunityPhaseSets
                .AsNoTracking()
                .CountAsync(
                    s => s.SourcePrivateSetId == privateDoc.Id
                         && s.AuthorId == privateDoc.OwnerId
                         && s.Status == CommunityResourceStatus.Published,
                    ct);

            var privatePhases = privateDoc.Phases
                .OrderBy(p => p.OrderIndex)
                .Select(ToDraftPhase)
                .ToList();

            return new PhaseSetDetailResponse(
                privateDoc.Id,
                privateDoc.Title,
                privateDoc.Summary.PhaseCount,
                PhaseSetSource.Owned,
                "private",
                true,
                privateDoc.OwnerId,
                labels.EditedLabel(ToUtcOffset(privateDoc.UpdatedAt)),
                owner?.Name,
                privateDoc.Summary.PhaseKindCounts,
                privateDoc.Summary.AccuracyRate,
                LabelFormatter.DurationLabel(TimeSpan.FromSeconds(privateDoc.Summary.TotalTimeSeconds)),
                privateDoc.Subject,
                privateDoc.Folder,
                privateDoc.Summary.UseCount,
                privateDoc.CoverUrl,
                privatePhases,
                PublishedSetId: privateDoc.PublishedSetId,
                SourcePrivateSetId: privateDoc.Id,
                Version: privateDoc.PublishedVersion,
                PublishedVersionsCount: publishedVersionsCount);
        }

        var communitySet = await db.CommunityPhaseSets
            .AsNoTracking()
            .Include(s => s.Phases)
            .ThenInclude(p => p.CommunityPhase)
            .FirstOrDefaultAsync(s => s.Id == id && s.Status == CommunityResourceStatus.Published, ct);

        if (communitySet is not null)
        {
            var communityPhases = communitySet.Phases
                .OrderBy(p => p.OrderIndex)
                .Select(p => ToDraftPhase(p.CommunityPhase))
                .ToList();

            var isOwner = viewerId.HasValue && communitySet.AuthorId == viewerId.Value;
            int? publishedVersionsCount = null;
            if (isOwner)
            {
                publishedVersionsCount = communitySet.SourcePrivateSetId is { } srcId
                    ? await db.CommunityPhaseSets
                        .AsNoTracking()
                        .CountAsync(
                            s => s.SourcePrivateSetId == srcId
                                 && s.AuthorId == communitySet.AuthorId
                                 && s.Status == CommunityResourceStatus.Published,
                            ct)
                    : 1;
            }

            return new PhaseSetDetailResponse(
                communitySet.Id,
                communitySet.Title,
                communitySet.PhaseCount,
                PhaseSetSource.Community,
                "public",
                isOwner,
                communitySet.AuthorId,
                labels.EditedLabel(communitySet.PublishedAt),
                communitySet.AuthorName,
                communitySet.BuildPhaseKindCounts(),
                communitySet.ComputeAccuracyRate(),
                LabelFormatter.DurationLabel(TimeSpan.FromSeconds(communitySet.TotalTimeSeconds)),
                communitySet.Subject,
                null,
                communitySet.UseCount,
                communitySet.CoverUrl,
                communityPhases,
                PublishedSetId: communitySet.Id,
                SourcePrivateSetId: isOwner ? communitySet.SourcePrivateSetId : null,
                Version: communitySet.Version,
                PublishedVersionsCount: publishedVersionsCount);
        }

        throw NotFound();
    }

    /// <summary>GET /phase-sets/{setId}/draft — conjunto privado na íntegra.</summary>
    public async Task<PhaseSetDraftResponse> GetDraftAsync(string setId, ClaimsPrincipal principal, CancellationToken ct)
    {
        var doc = await FindOwnedAsync(setId, principal, ct);
        return ToDraft(doc);
    }

    /// <summary>POST /phase-sets — cria conjunto privado em <c>private_phase_sets</c>.</summary>
    public async Task<PhaseSetDraftResponse> CreateAsync(SavePhaseSetRequest request, ClaimsPrincipal principal, CancellationToken ct)
    {
        var ownerId = principal.GetUserId() ?? throw AccountRequired();
        var title = NormalizeTitle(request.Title);
        var subject = NormalizeSubject(request.Subject);
        var folder = NormalizeOptionalTag(request.Folder, "folder");
        var coverUrl = NormalizeCoverUrl(request.CoverUrl);
        var validated = PhaseDraftValidator.Validate(request.Phases);

        var now = DateTime.UtcNow;
        var items = BuildPrivateItems(validated, existingIds: null);
        var summary = ComputeSummary(items, useCount: 0, submissionsCount: 0, correctSubmissionsCount: 0);

        var doc = new PrivatePhaseSetDocument
        {
            Id = Guid.CreateVersion7(),
            OwnerId = ownerId,
            Title = title,
            Subject = subject,
            Folder = folder,
            CoverUrl = coverUrl,
            CreatedAt = now,
            UpdatedAt = now,
            Summary = summary,
            Phases = items,
        };

        await store.UpsertPrivateSetAsync(doc, ct);
        await SyncWorkspaceMetadataAsync(ownerId, subject, folder, ct);

        return ToDraft(doc);
    }

    /// <summary>PUT /phase-sets/{setId}/draft — substitui fases e atualiza summary no MongoDB.</summary>
    public async Task<PhaseSetDraftResponse> ReplaceDraftAsync(
        string setId,
        SavePhaseSetRequest request,
        ClaimsPrincipal principal,
        CancellationToken ct)
    {
        var doc = await FindOwnedAsync(setId, principal, ct);
        var title = NormalizeTitle(request.Title);
        var subject = request.Subject is null ? doc.Subject : NormalizeSubject(request.Subject);
        var folder = request.Folder is null ? doc.Folder : NormalizeOptionalTag(request.Folder, "folder");
        var coverUrl = request.CoverUrl is null ? doc.CoverUrl : NormalizeCoverUrl(request.CoverUrl);
        var validated = PhaseDraftValidator.Validate(request.Phases);

        var existingIds = doc.Phases.ToDictionary(p => p.Id);
        var items = BuildPrivateItems(validated, existingIds);

        doc.Title = title;
        doc.Subject = subject;
        doc.Folder = folder;
        doc.CoverUrl = coverUrl;
        doc.UpdatedAt = DateTime.UtcNow;
        doc.Phases = items;
        doc.Summary = ComputeSummary(
            items,
            doc.Summary.UseCount,
            doc.Summary.SubmissionsCount,
            doc.Summary.CorrectSubmissionsCount);

        await store.UpsertPrivateSetAsync(doc, ct);
        await SyncWorkspaceMetadataAsync(doc.OwnerId, doc.Subject, doc.Folder, ct);

        return ToDraft(doc);
    }

    /// <summary>PATCH /phase-sets/{setId} — renomeia e/ou atualiza metadados organizacionais.</summary>
    public async Task<PhaseSetSummaryDto> RenameAsync(
        string setId,
        RenamePhaseSetRequest request,
        ClaimsPrincipal principal,
        CancellationToken ct)
    {
        var doc = await FindOwnedAsync(setId, principal, ct);

        if (request.Title is not null || (request.Subject is null && request.Folder is null && request.CoverUrl is null))
        {
            doc.Title = NormalizeTitle(request.Title);
        }

        if (request.Subject is not null)
        {
            doc.Subject = NormalizeSubject(request.Subject);
        }

        if (request.Folder is not null)
        {
            doc.Folder = NormalizeOptionalTag(request.Folder, "folder");
        }

        if (request.CoverUrl is not null)
        {
            doc.CoverUrl = NormalizeCoverUrl(request.CoverUrl);
        }

        doc.UpdatedAt = DateTime.UtcNow;
        await store.UpsertPrivateSetAsync(doc, ct);
        await SyncWorkspaceMetadataAsync(doc.OwnerId, doc.Subject, doc.Folder, ct);

        return new PhaseSetSummaryDto(
            doc.Id,
            doc.Title,
            doc.Summary.PhaseCount,
            PhaseSetSource.Owned,
            labels.EditedLabel(ToUtcOffset(doc.UpdatedAt)),
            null);
    }

    /// <summary>
    /// DELETE /phase-sets/{setId} → 204. Exclui apenas de <c>private_phase_sets</c>,
    /// sem afetar versões já publicadas na comunidade nem filas de salas ativas.
    /// </summary>
    public async Task DeleteAsync(string setId, ClaimsPrincipal principal, CancellationToken ct)
    {
        var doc = await FindOwnedAsync(setId, principal, ct);
        await store.DeletePrivateSetAsync(doc.Id, doc.OwnerId, ct);
    }

    /// <summary>
    /// POST /phase-sets/{setId}/publish — publica versão imutável em <c>community_phases</c>,
    /// <c>community_phase_sets</c> e <c>community_phase_set_phases</c> (PostgreSQL) em uma única
    /// transação ACID, com deduplicação por hash, e atualiza os ponteiros no rascunho privado (MongoDB).
    /// </summary>
    public async Task<PhaseSetLibraryEntryDto> PublishAsync(string setId, ClaimsPrincipal principal, CancellationToken ct)
    {
        var doc = await FindOwnedAsync(setId, principal, ct);
        var author = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == doc.OwnerId, ct)
                     ?? throw AccountRequired();

        if (doc.Phases.Count is 0)
        {
            throw new ApiException(
                StatusCodes.Status409Conflict,
                ErrorCodes.IncompletePhase,
                "O conjunto precisa ter pelo menos uma fase completa para ser publicado.");
        }

        var ordered = doc.Phases.OrderBy(p => p.OrderIndex).ToList();
        var contents = new List<PhaseContent>(ordered.Count);

        foreach (var item in ordered)
        {
            var content = PhaseContentHasher.ToContent(item.Content);
            PhaseGrading.EnsureComplete(item.Kind, item.Name, item.OrderIndex, content);
            contents.Add(content);
        }

        var originIds = ordered
            .Where(p => p.OriginCommunityPhaseId.HasValue)
            .Select(p => p.OriginCommunityPhaseId!.Value)
            .Distinct()
            .ToList();

        var existingOrigins = originIds.Count > 0
            ? await db.CommunityPhases
                .AsNoTracking()
                .Where(cp => originIds.Contains(cp.Id) && cp.Status == CommunityResourceStatus.Published)
                .ToDictionaryAsync(cp => cp.Id, ct)
            : new Dictionary<Guid, CommunityPhase>();

        // Versionamento estritamente monotônico mesmo após remoções de versões anteriores.
        var maxExistingVersion = await db.CommunityPhaseSets
            .AsNoTracking()
            .Where(s => s.SourcePrivateSetId == doc.Id)
            .Select(s => (int?)s.Version)
            .MaxAsync(ct) ?? 0;
        var nextVersion = Math.Max(doc.PublishedVersion ?? 0, maxExistingVersion) + 1;

        var now = DateTimeOffset.UtcNow;
        var phaseIds = new List<Guid>(ordered.Count);

        for (var i = 0; i < ordered.Count; i++)
        {
            var item = ordered[i];
            var content = contents[i];
            var hash = PhaseContentHasher.Compute(
                item.Kind,
                item.Name,
                item.BasePoints,
                item.PointsMultiplier,
                item.TimeSeconds,
                content);

            if (item.OriginCommunityPhaseId is { } originId
                && existingOrigins.TryGetValue(originId, out var existingPhase)
                && string.Equals(existingPhase.ContentHash, hash, StringComparison.Ordinal))
            {
                item.ContentHash = hash;
                phaseIds.Add(originId);
                continue;
            }

            var newPhase = new CommunityPhase
            {
                Id = Guid.CreateVersion7(),
                AuthorId = author.Id,
                AuthorName = author.Name,
                OriginPhaseId = item.OriginCommunityPhaseId,
                SourceDraftPhaseId = item.Id,
                Version = nextVersion,
                Kind = item.Kind,
                Subject = doc.Subject,
                Name = item.Name,
                QuestionPreview = PhaseContentHasher.BuildQuestionPreview(content.Question),
                BasePoints = item.BasePoints,
                PointsMultiplier = item.PointsMultiplier,
                TimeSeconds = item.TimeSeconds,
                ContentJson = content.ToJson(),
                ContentHash = hash,
                Status = CommunityResourceStatus.Published,
                PublishedAt = now,
            };

            db.CommunityPhases.Add(newPhase);
            item.OriginCommunityPhaseId = newPhase.Id;
            item.ContentHash = hash;
            phaseIds.Add(newPhase.Id);
        }

        var publishedSet = new CommunityPhaseSet
        {
            Id = Guid.CreateVersion7(),
            SourcePrivateSetId = doc.Id,
            Version = nextVersion,
            AuthorId = author.Id,
            AuthorName = author.Name,
            Title = doc.Title,
            Subject = doc.Subject,
            CoverUrl = doc.CoverUrl,
            Status = CommunityResourceStatus.Published,
            PublishedAt = now,
        };
        publishedSet.ApplySummaryFromPhases([.. ordered.Select(p => (p.Kind, p.TimeSeconds))]);

        for (var i = 0; i < phaseIds.Count; i++)
        {
            publishedSet.Phases.Add(new CommunityPhaseSetPhase
            {
                CommunityPhaseSetId = publishedSet.Id,
                CommunityPhaseId = phaseIds[i],
                OrderIndex = i,
            });
        }

        db.CommunityPhaseSets.Add(publishedSet);
        await db.SaveChangesAsync(ct);

        doc.PublishedSetId = publishedSet.Id;
        doc.PublishedVersion = nextVersion;
        await store.UpsertPrivateSetAsync(doc, ct);

        return ToLibraryEntry(publishedSet);
    }

    /// <summary>
    /// DELETE /phase-sets/{setId}/publish?scope=latest|all — remove da comunidade a última versão
    /// enviada ou todas as versões publicadas da linhagem, marcando como <c>Delisted</c> tanto os
    /// conjuntos quanto as <c>community_phases</c> do autor que ficarem órfãs. Quem já importou
    /// possui cópia isolada em <c>private_phase_sets</c> e não é afetado.
    /// </summary>
    public async Task<UnpublishPhaseSetResponse> UnpublishAsync(
        string setId,
        string? scope,
        ClaimsPrincipal principal,
        CancellationToken ct)
    {
        var unpublishAll = scope?.Trim().ToLowerInvariant() switch
        {
            null or "" or "latest" => false,
            "all" => true,
            _ => throw Validation("scope deve ser latest ou all."),
        };

        var userId = principal.GetUserId() ?? throw AccountRequired();

        if (!Guid.TryParse(setId, out var id))
        {
            throw NotFound();
        }

        PrivatePhaseSetDocument? privateDoc = null;
        List<CommunityPhaseSet> publishedVersions;

        var maybePrivate = await store.GetPrivateSetAsync(id, ct);
        if (maybePrivate is not null)
        {
            if (maybePrivate.OwnerId != userId)
            {
                throw NotFound();
            }

            privateDoc = maybePrivate;
            publishedVersions = await db.CommunityPhaseSets
                .Include(s => s.Phases)
                .Where(s =>
                    s.SourcePrivateSetId == privateDoc.Id
                    && s.AuthorId == userId
                    && s.Status == CommunityResourceStatus.Published)
                .OrderByDescending(s => s.Version)
                .ToListAsync(ct);
        }
        else
        {
            var communitySet = await db.CommunityPhaseSets
                .Include(s => s.Phases)
                .FirstOrDefaultAsync(s => s.Id == id && s.Status == CommunityResourceStatus.Published, ct);

            if (communitySet is null || communitySet.AuthorId != userId)
            {
                throw NotFound();
            }

            if (communitySet.SourcePrivateSetId is { } srcId)
            {
                var linkedPrivate = await store.GetPrivateSetAsync(srcId, ct);
                if (linkedPrivate is not null && linkedPrivate.OwnerId == userId)
                {
                    privateDoc = linkedPrivate;
                }

                publishedVersions = await db.CommunityPhaseSets
                    .Include(s => s.Phases)
                    .Where(s =>
                        s.SourcePrivateSetId == srcId
                        && s.AuthorId == userId
                        && s.Status == CommunityResourceStatus.Published)
                    .OrderByDescending(s => s.Version)
                    .ToListAsync(ct);
            }
            else
            {
                publishedVersions = [communitySet];
            }
        }

        if (publishedVersions.Count is 0)
        {
            throw new ApiException(
                StatusCodes.Status404NotFound,
                ErrorCodes.PhaseSetNotFound,
                "Este conjunto nao possui publicacao ativa na comunidade.");
        }

        var targets = unpublishAll ? publishedVersions : [publishedVersions[0]];
        var remaining = unpublishAll ? [] : publishedVersions.Skip(1).ToList();

        foreach (var target in targets)
        {
            target.Status = CommunityResourceStatus.Delisted;
        }

        var delistedSetIds = targets.Select(t => t.Id).ToHashSet();
        var candidatePhaseIds = targets
            .SelectMany(t => t.Phases.Select(p => p.CommunityPhaseId))
            .Distinct()
            .ToList();

        if (candidatePhaseIds.Count > 0)
        {
            var stillReferencedPhaseIds = await db.CommunityPhaseSetPhases
                .AsNoTracking()
                .Where(link =>
                    candidatePhaseIds.Contains(link.CommunityPhaseId)
                    && !delistedSetIds.Contains(link.CommunityPhaseSetId)
                    && link.CommunityPhaseSet.Status == CommunityResourceStatus.Published)
                .Select(link => link.CommunityPhaseId)
                .Distinct()
                .ToListAsync(ct);

            var orphanPhaseIds = candidatePhaseIds.Except(stillReferencedPhaseIds).ToList();
            if (orphanPhaseIds.Count > 0)
            {
                var orphanPhases = await db.CommunityPhases
                    .Where(cp =>
                        orphanPhaseIds.Contains(cp.Id)
                        && cp.AuthorId == userId
                        && cp.Status == CommunityResourceStatus.Published)
                    .ToListAsync(ct);

                foreach (var cp in orphanPhases)
                {
                    cp.Status = CommunityResourceStatus.Delisted;
                }
            }
        }

        await db.SaveChangesAsync(ct);

        var activeRemaining = remaining.FirstOrDefault();
        if (privateDoc is not null)
        {
            privateDoc.PublishedSetId = activeRemaining?.Id;
            privateDoc.PublishedVersion = activeRemaining?.Version;
            await store.UpsertPrivateSetAsync(privateDoc, ct);
        }

        return new UnpublishPhaseSetResponse(
            targets.Count,
            activeRemaining?.Id,
            activeRemaining?.Version,
            remaining.Count);
    }

    /// <summary>
    /// POST /phase-sets/{setId}/copy — lê o conjunto e suas fases do PostgreSQL em uma única consulta
    /// e cria uma cópia privada editável isolada no MongoDB.
    /// </summary>
    public async Task<PhaseSetDraftResponse> CopyAsync(string setId, ClaimsPrincipal principal, CancellationToken ct)
    {
        var ownerId = principal.GetUserId() ?? throw AccountRequired();

        if (!Guid.TryParse(setId, out var id))
        {
            throw NotFound();
        }

        var now = DateTime.UtcNow;
        var communitySet = await db.CommunityPhaseSets
            .Include(s => s.Phases)
            .ThenInclude(p => p.CommunityPhase)
            .FirstOrDefaultAsync(s => s.Id == id && s.Status == CommunityResourceStatus.Published, ct);

        if (communitySet is not null)
        {
            var orderedPhases = communitySet.Phases
                .OrderBy(p => p.OrderIndex)
                .Select(p => p.CommunityPhase)
                .ToList();

            var copiedItems = new List<PrivatePhaseItemDocument>(orderedPhases.Count);
            foreach (var cp in orderedPhases)
            {
                var content = PhaseContent.Parse(cp.ContentJson);
                copiedItems.Add(new PrivatePhaseItemDocument
                {
                    Id = Guid.CreateVersion7(),
                    OriginCommunityPhaseId = cp.Id,
                    ContentHash = cp.ContentHash,
                    Kind = cp.Kind,
                    Name = cp.Name,
                    BasePoints = cp.BasePoints,
                    PointsMultiplier = cp.PointsMultiplier,
                    TimeSeconds = cp.TimeSeconds,
                    OrderIndex = copiedItems.Count,
                    Content = PhaseContentHasher.FromContent(content),
                });
            }

            var copyFromCommunity = new PrivatePhaseSetDocument
            {
                Id = Guid.CreateVersion7(),
                OwnerId = ownerId,
                Title = communitySet.Title,
                Subject = communitySet.Subject,
                Folder = null,
                CoverUrl = communitySet.CoverUrl,
                CreatedAt = now,
                UpdatedAt = now,
                Summary = ComputeSummary(copiedItems, useCount: 0, submissionsCount: 0, correctSubmissionsCount: 0),
                Phases = copiedItems,
            };

            await store.UpsertPrivateSetAsync(copyFromCommunity, ct);
            communitySet.UseCount += 1;
            await db.SaveChangesAsync(ct);
            await SyncWorkspaceMetadataAsync(ownerId, copyFromCommunity.Subject, copyFromCommunity.Folder, ct);

            return ToDraft(copyFromCommunity);
        }

        var privateDoc = await store.GetPrivateSetAsync(id, ct);
        if (privateDoc is not null && privateDoc.OwnerId == ownerId)
        {
            var clonedItems = privateDoc.Phases
                .OrderBy(p => p.OrderIndex)
                .Select((p, index) => new PrivatePhaseItemDocument
                {
                    Id = Guid.CreateVersion7(),
                    OriginCommunityPhaseId = p.OriginCommunityPhaseId,
                    ContentHash = p.ContentHash,
                    Kind = p.Kind,
                    Name = p.Name,
                    BasePoints = p.BasePoints,
                    PointsMultiplier = p.PointsMultiplier,
                    TimeSeconds = p.TimeSeconds,
                    OrderIndex = index,
                    Content = p.Content with { },
                })
                .ToList();

            var copyFromPrivate = new PrivatePhaseSetDocument
            {
                Id = Guid.CreateVersion7(),
                OwnerId = ownerId,
                Title = privateDoc.Title,
                Subject = privateDoc.Subject,
                Folder = privateDoc.Folder,
                CoverUrl = privateDoc.CoverUrl,
                CreatedAt = now,
                UpdatedAt = now,
                Summary = ComputeSummary(clonedItems, useCount: 0, submissionsCount: 0, correctSubmissionsCount: 0),
                Phases = clonedItems,
            };

            await store.UpsertPrivateSetAsync(copyFromPrivate, ct);
            return ToDraft(copyFromPrivate);
        }

        throw NotFound();
    }

    /// <summary>
    /// Resolve um conjunto (privado do usuário no MongoDB ou publicado na comunidade no PostgreSQL)
    /// para copiar para a fila congelada de uma sala.
    /// </summary>
    public async Task<ResolvedQueueSet> ResolveSetForQueueAsync(Guid setId, Guid? viewerUserId, CancellationToken ct)
    {
        var privateDoc = await store.GetPrivateSetAsync(setId, ct);
        if (privateDoc is not null)
        {
            if (viewerUserId is not { } ownerId || privateDoc.OwnerId != ownerId)
            {
                throw NotFound();
            }

            var resolvedPrivate = privateDoc.Phases
                .OrderBy(p => p.OrderIndex)
                .Select(p => new ResolvedQueuePhase(
                    p.Id,
                    p.Kind,
                    p.Name,
                    p.BasePoints,
                    p.PointsMultiplier,
                    p.TimeSeconds,
                    PhaseContentHasher.ToContent(p.Content).ToJson()))
                .ToList();

            return new ResolvedQueueSet(privateDoc.Id, privateDoc.Title, IsCommunity: false, resolvedPrivate);
        }

        var communitySet = await db.CommunityPhaseSets
            .AsNoTracking()
            .Include(s => s.Phases)
            .ThenInclude(p => p.CommunityPhase)
            .FirstOrDefaultAsync(s => s.Id == setId && s.Status == CommunityResourceStatus.Published, ct);

        if (communitySet is not null)
        {
            var resolvedCommunity = communitySet.Phases
                .OrderBy(p => p.OrderIndex)
                .Select(p => p.CommunityPhase)
                .Select(cp => new ResolvedQueuePhase(
                    cp.Id,
                    cp.Kind,
                    cp.Name,
                    cp.BasePoints,
                    cp.PointsMultiplier,
                    cp.TimeSeconds,
                    cp.ContentJson))
                .ToList();

            return new ResolvedQueueSet(communitySet.Id, communitySet.Title, IsCommunity: true, resolvedCommunity);
        }

        throw NotFound();
    }

    private async Task<PrivatePhaseSetDocument> FindOwnedAsync(string setId, ClaimsPrincipal principal, CancellationToken ct)
    {
        var ownerId = principal.GetUserId() ?? throw AccountRequired();

        if (!Guid.TryParse(setId, out var id))
        {
            throw NotFound();
        }

        var doc = await store.GetPrivateSetAsync(id, ct);
        if (doc is null || doc.OwnerId != ownerId)
        {
            throw NotFound();
        }

        return doc;
    }

    private async Task SyncWorkspaceMetadataAsync(Guid userId, string subject, string? folder, CancellationToken ct)
    {
        var needsSubject = !string.Equals(subject, DefaultSubject, StringComparison.OrdinalIgnoreCase);
        var needsFolder = !string.IsNullOrWhiteSpace(folder);
        if (!needsSubject && !needsFolder)
        {
            return;
        }

        var workspace = await store.GetOrCreateWorkspaceAsync(userId, ct);
        var changed = false;

        if (needsSubject && !workspace.Subjects.Contains(subject, StringComparer.OrdinalIgnoreCase))
        {
            workspace.Subjects.Add(subject);
            changed = true;
        }

        if (needsFolder && !workspace.Folders.Contains(folder!, StringComparer.OrdinalIgnoreCase))
        {
            workspace.Folders.Add(folder!);
            changed = true;
        }

        if (changed)
        {
            workspace.UpdatedAt = DateTime.UtcNow;
            await store.UpsertWorkspaceAsync(workspace, ct);
        }
    }

    private static List<PrivatePhaseItemDocument> BuildPrivateItems(
        IReadOnlyList<DraftPhaseDto> phases,
        Dictionary<Guid, PrivatePhaseItemDocument>? existingIds)
    {
        var result = new List<PrivatePhaseItemDocument>(phases.Count);

        for (var index = 0; index < phases.Count; index++)
        {
            var incoming = phases[index];
            var phaseId = existingIds is not null
                          && Guid.TryParse(incoming.Id, out var parsed)
                          && existingIds.Remove(parsed, out _)
                ? parsed
                : Guid.CreateVersion7();

            var name = incoming.Name!.Trim();
            var multiplier = PhaseLimits.RoundMultiplier(incoming.PointsMultiplier);
            var content = PhaseContent.From(incoming);
            var hash = PhaseContentHasher.Compute(
                incoming.Kind,
                name,
                incoming.BasePoints,
                multiplier,
                incoming.TimeSeconds,
                content);

            result.Add(new PrivatePhaseItemDocument
            {
                Id = phaseId,
                OriginCommunityPhaseId = incoming.OriginCommunityPhaseId,
                ContentHash = hash,
                Kind = incoming.Kind,
                Name = name,
                BasePoints = incoming.BasePoints,
                PointsMultiplier = multiplier,
                TimeSeconds = incoming.TimeSeconds,
                OrderIndex = index,
                Content = PhaseContentHasher.FromContent(content),
            });
        }

        return result;
    }

    private static PhaseSetSummarySubdocument ComputeSummary(
        IReadOnlyList<PrivatePhaseItemDocument> items,
        long useCount,
        long submissionsCount,
        long correctSubmissionsCount)
        => PhaseSetSummarySubdocument.Compute(
            [.. items.Select(p => (p.Kind, p.TimeSeconds))],
            useCount,
            submissionsCount,
            correctSubmissionsCount);

    private static PhaseSetDraftResponse ToDraft(PrivatePhaseSetDocument doc) => new(
        doc.Id,
        doc.Title,
        [.. doc.Phases.OrderBy(p => p.OrderIndex).Select(ToDraftPhase)],
        new PhaseLimitsDto(),
        doc.Subject,
        doc.Folder,
        doc.CoverUrl);

    private static DraftPhaseDto ToDraftPhase(PrivatePhaseItemDocument phase)
        => BuildDraftPhaseDto(
            phase.Id.ToString(),
            phase.Kind,
            phase.Name,
            phase.BasePoints,
            phase.PointsMultiplier,
            phase.TimeSeconds,
            PhaseContentHasher.ToContent(phase.Content),
            phase.OriginCommunityPhaseId);

    private static DraftPhaseDto ToDraftPhase(CommunityPhase phase)
        => BuildDraftPhaseDto(
            phase.Id.ToString(),
            phase.Kind,
            phase.Name,
            phase.BasePoints,
            phase.PointsMultiplier,
            phase.TimeSeconds,
            PhaseContent.Parse(phase.ContentJson),
            phase.Id);

    private static DraftPhaseDto BuildDraftPhaseDto(
        string id,
        PhaseKind kind,
        string name,
        int basePoints,
        decimal pointsMultiplier,
        int timeSeconds,
        PhaseContent content,
        Guid? originCommunityPhaseId)
        => new(
            id,
            kind,
            name,
            basePoints,
            pointsMultiplier,
            timeSeconds,
            content.FromAI,
            content.Question ?? string.Empty,
            Options: kind is PhaseKind.Quiz ? content.Options ?? [] : null,
            CorrectIndexes: kind is PhaseKind.Quiz ? content.CorrectIndexes ?? [] : null,
            Words: kind is PhaseKind.Fill ? content.Words ?? [] : null,
            Blanks: kind is PhaseKind.Fill ? content.Blanks ?? [] : null,
            StarterCode: kind is PhaseKind.Code ? content.StarterCode ?? string.Empty : null,
            TestCases: kind is PhaseKind.Code ? content.TestCases ?? string.Empty : null,
            ExpectedAnswer: kind is PhaseKind.Text ? content.ExpectedAnswer ?? string.Empty : null,
            Theme: content.Theme,
            ShowFeedbackAnimation: content.ShowFeedbackAnimation,
            IntroSeconds: content.IntroSeconds,
            IntroTip: content.IntroTip,
            IntroSound: content.IntroSound,
            IntroShapes: content.IntroShapes,
            VariationSettings: content.VariationSettings,
            OriginCommunityPhaseId: originCommunityPhaseId);

    private PhaseSetLibraryEntryDto ToLibraryEntry(PrivatePhaseSetDocument doc) => new(
        doc.Id,
        doc.Title,
        doc.Summary.PhaseCount,
        PhaseSetSource.Owned,
        labels.EditedLabel(ToUtcOffset(doc.UpdatedAt)),
        null,
        doc.Summary.PhaseKindCounts,
        doc.Summary.AccuracyRate,
        LabelFormatter.DurationLabel(TimeSpan.FromSeconds(doc.Summary.TotalTimeSeconds)),
        doc.Subject,
        doc.Folder,
        doc.Summary.UseCount,
        doc.CoverUrl,
        doc.PublishedVersion);

    private static PhaseSetLibraryEntryDto ToLibraryEntry(CommunityPhaseSet set) => new(
        set.Id,
        set.Title,
        set.PhaseCount,
        PhaseSetSource.Community,
        null,
        set.AuthorName,
        set.BuildPhaseKindCounts(),
        set.ComputeAccuracyRate(),
        LabelFormatter.DurationLabel(TimeSpan.FromSeconds(set.TotalTimeSeconds)),
        set.Subject,
        null,
        set.UseCount,
        set.CoverUrl,
        set.Version);

    private bool IsNpgsql()
        => string.Equals(
            db.Database.ProviderName,
            "Npgsql.EntityFrameworkCore.PostgreSQL",
            StringComparison.OrdinalIgnoreCase);

    private IQueryable<CommunityPhaseSet> ApplyTitleSearch(IQueryable<CommunityPhaseSet> query, string? q)
    {
        var search = q?.Trim();
        if (string.IsNullOrEmpty(search))
        {
            return query;
        }

        if (IsNpgsql())
        {
            var pattern = $"%{search}%";
            return query.Where(s => EF.Functions.ILike(s.Title, pattern));
        }

        return query.Where(s => s.Title.Contains(search, StringComparison.OrdinalIgnoreCase));
    }

    private static DateTimeOffset ToUtcOffset(DateTime utc)
        => new(DateTime.SpecifyKind(utc, DateTimeKind.Utc));

    private static string NormalizeTitle(string? title)
    {
        var normalized = title?.Trim();

        return string.IsNullOrEmpty(normalized) || normalized.Length > MaxTitleLength
            ? throw Validation($"title deve ter entre 1 e {MaxTitleLength} caracteres.")
            : normalized;
    }

    private static string NormalizeSubject(string? subject)
    {
        var normalized = subject?.Trim();
        if (string.IsNullOrEmpty(normalized))
        {
            return DefaultSubject;
        }

        if (normalized.Length > MaxMetadataLength)
        {
            throw Validation($"subject deve ter no maximo {MaxMetadataLength} caracteres.");
        }

        return normalized;
    }

    private static string? NormalizeOptionalTag(string? value, string fieldName)
    {
        var normalized = value?.Trim();
        if (string.IsNullOrEmpty(normalized))
        {
            return null;
        }

        if (normalized.Length > MaxMetadataLength)
        {
            throw Validation($"{fieldName} deve ter no maximo {MaxMetadataLength} caracteres.");
        }

        return normalized;
    }

    private static string? NormalizeCoverUrl(string? value)
    {
        var normalized = value?.Trim();
        if (string.IsNullOrEmpty(normalized))
        {
            return null;
        }

        if (normalized.Length > MaxCoverUrlLength)
        {
            throw Validation($"coverUrl deve ter no maximo {MaxCoverUrlLength} caracteres.");
        }

        return normalized;
    }

    private static PhaseSetSource ParseScope(string? scope) => scope?.Trim().ToLowerInvariant() switch
    {
        null or "" or "owned" => PhaseSetSource.Owned,
        "community" => PhaseSetSource.Community,
        _ => throw Validation("scope deve ser owned ou community."),
    };

    private static ApiException AccountRequired()
        => new(StatusCodes.Status403Forbidden, ErrorCodes.AccountRequired, "E preciso ter uma conta para acessar conjuntos de fases.");

    private static ApiException NotFound()
        => new(StatusCodes.Status404NotFound, ErrorCodes.PhaseSetNotFound, "Conjunto de fases nao encontrado.");

    private static ApiException Validation(string message)
        => new(StatusCodes.Status400BadRequest, ErrorCodes.ValidationError, message);
}
