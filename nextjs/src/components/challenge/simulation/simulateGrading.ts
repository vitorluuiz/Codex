import type { AnswerPayload, CodePhase, CodeRunResult, Submission } from '@/lib/types';
import { optionIdAt, optionIndexFromId } from './draftPhaseToPhase';
import type { ProjectedSimulationPhase } from './types';

const PT_STOPWORDS = new Set([
  'para',
  'como',
  'porque',
  'quando',
  'entre',
  'sobre',
  'pela',
  'pelo',
  'pelos',
  'pelas',
  'isso',
  'esta',
  'este',
  'essa',
  'esse',
  'sao',
  'mais',
  'muito',
  'pode',
  'podem',
  'deve',
  'devem',
  'seria',
  'qual',
  'quais',
  'onde',
  'cada',
  'todos',
  'todas',
  'mesmo',
  'mesma',
  'seus',
  'suas',
  'dele',
  'dela',
  'eles',
  'elas',
  'entao',
  'assim',
  'tambem',
  'apenas',
  'sendo',
  'fazer',
  'feito',
  'forma',
  'parte',
  'atraves',
  'durante',
  'depois',
  'antes',
]);

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeCode(source: string): string {
  return source.replace(/\r\n/g, '\n').trim();
}

/**
 * Espelha `PhaseGrading.Score` do backend:
 * `round(basePoints × pointsMultiplier × accuracy × (0.5 + 0.5 × remaining / timeSeconds))`.
 */
export function calculatePhaseScore(
  basePoints: number,
  pointsMultiplier: number,
  accuracy: number,
  secondsRemaining: number,
  timeSeconds: number,
): number {
  if (accuracy <= 0) return 0;
  const safeTotal = Math.max(timeSeconds, 1);
  const clampedRemaining = Math.max(0, Math.min(safeTotal, secondsRemaining));
  const timeBonus = 0.5 + (0.5 * clampedRemaining) / safeTotal;
  return Math.round(basePoints * pointsMultiplier * accuracy * timeBonus);
}

/** Extrai palavras-chave relevantes de um texto esperado em português. */
export function extractKeywords(expectedAnswer: string, explicitKeywords?: string[]): string[] {
  if (explicitKeywords && explicitKeywords.length > 0) {
    return Array.from(
      new Set(explicitKeywords.map((kw) => normalizeText(kw.trim())).filter(Boolean)),
    );
  }

  const tokens = normalizeText(expectedAnswer)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4 && !PT_STOPWORDS.has(word));

  return Array.from(new Set(tokens));
}

function matchesKeyword(normalizedAnswer: string, answerTokens: string[], keyword: string): boolean {
  if (normalizedAnswer.includes(keyword)) return true;
  if (keyword.length >= 6) {
    const stem = keyword.slice(0, Math.max(5, keyword.length - 2));
    return answerTokens.some((token) => token.startsWith(stem));
  }
  return false;
}

