namespace Codex.Api.Domain.Entities;

/// <summary>
/// Tabela N:N ordenada (<c>community_phase_set_phases</c>) associando um conjunto publicado
/// (<see cref="CommunityPhaseSet"/>) aos seus desafios imutáveis (<see cref="CommunityPhase"/>).
/// </summary>
public class CommunityPhaseSetPhase
{
    public Guid CommunityPhaseSetId { get; set; }
    public CommunityPhaseSet CommunityPhaseSet { get; set; } = null!;

    public Guid CommunityPhaseId { get; set; }
    public CommunityPhase CommunityPhase { get; set; } = null!;

    public int OrderIndex { get; set; }
}
