import type {
  MatchReport,
  ReportParticipantAnalysis,
  ReportParticipantAnswer,
  ReportPhaseAnalysis,
} from '@/lib/types';
import { detectIdleGaps, formatCompactMs } from '../core/timeFormat';
import type {
  PlaybackEventTypeOption,
  PlaybackIdleGap,
  PlaybackKeyframe,
  PlaybackScene,
  PlaybackSpan,
  PlaybackTone,
  PlaybackTrack,
} from '../core/types';
import type { ParticipantPhaseTelemetry } from '../telemetry/types';

const EVENT_KIND_META: Record<string, { label: string; tone: PlaybackTone; order: number }> = {
  submit_correct: { label: 'Acertos', tone: 'success', order: 1 },
  submit_wrong: { label: 'Erros', tone: 'danger', order: 2 },
  submit_pending: { label: 'Pendentes', tone: 'warning', order: 3 },
  typing_burst: { label: 'Digitação', tone: 'primary', order: 4 },
  option_select: { label: 'Seleção', tone: 'primary', order: 5 },
  blank_set: { label: 'Lacuna', tone: 'primary', order: 6 },
  code_run: { label: 'Execução de código', tone: 'violet', order: 7 },
  paste: { label: 'Colagem (paste)', tone: 'warning', order: 8 },
  focus_loss: { label: 'Saída de foco', tone: 'danger', order: 9 },
  submit: { label: 'Submissão', tone: 'success', order: 10 },
  ready: { label: 'Pronto', tone: 'violet', order: 11 },
};

export function buildEventTypeOptions(
  keyframes: readonly PlaybackKeyframe[],
): PlaybackEventTypeOption[] {
  const counts = new Map<string, { count: number; tone: PlaybackTone }>();

  for (const kf of keyframes) {
    const existing = counts.get(kf.kind);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(kf.kind, {
        count: 1,
        tone: EVENT_KIND_META[kf.kind]?.tone ?? kf.tone,
      });
    }
  }

  return Array.from(counts.entries())
    .map(([kind, info]) => ({
      kind,
      label: EVENT_KIND_META[kind]?.label ?? kind,
      tone: info.tone,
      count: info.count,
      order: EVENT_KIND_META[kind]?.order ?? 99,
    }))
    .sort((a, b) => a.order - b.order)
    .map(({ kind, label, tone, count }) => ({ kind, label, tone, count }));
}

export type ParticipantFilterResult =
  | 'all'
  | 'correct'
  | 'wrong'
  | 'unanswered'
  | 'pending';

export interface CollectiveTrackFilter {
  search?: string;
  result?: ParticipantFilterResult;
  compareIds?: string[];
}

export interface PhaseParticipantSubmission {
  participant: ReportParticipantAnalysis;
  answer: ReportParticipantAnswer | undefined;
  submitted: boolean;
  elapsedMs: number | null;
  readyElapsedMs: number | null;
}

export function getAnswerElapsedMs(
  answer: ReportParticipantAnswer | undefined,
  phaseDurationMs: number,
): number | null {
  if (!answer || !answer.submitted) return null;
  if (typeof answer.elapsedMs === 'number' && Number.isFinite(answer.elapsedMs)) {
    return Math.max(0, Math.min(phaseDurationMs, Math.round(answer.elapsedMs)));
  }
  if (typeof answer.elapsedSeconds === 'number' && Number.isFinite(answer.elapsedSeconds)) {
    return Math.max(0, Math.min(phaseDurationMs, Math.round(answer.elapsedSeconds * 1000)));
  }
  return 0;
}

export function getAnswerTone(answer: ReportParticipantAnswer | undefined): PlaybackTone {
  if (!answer || !answer.submitted) return 'muted';
  if (answer.grading === 'pending') return 'warning';
  return answer.correct ? 'success' : 'danger';
}

export function buildMatchScenes(report: MatchReport): PlaybackScene[] {
  return report.phases.map((phase, index) => ({
    id: phase.phaseId,
    index,
    label: `Fase ${phase.phaseNumber}: ${phase.name}`,
    shortLabel: `F${phase.phaseNumber}`,
    subtitle: `${phase.accuracyRate}% acerto · ${phase.timeSeconds}s`,
    durationMs: Math.max(1, phase.timeSeconds) * 1000,
  }));
}