/** Executa código JS alterado pelo usuário num Web Worker isolado com timeout curto. */
async function evaluateEditedJsInWorker(
  source: string,
  examples: { input: string; output: string }[],
): Promise<CodeRunResult> {
  const total = Math.max(examples.length, 1);

  try {
    // Validação rápida de sintaxe antes de criar o Worker
    new Function(source);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      status: 'error',
      output: `Erro de sintaxe: ${message}`,
      testsPassed: { passed: 0, total },
    };
  }

  if (examples.length === 0) {
    return {
      status: 'success',
      output: 'Código validado sintaticamente (fase sem casos de teste configurados).',
      testsPassed: { passed: 1, total: 1 },
    };
  }

  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return {
      status: 'error',
      output: 'O código foi modificado em relação ao modelo e difere da solução esperada.',
      testsPassed: { passed: 0, total },
    };
  }

  const fnMatch =
    source.match(/function\s+([A-Za-z_$][\w$]*)/) ??
    source.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
  const fnName = fnMatch?.[1] ?? 'solucao';

  const workerScript = `
    self.fetch = undefined;
    self.XMLHttpRequest = undefined;
    self.WebSocket = undefined;

    function parseInput(raw) {
      const trimmed = raw.trim();
      try { return [JSON.parse(trimmed)]; } catch {}
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) return [trimmed];
      if (trimmed.includes(',')) {
        try { return JSON.parse('[' + trimmed + ']'); } catch {}
      }
      return [trimmed];
    }

    function formatValue(val) {
      if (typeof val === 'string') return val;
      try { return JSON.stringify(val); } catch { return String(val); }
    }

    self.onmessage = function(e) {
      const { source, fnName, examples } = e.data;
      const logs = [];
      const customConsole = {
        log: (...args) => logs.push(args.map(formatValue).join(' ')),
        error: (...args) => logs.push(args.map(formatValue).join(' ')),
        warn: (...args) => logs.push(args.map(formatValue).join(' ')),
      };

      try {
        const factory = new Function('console', source + '\\n; return typeof ' + fnName + ' === "function" ? ' + fnName + ' : null;');
        const fn = factory(customConsole);
        if (!fn) {
          self.postMessage({
            status: 'error',
            output: 'Função "' + fnName + '" não encontrada no editor.',
            testsPassed: { passed: 0, total: examples.length }
          });
          return;
        }

        let passed = 0;
        const lines = [];
        for (let i = 0; i < examples.length; i++) {
          const ex = examples[i];
          const args = parseInput(ex.input);
          const actual = fn(...args);
          const actualStr = formatValue(actual).trim();
          const expectedStr = ex.output.trim();
          const unquotedExpected = expectedStr.replace(/^['"]|['"]$/g, '');
          const ok = expectedStr === '' || actualStr === expectedStr || String(actual).trim() === unquotedExpected;
          if (ok) passed++;
          lines.push((ok ? '✓' : '✗') + ' Caso ' + (i + 1) + ': esperado ' + (expectedStr || '(qualquer)') + ' · obtido ' + actualStr);
        }

        if (logs.length > 0) {
          lines.unshift('Logs: ' + logs.join(' | '));
        }

        self.postMessage({
          status: passed === examples.length ? 'success' : 'error',
          output: lines.join('\\n'),
          testsPassed: { passed, total: examples.length }
        });
      } catch (err) {
        self.postMessage({
          status: 'error',
          output: 'Erro em tempo de execução: ' + (err && err.message ? err.message : String(err)),
          testsPassed: { passed: 0, total: examples.length }
        });
      }
    };
  `;

  return new Promise<CodeRunResult>((resolve) => {
    let settled = false;
    const blob = new Blob([workerScript], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    const cleanup = () => {
      URL.revokeObjectURL(url);
      worker.terminate();
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        status: 'error',
        output: 'Tempo limite excedido (750ms) — verifique possíveis loops infinitos.',
        testsPassed: { passed: 0, total },
      });
    }, 750);

    worker.onmessage = (event: MessageEvent<CodeRunResult>) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(event.data);
    };

    worker.onerror = (event) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve({
        status: 'error',
        output: event.message || 'Erro ao executar código na simulação.',
        testsPassed: { passed: 0, total },
      });
    };

    worker.postMessage({ source, fnName, examples });
  });
}

/**
 * Simula o botão "Rodar" de `CodePlayer`:
 * - Se o código estiver idêntico ao código-modelo inicial, aprova todos os casos de teste.
 * - Caso tenha sido alterado, avalia no Worker isolado.
 */
export async function simulateRunCode(
  projected: ProjectedSimulationPhase,
  _languageId: string,
  source: string,
): Promise<CodeRunResult> {
  await new Promise((r) => setTimeout(r, 220));

  const codePhase = projected.phaseWithoutAnswers as CodePhase;
  const examples = codePhase.examples;
  const total = Math.max(examples.length, 3);

  if (!source.trim()) {
    return {
      status: 'error',
      output: 'O editor está vazio. Escreva uma solução antes de rodar.',
      testsPassed: { passed: 0, total },
    };
  }

  if (normalizeCode(source) === normalizeCode(projected.effectiveStarterCode)) {
    const lines =
      examples.length > 0
        ? examples.map(
            (ex, idx) => `✓ Caso ${idx + 1}: Entrada ${ex.input} → Saída ${ex.output || 'OK'}`,
          )
        : [
            '✓ Caso 1: Entrada padrão → Saída esperada',
            '✓ Caso 2: Caso de borda → Saída esperada',
            '✓ Caso 3: Performance → OK (2ms)',
          ];

    return {
      status: 'success',
      output: `${lines.join('\n')}\n\nTodos os ${total} testes passaram!`,
      testsPassed: { passed: total, total },
    };
  }

  return evaluateEditedJsInWorker(source, examples);
}

