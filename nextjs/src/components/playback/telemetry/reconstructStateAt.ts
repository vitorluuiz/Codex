import type { ReportParticipantAnswer, ReportPhaseAnalysis } from '@/lib/types';
import type {
  ParticipantPhaseTelemetry,
  PlaybackTelemetryEvent,
  ReconstructedStudentState,
} from './types';

const CHECKPOINT_INTERVAL = 50;

interface TelemetryCheckpoint {
  eventIndex: number;
  timeMs: number;
  state: ReconstructedStudentState;
}

export interface TelemetryTimelineIndex {
  telemetry: ParticipantPhaseTelemetry;
  sortedEvents: PlaybackTelemetryEvent[];
  checkpoints: TelemetryCheckpoint[];
}

function createInitialState(telemetry: ParticipantPhaseTelemetry): ReconstructedStudentState {
  const initialText = telemetry.initialText ?? '';
  const blankCount = Math.max(0, telemetry.blankCount ?? 0);
  return {
    timeMs: 0,
    granularity: telemetry.granularity,
    text: initialText,
    cursorOffset: initialText.length,
    selectionEnd: initialText.length,
    languageId: telemetry.initialLanguageId ?? 'js',
    selectedOptionId: null,
    blanks: Array.from({ length: blankCount }, () => null),
    focused: true,
    lastPaste: null,
    pasteCount: 0,
    focusLossCount: 0,
    runResult: null,
    runCount: 0,
    submitted: false,
    submittedAtMs: null,
    ready: false,
    readyAtMs: null,
    grading: null,
    correct: null,
    score: null,
    givenAnswerText: null,
    explanation: null,
    testsPassed: null,
  };
}

function cloneState(state: ReconstructedStudentState): ReconstructedStudentState {
  return {
    ...state,
    blanks: [...state.blanks],
    lastPaste: state.lastPaste ? { ...state.lastPaste } : null,
    runResult: state.runResult
      ? {
          ...state.runResult,
          testsPassed: state.runResult.testsPassed ? { ...state.runResult.testsPassed } : null,
        }
      : null,
    testsPassed: state.testsPassed ? { ...state.testsPassed } : null,
  };
}

function applyEvent(state: ReconstructedStudentState, event: PlaybackTelemetryEvent): void {
  state.timeMs = event.timeMs;

  switch (event.type) {
    case 'phase_opened': {
      if (event.starterText !== undefined) {
        state.text = event.starterText;
        state.cursorOffset = event.starterText.length;
        state.selectionEnd = event.starterText.length;
      }
      if (event.languageId) {
        state.languageId = event.languageId;
      }
      if (event.blankCount !== undefined && event.blankCount > state.blanks.length) {
        state.blanks = Array.from(
          { length: event.blankCount },
          (_, i) => state.blanks[i] ?? null,
        );
      }
      break;
    }

    case 'text_edit': {
      const safeOffset = Math.max(0, Math.min(state.text.length, event.offset));
      const safeDelete = Math.max(0, Math.min(state.text.length - safeOffset, event.deleteCount));
      state.text =
        state.text.slice(0, safeOffset) +
        event.text +
        state.text.slice(safeOffset + safeDelete);
      const nextCursor = Math.max(0, Math.min(state.text.length, event.cursorOffset));
      state.cursorOffset = nextCursor;
      state.selectionEnd = nextCursor;
      break;
    }

    case 'paste': {
      const safeOffset = Math.max(0, Math.min(state.text.length, event.offset));
      state.text =
        state.text.slice(0, safeOffset) + event.text + state.text.slice(safeOffset);
      const nextCursor = safeOffset + event.text.length;
      state.cursorOffset = nextCursor;
      state.selectionEnd = nextCursor;
      state.pasteCount += 1;
      state.lastPaste = {
        timeMs: event.timeMs,
        offset: safeOffset,
        length: event.text.length,
        charCount: event.charCount,
      };
      break;
    }

    case 'cursor_move': {
      const safeOffset = Math.max(0, Math.min(state.text.length, event.offset));
      state.cursorOffset = safeOffset;
      state.selectionEnd =
        event.selectionEnd !== undefined
          ? Math.max(0, Math.min(state.text.length, event.selectionEnd))
          : safeOffset;
      break;
    }

    case 'language_switch': {
      state.languageId = event.languageId;
      if (event.starterCode !== undefined && state.text.trim().length === 0) {
        state.text = event.starterCode;
        state.cursorOffset = event.starterCode.length;
        state.selectionEnd = event.starterCode.length;
      }
      break;
    }

    case 'code_run': {
      state.runCount += 1;
      state.runResult = {
        timeMs: event.timeMs,
        languageId: event.languageId,
        status: event.status,
        output: event.output,
        testsPassed: event.testsPassed ?? null,
      };
      break;
    }

    case 'option_select': {
      state.selectedOptionId = event.optionId;
      break;
    }

    case 'blank_set': {
      if (event.blankIndex >= state.blanks.length) {
        while (state.blanks.length <= event.blankIndex) {
          state.blanks.push(null);
        }
      }
      state.blanks[event.blankIndex] = event.word;
      break;
    }

    case 'blank_clear': {
      if (event.blankIndex >= 0 && event.blankIndex < state.blanks.length) {
        state.blanks[event.blankIndex] = null;
      }
      break;
    }

    case 'focus_change': {
      if (!event.focused && state.focused) {
        state.focusLossCount += 1;
      }
      state.focused = event.focused;
      break;
    }

    case 'submitted': {
      state.submitted = true;
      state.submittedAtMs = event.timeMs;
      state.grading = event.grading;
      state.correct = event.correct;
      state.score = event.score;
      state.givenAnswerText = event.givenAnswerText ?? state.givenAnswerText;
      state.explanation = event.explanation ?? null;
      if (event.testsPassed !== undefined) {
        state.testsPassed = event.testsPassed;
      }

      const ans = event.answer;
      if (ans) {
        if (ans.optionId) {
          state.selectedOptionId = ans.optionId;
        }
        if (Array.isArray(ans.blanks)) {
          state.blanks = [...ans.blanks];
        }
        if (typeof ans.source === 'string') {
          state.text = ans.source;
          state.cursorOffset = ans.source.length;
          state.selectionEnd = ans.source.length;
        } else if (typeof ans.value === 'string') {
          state.text = ans.value;
          state.cursorOffset = ans.value.length;
          state.selectionEnd = ans.value.length;
        }
        if (ans.languageId) {
          state.languageId = ans.languageId;
        }
      } else if (event.givenAnswerText && state.text.length === 0) {
        state.text = event.givenAnswerText;
        state.cursorOffset = event.givenAnswerText.length;
        state.selectionEnd = event.givenAnswerText.length;
      }
      break;
    }

    case 'ready': {
      state.ready = true;
      state.readyAtMs = event.timeMs;
      break;
    }
  }
}

