'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type {
  AnswerPayload,
  CodeRunResult,
  PhaseComparison,
  PlayerScoreboard,
  PodiumEntry,
  Submission,
} from '@/lib/types';
import type { ChallengeScreen } from '../types';
import { projectDraftPhase } from './draftPhaseToPhase';
import {
  advanceBotsForPhase,
  buildPhaseComparison,
  buildPodiumEntries,
  computeTeamAverage,
  countSubmittedBots,
  createInitialBots,
  type SimulatedBot,
} from './simulateBots';
import {
  createSyntheticSubmission,
  getCorrectAnswerLabel,
  simulateGradeSubmission,
  simulateRunCode,
} from './simulateGrading';
import type { ProjectedSimulationPhase, SimulationFlowMode, SimulationPhaseInput } from './types';

export interface UseSimulatedMatchOptions {
  phases: SimulationPhaseInput[];
  /** Índice inicial da fase (ex.: quando o autor abre na fase selecionada). */
  initialPhaseIndex?: number;
  flowMode?: SimulationFlowMode;
  /** Se deve exibir `PhaseIntroScreen` no início de cada fase. */
  includeIntro?: boolean;
  /** Se o cronômetro da fase deve decrementar de verdade (padrão `false` na Landing Page). */
  timerEnabled?: boolean;
  /** Se o tempo esgotar sem interação alguma, reinicia a fase suavemente em vez de mostrar `TimeUpScreen`. */
  autoResetOnIdleTimeout?: boolean;
  /** Disparado na primeira interação do usuário com a fase (útil para pausar o carrossel). */
  onInteract?: () => void;
}

export interface UseSimulatedMatchResult {
  screen: ChallengeScreen;
  phaseIndex: number;
  phaseNumber: number;
  totalPhases: number;
  projected: ProjectedSimulationPhase;
  secondsLeft: number | null;
  startsAt: number | null;
  submittedCount: number;
  totalPlayers: number;
  scoreboard: PlayerScoreboard;
  submission: Submission | null;
  comparison: PhaseComparison | null;
  podium: PodiumEntry[];
  submitting: boolean;
  /** Chave incrementada ao reiniciar a fase para remontar inputs internos dos `Player`s. */
  attemptKey: number;
  warnings: string[];
  onIntroComplete: () => void;
  onSubmit: (answer: AnswerPayload) => void;
  onRunCode: (languageId: string, source: string) => Promise<CodeRunResult>;
  onOpenComparison: () => void;
  onNextPhase: () => void;
  onViewPodium: () => void;
  onContinueFromPodium: () => void;
  restartPhase: () => void;
  restartMatch: (startAtPhaseIndex?: number) => void;
  selectPhaseIndex: (nextIndex: number) => void;
  jumpToScreen: (target: ChallengeScreen) => void;
}

const WAITING_BEAT_MS = 950;

