import type {
  ParticipantPhaseTelemetry,
  PlaybackTelemetryEvent,
} from '@/components/playback/telemetry';

/**
 * Helper que gera uma sequência realista de eventos `text_edit` caractere a caractere
 * a partir de um texto alvo, permitindo validar o redutor de telemetria no Dev Preview.
 */
function generateTypingEvents(
  startMs: number,
  initialOffset: number,
  text: string,
  stepMs = 110,
): { events: PlaybackTelemetryEvent[]; endMs: number; endOffset: number } {
  const events: PlaybackTelemetryEvent[] = [];
  let cursor = initialOffset;
  let t = startMs;

  for (const ch of text) {
    events.push({
      type: 'text_edit',
      timeMs: t,
      op: 'insert',
      offset: cursor,
      deleteCount: 0,
      text: ch,
      cursorOffset: cursor + ch.length,
    });
    cursor += ch.length;
    t += ch === '\n' ? stepMs * 2 : stepMs;
  }

  return { events, endMs: t, endOffset: cursor };
}

const CODE_STARTER = 'function solucao(entrada) {\n  \n}';
const CODE_TYPED_PART1 = 'let rev = "";\n  for (let i = entrada.length - 1; i >= 0; i--) {\n    rev += entrda[i];';
const CODE_TYPED_FIX = 'ada[i];';
const CODE_PASTED_BLOCK = '\n  }\n  return rev;';

function buildCodeKeystrokeTelemetry(): ParticipantPhaseTelemetry {
  const events: PlaybackTelemetryEvent[] = [
    {
      type: 'phase_opened',
      timeMs: 0,
      starterText: CODE_STARTER,
      languageId: 'js',
    },
  ];

  // Posiciona cursor dentro da função (após "function solucao(entrada) {\n  ")
  const insertStart = 'function solucao(entrada) {\n  '.length;
  events.push({ type: 'cursor_move', timeMs: 1800, offset: insertStart });

  // Digitação inicial até um erro de digitação intencional ("entrda[i];")
  const part1 = generateTypingEvents(2200, insertStart, CODE_TYPED_PART1, 130);
  events.push(...part1.events);

  // Primeira execução com erro (ReferenceError: entrda is not defined)
  const firstRunMs = part1.endMs + 900;
  events.push({
    type: 'code_run',
    timeMs: firstRunMs,
    languageId: 'js',
    status: 'error',
    output: 'ReferenceError: entrda is not defined\n    at solucao (solucao.js:3:12)',
    testsPassed: { passed: 0, total: 3 },
  });

  // Backspace corrigindo "da[i];" (6 caracteres) -> "ada[i];"
  let cursor = part1.endOffset;
  let t = firstRunMs + 1400;
  for (let i = 0; i < 6; i++) {
    cursor -= 1;
    events.push({
      type: 'text_edit',
      timeMs: t,
      op: 'delete',
      offset: cursor,
      deleteCount: 1,
      text: '',
      cursorOffset: cursor,
    });
    t += 120;
  }

  const fix = generateTypingEvents(t + 150, cursor, CODE_TYPED_FIX, 125);
  events.push(...fix.events);

  // Saída de foco breve + Colagem (paste) do fechamento do loop
  const blurMs = fix.endMs + 1200;
  events.push({ type: 'focus_change', timeMs: blurMs, focused: false });
  events.push({ type: 'focus_change', timeMs: blurMs + 1800, focused: true });

  const pasteMs = blurMs + 2200;
  events.push({
    type: 'paste',
    timeMs: pasteMs,
    offset: fix.endOffset,
    text: CODE_PASTED_BLOCK,
    charCount: CODE_PASTED_BLOCK.length,
  });

  // Segunda execução bem-sucedida
  const secondRunMs = pasteMs + 1600;
  events.push({
    type: 'code_run',
    timeMs: secondRunMs,
    languageId: 'js',
    status: 'success',
    output: '✓ Teste 1 (codex -> xedoc) passou\n✓ Teste 2 (algoritmo -> omtirogla) passou\n✓ Teste 3 ("" -> "") passou',
    testsPassed: { passed: 3, total: 3 },
  });

  const finalSource =
    'function solucao(entrada) {\n  let rev = "";\n  for (let i = entrada.length - 1; i >= 0; i--) {\n    rev += entrada[i];\n  }\n  return rev;\n}';

  events.push({
    type: 'submitted',
    timeMs: 32000,
    answer: { kind: 'code', languageId: 'js', source: finalSource },
    grading: 'graded',
    correct: true,
    score: 95,
    givenAnswerText: 'function reverse(s) { let r = ""; ... }',
    explanation: 'Solução iterativa O(n) validada em todos os casos de teste.',
    testsPassed: { passed: 3, total: 3 },
  });

  events.push({ type: 'ready', timeMs: 35200 });

  return {
    participantId: 'p-1',
    phaseId: 'phase-3-code',
    kind: 'code',
    granularity: 'keystroke',
    initialText: CODE_STARTER,
    initialLanguageId: 'js',
    events,
  };
}

