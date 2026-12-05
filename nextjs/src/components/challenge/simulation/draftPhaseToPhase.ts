import { BLANK_TOKENS } from '@/components/set-editor/phaseKinds';
import type {
  CodeExample,
  CodeLanguage,
  CodePhase,
  FillPhase,
  FillSegment,
  QuizOption,
  QuizPhase,
  TextPhase,
} from '@/lib/types';
import type { ProjectedSimulationPhase, SimulationPhaseInput } from './types';

const INPUT_PREFIXES = ['entrada:', 'input:'];
const OUTPUT_PREFIXES = ['saida:', 'saída:', 'output:'];

const DEFAULT_CODE_LANGUAGES: readonly {
  id: string;
  label: string;
  enabled: boolean;
  extension: string;
}[] = [
  { id: 'js', label: 'JavaScript', enabled: true, extension: 'js' },
  { id: 'py', label: 'Python', enabled: false, extension: 'py' },
];

/** Espelha `PhaseProjection.OptionId` do backend (`o1`, `o2`, ...). */
export function optionIdAt(index: number): string {
  return `o${index + 1}`;
}

export function optionIndexFromId(optionId: string): number | null {
  if (!optionId.startsWith('o') || optionId.length < 2) return null;
  const parsed = Number.parseInt(optionId.slice(1), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed - 1 : null;
}

/**
 * Espelha `PhaseProjection.SplitSegments` do backend:
 * quebra o enunciado nos marcadores `___` ou `PALAVRA`, removendo espaços vazios extras.
 */
export function splitFillSegments(question: string): FillSegment[] {
  const segments: FillSegment[] = [];
  if (!question) return segments;

  let start = 0;
  let blankIndex = 0;
  let cursor = 0;

  while (cursor < question.length) {
    const matchedToken = BLANK_TOKENS.find((token) => question.startsWith(token, cursor));
    if (!matchedToken) {
      cursor += 1;
      continue;
    }

    const preceding = question.slice(start, cursor).trim();
    if (preceding.length > 0) {
      segments.push({ type: 'text', value: preceding });
    }

    segments.push({ type: 'blank', index: blankIndex });
    blankIndex += 1;
    cursor += matchedToken.length;
    start = cursor;
  }

  const trailing = question.slice(start).trim();
  if (trailing.length > 0) {
    segments.push({ type: 'text', value: trailing });
  }

  return segments;
}

function stripPrefix(line: string, prefixes: string[]): string | null {
  const lower = line.toLowerCase();
  const matched = prefixes.find((prefix) => lower.startsWith(prefix));
  return matched ? line.slice(matched.length).trim() : null;
}

/** Espelha `PhaseProjection.ParseExamples` do backend (`Entrada: ... / Saída: ...`). */
export function parseCodeExamples(testCases: string): CodeExample[] {
  if (!testCases.trim()) return [];

  const examples: CodeExample[] = [];
  let pendingInput: string | null = null;

  for (const rawLine of testCases.split('\n')) {
    const line = rawLine.trim();
    const input = stripPrefix(line, INPUT_PREFIXES);
    if (input !== null) {
      if (pendingInput !== null) {
        examples.push({ input: pendingInput, output: '' });
      }
      pendingInput = input;
      continue;
    }

    const output = stripPrefix(line, OUTPUT_PREFIXES);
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
 * Converte um `DraftPhase` para a forma `Phase` consumida pelo `<ChallengeStage>`,
 * aplicando placeholders amigáveis e registrando avisos quando o rascunho ainda está incompleto.
 */
export function projectDraftPhase(
  draft: SimulationPhaseInput,
  setId = 'simulated-set',
): ProjectedSimulationPhase {
  const warnings: string[] = [];

  const base = {
    id: draft.id || 'sim-phase',
    setId,
    name: draft.name.trim() || 'Fase sem título',
    basePoints: draft.basePoints > 0 ? draft.basePoints : 100,
    pointsMultiplier: draft.pointsMultiplier > 0 ? draft.pointsMultiplier : 1,
    timeSeconds: draft.timeSeconds > 0 ? draft.timeSeconds : 45,
    theme: draft.theme || 'default',
    showFeedbackAnimation: draft.showFeedbackAnimation ?? true,
    introSeconds: draft.introSeconds ?? 5,
    introTip: draft.introTip,
    introSound: draft.introSound ?? true,
    introShapes: draft.introShapes ?? true,
  };

  if (!draft.question.trim()) {
    warnings.push('Enunciado em branco');
  }

  switch (draft.kind) {
    case 'quiz': {
      const question = draft.question.trim() || '[Enunciado da pergunta ainda não preenchido]';
      const rawOptions = draft.options.length >= 2 ? draft.options : [...draft.options, '', ''].slice(0, 2);

      if (draft.options.length < 2 || draft.options.some((opt) => !opt.trim())) {
        warnings.push('Alternativas com texto em branco');
      }

      const options: QuizOption[] = rawOptions.map((label, idx) => ({
        id: optionIdAt(idx),
        label: label.trim() || `[Alternativa ${idx + 1}]`,
      }));

      const validCorrect = draft.correctIndexes
        .filter((idx) => idx >= 0 && idx < options.length)
        .sort((a, b) => a - b);

      if (validCorrect.length === 0) {
        warnings.push('Sem alternativa correta marcada (usando a 1ª na simulação)');
      }

      const effectiveCorrectIndexes = validCorrect.length > 0 ? validCorrect : [0];
      const correctOptionId = optionIdAt(effectiveCorrectIndexes[0]);

      const phaseWithoutAnswers: QuizPhase = {
        ...base,
        kind: 'quiz',
        question,
        options,
      };

      const phaseWithAnswers: QuizPhase = {
        ...phaseWithoutAnswers,
        correctOptionId,
        explanation: draft.explanation,
      };

      return {
        draft,
        phaseWithoutAnswers,
        phaseWithAnswers,
        effectiveCorrectIndexes,
        effectiveBlanks: [],
        effectiveStarterCode: '',
        warnings,
      };
    }

    case 'fill': {
      let segments = splitFillSegments(draft.question);
      const hasBlanks = segments.some((s) => s.type === 'blank');

      if (!hasBlanks) {
        warnings.push('Nenhuma lacuna (___) encontrada no enunciado');
        const prefix = draft.question.trim() || 'Complete a lacuna de demonstração:';
        segments = [
          { type: 'text', value: prefix },
          { type: 'blank', index: 0 },
        ];
      }

      const blankCount = segments.filter((s) => s.type === 'blank').length;
      const missingBlankAnswer =
        draft.blanks.length < blankCount ||
        draft.blanks.slice(0, blankCount).some((word) => !word || !word.trim());

      if (missingBlankAnswer) {
        warnings.push('Há lacunas sem palavra correta definida');
      }

      const effectiveBlanks: string[] = Array.from({ length: blankCount }, (_, idx) => {
        const candidate = draft.blanks[idx]?.trim();
        return candidate && candidate.length > 0 ? candidate : `palavra_${idx + 1}`;
      });

      const cleanedWords = draft.words.map((w) => w.trim()).filter(Boolean);
      const wordSet = new Set<string>(cleanedWords);
      for (const answerWord of effectiveBlanks) {
        wordSet.add(answerWord);
      }
      if (wordSet.size < blankCount + 1) {
        wordSet.add('distrator');
      }

      const words = Array.from(wordSet);

      const phaseWithoutAnswers: FillPhase = {
        ...base,
        kind: 'fill',
        segments,
        words,
      };

      const phaseWithAnswers: FillPhase = {
        ...phaseWithoutAnswers,
        correctWords: effectiveBlanks,
        explanation: draft.explanation,
      };

      return {
        draft,
        phaseWithoutAnswers,
        phaseWithAnswers,
        effectiveCorrectIndexes: [],
        effectiveBlanks,
        effectiveStarterCode: '',
        warnings,
      };
    }

    case 'text': {
      const question = draft.question.trim() || '[Pergunta dissertativa ainda não preenchida]';
      if (!draft.expectedAnswer.trim()) {
        warnings.push('Sem resposta esperada (qualquer resposta será aceita na simulação)');
      }

      const phaseWithoutAnswers: TextPhase = {
        ...base,
        kind: 'text',
        question,
        placeholder: draft.placeholder,
      };

      const phaseWithAnswers: TextPhase = {
        ...phaseWithoutAnswers,
        expectedAnswer: draft.expectedAnswer.trim() || undefined,
      };

      return {
        draft,
        phaseWithoutAnswers,
        phaseWithAnswers,
        effectiveCorrectIndexes: [],
        effectiveBlanks: [],
        effectiveStarterCode: '',
        warnings,
      };
    }

    case 'code': {
      const statement = draft.question.trim() || 'Implemente a função solicitada conforme o exemplo.';
      const effectiveStarterCode =
        draft.starterCode.trim().length > 0
          ? draft.starterCode
          : 'function solucao(entrada) {\n  return entrada;\n}\n';

      if (!draft.starterCode.trim()) {
        warnings.push('Sem código inicial definido');
      }
      if (!draft.testCases.trim()) {
        warnings.push('Sem casos de teste definidos');
      }

      const examples = parseCodeExamples(draft.testCases);
      const languages: CodeLanguage[] = DEFAULT_CODE_LANGUAGES.map((lang) => ({
        id: lang.id,
        label: lang.label,
        enabled: lang.enabled,
        starterCode: lang.enabled ? effectiveStarterCode : '',
      }));

      const phaseWithoutAnswers: CodePhase = {
        ...base,
        kind: 'code',
        title: base.name,
        difficulty: draft.difficulty ?? 'medium',
        tags: draft.tags ?? [],
        statement,
        examples,
        languages,
        fileName: 'solucao.js',
      };

      return {
        draft,
        phaseWithoutAnswers,
        phaseWithAnswers: phaseWithoutAnswers,
        effectiveCorrectIndexes: [],
        effectiveBlanks: [],
        effectiveStarterCode,
        warnings,
      };
    }
  }
}