export function useSimulatedMatch({
  phases,
  initialPhaseIndex = 0,
  flowMode = 'full',
  includeIntro = false,
  timerEnabled = true,
  autoResetOnIdleTimeout = false,
  onInteract,
}: UseSimulatedMatchOptions): UseSimulatedMatchResult {
  const projectedList = useMemo(
    () => phases.map((draft) => projectDraftPhase(draft)),
    [phases],
  );

  const safeInitialIndex = Math.max(0, Math.min(initialPhaseIndex, Math.max(0, projectedList.length - 1)));

  const [phaseIndex, setPhaseIndex] = useState<number>(safeInitialIndex);
  const [attemptKey, setAttemptKey] = useState<number>(0);

  const currentIndex = Math.max(0, Math.min(phaseIndex, Math.max(0, projectedList.length - 1)));
  const projected = projectedList[currentIndex]!;
  const totalPhases = projectedList.length;

  const computeInitialIntroStartsAt = useCallback(
    (proj: ProjectedSimulationPhase) => {
      const introSecs = Math.max(1, proj.phaseWithoutAnswers.introSeconds ?? 5);
      return Date.now() + introSecs * 1000;
    },
    [],
  );

  const [screen, setScreen] = useState<ChallengeScreen>(() =>
    includeIntro ? 'intro' : 'challenge',
  );
  const [startsAt, setStartsAt] = useState<number | null>(() =>
    includeIntro ? computeInitialIntroStartsAt(projected) : null,
  );
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [bots, setBots] = useState<SimulatedBot[]>(() => createInitialBots());
  const [myTotalScore, setMyTotalScore] = useState<number>(0);
  const [mySubmitted, setMySubmitted] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [comparison, setComparison] = useState<PhaseComparison | null>(null);
  const [podium, setPodium] = useState<PodiumEntry[]>([]);

  const interactedInPhaseRef = useRef<boolean>(false);
  const waitingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearWaitingTimer = useCallback(() => {
    if (waitingTimerRef.current) {
      clearTimeout(waitingTimerRef.current);
      waitingTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearWaitingTimer(), [clearWaitingTimer]);

  const notifyInteract = useCallback(() => {
    interactedInPhaseRef.current = true;
    onInteract?.();
  }, [onInteract]);

  const initPhaseState = useCallback(
    (targetIdx: number, showIntro: boolean) => {
      clearWaitingTimer();
      const clampedIdx = Math.max(0, Math.min(targetIdx, Math.max(0, projectedList.length - 1)));
      const targetProj = projectedList[clampedIdx];
      if (!targetProj) return;

      interactedInPhaseRef.current = false;
      setPhaseIndex(clampedIdx);
      setElapsedSeconds(0);
      setMySubmitted(false);
      setSubmitting(false);
      setSubmission(null);
      setComparison(null);
      setAttemptKey((k) => k + 1);

      if (showIntro) {
        setStartsAt(computeInitialIntroStartsAt(targetProj));
        setScreen('intro');
      } else {
        setStartsAt(null);
        setScreen('challenge');
      }
    },
    [clearWaitingTimer, computeInitialIntroStartsAt, projectedList],
  );

  // Cronômetro local quando a tela está em `challenge` e `timerEnabled === true`
  const phaseDuration = Math.max(1, projected.phaseWithoutAnswers.timeSeconds);
  const secondsLeft = timerEnabled
    ? Math.max(0, phaseDuration - elapsedSeconds)
    : phaseDuration;

  useEffect(() => {
    if (screen !== 'challenge' || !timerEnabled || submitting) return;

    const interval = setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (next >= phaseDuration) {
          clearInterval(interval);
        }
        return Math.min(phaseDuration, next);
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [screen, timerEnabled, submitting, phaseDuration]);

  // Quando o cronômetro ativo zera durante `challenge`
  useEffect(() => {
    if (screen !== 'challenge' || !timerEnabled || secondsLeft !== 0 || submitting || mySubmitted) {
      return;
    }

    if (autoResetOnIdleTimeout && !interactedInPhaseRef.current) {
      setElapsedSeconds(0);
      setAttemptKey((k) => k + 1);
      return;
    }

    const maxScore = Math.round(
      projected.phaseWithoutAnswers.basePoints * projected.phaseWithoutAnswers.pointsMultiplier,
    );
    const updatedBots = advanceBotsForPhase(bots, maxScore, currentIndex);
    setBots(updatedBots);
    setComparison(
      buildPhaseComparison(
        updatedBots,
        0,
        myTotalScore,
        false,
        getCorrectAnswerLabel(projected),
      ),
    );
    setScreen('timeup');
  }, [
    screen,
    timerEnabled,
    secondsLeft,
    submitting,
    mySubmitted,
    autoResetOnIdleTimeout,
    projected,
    bots,
    currentIndex,
    myTotalScore,
  ]);

  const elapsedFraction = phaseDuration > 0 ? elapsedSeconds / phaseDuration : 0;
  const totalPlayers = bots.length + 1;
  const submittedBots =
    screen === 'waiting'
      ? bots.length
      : countSubmittedBots(bots, elapsedFraction, timerEnabled);
  const submittedCount = Math.min(totalPlayers, submittedBots + (mySubmitted ? 1 : 0));

  const scoreboard: PlayerScoreboard = useMemo(
    () => ({
      myScore: myTotalScore,
      avgScore: computeTeamAverage(bots, myTotalScore),
    }),
    [bots, myTotalScore],
  );

  const onIntroComplete = useCallback(() => {
    setStartsAt(null);
    setElapsedSeconds(0);
    setScreen('challenge');
  }, []);

  const onRunCode = useCallback(
    async (languageId: string, source: string): Promise<CodeRunResult> => {
      notifyInteract();
      return simulateRunCode(projected, languageId, source);
    },
    [notifyInteract, projected],
  );

  const restartPhase = useCallback(() => {
    initPhaseState(currentIndex, includeIntro);
  }, [currentIndex, includeIntro, initPhaseState]);

  const restartMatch = useCallback(
    (startAtPhaseIndex = 0) => {
      setBots(createInitialBots());
      setMyTotalScore(0);
      setPodium([]);
      initPhaseState(startAtPhaseIndex, includeIntro);
    },
    [includeIntro, initPhaseState],
  );

  const onSubmit = useCallback(
    (answer: AnswerPayload) => {
      notifyInteract();
      setSubmitting(true);

      const effectiveRemaining = timerEnabled ? (secondsLeft ?? phaseDuration) : phaseDuration;

      void (async () => {
        try {
          const graded = await simulateGradeSubmission(
            projected,
            answer,
            elapsedSeconds,
            effectiveRemaining,
          );
          const addedScore = graded.score ?? 0;
          const nextTotalScore = myTotalScore + addedScore;
          const maxScore = Math.round(
            projected.phaseWithoutAnswers.basePoints *
              projected.phaseWithoutAnswers.pointsMultiplier,
          );
          const updatedBots = advanceBotsForPhase(bots, maxScore, currentIndex);
          const nextComparison = buildPhaseComparison(
            updatedBots,
            addedScore,
            nextTotalScore,
            graded.correct,
            getCorrectAnswerLabel(projected),
          );

          setMySubmitted(true);
          setSubmission(graded);
          setMyTotalScore(nextTotalScore);
          setBots(updatedBots);
          setComparison(nextComparison);

          if (flowMode === 'single-direct') {
            setScreen('individual');
            return;
          }

          const allBotsAlreadyDone =
            timerEnabled && countSubmittedBots(bots, elapsedFraction, true) >= bots.length;

          if (allBotsAlreadyDone) {
            setScreen('individual');
          } else {
            setScreen('waiting');
            clearWaitingTimer();
            waitingTimerRef.current = setTimeout(() => {
              setScreen('individual');
            }, WAITING_BEAT_MS);
          }
        } finally {
          setSubmitting(false);
        }
      })();
    },
    [
      notifyInteract,
      timerEnabled,
      secondsLeft,
      phaseDuration,
      projected,
      elapsedSeconds,
      myTotalScore,
      bots,
      currentIndex,
      flowMode,
      elapsedFraction,
      clearWaitingTimer,
    ],
  );

  const onOpenComparison = useCallback(() => {
    notifyInteract();
    if (flowMode === 'single-direct') {
      restartMatch(currentIndex);
      return;
    }

    if (!comparison) {
      const synth = submission ?? createSyntheticSubmission(projected);
      const maxScore = Math.round(
        projected.phaseWithoutAnswers.basePoints * projected.phaseWithoutAnswers.pointsMultiplier,
      );
      const updatedBots = advanceBotsForPhase(bots, maxScore, currentIndex);
      setBots(updatedBots);
      setComparison(
        buildPhaseComparison(
          updatedBots,
          synth.score ?? 0,
          myTotalScore,
          synth.correct,
          getCorrectAnswerLabel(projected),
        ),
      );
    }

    setScreen('collective');
  }, [
    notifyInteract,
    flowMode,
    restartMatch,
    currentIndex,
    comparison,
    submission,
    projected,
    bots,
    myTotalScore,
  ]);

  const onNextPhase = useCallback(() => {
    notifyInteract();
    if (currentIndex + 1 < totalPhases) {
      initPhaseState(currentIndex + 1, includeIntro);
    } else {
      setPodium(buildPodiumEntries(bots, myTotalScore));
      setScreen('podium');
    }
  }, [notifyInteract, currentIndex, totalPhases, initPhaseState, includeIntro, bots, myTotalScore]);

  const onViewPodium = useCallback(() => {
    notifyInteract();
    setPodium(buildPodiumEntries(bots, myTotalScore));
    setScreen('podium');
  }, [notifyInteract, bots, myTotalScore]);

  const onContinueFromPodium = useCallback(() => {
    notifyInteract();
    restartMatch(0);
  }, [notifyInteract, restartMatch]);

  const selectPhaseIndex = useCallback(
    (nextIndex: number) => {
      initPhaseState(nextIndex, includeIntro);
    },
    [includeIntro, initPhaseState],
  );

  const jumpToScreen = useCallback(
    (target: ChallengeScreen) => {
      clearWaitingTimer();
      if (target === 'intro') {
        setStartsAt(computeInitialIntroStartsAt(projected));
        setScreen('intro');
        return;
      }

      if (target === 'challenge') {
        setStartsAt(null);
        setElapsedSeconds(0);
        setMySubmitted(false);
        setSubmitting(false);
        setAttemptKey((k) => k + 1);
        setScreen('challenge');
        return;
      }

      const synth = submission ?? createSyntheticSubmission(projected);
      if (!submission) {
        const scoreToAdd = synth.score ?? 0;
        const nextTotal = myTotalScore > 0 ? myTotalScore : scoreToAdd;
        const maxScore = Math.round(
          projected.phaseWithoutAnswers.basePoints *
            projected.phaseWithoutAnswers.pointsMultiplier,
        );
        const updatedBots =
          bots.every((b) => b.totalScore === 0)
            ? advanceBotsForPhase(bots, maxScore, currentIndex)
            : bots;
        setSubmission(synth);
        setMyTotalScore(nextTotal);
        setBots(updatedBots);
        setComparison(
          buildPhaseComparison(
            updatedBots,
            scoreToAdd,
            nextTotal,
            synth.correct,
            getCorrectAnswerLabel(projected),
          ),
        );
        if (target === 'podium') {
          setPodium(buildPodiumEntries(updatedBots, nextTotal));
        }
      } else if (target === 'podium') {
        setPodium(buildPodiumEntries(bots, myTotalScore));
      } else if (target === 'collective' && !comparison) {
        setComparison(
          buildPhaseComparison(
            bots,
            submission.score ?? 0,
            myTotalScore,
            submission.correct,
            getCorrectAnswerLabel(projected),
          ),
        );
      }

      setScreen(target);
    },
    [
      clearWaitingTimer,
      computeInitialIntroStartsAt,
      projected,
      submission,
      myTotalScore,
      bots,
      currentIndex,
      comparison,
    ],
  );

  return {
    screen,
    phaseIndex: currentIndex,
    phaseNumber: currentIndex + 1,
    totalPhases,
    projected,
    secondsLeft,
    startsAt,
    submittedCount,
    totalPlayers,
    scoreboard,
    submission,
    comparison,
    podium,
    submitting,
    attemptKey,
    warnings: projected.warnings,
    onIntroComplete,
    onSubmit,
    onRunCode,
    onOpenComparison,
    onNextPhase,
    onViewPodium,
    onContinueFromPodium,
    restartPhase,
    restartMatch,
    selectPhaseIndex,
    jumpToScreen,
  };
}
