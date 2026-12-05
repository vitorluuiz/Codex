'use client';

import type { ConnectionState } from '@/realtime/RealtimeProvider';
import type {
  AnswerPayload,
  CodeRunResult,
  MatchMode,
  Phase,
  PhaseComparison,
  PhaseStats,
  PlayerScoreboard,
  PodiumEntry,
  Submission,
} from '@/lib/types';
import { ChallengeTopBar, type LeaderControls } from './ChallengeTopBar';
import { LeaderDashboard } from './leader/LeaderDashboard';
import { challengeModuleFor } from './registry';
import { CollectiveFeedbackScreen } from './screens/CollectiveFeedbackScreen';
import { IndividualFeedbackScreen } from './screens/IndividualFeedbackScreen';
import { PhaseIntroScreen } from './screens/PhaseIntroScreen';
import { PodiumScreen } from './screens/PodiumScreen';
import { TimeUpScreen } from './screens/TimeUpScreen';
import { WaitingScreen } from './screens/WaitingScreen';
import type { ChallengeScreen } from './types';
import styles from './ChallengeShell.module.css';

export interface ChallengeStageLeaderProps {
  stats: PhaseStats | null;
  matchMode: MatchMode;
  isTimeUp: boolean;
  onTogglePause: () => void;
  onAdvance: (direction: 'next' | 'previous') => void;
  onFinish: () => void;
  onRemovePlayer: (participantId: string) => void;
}

export interface ChallengeStageProps {
  screen: ChallengeScreen;
  phase: Phase;
  phaseNumber: number;
  totalPhases: number;
  secondsLeft: number | null;
  paused: boolean;
  startsAt: number | null;
  submittedCount: number;
  totalPlayers: number;
  scoreboard: PlayerScoreboard | null;
  submission: Submission | null;
  comparison: PhaseComparison | null;
  podium: PodiumEntry[];
  reportReady?: boolean;
  readyMarked?: boolean;
  waitsForLeader?: boolean;
  playerDisabled: boolean;
  matchId: string;
  connection?: ConnectionState;
  isLeader?: boolean;
  leaderControls?: LeaderControls | null;
  leaderProps?: ChallengeStageLeaderProps | null;
  /** Confina alturas e overlays (intro/confetes) ao próprio container do palco. */
  embedded?: boolean;
  /** Silencia efeitos sonoros na intro e nos confetes (ex.: landing page). */
  muted?: boolean;
  /** Força a remontagem limpa dos inputs da fase ao reiniciar uma tentativa na mesma fase. */
  stageResetKey?: string | number;
  individualContinueLabel?: string;
  podiumContinueLabel?: string;
  onIntroComplete: () => void;
  onSubmit: (answer: AnswerPayload) => void;
  onRunCode?: (languageId: string, source: string) => Promise<CodeRunResult>;
  onOpenComparison: () => void;
  onMarkReady?: () => void;
  onNextPhase: () => void;
  onViewPodium: () => void;
  onContinueFromPodium: () => void;
  onViewReport?: () => void;
}

/**
 * Casca visual pura e compartilhada de fases e partidas.
 *
 * Usada tanto pela partida real (`ChallengeShell`, conectada a WebSocket e Server Actions)
 * quanto pelo modo simulado (`SimulatedMatch`, 100% em memória no cliente), garantindo que
 * qualquer evolução de design nas fases ou telas aconteça em um único lugar.
 */
