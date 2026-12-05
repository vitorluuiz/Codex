import type {
  AiSuggestion,
  DraftPhase,
  Phase,
  PhaseComparison,
  PlayerScoreboard,
  PodiumEntry,
  Submission,
} from '@/lib/types';
import type { ChallengeScreen } from '../types';

/**
 * Fluxo de navegação da simulação:
 * - `full`: percorre o ciclo completo (Intro opcional → Desafio → Espera rápida → Feedback Individual → Comparação Coletiva → Próxima fase / Pódio).
 * - `single-direct`: focado em 1 fase rápida (Desafio → Feedback Individual → Reiniciar), ideal para os slides do carrossel.
 */
export type SimulationFlowMode = 'full' | 'single-direct';

/** Metadados opcionais para enriquecer fases demonstrativas (ex.: Landing Page). */
export interface SimulationPhaseExtra {
  /** Explicação exibida no bloco de feedback individual ao corrigir. */
  explanation?: string;
  /** Palavras-chave explícitas para a heurística de fases dissertativas. */
  keywords?: string[];
  /** Dificuldade exibida na tag de fases de código (padrão: 'medium'). */
  difficulty?: 'easy' | 'medium' | 'hard';
  /** Tags adicionais exibidas em fases de código. */
  tags?: string[];
  /** Placeholder customizado para o campo dissertativo. */
  placeholder?: string;
  /** Sugestões simuladas da IA em fases de código. */
  aiSuggestions?: AiSuggestion[];
}

export type SimulationPhaseInput = DraftPhase & SimulationPhaseExtra;

/** Resultado da projeção local `DraftPhase → Phase`, mantendo os dados de correção separados. */
export interface ProjectedSimulationPhase {
  draft: SimulationPhaseInput;
  /** Entregue durante `intro`, `challenge`, `waiting` e `timeup` (sem expor gabarito). */
  phaseWithoutAnswers: Phase;
  /** Entregue durante `individual` e `collective` (com gabarito liberado para os componentes de feedback). */
  phaseWithAnswers: Phase;
  /** Índices corretos efetivos em fases de quiz (com fallback caso o rascunho esteja incompleto). */
  effectiveCorrectIndexes: number[];
  /** Gabarito posicional efetivo em fases `fill`. */
  effectiveBlanks: string[];
  /** Código inicial efetivo usado como modelo de referência em fases `code`. */
  effectiveStarterCode: string;
  /** Avisos discretos quando a fase em rascunho está com campos em aberto. */
  warnings: string[];
}

export interface SimulatedMatchState {
  screen: ChallengeScreen;
  phaseIndex: number;
  totalPhases: number;
  projected: ProjectedSimulationPhase;
  phase: Phase;
  secondsLeft: number | null;
  startsAt: number | null;
  submittedCount: number;
  totalPlayers: number;
  scoreboard: PlayerScoreboard;
  submission: Submission | null;
  comparison: PhaseComparison | null;
  podium: PodiumEntry[];
  submitting: boolean;
  hasInteracted: boolean;
}