function buildTextKeystrokeTelemetry(): ParticipantPhaseTelemetry {
  const events: PlaybackTelemetryEvent[] = [
    { type: 'phase_opened', timeMs: 0, starterText: '' },
  ];

  const intro = generateTypingEvents(
    2500,
    0,
    'Threads pertencem ao mesmo processo e compartilham heap e variáveis globais, ',
    95,
  );
  events.push(...intro.events);

  // Colagem de trecho complementar
  const pasted = 'enquanto processos possuem espaços de endereçamento isolados pelo sistema operacional.';
  const pasteMs = intro.endMs + 2200;
  events.push({
    type: 'paste',
    timeMs: pasteMs,
    offset: intro.endOffset,
    text: pasted,
    charCount: pasted.length,
  });

  const fullText =
    'Threads pertencem ao mesmo processo e compartilham heap e variáveis globais, enquanto processos possuem espaços de endereçamento isolados pelo sistema operacional.';

  events.push({
    type: 'submitted',
    timeMs: 26000,
    answer: { kind: 'text', value: fullText },
    grading: 'graded',
    correct: true,
    score: 80,
    givenAnswerText: fullText,
    explanation: 'Explicou corretamente o compartilhamento de memória entre threads vs isolamento entre processos.',
  });

  return {
    participantId: 'p-1',
    phaseId: 'phase-4-text',
    kind: 'text',
    granularity: 'keystroke',
    initialText: '',
    events,
  };
}

function buildFillKeystrokeTelemetry(): ParticipantPhaseTelemetry {
  return {
    participantId: 'p-1',
    phaseId: 'phase-2-fill',
    kind: 'fill',
    granularity: 'keystroke',
    blankCount: 1,
    events: [
      { type: 'phase_opened', timeMs: 0, blankCount: 1 },
      { type: 'blank_set', timeMs: 4200, blankIndex: 0, word: 'FIFO' },
      { type: 'blank_clear', timeMs: 8100, blankIndex: 0 },
      { type: 'blank_set', timeMs: 10400, blankIndex: 0, word: 'LIFO' },
      {
        type: 'submitted',
        timeMs: 14000,
        answer: { kind: 'fill', blanks: ['LIFO'] },
        grading: 'graded',
        correct: true,
        score: 100,
        givenAnswerText: 'LIFO',
      },
    ],
  };
}

function buildQuizKeystrokeTelemetry(): ParticipantPhaseTelemetry {
  return {
    participantId: 'p-1',
    phaseId: 'phase-1-quiz',
    kind: 'quiz',
    granularity: 'keystroke',
    events: [
      { type: 'phase_opened', timeMs: 0 },
      { type: 'option_select', timeMs: 6500, optionId: 'opt-2' },
      { type: 'option_select', timeMs: 10200, optionId: 'opt-1' },
      {
        type: 'submitted',
        timeMs: 12000,
        answer: { kind: 'quiz', optionId: 'opt-1' },
        grading: 'graded',
        correct: true,
        score: 100,
        givenAnswerText: 'O(1) tempo constante',
      },
    ],
  };
}

/**
 * Telemetria sintética rica (tecla a tecla, paste, code_run, focus_change, blank_set)
 * indexada por `${participantId}:${phaseId}` para validação no Dev Preview.
 */
export const MOCK_DEV_PLAYBACK_TELEMETRY: Record<string, ParticipantPhaseTelemetry> = {
  'p-1:phase-1-quiz': buildQuizKeystrokeTelemetry(),
  'p-1:phase-2-fill': buildFillKeystrokeTelemetry(),
  'p-1:phase-3-code': buildCodeKeystrokeTelemetry(),
  'p-1:phase-4-text': buildTextKeystrokeTelemetry(),
};