export function ChallengeStage({
  screen,
  phase,
  phaseNumber,
  totalPhases,
  secondsLeft,
  paused,
  startsAt,
  submittedCount,
  totalPlayers,
  scoreboard,
  submission,
  comparison,
  podium,
  reportReady = false,
  readyMarked = false,
  waitsForLeader = false,
  playerDisabled,
  matchId,
  connection = 'open',
  isLeader = false,
  leaderControls = null,
  leaderProps = null,
  embedded = false,
  muted = false,
  stageResetKey,
  individualContinueLabel,
  podiumContinueLabel,
  onIntroComplete,
  onSubmit,
  onRunCode,
  onOpenComparison,
  onMarkReady = () => {},
  onNextPhase,
  onViewPodium,
  onContinueFromPodium,
  onViewReport,
}: ChallengeStageProps) {
  const isLastPhase = phaseNumber >= totalPhases;
  const phaseTheme = phase.theme || 'default';

  const content = (() => {
    if (screen === 'podium') {
      return (
        <PodiumScreen
          entries={podium}
          onViewReport={onViewReport}
          onContinue={onContinueFromPodium}
          continueLabel={podiumContinueLabel}
          reportReady={reportReady}
          isLeader={isLeader}
        />
      );
    }

    if (screen === 'timeup') {
      return (
        <div data-phase-theme={phaseTheme}>
          <TimeUpScreen onContinue={onOpenComparison} />
        </div>
      );
    }

    if (screen === 'collective' && comparison) {
      return (
        <div data-phase-theme={phaseTheme}>
          <CollectiveFeedbackScreen
            comparison={comparison}
            isLastPhase={isLastPhase}
            waitsForLeader={waitsForLeader}
            readyMarked={readyMarked}
            onMarkReady={onMarkReady}
            onNextPhase={onNextPhase}
            onViewPodium={onViewPodium}
          />
        </div>
      );
    }

    if (screen === 'individual' && submission) {
      return (
        <div data-phase-theme={phaseTheme}>
          <IndividualFeedbackScreen
            phase={phase}
            submission={submission}
            totalScore={scoreboard?.myScore ?? 0}
            onContinue={onOpenComparison}
            continueLabel={individualContinueLabel}
            embedded={embedded}
            silent={muted}
          />
        </div>
      );
    }

    if (screen === 'intro') {
      return (
        <PhaseIntroScreen
          phase={phase}
          phaseNumber={phaseNumber}
          totalPhases={totalPhases}
          startsAt={startsAt}
          onComplete={onIntroComplete}
          embedded={embedded}
          forceMuted={muted}
        />
      );
    }

    if (screen === 'waiting') {
      return (
        <div data-phase-theme={phaseTheme}>
          <WaitingScreen
            submittedCount={submittedCount}
            totalPlayers={totalPlayers}
            secondsLeft={secondsLeft}
            paused={paused}
          />
        </div>
      );
    }

    return (
      <div className={styles.screen} data-phase-theme={phaseTheme}>
        {connection !== 'open' && (
          <p className={styles.connectionBanner}>
            {connection === 'closed'
              ? 'Sem conexão em tempo real — os números podem estar desatualizados.'
              : 'Reconectando…'}
          </p>
        )}

        <ChallengeTopBar
          phase={phase}
          phaseNumber={phaseNumber}
          totalPhases={totalPhases}
          secondsLeft={secondsLeft}
          paused={paused}
          submittedCount={submittedCount}
          totalPlayers={totalPlayers}
          scoreboard={isLeader ? null : scoreboard}
          leaderControls={leaderControls}
        />

        {isLeader && leaderProps ? (
          <LeaderDashboard
            phase={phase}
            stats={leaderProps.stats}
            matchMode={leaderProps.matchMode}
            paused={paused}
            isTimeUp={leaderProps.isTimeUp}
            isFirstPhase={phaseNumber <= 1}
            isLastPhase={isLastPhase}
            onTogglePause={leaderProps.onTogglePause}
            onAdvance={leaderProps.onAdvance}
            onFinish={leaderProps.onFinish}
            onRemovePlayer={leaderProps.onRemovePlayer}
          />
        ) : (
          <PlayerStage
            phase={phase}
            resetKey={stageResetKey}
            disabled={playerDisabled}
            onSubmit={onSubmit}
            matchId={matchId}
            onRunCode={onRunCode}
          />
        )}
      </div>
    );
  })();

  if (!embedded) {
    return content;
  }

  return (
    <div className={styles.embeddedRoot} data-stage-embedded="true">
      {content}
    </div>
  );
}

/** Área do aluno: escolhe o componente do tipo da fase e o coloca na coluna. */
function PlayerStage({
  phase,
  resetKey,
  disabled,
  onSubmit,
  matchId,
  onRunCode,
}: {
  phase: Phase;
  resetKey?: string | number;
  disabled: boolean;
  onSubmit: (answer: AnswerPayload) => void;
  matchId: string;
  onRunCode?: (languageId: string, source: string) => Promise<CodeRunResult>;
}) {
  const { Player } = challengeModuleFor(phase);
  const instanceKey = resetKey !== undefined ? `${phase.id}:${resetKey}` : phase.id;

  return (
    <div className={styles.playerStage}>
      <Player
        key={instanceKey}
        phase={phase}
        disabled={disabled}
        onSubmit={onSubmit}
        matchId={matchId}
        onRunCode={onRunCode}
      />
    </div>
  );
}
