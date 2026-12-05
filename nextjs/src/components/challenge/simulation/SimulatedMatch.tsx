'use client';

import { ChallengeStage } from '../ChallengeStage';
import type { SimulationFlowMode, SimulationPhaseInput } from './types';
import {
  useSimulatedMatch,
  type UseSimulatedMatchResult,
} from './useSimulatedMatch';
import { VirtualStageViewport } from './VirtualStageViewport';

export interface SimulatedStageProps {
  controller: UseSimulatedMatchResult;
  flowMode?: SimulationFlowMode;
  muted?: boolean;
}

/**
 * Conecta um controlador `useSimulatedMatch` diretamente ao `<ChallengeStage>` compartilhado.
 * Usado tanto pelo `<SimulatedMatch>` autônomo quanto pelo `<PhaseSimulationModal>` do editor.
 */
export function SimulatedStage({
  controller,
  flowMode = 'full',
  muted = false,
}: SimulatedStageProps) {
  const { screen, projected } = controller;
  const revealAnswers = screen === 'individual' || screen === 'collective';
  const activePhase = revealAnswers
    ? projected.phaseWithAnswers
    : projected.phaseWithoutAnswers;

  return (
    <ChallengeStage
      embedded
      muted={muted}
      screen={screen}
      phase={activePhase}
      stageResetKey={controller.attemptKey}
      phaseNumber={controller.phaseNumber}
      totalPhases={controller.totalPhases}
      secondsLeft={controller.secondsLeft}
      paused={false}
      startsAt={controller.startsAt}
      submittedCount={controller.submittedCount}
      totalPlayers={controller.totalPlayers}
      scoreboard={controller.scoreboard}
      submission={controller.submission}
      comparison={controller.comparison}
      podium={controller.podium}
      playerDisabled={controller.submitting}
      matchId="simulated-match"
      individualContinueLabel={
        flowMode === 'single-direct' ? 'Jogar novamente' : 'Ver comparação com a turma'
      }
      podiumContinueLabel="Jogar novamente"
      onIntroComplete={controller.onIntroComplete}
      onSubmit={controller.onSubmit}
      onRunCode={controller.onRunCode}
      onOpenComparison={controller.onOpenComparison}
      onNextPhase={controller.onNextPhase}
      onViewPodium={controller.onViewPodium}
      onContinueFromPodium={controller.onContinueFromPodium}
    />
  );
}

export interface SimulatedMatchProps {
  phases: SimulationPhaseInput[];
  initialPhaseIndex?: number;
  flowMode?: SimulationFlowMode;
  includeIntro?: boolean;
  timerEnabled?: boolean;
  muted?: boolean;
  autoResetOnIdleTimeout?: boolean;
  lockSixteenNine?: boolean;
  noScroll?: boolean;
  allowMobileExpand?: boolean;
  expandTitle?: string;
  className?: string;
  onInteract?: () => void;
}

/**
 * Componente completo e autônomo de partida/fase simulada dentro de um viewport virtual escalonado.
 * Ideal para embutir em cards da Landing Page ou vitrines sem precisar gerenciar estado externo.
 */
export function SimulatedMatch({
  phases,
  initialPhaseIndex = 0,
  flowMode = 'full',
  includeIntro = false,
  timerEnabled = false,
  muted = true,
  autoResetOnIdleTimeout = true,
  lockSixteenNine = false,
  noScroll = false,
  allowMobileExpand = true,
  expandTitle,
  className,
  onInteract,
}: SimulatedMatchProps) {
  const controller = useSimulatedMatch({
    phases,
    initialPhaseIndex,
    flowMode,
    includeIntro,
    timerEnabled,
    autoResetOnIdleTimeout,
    onInteract,
  });

  return (
    <VirtualStageViewport
      className={className}
      lockSixteenNine={lockSixteenNine}
      noScroll={noScroll}
      allowMobileExpand={allowMobileExpand}
      expandTitle={expandTitle ?? controller.projected.phaseWithoutAnswers.name}
      onUserInteract={onInteract}
    >
      <SimulatedStage controller={controller} flowMode={flowMode} muted={muted} />
    </VirtualStageViewport>
  );
}
