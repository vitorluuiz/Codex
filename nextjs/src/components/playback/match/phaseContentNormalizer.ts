import type { FillSegment, PhaseKind, ReportPhaseAnalysis } from '@/lib/types';

export interface NormalizedQuizOption {
  id: string;
  label: string;
  isCorrect: boolean;
}

export interface NormalizedCodeExample {
  input: string;
  output: string;
}

export interface NormalizedPlaybackPhaseContent {
  kind: PhaseKind;
  question: string;
  options: NormalizedQuizOption[];
  segments: FillSegment[];
  words: string[];
  correctWords: string[];
  starterCode: string;
  examples: NormalizedCodeExample[];
  expectedAnswer: string;
}

const FILL_BLANK_TOKENS = ['___', 'PALAVRA'] as const;
const CODE_INPUT_PREFIXES = ['entrada:', 'input:'] as const;
const CODE_OUTPUT_PREFIXES = ['saida:', 'saída:', 'output:'] as const;

export function splitFillSegmentsFallback(question: string): FillSegment[] {
  const segments: FillSegment[] = [];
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

export function parseCodeExamplesFallback(testCases: string | undefined): NormalizedCodeExample[] {
  const examples: NormalizedCodeExample[] = [];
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

/**
 * Normaliza `ReportPhaseAnalysis` para exibição nos palcos de playback,
 * usando `phase.playbackContent` (Schema v4) quando presente e fallback seguro
 * para relatórios antigos (Schema <= 3) ou mocks.
 */
export function normalizePhaseContent(
  phase: ReportPhaseAnalysis,
): NormalizedPlaybackPhaseContent {
  const pc = phase.playbackContent;

  const options: NormalizedQuizOption[] =
    pc?.options && pc.options.length > 0
      ? pc.options
      : phase.optionDistribution.map((o) => ({
          id: o.optionId,
          label: o.label,
          isCorrect: o.isCorrect,
        }));

  const segments: FillSegment[] =
    pc?.segments && pc.segments.length > 0
      ? pc.segments
      : phase.kind === 'fill'
        ? splitFillSegmentsFallback(phase.question)
        : [];

  const correctWords: string[] =
    pc?.correctWords && pc.correctWords.length > 0
      ? pc.correctWords
      : phase.kind === 'fill' && phase.correctAnswerText && phase.correctAnswerText !== '—'
        ? phase.correctAnswerText.split('·').map((w) => w.trim()).filter(Boolean)
        : [];

  const words: string[] =
    pc?.words && pc.words.length > 0
      ? pc.words
      : Array.from(new Set(correctWords));

  const starterCode =
    pc?.starterCode ??
    (phase.kind === 'code'
      ? 'function solucao(entrada) {\n  // Sua solução aqui\n  return "";\n}'
      : '');

  const examples: NormalizedCodeExample[] =
    pc?.examples && pc.examples.length > 0
      ? pc.examples
      : parseCodeExamplesFallback(pc?.testCases);

  const expectedAnswer =
    pc?.expectedAnswer ??
    (phase.correctAnswerText && phase.correctAnswerText !== '—'
      ? phase.correctAnswerText
      : '');

  return {
    kind: phase.kind,
    question: phase.question,
    options,
    segments,
    words,
    correctWords,
    starterCode,
    examples,
    expectedAnswer,
  };
}
