namespace Codex.Api.Domain.Entities;

/// <summary>
/// Conjunto publicado e imutável na comunidade em <c>community_phase_sets</c> (PostgreSQL).
/// Armazena metadados e contadores pré-calculados para listagem rápida sem JOIN na tabela N:N.
/// </summary>
public class CommunityPhaseSet
{
    public Guid Id { get; init; } = Guid.CreateVersion7();

    public Guid? SourcePrivateSetId { get; set; }
    public int Version { get; set; } = 1;

    public Guid AuthorId { get; set; }
    public User Author { get; set; } = null!;
    public required string AuthorName { get; set; }

    public required string Title { get; set; }
    public string Subject { get; set; } = "Geral";
    public string? CoverUrl { get; set; }

    public CommunityResourceStatus Status { get; set; } = CommunityResourceStatus.Published;
    public DateTimeOffset PublishedAt { get; init; } = DateTimeOffset.UtcNow;

    // Resumo pré-calculado para listagens/filtros sem JOIN em community_phase_set_phases.
    public int PhaseCount { get; set; }
    public int QuizCount { get; set; }
    public int FillCount { get; set; }
    public int TextCount { get; set; }
    public int CodeCount { get; set; }
    public int TotalTimeSeconds { get; set; }
    public long UseCount { get; set; }
    public long SubmissionsCount { get; set; }
    public long CorrectSubmissionsCount { get; set; }

    public ICollection<CommunityPhaseSetPhase> Phases { get; init; } = [];

    public int? ComputeAccuracyRate()
        => SubmissionsCount > 0
            ? (int)Math.Round(CorrectSubmissionsCount * 100.0 / SubmissionsCount, MidpointRounding.AwayFromZero)
            : null;

    public Dictionary<string, int> BuildPhaseKindCounts()
    {
        var counts = new Dictionary<string, int>(StringComparer.Ordinal);
        if (QuizCount > 0) counts["quiz"] = QuizCount;
        if (FillCount > 0) counts["fill"] = FillCount;
        if (TextCount > 0) counts["text"] = TextCount;
        if (CodeCount > 0) counts["code"] = CodeCount;
        return counts;
    }

    public void ApplySummaryFromPhases(IReadOnlyList<(PhaseKind Kind, int TimeSeconds)> phases)
    {
        var quiz = 0;
        var fill = 0;
        var text = 0;
        var code = 0;
        var totalTime = 0;

        foreach (var (kind, timeSeconds) in phases)
        {
            totalTime += timeSeconds;
            switch (kind)
            {
                case PhaseKind.Quiz:
                    quiz++;
                    break;
                case PhaseKind.Fill:
                    fill++;
                    break;
                case PhaseKind.Text:
                    text++;
                    break;
                case PhaseKind.Code:
                    code++;
                    break;
            }
        }

        PhaseCount = phases.Count;
        QuizCount = quiz;
        FillCount = fill;
        TextCount = text;
        CodeCount = code;
        TotalTimeSeconds = totalTime;
    }
}
