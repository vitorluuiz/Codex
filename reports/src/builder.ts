import { buildReportInsights } from './insights/index.js';
import { generateAccessToken, generateShareToken } from './tokens.js';
import {
  CURRENT_REPORT_SCHEMA_VERSION,
  type IndividualReportDto,
  type MatchReportDocument,
  type RawAnswerPayload,
  type RawMatchDocument,
  type RawMatchPhase,
  type RawMatchSubmission,
  type ReportOptionDistribution,
  type ReportParticipantAnalysis,
  type ReportParticipantAnswer,
  type ReportPhaseAnalysis,
  type ReportPhasePlaybackContent,
} from './types.js';

function toIso(date: string | Date | undefined | null): string {
  if (!date) return new Date().toISOString();
  if (date instanceof Date) return date.toISOString();
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function formatSetTitle(titles: string[]): string {
  const clean = titles.map((t) => t.trim()).filter(Boolean);
  if (clean.length === 0) return 'Partida sem título';
  if (clean.length === 1) return clean[0]!;
  if (clean.length === 2) return `${clean[0]} + ${clean[1]}`;
  return `${clean[0]} + ${clean.length - 1} conjuntos`;
}

function parseOptionIndex(optionId: string | null | undefined): number | null {
  if (!optionId) return null;
  const match = /^o(\d+)$/i.exec(optionId.trim());
  if (!match) return null;
  const oneBased = Number(match[1]);
  return Number.isInteger(oneBased) && oneBased >= 1 ? oneBased - 1 : null;
}

export function formatCorrectAnswer(phase: RawMatchPhase): string {
  const content = phase.content ?? {};
  switch (phase.kind) {
    case 'quiz': {
      const options = content.options ?? [];
      const correctIndexes = content.correctIndexes ?? [];
      const labels = correctIndexes
        .map((idx) => options[idx])
        .filter((val): val is string => typeof val === 'string' && val.trim().length > 0);
      return labels.length > 0 ? labels.join(' | ') : '—';
    }
    case 'fill': {
      const blanks = (content.blanks ?? []).map((b) => b ?? '___');
      return blanks.length > 0 ? blanks.join(' · ') : '—';
    }
    case 'text':
      return content.expectedAnswer?.trim() || 'Correção aberta';
    case 'code':
      return content.testCases?.trim()
        ? content.testCases.trim().split('\n').slice(0, 2).join(' / ')
        : 'Casos de teste';
    default:
      return '—';
  }
}

export function formatGivenAnswer(phase: RawMatchPhase, answer: RawAnswerPayload | undefined): string {
  if (!answer) return 'Não respondeu';
  const content = phase.content ?? {};

  switch (phase.kind) {
    case 'quiz': {
      const options = content.options ?? [];
      const idx = parseOptionIndex(answer.optionId);
      if (idx !== null && idx >= 0 && idx < options.length) {
        return options[idx] ?? answer.optionId ?? '—';
      }
      return answer.optionId || 'Em branco';
    }
    case 'fill': {
      const blanks = answer.blanks ?? [];
      if (blanks.length === 0) return 'Em branco';
      return blanks.map((b) => (b && b.trim() ? b.trim() : '___')).join(' · ');
    }
    case 'text':
      return answer.value?.trim() || 'Em branco';
    case 'code': {
      const src = answer.source?.trim();
      if (!src) return 'Em branco';
      const lang = answer.languageId ? `[${answer.languageId}] ` : '';
      const compact = src.replace(/\s+/g, ' ');
      return compact.length > 100 ? `${lang}${compact.slice(0, 97)}...` : `${lang}${compact}`;
    }
    default:
      return '—';
  }
}

const FILL_BLANK_TOKENS = ['___', 'PALAVRA'] as const;
const CODE_INPUT_PREFIXES = ['entrada:', 'input:'] as const;
const CODE_OUTPUT_PREFIXES = ['saida:', 'saída:', 'output:'] as const;

export function splitFillSegments(
  question: string | null | undefined,
): ({ type: 'text'; value: string } | { type: 'blank'; index: number })[] {
  const segments: ({ type: 'text'; value: string } | { type: 'blank'; index: number })[] = [];
  if (!question) return segments;

  const addText = (value: string) => {
    const trimmed = value.trim();
    if (trimmed.length > 0) {
      segments.push({ type: 'text', value: trimmed });
    }
  };

  let start = 0;
  let blankIndex = 0;

  for (let index = 0; index < question.length; ) {
    const token = FILL_BLANK_TOKENS.find((t) => question.startsWith(t, index));
    if (!token) {
      index++;
      continue;
    }

    addText(question.slice(start, index));
    segments.push({ type: 'blank', index: blankIndex++ });

    index += token.length;
    start = index;
  }

  addText(question.slice(start));
  return segments;
}

function stripPrefix(line: string, prefixes: readonly string[]): string | null {
  const lower = line.toLowerCase();
  const prefix = prefixes.find((p) => lower.startsWith(p));
  return prefix ? line.slice(prefix.length).trim() : null;
}

export function parseCodeExamples(
  testCases: string | null | undefined,
): { input: string; output: string }[] {
  const examples: { input: string; output: string }[] = [];
  if (!testCases || !testCases.trim()) return examples;

  let pendingInput: string | null = null;

  for (const line of testCases.split('\n')) {
    const trimmed = line.trim();
    const input = stripPrefix(trimmed, CODE_INPUT_PREFIXES);
    if (input !== null) {
      if (pendingInput !== null) {
        examples.push({ input: pendingInput, output: '' });
      }
      pendingInput = input;
      continue;
    }

    const output = stripPrefix(trimmed, CODE_OUTPUT_PREFIXES);
    if (output !== null && pendingInput !== null) {
      examples.push({ input: pendingInput, output });
      pendingInput = null;
    }
  }

  if (pendingInput !== null) {
    examples.push({ input: pendingInput, output: '' });
  }

  return examples;
}

function buildPhasePlaybackContent(phase: RawMatchPhase): ReportPhasePlaybackContent {
  const content = phase.content ?? {};
  switch (phase.kind) {
    case 'quiz': {
      const options = content.options ?? [];
      const correctSet = new Set(content.correctIndexes ?? []);
      return {
        options: options.map((label, idx) => ({
          id: `o${idx + 1}`,
          label,
          isCorrect: correctSet.has(idx),
        })),
      };
    }
    case 'fill': {
      const question = content.question ?? '';
      const words = (content.words ?? []).filter((w): w is string => typeof w === 'string');
      const correctWords = (content.blanks ?? []).map((b) => b ?? '');
      return {
        segments: splitFillSegments(question),
        words,
        correctWords,
      };
    }
    case 'code': {
      const testCases = content.testCases ?? undefined;
      return {
        starterCode: content.starterCode ?? undefined,
        testCases,
        examples: parseCodeExamples(testCases),
      };
    }
    case 'text': {
      return {
        expectedAnswer: content.expectedAnswer?.trim() || undefined,
      };
    }
    default:
      return {};
  }
}

function toTimestampMs(date: string | Date | undefined | null): number | null {
  if (!date) return null;
  const ms = date instanceof Date ? date.getTime() : new Date(date).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function estimatePhaseStartedAtMs(subs: RawMatchSubmission[]): number | null {
  const estimates: number[] = [];
  for (const s of subs) {
    const subMs = toTimestampMs(s.submittedAt);
    if (subMs !== null && Number.isFinite(s.elapsedSeconds)) {
      estimates.push(subMs - s.elapsedSeconds * 1000);
    }
  }
  if (estimates.length === 0) return null;
  return computeMedian(estimates);
}

function computeSubmissionElapsedMs(
  sub: RawMatchSubmission,
  mode: RawMatchDocument['mode'],
  phaseStartedAtMs: number | null,
  timeSeconds: number,
): number {
  const baseMs = Math.max(0, Math.round((sub.elapsedSeconds ?? 0) * 1000));
  const limitMs = Math.max(baseMs, Math.max(1, timeSeconds) * 1000);

  if (mode === 'live' && phaseStartedAtMs !== null) {
    const subMs = toTimestampMs(sub.submittedAt);
    if (subMs !== null) {
      const derived = Math.round(subMs - phaseStartedAtMs);
      const minWindow = Math.max(0, baseMs - 499);
      const maxWindow = Math.min(limitMs, baseMs + 499);
      if (minWindow <= maxWindow) {
        return Math.max(minWindow, Math.min(maxWindow, derived));
      }
      return Math.max(0, Math.min(limitMs, derived));
    }
  }

  return Math.max(0, Math.min(limitMs, baseMs));
}

function computeReadyElapsedMs(
  sub: RawMatchSubmission,
  elapsedMs: number,
  mode: RawMatchDocument['mode'],
  phaseStartedAtMs: number | null,
  timeSeconds: number,
): number | null {
  const readyMs = toTimestampMs(sub.readyAt);
  if (readyMs === null) return null;
  const limitMs = Math.max(elapsedMs, Math.max(1, timeSeconds) * 1000);

  if (mode === 'live' && phaseStartedAtMs !== null) {
    const derived = Math.round(readyMs - phaseStartedAtMs);
    return Math.max(elapsedMs, Math.min(limitMs, derived));
  }

  const subMs = toTimestampMs(sub.submittedAt);
  if (subMs !== null) {
    const delta = Math.max(0, Math.round(readyMs - subMs));
    return Math.min(limitMs, elapsedMs + delta);
  }

  return null;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export function buildMatchReport(match: RawMatchDocument, tokenSecret: string): MatchReportDocument {
  const matchId = match.id;
  const shareToken = generateShareToken(tokenSecret, matchId);

  const orderedSets = [...(match.phaseSets ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
  const setById = new Map(orderedSets.map((s) => [s.queueSetId, s.title]));
  const title = formatSetTitle(orderedSets.map((s) => s.title));

  const orderedPhases = [...(match.phases ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
  const rawParticipants = [...(match.participants ?? [])].sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
    if (a.totalElapsedSeconds !== b.totalElapsedSeconds) {
      return a.totalElapsedSeconds - b.totalElapsedSeconds;
    }
    return toIso(a.joinedAt).localeCompare(toIso(b.joinedAt));
  });

  const participantCount = rawParticipants.length;
  const phaseCount = orderedPhases.length;
  const maxPossibleScore = orderedPhases.reduce((acc, p) => acc + (p.maxScore || 0), 0);

  const startedAtIso = toIso(match.startedAt);
  const finishedAtIso = toIso(match.finishedAt);
  const durationSeconds = Math.max(
    1,
    Math.round((new Date(finishedAtIso).getTime() - new Date(startedAtIso).getTime()) / 1000),
  );

  const phaseStartedAtById = new Map<string, number | null>();

  // Analise por fase
  const phasesAnalysis: ReportPhaseAnalysis[] = orderedPhases.map((phase, idx) => {
    const subs = rawParticipants
      .map((p) => (p.submissions ?? []).find((s) => s.phaseId === phase.phaseId))
      .filter((s): s is NonNullable<typeof s> => s !== undefined);

    phaseStartedAtById.set(
      phase.phaseId,
      match.mode === 'live' ? estimatePhaseStartedAtMs(subs) : null,
    );

    const submittedCount = subs.length;
    const gradedSubs = subs.filter((s) => s.grading === 'graded');
    const correctCount = gradedSubs.filter((s) => s.correct === true).length;
    const incorrectCount = gradedSubs.filter((s) => s.correct === false).length;
    const pendingCount = subs.filter((s) => s.grading === 'pending').length;
    const unansweredCount = Math.max(0, participantCount - submittedCount);

    const accuracyRate =
      gradedSubs.length > 0 ? Math.round((correctCount / gradedSubs.length) * 100) : 0;
    const overallPhaseDenom = gradedSubs.length + unansweredCount;
    const overallAccuracyRate =
      overallPhaseDenom > 0 ? Math.round((correctCount / overallPhaseDenom) * 100) : 0;

    // Pontuacao media na fase considera todos os participantes (quem nao respondeu tirou 0)
    const totalPhaseScore = subs.reduce((acc, s) => acc + (s.score ?? 0), 0);
    const avgScore = participantCount > 0 ? Math.round(totalPhaseScore / participantCount) : 0;

    // Nao envios (em branco) sao considerados como 100% do tempo limite da fase
    const phaseTimeLimit = Math.max(0, phase.timeSeconds ?? 0);
    const totalElapsed =
      subs.reduce((acc, s) => acc + (s.elapsedSeconds ?? 0), 0) +
      unansweredCount * phaseTimeLimit;
    const avgElapsedSeconds =
      participantCount > 0 ? Math.round((totalElapsed / participantCount) * 10) / 10 : 0;

    const optionDistribution: ReportOptionDistribution[] = [];
    let mostCommonAnswerText: string | null = null;

    if (phase.kind === 'quiz') {
      const options = phase.content?.options ?? [];
      const correctSet = new Set(phase.content?.correctIndexes ?? []);
      options.forEach((label, optIdx) => {
        const optionId = `o${optIdx + 1}`;
        const count = subs.filter(
          (s) => s.answer?.optionId?.toLowerCase() === optionId.toLowerCase(),
        ).length;
        const percentage = submittedCount > 0 ? Math.round((count / submittedCount) * 100) : 0;
        optionDistribution.push({
          optionId,
          label,
          isCorrect: correctSet.has(optIdx),
          count,
          percentage,
        });
      });

      const topOption = [...optionDistribution].sort((a, b) => b.count - a.count)[0];
      if (topOption && topOption.count > 0) {
        mostCommonAnswerText = `${topOption.label} (${topOption.percentage}%)`;
      }
    } else if (submittedCount > 0) {
      const counts = new Map<string, number>();
      for (const s of subs) {
        const text = formatGivenAnswer(phase, s.answer);
        counts.set(text, (counts.get(text) ?? 0) + 1);
      }
      let bestText: string | null = null;
      let bestCount = 0;
      for (const [text, count] of counts.entries()) {
        if (count > bestCount) {
          bestText = text;
          bestCount = count;
        }
      }
      if (bestText) {
        const pct = Math.round((bestCount / submittedCount) * 100);
        mostCommonAnswerText = `${bestText} (${pct}%)`;
      }
    }

    return {
      phaseId: phase.phaseId,
      orderIndex: phase.orderIndex,
      phaseNumber: idx + 1,
      setTitle: setById.get(phase.queueSetId) ?? title,
      kind: phase.kind,
      name: phase.name || `Fase ${idx + 1}`,
      question: phase.content?.question?.trim() || phase.name || `Fase ${idx + 1}`,
      basePoints: phase.basePoints,
      pointsMultiplier: Number(phase.pointsMultiplier ?? 1),
      maxScore: phase.maxScore,
      timeSeconds: phase.timeSeconds,
      correctAnswerText: formatCorrectAnswer(phase),
      submittedCount,
      correctCount,
      incorrectCount,
      unansweredCount,
      pendingCount,
      accuracyRate,
      overallAccuracyRate,
      avgScore,
      avgElapsedSeconds,
      mostCommonAnswerText,
      optionDistribution,
      playbackContent: buildPhasePlaybackContent(phase),
    };
  });

  const phaseAnalysisById = new Map(phasesAnalysis.map((p) => [p.phaseId, p]));

  // Analise por participante
  const participantsAnalysis: ReportParticipantAnalysis[] = rawParticipants.map((p, idx) => {
    const rank = idx + 1;
    const percentile =
      participantCount <= 1
        ? 100
        : Math.round(((participantCount - rank) / (participantCount - 1)) * 100);

    const subByPhaseId = new Map((p.submissions ?? []).map((s) => [s.phaseId, s]));

    const answers: ReportParticipantAnswer[] = orderedPhases.map((phase, pIdx) => {
      const sub = subByPhaseId.get(phase.phaseId);
      const phaseStats = phaseAnalysisById.get(phase.phaseId);

      if (!sub) {
        return {
          phaseId: phase.phaseId,
          phaseNumber: pIdx + 1,
          phaseName: phase.name || `Fase ${pIdx + 1}`,
          kind: phase.kind,
          question: phase.content?.question?.trim() || phase.name || `Fase ${pIdx + 1}`,
          submitted: false,
          grading: 'unanswered',
          correct: false,
          score: 0,
          maxScore: phase.maxScore,
          classAvgScore: phaseStats?.avgScore ?? 0,
          classAccuracyRate: phaseStats?.accuracyRate ?? 0,
          classOverallAccuracyRate: phaseStats?.overallAccuracyRate ?? 0,
          elapsedSeconds: null,
          timeSeconds: phase.timeSeconds,
          givenAnswerText: 'Não respondeu',
          correctAnswerText: phaseStats?.correctAnswerText ?? formatCorrectAnswer(phase),
          explanation: null,
          rawAnswer: null,
          submittedAt: null,
          readyAt: null,
          elapsedMs: null,
          readyElapsedMs: null,
          aiSuggestions: null,
          testsPassed: null,
        };
      }

      const phaseStartedAtMs = phaseStartedAtById.get(phase.phaseId) ?? null;
      const elapsedMs = computeSubmissionElapsedMs(
        sub,
        match.mode,
        phaseStartedAtMs,
        phase.timeSeconds,
      );
      const readyElapsedMs = computeReadyElapsedMs(
        sub,
        elapsedMs,
        match.mode,
        phaseStartedAtMs,
        phase.timeSeconds,
      );

      return {
        phaseId: phase.phaseId,
        phaseNumber: pIdx + 1,
        phaseName: phase.name || `Fase ${pIdx + 1}`,
        kind: phase.kind,
        question: phase.content?.question?.trim() || phase.name || `Fase ${pIdx + 1}`,
        submitted: true,
        grading: sub.grading,
        correct: sub.grading === 'graded' ? Boolean(sub.correct) : null,
        score: sub.score ?? 0,
        maxScore: phase.maxScore,
        classAvgScore: phaseStats?.avgScore ?? 0,
        classAccuracyRate: phaseStats?.accuracyRate ?? 0,
        classOverallAccuracyRate: phaseStats?.overallAccuracyRate ?? 0,
        elapsedSeconds: sub.elapsedSeconds,
        timeSeconds: phase.timeSeconds,
        givenAnswerText: formatGivenAnswer(phase, sub.answer),
        correctAnswerText: phaseStats?.correctAnswerText ?? formatCorrectAnswer(phase),
        explanation: sub.explanation ?? null,
        rawAnswer: sub.answer ?? null,
        submittedAt: sub.submittedAt ? toIso(sub.submittedAt) : null,
        readyAt: sub.readyAt ? toIso(sub.readyAt) : null,
        elapsedMs,
        readyElapsedMs,
        aiSuggestions: sub.aiSuggestions ?? null,
        testsPassed: sub.testsPassed ?? null,
      };
    });

    const gradedAnswers = answers.filter((a) => a.grading === 'graded');
    const correctCount = gradedAnswers.filter((a) => a.correct === true).length;
    const incorrectCount = gradedAnswers.filter((a) => a.correct === false).length;
    const pendingCount = answers.filter((a) => a.grading === 'pending').length;
    const unansweredCount = answers.filter((a) => !a.submitted).length;

    // Nao envios contam como 100% do tempo limite da respectiva fase
    const unansweredElapsedSeconds = answers
      .filter((a) => !a.submitted)
      .reduce((acc, a) => acc + Math.max(0, a.timeSeconds ?? 0), 0);
    const effectiveTotalElapsedSeconds = p.totalElapsedSeconds + unansweredElapsedSeconds;

    const accuracyRate =
      gradedAnswers.length > 0 ? Math.round((correctCount / gradedAnswers.length) * 100) : 0;
    const participantOverallDenom = gradedAnswers.length + unansweredCount;
    const overallAccuracyRate =
      participantOverallDenom > 0
        ? Math.round((correctCount / participantOverallDenom) * 100)
        : 0;
    const scorePercentage =
      maxPossibleScore > 0 ? Math.round((p.totalScore / maxPossibleScore) * 100) : 0;
    const avgElapsedSeconds =
      answers.length > 0
        ? Math.round((effectiveTotalElapsedSeconds / answers.length) * 10) / 10
        : 0;

    return {
      participantId: p.participantId,
      userId: p.userId ?? null,
      displayName: p.displayName,
      avatarIndex: p.avatarIndex,
      rank,
      percentile,
      accessToken: generateAccessToken(tokenSecret, matchId, p.participantId),
      joinedAt: toIso(p.joinedAt),
      totalScore: p.totalScore,
      maxPossibleScore,
      scorePercentage,
      gradedCount: gradedAnswers.length,
      correctCount,
      incorrectCount,
      unansweredCount,
      pendingCount,
      accuracyRate,
      overallAccuracyRate,
      totalElapsedSeconds: effectiveTotalElapsedSeconds,
      avgElapsedSeconds,
      answers,
    };
  });

  const scores = participantsAnalysis.map((p) => p.totalScore);
  const totalSubmissions = participantsAnalysis.reduce(
    (acc, p) => acc + (phaseCount - p.unansweredCount),
    0,
  );
  const totalGraded = participantsAnalysis.reduce((acc, p) => acc + p.gradedCount, 0);
  const totalCorrect = participantsAnalysis.reduce((acc, p) => acc + p.correctCount, 0);
  const totalPending = participantsAnalysis.reduce((acc, p) => acc + p.pendingCount, 0);
  const totalUnanswered = participantsAnalysis.reduce((acc, p) => acc + p.unansweredCount, 0);
  const totalElapsedAll = participantsAnalysis.reduce((acc, p) => acc + p.totalElapsedSeconds, 0);
  const totalParticipantPhases = participantCount * phaseCount;

  const avgScore =
    participantCount > 0
      ? Math.round(scores.reduce((a, b) => a + b, 0) / participantCount)
      : (match.stats?.avgScore ?? 0);
  const maxAchievedScore = scores.length > 0 ? Math.max(...scores) : 0;
  const minAchievedScore = scores.length > 0 ? Math.min(...scores) : 0;
  const medianScore = computeMedian(scores);
  const accuracyRate =
    totalGraded > 0
      ? Math.round((totalCorrect / totalGraded) * 100)
      : (match.stats?.accuracyRate ?? 0);
  const overallDenom = totalGraded + totalUnanswered;
  const overallAccuracyRate =
    overallDenom > 0
      ? Math.round((totalCorrect / overallDenom) * 100)
      : (match.stats?.overallAccuracyRate ?? 0);
  const avgResponseSeconds =
    totalParticipantPhases > 0
      ? Math.round((totalElapsedAll / totalParticipantPhases) * 10) / 10
      : 0;

  const insights = buildReportInsights(match, phasesAnalysis, participantsAnalysis);

  return {
    id: matchId,
    matchId,
    schemaVersion: CURRENT_REPORT_SCHEMA_VERSION,
    status: 'ready',
    shareToken,
    roomCode: match.roomCode,
    roomId: match.roomId,
    leaderUserId: match.leaderUserId,
    mode: match.mode,
    title,
    startedAt: startedAtIso,
    finishedAt: finishedAtIso,
    generatedAt: new Date().toISOString(),
    durationSeconds,
    phaseSets: orderedSets,
    overview: {
      participantCount,
      phaseCount,
      avgScore,
      maxPossibleScore,
      maxAchievedScore,
      minAchievedScore,
      medianScore,
      accuracyRate,
      overallAccuracyRate,
      totalSubmissions,
      totalGraded,
      totalCorrect,
      totalPending,
      avgResponseSeconds,
      durationSeconds,
    },
    phases: phasesAnalysis,
    participants: participantsAnalysis,
    insights,
    aiReview: null,
  };
}

export function toIndividualReport(
  report: MatchReportDocument,
  participant: ReportParticipantAnalysis,
): IndividualReportDto {
  return {
    matchId: report.matchId,
    roomCode: report.roomCode,
    mode: report.mode,
    title: report.title,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
    generatedAt: report.generatedAt,
    durationSeconds: report.durationSeconds,
    classOverview: {
      participantCount: report.overview.participantCount,
      phaseCount: report.overview.phaseCount,
      avgScore: report.overview.avgScore,
      maxPossibleScore: report.overview.maxPossibleScore,
      maxAchievedScore: report.overview.maxAchievedScore,
      accuracyRate: report.overview.accuracyRate,
      overallAccuracyRate: report.overview.overallAccuracyRate,
      avgResponseSeconds: report.overview.avgResponseSeconds,
    },
    participant,
  };
}