/** Corrige uma submissão offline para qualquer um dos 4 tipos de fase. */
export async function simulateGradeSubmission(
  projected: ProjectedSimulationPhase,
  answer: AnswerPayload,
  elapsedSeconds: number,
  effectiveSecondsRemaining: number,
): Promise<Submission> {
  const { draft, phaseWithoutAnswers } = projected;
  const baseSubmission = {
    id: `sim-sub-${Date.now()}`,
    phaseId: phaseWithoutAnswers.id,
    participantId: 'sim-me',
    answer,
    submittedAt: new Date().toISOString(),
    elapsedSeconds,
    grading: 'graded' as const,
  };

  if (draft.kind === 'quiz' && answer.kind === 'quiz') {
    const chosenIndex = optionIndexFromId(answer.optionId);
    const correct = chosenIndex !== null && projected.effectiveCorrectIndexes.includes(chosenIndex);
    const score = calculatePhaseScore(
      phaseWithoutAnswers.basePoints,
      phaseWithoutAnswers.pointsMultiplier,
      correct ? 1 : 0,
      effectiveSecondsRemaining,
      phaseWithoutAnswers.timeSeconds,
    );

    return {
      ...baseSubmission,
      correct,
      score,
      explanation: draft.explanation ?? null,
      aiSuggestions: null,
      testsPassed: null,
    };
  }

  if (draft.kind === 'fill' && answer.kind === 'fill') {
    const expected = projected.effectiveBlanks;
    const given = answer.blanks;
    const correct =
      given.length === expected.length &&
      expected.every(
        (word, idx) => (given[idx] ?? '').trim().toLowerCase() === word.trim().toLowerCase(),
      );

    const score = calculatePhaseScore(
      phaseWithoutAnswers.basePoints,
      phaseWithoutAnswers.pointsMultiplier,
      correct ? 1 : 0,
      effectiveSecondsRemaining,
      phaseWithoutAnswers.timeSeconds,
    );

    return {
      ...baseSubmission,
      correct,
      score,
      explanation: draft.explanation ?? null,
      aiSuggestions: null,
      testsPassed: null,
    };
  }

  if (draft.kind === 'text' && answer.kind === 'text') {
    const keywords = extractKeywords(draft.expectedAnswer, draft.keywords);
    const normalizedInput = normalizeText(answer.value);
    const inputTokens = normalizedInput.split(/[^a-z0-9]+/).filter(Boolean);

    let correct = false;
    let accuracy = 0;
    let explanation: string;

    if (keywords.length === 0) {
      correct = answer.value.trim().length >= 3;
      accuracy = correct ? 1 : 0;
      explanation =
        draft.explanation ??
        'Simulação: como a fase ainda não tem resposta de referência preenchida, sua resposta foi aceita.';
    } else {
      const matched = keywords.filter((kw) => matchesKeyword(normalizedInput, inputTokens, kw));
      const requiredCount =
        keywords.length <= 2 ? 1 : Math.max(1, Math.ceil(keywords.length * 0.4));
      correct = matched.length >= requiredCount;
      accuracy = correct ? Math.max(0.8, matched.length / keywords.length) : 0;

      if (correct) {
        explanation =
          draft.explanation ??
          `Boa resposta! Você contemplou os pontos principais esperados (${matched.slice(0, 4).join(', ')}).`;
      } else {
        const missing = keywords.filter((kw) => !matched.includes(kw)).slice(0, 4);
        explanation = `Sua resposta não contemplou conceitos-chave esperados (como: ${missing.join(', ')}). Referência: ${draft.expectedAnswer}`;
      }
    }

    const score = calculatePhaseScore(
      phaseWithoutAnswers.basePoints,
      phaseWithoutAnswers.pointsMultiplier,
      accuracy,
      effectiveSecondsRemaining,
      phaseWithoutAnswers.timeSeconds,
    );

    return {
      ...baseSubmission,
      correct,
      score,
      explanation,
      aiSuggestions: null,
      testsPassed: null,
    };
  }

  if (draft.kind === 'code' && answer.kind === 'code') {
    const runOutcome = await simulateRunCode(projected, answer.languageId, answer.source);
    const passed = runOutcome.testsPassed?.passed ?? 0;
    const total = Math.max(runOutcome.testsPassed?.total ?? 1, 1);
    const correct = runOutcome.status === 'success' && passed === total;
    const accuracy = correct ? 1 : passed / total;

    const score = calculatePhaseScore(
      phaseWithoutAnswers.basePoints,
      phaseWithoutAnswers.pointsMultiplier,
      accuracy,
      effectiveSecondsRemaining,
      phaseWithoutAnswers.timeSeconds,
    );

    const aiSuggestions =
      draft.aiSuggestions ??
      (correct
        ? [
            {
              title: 'Clareza e legibilidade',
              body: 'Solução enxuta e direta — passou em todos os casos de teste na primeira verificação.',
            },
          ]
        : [
            {
              title: 'Revise os casos de teste',
              body: `Sua solução passou em ${passed} de ${total} verificações. Use o botão "Rodar" para inspecionar a saída do console ou restaure o modelo inicial.`,
            },
          ]);

    return {
      ...baseSubmission,
      correct,
      score,
      explanation: draft.explanation ?? null,
      aiSuggestions,
      testsPassed: { passed, total },
    };
  }

  return {
    ...baseSubmission,
    correct: false,
    score: 0,
    explanation: null,
    aiSuggestions: null,
    testsPassed: null,
  };
}