export function getPhaseSubmissions(
  report: MatchReport,
  phase: ReportPhaseAnalysis,
): PhaseParticipantSubmission[] {
  const durationMs = Math.max(1, phase.timeSeconds) * 1000;
  return report.participants.map((participant) => {
    const answer = participant.answers.find((a) => a.phaseId === phase.phaseId);
    const elapsedMs = getAnswerElapsedMs(answer, durationMs);
    const readyElapsedMs =
      answer && typeof answer.readyElapsedMs === 'number'
        ? Math.max(elapsedMs ?? 0, Math.min(durationMs, Math.round(answer.readyElapsedMs)))
        : null;
    return {
      participant,
      answer,
      submitted: Boolean(answer?.submitted),
      elapsedMs,
      readyElapsedMs,
    };
  });
}

export function buildCollectiveTracks(
  report: MatchReport,
  phase: ReportPhaseAnalysis,
  filter: CollectiveTrackFilter = {},
): {
  tracks: PlaybackTrack[];
  allKeyframes: PlaybackKeyframe[];
  idleGaps: PlaybackIdleGap[];
} {
  const durationMs = Math.max(1, phase.timeSeconds) * 1000;
  const submissions = getPhaseSubmissions(report, phase);
  const compareSet = new Set(filter.compareIds ?? []);
  const searchNorm = (filter.search ?? '').trim().toLowerCase();
  const resultFilter = filter.result ?? 'all';

  const masterKeyframes: PlaybackKeyframe[] = [];

  for (const item of submissions) {
    if (!item.submitted || item.elapsedMs === null) continue;
    const tone = getAnswerTone(item.answer);
    const kind =
      item.answer?.grading === 'pending'
        ? 'submit_pending'
        : item.answer?.correct
          ? 'submit_correct'
          : 'submit_wrong';
    const statusText =
      item.answer?.grading === 'pending'
        ? 'Pendente'
        : item.answer?.correct
          ? `Acertou (+${item.answer.score} pts)`
          : 'Errou';
    const isCompared = compareSet.has(item.participant.participantId);
    masterKeyframes.push({
      id: `master-${item.participant.participantId}`,
      timeMs: item.elapsedMs,
      tone,
      kind,
      label: item.participant.displayName,
      detail: `${statusText} em ${formatCompactMs(item.elapsedMs)}${isCompared ? ' · Em comparação' : ''}`,
      trackId: 'master',
      actorId: item.participant.participantId,
    });

    if (item.readyElapsedMs !== null && item.readyElapsedMs > item.elapsedMs) {
      masterKeyframes.push({
        id: `master-ready-${item.participant.participantId}`,
        timeMs: item.readyElapsedMs,
        tone: 'violet',
        kind: 'ready',
        label: `${item.participant.displayName} (Pronto)`,
        detail: `Confirmou pronto em ${formatCompactMs(item.readyElapsedMs)}`,
        trackId: 'master',
        actorId: item.participant.participantId,
      });
    }
  }

  masterKeyframes.sort((a, b) => a.timeMs - b.timeMs);

  // Spans de concentração de envios na Faixa Mestre (janelas <= 2.5s agrupadas)
  const masterSpans: PlaybackSpan[] = [];
  if (masterKeyframes.length > 0) {
    let clusterStart = masterKeyframes[0]!.timeMs;
    let clusterEnd = masterKeyframes[0]!.timeMs;
    let count = 1;
    let clusterIdx = 0;

    const flush = () => {
      if (count >= 2) {
        masterSpans.push({
          id: `cluster-${clusterIdx++}`,
          startMs: Math.max(0, clusterStart - 250),
          endMs: Math.min(durationMs, clusterEnd + 250),
          tone: 'primary',
          style: 'solid',
          label: `${count} envios`,
        });
      }
    };

    for (let i = 1; i < masterKeyframes.length; i++) {
      const t = masterKeyframes[i]!.timeMs;
      if (t - clusterEnd <= 2500) {
        clusterEnd = t;
        count += 1;
      } else {
        flush();
        clusterStart = t;
        clusterEnd = t;
        count = 1;
      }
    }
    flush();
  }

  const masterTrack: PlaybackTrack = {
    id: 'master',
    label: `Turma (${submissions.filter((s) => s.submitted).length}/${submissions.length} envios)`,
    sublabel: `Faixa Mestre · ${phase.accuracyRate}% de acerto`,
    badge: `${phase.accuracyRate}%`,
    badgeTone:
      phase.accuracyRate >= 75
        ? 'success'
        : phase.accuracyRate >= 50
          ? 'warning'
          : 'danger',
    pinned: true,
    spans: masterSpans,
    keyframes: masterKeyframes,
  };

  // Filtra e ordena faixas de participantes (pares comparados fixados no topo)
  const filtered = submissions.filter((item) => {
    if (searchNorm && !item.participant.displayName.toLowerCase().includes(searchNorm)) {
      return false;
    }
    if (resultFilter === 'correct') {
      return item.submitted && item.answer?.grading === 'graded' && item.answer.correct === true;
    }
    if (resultFilter === 'wrong') {
      return item.submitted && item.answer?.grading === 'graded' && item.answer.correct === false;
    }
    if (resultFilter === 'unanswered') {
      return !item.submitted;
    }
    if (resultFilter === 'pending') {
      return item.submitted && item.answer?.grading === 'pending';
    }
    return true;
  });

  filtered.sort((a, b) => {
    const aCmp = compareSet.has(a.participant.participantId) ? 0 : 1;
    const bCmp = compareSet.has(b.participant.participantId) ? 0 : 1;
    if (aCmp !== bCmp) return aCmp - bCmp;

    if (a.elapsedMs !== null && b.elapsedMs !== null) {
      return a.elapsedMs - b.elapsedMs;
    }
    if (a.elapsedMs !== null) return -1;
    if (b.elapsedMs !== null) return 1;
    return a.participant.rank - b.participant.rank;
  });

  const participantTracks: PlaybackTrack[] = filtered.map((item) => {
    const tone = getAnswerTone(item.answer);
    const isCompared = compareSet.has(item.participant.participantId);
    const spans: PlaybackSpan[] = [];
    const keyframes: PlaybackKeyframe[] = [];

    if (item.submitted && item.elapsedMs !== null) {
      spans.push({
        id: `work-${item.participant.participantId}`,
        startMs: 0,
        endMs: item.elapsedMs,
        tone: isCompared ? 'warning' : 'primary',
        style: 'subtle',
      });

      const badgeText =
        item.answer?.grading === 'pending'
          ? '⏳'
          : item.answer?.correct
            ? `✓ ${formatCompactMs(item.elapsedMs)}`
            : `✗ ${formatCompactMs(item.elapsedMs)}`;

      keyframes.push({
        id: `submit-${item.participant.participantId}`,
        timeMs: item.elapsedMs,
        tone,
        kind: 'submit',
        label: item.participant.displayName,
        detail: `${item.answer?.givenAnswerText ?? ''} (${item.answer?.score ?? 0} pts)`,
        trackId: item.participant.participantId,
        actorId: item.participant.participantId,
      });

      if (item.readyElapsedMs !== null && item.readyElapsedMs > item.elapsedMs) {
        keyframes.push({
          id: `ready-${item.participant.participantId}`,
          timeMs: item.readyElapsedMs,
          tone: 'violet',
          kind: 'ready',
          label: `${item.participant.displayName} pronto`,
          detail: `Confirmou pronto em ${formatCompactMs(item.readyElapsedMs)}`,
          trackId: item.participant.participantId,
          actorId: item.participant.participantId,
        });
      }

      return {
        id: item.participant.participantId,
        label: item.participant.displayName,
        sublabel: isCompared
          ? `#${item.participant.rank} · Par em comparação`
          : `#${item.participant.rank} · ${item.answer?.score ?? 0} pts`,
        avatarIndex: item.participant.avatarIndex,
        badge: badgeText,
        badgeTone: tone,
        highlighted: isCompared,
        spans,
        keyframes,
      };
    }

    spans.push({
      id: `unanswered-${item.participant.participantId}`,
      startMs: 0,
      endMs: durationMs,
      tone: 'muted',
      style: 'striped',
      label: 'Não enviou',
    });

    return {
      id: item.participant.participantId,
      label: item.participant.displayName,
      sublabel: `#${item.participant.rank} · Em branco`,
      avatarIndex: item.participant.avatarIndex,
      badge: '—',
      badgeTone: 'muted',
      highlighted: isCompared,
      spans,
      keyframes,
    };
  });

  const tracks = [masterTrack, ...participantTracks];
  const idleGaps = detectIdleGaps(masterKeyframes, masterSpans, durationMs, 2500);

  return {
    tracks,
    allKeyframes: masterKeyframes,
    idleGaps,
  };
}

