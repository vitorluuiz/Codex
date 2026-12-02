using Codex.Api.Common.Errors;
using Codex.Api.Contracts.Ai;
using Codex.Api.Contracts.PhaseSets;
using Codex.Api.Contracts.Users;
using Codex.Api.Documents;
using Codex.Api.Domain;
using Codex.Api.Domain.Entities;
using Codex.Api.Services;
using Codex.Api.Services.Redis;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using MongoDB.Bson;
using MongoDB.Bson.Serialization;

namespace Codex.Api.Tests;

/// <summary>api-rest.md secao 2: PATCH /users/me e GET /users/{userId}/profile.</summary>
public class UserProfileServiceTests
{
    /* ---------------------------------------------------------------------- */
    /* PATCH /users/me                                                         */
    /* ---------------------------------------------------------------------- */

    [Fact]
    public async Task Patch_updates_name_and_avatar_and_starts_verification_for_new_normalized_email()
    {
        var ctx = new RoomTestContext();

        var user = await ctx.Profiles.UpdateMeAsync(
            new UpdateUserRequest("Marina D. Duarte", "  MARINA.DUARTE@ESCOLA.EDU.BR ", 2), ctx.AsLeader, CancellationToken.None);

        Assert.Equal("Marina D. Duarte", user.Name);
        Assert.Equal("marina@escola.br", user.Email);
        Assert.Equal("marina.duarte@escola.edu.br", user.PendingEmail);
        Assert.Equal(2, user.AvatarIndex);

        var sent = Assert.Single(ctx.EmailSender.Sent);
        Assert.Equal("marina.duarte@escola.edu.br", sent.ToEmail);

        var accepted = await ctx.EmailVerification.AcceptAsync(ctx.EmailSender.ExtractLatestToken(), CancellationToken.None);
        Assert.Equal("marina.duarte@escola.edu.br", accepted.User.Email);
    }

    [Fact]
    public async Task Patch_leaves_untouched_what_was_not_sent()
    {
        var ctx = new RoomTestContext();

        var user = await ctx.Profiles.UpdateMeAsync(
            new UpdateUserRequest(null, null, 4), ctx.AsLeader, CancellationToken.None);

        Assert.Equal("Marina Duarte", user.Name);
        Assert.Equal("marina@escola.br", user.Email);
        Assert.Equal(4, user.AvatarIndex);
    }

    [Fact]
    public async Task Patch_rejects_an_email_already_used_by_someone_else()
    {
        var ctx = new RoomTestContext();
        ctx.AddUser("Prof. Marcos", "marcos@escola.br");

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.UpdateMeAsync(new UpdateUserRequest(null, "marcos@escola.br", null), ctx.AsLeader, CancellationToken.None));