/** Rótulo da resposta correta exibido em `CollectiveFeedbackScreen` (espelha `PhaseGrading.CorrectAnswerLabel`). */
export function getCorrectAnswerLabel(projected: ProjectedSimulationPhase): string | null {
  const { draft, phaseWithoutAnswers } = projected;
  switch (draft.kind) {
    case 'quiz': {
      if (phaseWithoutAnswers.kind !== 'quiz') return null;
      return projected.effectiveCorrectIndexes
        .map((idx) => phaseWithoutAnswers.options[idx]?.label)
        .filter(Boolean)
        .join(' / ');
    }
    case 'fill':
      return projected.effectiveBlanks.join(' / ');
    case 'text':
      return draft.expectedAnswer.trim() || null;
    case 'code':
      return null;
  }
}

/** Gera uma submissão sintética de exemplo quando o autor pula direto para a tela de Feedback no editor. */
export function createSyntheticSubmission(projected: ProjectedSimulationPhase): Submission {
  const { draft, phaseWithoutAnswers } = projected;
  const maxScore = Math.round(phaseWithoutAnswers.basePoints * phaseWithoutAnswers.pointsMultiplier);

  let answer: AnswerPayload;
  switch (draft.kind) {
    case 'quiz':
      answer = { kind: 'quiz', optionId: optionIdAt(projected.effectiveCorrectIndexes[0] ?? 0) };
      break;
    case 'fill':
      answer = { kind: 'fill', blanks: projected.effectiveBlanks };
      break;
    case 'text':
      answer = {
        kind: 'text',
        value: draft.expectedAnswer.trim() || 'Resposta demonstrativa do participante.',
      };
      break;
    case 'code':
      answer = {
        kind: 'code',
        languageId: 'js',
        source: projected.effectiveStarterCode,
      };
      break;
  }

  const exampleCount =
    phaseWithoutAnswers.kind === 'code' ? Math.max(phaseWithoutAnswers.examples.length, 3) : 0;

  return {
    id: `sim-preview-${phaseWithoutAnswers.id}`,
    phaseId: phaseWithoutAnswers.id,
    participantId: 'sim-me',
    answer,
    submittedAt: new Date().toISOString(),
    elapsedSeconds: 8,
    grading: 'graded',
    correct: true,
    score: maxScore,
    explanation:
      draft.explanation ??
      (draft.kind === 'text'
        ? 'Prévia de avaliação da IA com pontuação máxima.'
        : null),
    aiSuggestions:
      draft.kind === 'code'
        ? (draft.aiSuggestions ?? [
            {
              title: 'Boa estruturação',
              body: 'A função passou em todos os casos de teste sem efeitos colaterais.',
            },
          ])
        : null,
    testsPassed:
      draft.kind === 'code' ? { passed: exampleCount, total: exampleCount } : null,
  };
}