/**
 * Constrói as 3 faixas analíticas da Visão Individual:
 * 1. Fluxo da Fase
 * 2. Digitação & Interações
 * 3. Execuções & Avaliação
 */
export function buildIndividualTracks(
  phase: ReportPhaseAnalysis,
  participant: ReportParticipantAnalysis,
  answer: ReportParticipantAnswer | undefined,
  telemetry: ParticipantPhaseTelemetry,
): {
  tracks: PlaybackTrack[];
  allKeyframes: PlaybackKeyframe[];
  idleGaps: PlaybackIdleGap[];
} {
  const durationMs = Math.max(1, phase.timeSeconds) * 1000;
  const elapsedMs = getAnswerElapsedMs(answer, durationMs);
  const answerTone = getAnswerTone(answer);

  // Faixa 1: Fluxo da Fase
  const flowSpans: PlaybackSpan[] = [];
  const flowKeyframes: PlaybackKeyframe[] = [];

  if (elapsedMs !== null) {
    flowSpans.push({
      id: 'flow-solving',
      startMs: 0,
      endMs: elapsedMs,
      tone: 'primary',
      style: 'subtle',
      label: 'Em resolução',
    });
    flowKeyframes.push({
      id: 'flow-submit',
      timeMs: elapsedMs,
      tone: answerTone,
      kind: 'submit',
      label: 'Submetido',
      detail: `${answer?.score ?? 0}/${phase.maxScore} pts em ${formatCompactMs(elapsedMs)}`,
      trackId: 'layer-flow',
      actorId: participant.participantId,
    });

    const readyEv = telemetry.events.find((e) => e.type === 'ready');
    const readyMs = readyEv?.timeMs ?? answer?.readyElapsedMs ?? null;
    if (readyMs !== null && readyMs > elapsedMs) {
      flowSpans.push({
        id: 'flow-wait-ready',
        startMs: elapsedMs,
        endMs: Math.min(durationMs, readyMs),
        tone: 'violet',
        style: 'subtle',
        label: 'Aguardando',
      });
      flowKeyframes.push({
        id: 'flow-ready',
        timeMs: Math.min(durationMs, readyMs),
        tone: 'violet',
        kind: 'ready',
        label: 'Pronto',
        detail: `Pronto em ${formatCompactMs(readyMs)}`,
        trackId: 'layer-flow',
        actorId: participant.participantId,
      });
    }
  } else {
    flowSpans.push({
      id: 'flow-timeout',
      startMs: 0,
      endMs: durationMs,
      tone: 'muted',
      style: 'striped',
      label: 'Tempo esgotado (sem envio)',
    });
  }

  // Faixa 2: Digitação & Interações
  const interactionSpans: PlaybackSpan[] = [];
  const interactionKeyframes: PlaybackKeyframe[] = [];

  if (telemetry.granularity === 'keystroke') {
    const typingTimes: number[] = [];

    telemetry.events.forEach((ev, idx) => {
      if (ev.type === 'text_edit') {
        typingTimes.push(ev.timeMs);
      } else if (ev.type === 'paste') {
        interactionKeyframes.push({
          id: `int-paste-${idx}`,
          timeMs: ev.timeMs,
          tone: 'warning',
          kind: 'paste',
          label: `Colagem (${ev.charCount} chars)`,
          detail: ev.text.slice(0, 60).replace(/\s+/g, ' '),
          trackId: 'layer-interactions',
          actorId: participant.participantId,
        });
      } else if (ev.type === 'focus_change' && !ev.focused) {
        interactionKeyframes.push({
          id: `int-blur-${idx}`,
          timeMs: ev.timeMs,
          tone: 'danger',
          kind: 'focus_loss',
          label: 'Saída de foco',
          detail: 'Participante saiu da aba do desafio',
          trackId: 'layer-interactions',
          actorId: participant.participantId,
        });
      } else if (ev.type === 'option_select') {
        interactionKeyframes.push({
          id: `int-opt-${idx}`,
          timeMs: ev.timeMs,
          tone: 'primary',
          kind: 'option_select',
          label: `Selecionou ${ev.optionId}`,
          trackId: 'layer-interactions',
          actorId: participant.participantId,
        });
      } else if (ev.type === 'blank_set') {
        interactionKeyframes.push({
          id: `int-blank-${idx}`,
          timeMs: ev.timeMs,
          tone: 'primary',
          kind: 'blank_set',
          label: `Lacuna #${ev.blankIndex + 1}: "${ev.word}"`,
          trackId: 'layer-interactions',
          actorId: participant.participantId,
        });
      }
    });

    // Agrupa eventos text_edit próximos (<= 1.8s) em rajadas visuais de digitação
    if (typingTimes.length > 0) {
      typingTimes.sort((a, b) => a - b);
      let burstStart = typingTimes[0]!;
      let burstEnd = typingTimes[0]!;
      let burstCount = 1;
      let burstIdx = 0;

      const pushBurst = () => {
        interactionSpans.push({
          id: `burst-${burstIdx}`,
          startMs: burstStart,
          endMs: Math.max(burstStart + 250, burstEnd),
          tone: 'primary',
          style: 'solid',
          label: 'Digitação',
        });
        interactionKeyframes.push({
          id: `int-burst-${burstIdx}`,
          timeMs: burstStart,
          tone: 'primary',
          kind: 'typing_burst',
          label: 'Rajada de digitação',
          detail: `${burstCount} edição(ões)`,
          trackId: 'layer-interactions',
          actorId: participant.participantId,
        });
        burstIdx += 1;
      };

      for (let i = 1; i < typingTimes.length; i++) {
        const t = typingTimes[i]!;
        if (t - burstEnd <= 1800) {
          burstEnd = t;
          burstCount += 1;
        } else {
          pushBurst();
          burstStart = t;
          burstEnd = t;
          burstCount = 1;
        }
      }
      pushBurst();
    }
  } else if (elapsedMs !== null) {
    interactionSpans.push({
      id: 'int-elaboration',
      startMs: 0,
      endMs: elapsedMs,
      tone: 'muted',
      style: 'subtle',
      label: 'Elaboração (somente envio final)',
    });
  }

  // Faixa 3: Execuções & Avaliação
  const evalSpans: PlaybackSpan[] = [];
  const evalKeyframes: PlaybackKeyframe[] = [];

  telemetry.events.forEach((ev, idx) => {
    if (ev.type === 'code_run') {
      const testsLabel = ev.testsPassed
        ? ` (${ev.testsPassed.passed}/${ev.testsPassed.total} testes)`
        : '';
      evalKeyframes.push({
        id: `eval-run-${idx}`,
        timeMs: ev.timeMs,
        tone: ev.status === 'success' ? 'success' : 'danger',
        kind: 'code_run',
        label: ev.status === 'success' ? `Rodou código${testsLabel}` : 'Erro ao executar código',
        detail: ev.output.split('\n')[0],
        trackId: 'layer-eval',
        actorId: participant.participantId,
      });
    }
  });

  if (elapsedMs !== null && answer) {
    evalKeyframes.push({
      id: 'eval-result',
      timeMs: elapsedMs,
      tone: answerTone,
      kind: 'evaluation',
      label:
        answer.grading === 'pending'
          ? 'Aguardando correção'
          : answer.correct
            ? `Correta · ${answer.score} pts`
            : `Incorreta · ${answer.score} pts`,
      detail: answer.explanation ?? undefined,
      trackId: 'layer-eval',
      actorId: participant.participantId,
    });
  }

  const tracks: PlaybackTrack[] = [
    {
      id: 'layer-flow',
      label: 'Fluxo da Fase',
      sublabel: elapsedMs !== null ? `Envio em ${formatCompactMs(elapsedMs)}` : 'Não enviou',
      badge: elapsedMs !== null ? formatCompactMs(elapsedMs) : '—',
      badgeTone: answerTone,
      pinned: true,
      spans: flowSpans,
      keyframes: flowKeyframes,
    },
    {
      id: 'layer-interactions',
      label: 'Digitação & Interações',
      sublabel:
        telemetry.granularity === 'keystroke'
          ? 'Telemetria tecla a tecla'
          : 'Somente submissão final',
      badge: telemetry.granularity === 'keystroke' ? 'Teclas' : 'Resumo',
      badgeTone: telemetry.granularity === 'keystroke' ? 'primary' : 'muted',
      spans: interactionSpans,
      keyframes: interactionKeyframes,
    },
    {
      id: 'layer-eval',
      label: 'Execuções & Avaliação',
      sublabel: `${evalKeyframes.length} evento(s)`,
      badge: answer?.submitted ? `${answer.score} pts` : '0 pts',
      badgeTone: answerTone,
      spans: evalSpans,
      keyframes: evalKeyframes,
    },
  ];

  const allKeyframes = [...flowKeyframes, ...interactionKeyframes, ...evalKeyframes]
    .filter((kf) => kf.kind !== 'evaluation')
    .sort((a, b) => a.timeMs - b.timeMs);
  const allSpans = [...flowSpans, ...interactionSpans, ...evalSpans];
  const idleGaps = detectIdleGaps(allKeyframes, allSpans, durationMs, 2500);

  return { tracks, allKeyframes, idleGaps };
}