        Assert.Equal(ErrorCodes.EmailTaken, exception.Code);
        Assert.Equal(StatusCodes.Status409Conflict, exception.StatusCode);
    }

    [Fact]
    public async Task Patch_accepts_resending_the_own_email_with_different_casing_without_sending_verification()
    {
        var ctx = new RoomTestContext();

        var user = await ctx.Profiles.UpdateMeAsync(
            new UpdateUserRequest("Marina", "  MARINA@ESCOLA.BR ", null), ctx.AsLeader, CancellationToken.None);

        Assert.Equal("marina@escola.br", user.Email);
        Assert.Null(user.PendingEmail);
        Assert.Empty(ctx.EmailSender.Sent);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("sem-arroba")]
    [InlineData("dois@@arrobas.br")]
    [InlineData("com espaco@escola.br")]
    [InlineData("termina.em@")]
    public async Task Patch_rejects_an_implausible_email(string email)
    {
        var ctx = new RoomTestContext();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.UpdateMeAsync(new UpdateUserRequest(null, email, null), ctx.AsLeader, CancellationToken.None));

        Assert.Equal(ErrorCodes.ValidationError, exception.Code);
        Assert.Equal(StatusCodes.Status400BadRequest, exception.StatusCode);
    }

    [Fact]
    public async Task Patch_rejects_an_empty_name()
    {
        var ctx = new RoomTestContext();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.UpdateMeAsync(new UpdateUserRequest("   ", null, null), ctx.AsLeader, CancellationToken.None));

        Assert.Equal(ErrorCodes.ValidationError, exception.Code);
    }

    [Fact]
    public async Task Patch_rejects_a_negative_avatar()
    {
        var ctx = new RoomTestContext();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.UpdateMeAsync(new UpdateUserRequest(null, null, -1), ctx.AsLeader, CancellationToken.None));

        Assert.Equal(ErrorCodes.ValidationError, exception.Code);
    }

    [Fact]
    public async Task Patch_requires_an_account()
    {
        var ctx = new RoomTestContext();
        var participant = ctx.AddParticipant("Ana Silva");

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.UpdateMeAsync(new UpdateUserRequest("Ana", null, null), ctx.AsParticipant(participant.Id), CancellationToken.None));

        Assert.Equal(ErrorCodes.AccountRequired, exception.Code);
        Assert.Equal(StatusCodes.Status403Forbidden, exception.StatusCode);
    }

    /* ---------------------------------------------------------------------- */
    /* GET /users/{userId}/profile                                             */
    /* ---------------------------------------------------------------------- */

    [Fact]
    public async Task Profile_resolves_the_literal_me_from_the_session()
    {
        var ctx = new RoomTestContext();

        var profile = await ctx.Profiles.GetProfileAsync("me", ctx.AsLeader, CancellationToken.None);

        Assert.Equal(ctx.Leader.Id, profile.User.Id);
        Assert.Equal("marina@escola.br", profile.User.Email);
        Assert.Equal(Audience.Teacher, profile.User.Audience);
    }

    [Fact]
    public async Task Profile_of_the_literal_me_requires_an_account()
    {
        var ctx = new RoomTestContext();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.GetProfileAsync("me", ctx.Anonymous, CancellationToken.None));

        Assert.Equal(ErrorCodes.AccountRequired, exception.Code);
    }

    [Fact]
    public async Task Profile_by_id_is_the_same_route_as_me()
    {
        var ctx = new RoomTestContext();

        var byId = await ctx.Profiles.GetProfileAsync(ctx.Leader.Id.ToString(), ctx.AsLeader, CancellationToken.None);

        Assert.Equal(ctx.Leader.Id, byId.User.Id);
        Assert.Equal("marina@escola.br", byId.User.Email);
    }

    [Theory]
    [InlineData("nao-e-um-guid")]
    public async Task Profile_of_an_unresolvable_id_is_not_found(string userId)
    {
        var ctx = new RoomTestContext();

        var exception = await Assert.ThrowsAsync<ApiException>(
            () => ctx.Profiles.GetProfileAsync(userId, ctx.AsLeader, CancellationToken.None));

        Assert.Equal(ErrorCodes.UserNotFound, exception.Code);
        Assert.Equal(StatusCodes.Status404NotFound, exception.StatusCode);
    }

    [Fact]
    public async Task Profile_of_someone_else_hides_the_email()
    {
        var ctx = new RoomTestContext();
        var other = ctx.AddUser("Prof. Marcos", "marcos@escola.br");

        var profile = await ctx.Profiles.GetProfileAsync(other.Id.ToString(), ctx.AsLeader, CancellationToken.None);

        Assert.Equal("Prof. Marcos", profile.User.Name);
        Assert.Equal(string.Empty, profile.User.Email);
    }

    [Fact]
    public async Task Own_sets_come_as_owned_with_a_relative_label()
    {
        var ctx = new RoomTestContext();
        ctx.AddPhaseSet(ctx.Leader, "Frações & Funções Básicas", phaseCount: 8, updatedAt: DateTimeOffset.UtcNow.AddDays(-2));

        var profile = await ctx.Profiles.GetProfileAsync("me", ctx.AsLeader, CancellationToken.None);

        var set = Assert.Single(profile.Sets);
        Assert.Equal("Frações & Funções Básicas", set.Title);
        Assert.Equal(8, set.PhaseCount);
        Assert.Equal(PhaseSetSource.Owned, set.Source);
        Assert.Equal("editado há 2 dias", set.UpdatedLabel);
        Assert.Null(set.AuthorName);
    }

    [Fact]
    public async Task Sets_come_most_recently_edited_first()
    {
        var ctx = new RoomTestContext();
        ctx.AddPhaseSet(ctx.Leader, "Antigo", updatedAt: DateTimeOffset.UtcNow.AddDays(-10));
        ctx.AddPhaseSet(ctx.Leader, "Recente", updatedAt: DateTimeOffset.UtcNow.AddHours(-1));

        var profile = await ctx.Profiles.GetProfileAsync("me", ctx.AsLeader, CancellationToken.None);

        Assert.Equal(["Recente", "Antigo"], profile.Sets.Select(s => s.Title));
    }

    [Fact]
    public async Task Someone_elses_profile_shows_only_community_sets_credited_to_the_author()
    {
        var ctx = new RoomTestContext();
        var other = ctx.AddUser("Prof. Marcos", "marcos@escola.br");
        ctx.AddPhaseSet(other, "Rascunho privado");
        ctx.AddPhaseSet(other, "Álgebra para o ENEM", phaseCount: 10, visibility: PhaseSetVisibility.Community);

        var profile = await ctx.Profiles.GetProfileAsync(other.Id.ToString(), ctx.AsLeader, CancellationToken.None);

        var set = Assert.Single(profile.Sets);
        Assert.Equal("Álgebra para o ENEM", set.Title);
        Assert.Equal(PhaseSetSource.Community, set.Source);
        Assert.Equal("Prof. Marcos", set.AuthorName);
        Assert.Null(set.UpdatedLabel);
    }

    [Fact]
    public async Task Match_history_summarises_a_finished_match()
    {
        var ctx = new RoomTestContext();
        ctx.AddParticipant("Ana Silva");
        ctx.AddParticipant("Bruno Costa");
        ctx.AddParticipant("Pendente", ParticipantStatus.Pending);
        SeedQueueSet(ctx, "Frações & Funções Básicas");

        var match = SeedFinishedMatch(ctx, TimeSpan.FromMinutes(32));
        SeedSubmission(ctx, match, "Ana Silva", score: 700, correct: true);
        SeedSubmission(ctx, match, "Bruno Costa", score: 580, correct: false);
        await Snapshot(ctx, match);

        var profile = await ctx.Profiles.GetProfileAsync("me", ctx.AsLeader, CancellationToken.None);

        var summary = Assert.Single(profile.Matches);
        Assert.Equal("Frações & Funções Básicas", summary.SetTitle);
        Assert.Equal(MatchMode.Live, summary.Mode);
        // Aprovados apenas: o participante pendente nunca jogou.
        Assert.Equal(2, summary.ParticipantCount);
        Assert.Equal(640, summary.AvgScore);
        Assert.Equal(50, summary.AccuracyRate);
        Assert.Equal("32 min", summary.DurationLabel);
        Assert.NotEmpty(summary.PlayedAtLabel);
    }

    [Fact]
    public async Task Match_history_ignores_a_match_still_running()
    {
        var ctx = new RoomTestContext();
        await ctx.MatchRepo.SetMatchAsync(
            new Match { RoomId = ctx.Room.Id, Mode = MatchMode.Live, Status = MatchStatus.Running },
            CancellationToken.None);

        var profile = await ctx.Profiles.GetProfileAsync("me", ctx.AsLeader, CancellationToken.None);

        Assert.Empty(profile.Matches);
    }

    [Fact]
    public async Task Match_history_names_extra_sets_by_count()
    {
        var ctx = new RoomTestContext();
        SeedQueueSet(ctx, "Frações", order: 0);
        SeedQueueSet(ctx, "Funções", order: 1);
        await Snapshot(ctx, SeedFinishedMatch(ctx, TimeSpan.FromMinutes(10)));

        var profile = await ctx.Profiles.GetProfileAsync("me", ctx.AsLeader, CancellationToken.None);

        Assert.Equal("Frações +1", Assert.Single(profile.Matches).SetTitle);
    }

    [Fact]
    public void Variation_settings_enums_deserialize_both_camelCase_strings_and_legacy_bson_integers()
    {
        DocumentConventions.Register();

        var withStrings = new BsonDocument
        {
            { "question", "Questao" },
            { "fromAI", true },
            {
                "variationSettings",
                new BsonDocument
                {
                    { "count", 3 },
                    { "aspects", new BsonArray { "wording", "values", "context", "distractors" } },
                    { "difficulty", "harder" },
                    { "keepSettings", true },
                    { "notes", "" },
                }
            },
        };

        var withLegacyInts = new BsonDocument
        {
            { "question", "Questao" },
            { "fromAI", true },
            {
                "variationSettings",
                new BsonDocument
                {
                    { "count", 3 },
                    { "aspects", new BsonArray { 0, 1L, 2, 3 } },
                    { "difficulty", 2 },
                    { "keepSettings", true },
                    { "notes", "" },
                }
            },
        };

        var withLegacyInt64Difficulty = new BsonDocument
        {
            { "question", "Questao" },
            { "fromAI", true },
            {
                "variationSettings",
                new BsonDocument
                {
                    { "count", 2 },
                    { "aspects", new BsonArray { 0, 1 } },
                    { "difficulty", 0L },
                    { "keepSettings", true },
                    { "notes", "" },
                }
            },
        };

        var fromStrings = BsonSerializer.Deserialize<PhaseContent>(withStrings);
        var fromLegacyInts = BsonSerializer.Deserialize<PhaseContent>(withLegacyInts);
        var fromLegacyInt64 = BsonSerializer.Deserialize<PhaseContent>(withLegacyInt64Difficulty);

        var expectedAspects = new[]
        {
            AiVariationAspect.Wording,
            AiVariationAspect.Values,
            AiVariationAspect.Context,
            AiVariationAspect.Distractors,
        };

        Assert.NotNull(fromStrings.VariationSettings);
        Assert.Equal(expectedAspects, fromStrings.VariationSettings.Aspects);
        Assert.Equal(AiDifficultyShift.Harder, fromStrings.VariationSettings.Difficulty);

        Assert.NotNull(fromLegacyInts.VariationSettings);
        Assert.Equal(expectedAspects, fromLegacyInts.VariationSettings.Aspects);
        Assert.Equal(AiDifficultyShift.Harder, fromLegacyInts.VariationSettings.Difficulty);

        Assert.NotNull(fromLegacyInt64.VariationSettings);
        Assert.Equal([AiVariationAspect.Wording, AiVariationAspect.Values], fromLegacyInt64.VariationSettings.Aspects);
        Assert.Equal(AiDifficultyShift.Same, fromLegacyInt64.VariationSettings.Difficulty);

        var withUndefinedInt = new BsonDocument
        {
            { "question", "Questao" },
            { "fromAI", true },
            {
                "variationSettings",
                new BsonDocument
                {
                    { "count", 3 },
                    { "difficulty", 99 },
                }
            },
        };

        Assert.Throws<FormatException>(() => BsonSerializer.Deserialize<PhaseContent>(withUndefinedInt));
    }

    private static Task Snapshot(RoomTestContext ctx, Match match)
        => ctx.MatchDocuments.CommitAsync(match, CancellationToken.None);

    private static void SeedQueueSet(RoomTestContext ctx, string title, int order = 0)
    {
        var queueSetId = Guid.CreateVersion7().ToString();
        ctx.RoomRepo.SaveQueueSetAsync(
            ctx.Room.Id.ToString(),
            new RoomRedisData.QueueSetData(
                Id: queueSetId,
                SourcePhaseSetId: Guid.NewGuid().ToString(),
                Title: title,
                Color: "var(--blue-500)",
                OrderIndex: order),
            CancellationToken.None).GetAwaiter().GetResult();

        if (order == 0)
        {
            ctx.RoomRepo.SaveQueuePhaseAsync(
                ctx.Room.Id.ToString(),
                new RoomRedisData.QueuePhaseData(
                    Id: Guid.CreateVersion7().ToString(),
                    QueueSetId: queueSetId,
                    SourcePhaseId: Guid.NewGuid().ToString(),
                    Kind: "quiz",
                    Name: "Fase",
                    BasePoints: 100,
                    PointsMultiplier: 1.0m,
                    TimeSeconds: 45,
                    OrderIndex: 0,
                    ContentJson: "{}"),
                CancellationToken.None).GetAwaiter().GetResult();
        }
    }

    private static Match SeedFinishedMatch(RoomTestContext ctx, TimeSpan duration)
    {
        var startedAt = DateTimeOffset.UtcNow.AddHours(-2);
        var match = new Match
        {
            RoomId = ctx.Room.Id,
            Mode = MatchMode.Live,
            Status = MatchStatus.Finished,
            FinishedAt = startedAt + duration,
        };
        // StartedAt e init-only com default "agora"; a reflexao do EF nao esta em jogo aqui, entao
        // o jeito de ter uma partida com duracao conhecida e criar o registro pela entidade.
        typeof(Match).GetProperty(nameof(Match.StartedAt))!.SetValue(match, startedAt);

        ctx.MatchRepo.SetMatchAsync(match, CancellationToken.None).GetAwaiter().GetResult();
        return match;
    }

    private static void SeedSubmission(RoomTestContext ctx, Match match, string participantName, int score, bool correct)
    {
        var participant = ctx.RoomRepo
            .GetParticipantsAsync(ctx.Room.Id.ToString(), CancellationToken.None)
            .GetAwaiter().GetResult()
            .Single(p => p.DisplayName == participantName);

        var queueSet = ctx.RoomRepo
            .GetQueueSetsAsync(ctx.Room.Id.ToString(), CancellationToken.None)
            .GetAwaiter().GetResult()
            .First();

        var existingPhases = ctx.RoomRepo
            .GetQueuePhasesAsync(ctx.Room.Id.ToString(), CancellationToken.None)
            .GetAwaiter().GetResult();

        var phaseId = Guid.CreateVersion7();
        ctx.RoomRepo.SaveQueuePhaseAsync(
            ctx.Room.Id.ToString(),
            new RoomRedisData.QueuePhaseData(
                Id: phaseId.ToString(),
                QueueSetId: queueSet.Id,
                SourcePhaseId: Guid.NewGuid().ToString(),
                Kind: "quiz",
                Name: "Fase",
                BasePoints: 100,
                PointsMultiplier: 1.0m,
                TimeSeconds: 45,
                OrderIndex: existingPhases.Count,
                ContentJson: "{}"),
            CancellationToken.None).GetAwaiter().GetResult();

        ctx.MatchRepo.PutSubmissionAsync(
            new Submission
            {
                MatchId = match.Id,
                RoomQueuePhaseId = phaseId,
                ParticipantId = Guid.Parse(participant.Id),
                AnswerJson = """{"kind":"quiz","optionId":"o1"}""",
                Grading = GradingStatus.Graded,
                Correct = correct,
                Score = score,
            },
            CancellationToken.None).GetAwaiter().GetResult();
    }
}
