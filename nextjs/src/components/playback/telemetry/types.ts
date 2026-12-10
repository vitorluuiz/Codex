import type { PhaseKind, ReportRawAnswerPayload } from '@/lib/types';

export type TelemetryGranularity = 'submission_only' | 'keystroke';

export interface TelemetryPhaseOpenedEvent {
  type: 'phase_opened';
  timeMs: number;
  starterText?: string;
  languageId?: string;
  blankCount?: number;
}

export interface TelemetryTextEditEvent {
  type: 'text_edit';
  timeMs: number;
  op: 'insert' | 'delete' | 'replace';
  offset: number;
  deleteCount: number;
  text: string;
  cursorOffset: number;
}

export interface TelemetryPasteEvent {
  type: 'paste';
  timeMs: number;
  offset: number;
  text: string;
  charCount: number;
}

export interface TelemetryCursorMoveEvent {
  type: 'cursor_move';
  timeMs: number;
  offset: number;
  selectionEnd?: number;
}

export interface TelemetryLanguageSwitchEvent {
  type: 'language_switch';
  timeMs: number;
  languageId: string;
  starterCode?: string;
}

export interface TelemetryCodeRunEvent {
  type: 'code_run';
  timeMs: number;
  languageId: string;
  status: 'success' | 'error';
  output: string;
  testsPassed?: { passed: number; total: number } | null;
}

export interface TelemetryOptionSelectEvent {
  type: 'option_select';
  timeMs: number;
  optionId: string;
}

export interface TelemetryBlankSetEvent {
  type: 'blank_set';
  timeMs: number;
  blankIndex: number;
  word: string;
}

export interface TelemetryBlankClearEvent {
  type: 'blank_clear';
  timeMs: number;
  blankIndex: number;
}

export interface TelemetryFocusChangeEvent {
  type: 'focus_change';
  timeMs: number;
  focused: boolean;
}

export interface TelemetrySubmittedEvent {
  type: 'submitted';
  timeMs: number;
  answer: ReportRawAnswerPayload | null;
  grading: 'graded' | 'pending' | 'unanswered';
  correct: boolean | null;
  score: number;
  givenAnswerText?: string;
  explanation?: string | null;
  testsPassed?: { passed: number; total: number } | null;
}

export interface TelemetryReadyEvent {
  type: 'ready';
  timeMs: number;
}

export type PlaybackTelemetryEvent =
  | TelemetryPhaseOpenedEvent
  | TelemetryTextEditEvent
  | TelemetryPasteEvent
  | TelemetryCursorMoveEvent
  | TelemetryLanguageSwitchEvent
  | TelemetryCodeRunEvent
  | TelemetryOptionSelectEvent
  | TelemetryBlankSetEvent
  | TelemetryBlankClearEvent
  | TelemetryFocusChangeEvent
  | TelemetrySubmittedEvent
  | TelemetryReadyEvent;

export interface ParticipantPhaseTelemetry {
  participantId: string;
  phaseId: string;
  kind: PhaseKind;
  granularity: TelemetryGranularity;
  initialText?: string;
  initialLanguageId?: string;
  blankCount?: number;
  events: PlaybackTelemetryEvent[];
}

export interface ReconstructedPasteHighlight {
  timeMs: number;
  offset: number;
  length: number;
  charCount: number;
}

export interface ReconstructedCodeRun {
  timeMs: number;
  languageId: string;
  status: 'success' | 'error';
  output: string;
  testsPassed: { passed: number; total: number } | null;
}

export interface ReconstructedStudentState {
  timeMs: number;
  granularity: TelemetryGranularity;
  text: string;
  cursorOffset: number;
  selectionEnd: number;
  languageId: string;
  selectedOptionId: string | null;
  blanks: (string | null)[];
  focused: boolean;
  lastPaste: ReconstructedPasteHighlight | null;
  pasteCount: number;
  focusLossCount: number;
  runResult: ReconstructedCodeRun | null;
  runCount: number;
  submitted: boolean;
  submittedAtMs: number | null;
  ready: boolean;
  readyAtMs: number | null;
  grading: 'graded' | 'pending' | 'unanswered' | null;
  correct: boolean | null;
  score: number | null;
  givenAnswerText: string | null;
  explanation: string | null;
  testsPassed: { passed: number; total: number } | null;
}