/**
 * Constrói um índice com checkpoints imutáveis a cada 50 eventos para que o
 * scrubbing contínuo a 60fps seja O(1) amortizado.
 */
export function buildTelemetryIndex(
  telemetry: ParticipantPhaseTelemetry,
): TelemetryTimelineIndex {
  const sortedEvents = [...telemetry.events].sort((a, b) => a.timeMs - b.timeMs);
  const checkpoints: TelemetryCheckpoint[] = [];
  const state = createInitialState(telemetry);

  for (let i = 0; i < sortedEvents.length; i++) {
    const ev = sortedEvents[i]!;
    applyEvent(state, ev);
    if ((i + 1) % CHECKPOINT_INTERVAL === 0) {
      checkpoints.push({
        eventIndex: i,
        timeMs: ev.timeMs,
        state: cloneState(state),
      });
    }
  }

  return { telemetry, sortedEvents, checkpoints };
}

/**
 * Reconstrói deterministicamente o estado do aluno no instante `timeMs`.
 * Aceita tanto `TelemetryTimelineIndex` (O(1) com checkpoints) quanto
 * `ParticipantPhaseTelemetry` diretamente.
 */
export function reconstructStateAt(
  source: TelemetryTimelineIndex | ParticipantPhaseTelemetry,
  timeMs: number,
): ReconstructedStudentState {
  const index = 'checkpoints' in source ? source : buildTelemetryIndex(source);
  const targetMs = Math.max(0, timeMs);

  let state = createInitialState(index.telemetry);
  let startIdx = 0;

  // Busca binária do último checkpoint com timeMs <= targetMs
  if (index.checkpoints.length > 0) {
    let lo = 0;
    let hi = index.checkpoints.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (index.checkpoints[mid]!.timeMs <= targetMs) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best >= 0) {
      const cp = index.checkpoints[best]!;
      state = cloneState(cp.state);
      startIdx = cp.eventIndex + 1;
    }
  }

  for (let i = startIdx; i < index.sortedEvents.length; i++) {
    const ev = index.sortedEvents[i]!;
    if (ev.timeMs > targetMs) break;
    applyEvent(state, ev);
  }

  state.timeMs = targetMs;
  return state;
}

/**
 * Sintetiza automaticamente o fluxo de telemetria `submission_only` a partir de
 * `ReportParticipantAnswer` quando não há telemetria tecla-a-tecla gravada.
 */
export function buildSubmissionOnlyTelemetry(
  phase: ReportPhaseAnalysis,
  participantId: string,
  answer: ReportParticipantAnswer | undefined,
): ParticipantPhaseTelemetry {
  const events: PlaybackTelemetryEvent[] = [];
  const starterCode = phase.playbackContent?.starterCode ?? '';
  const blankCount =
    phase.playbackContent?.correctWords?.length ??
    phase.playbackContent?.segments?.filter((s) => s.type === 'blank').length ??
    0;

  events.push({
    type: 'phase_opened',
    timeMs: 0,
    starterText: phase.kind === 'code' ? starterCode : '',
    languageId: answer?.rawAnswer?.languageId ?? 'js',
    blankCount,
  });

  if (answer && answer.submitted) {
    const submitMs =
      answer.elapsedMs ??
      Math.max(0, Math.round((answer.elapsedSeconds ?? 0) * 1000));

    events.push({
      type: 'submitted',
      timeMs: submitMs,
      answer: answer.rawAnswer ?? null,
      grading: answer.grading,
      correct: answer.correct,
      score: answer.score,
      givenAnswerText: answer.givenAnswerText,
      explanation: answer.explanation,
      testsPassed: answer.testsPassed ?? null,
    });

    if (answer.readyElapsedMs !== null && answer.readyElapsedMs !== undefined) {
      events.push({
        type: 'ready',
        timeMs: Math.max(submitMs, answer.readyElapsedMs),
      });
    }
  }

  return {
    participantId,
    phaseId: phase.phaseId,
    kind: phase.kind,
    granularity: 'submission_only',
    initialText: phase.kind === 'code' ? starterCode : '',
    initialLanguageId: answer?.rawAnswer?.languageId ?? 'js',
    blankCount,
    events,
  };
}
