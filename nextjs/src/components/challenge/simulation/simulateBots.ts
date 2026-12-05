import type { AvatarIndex, PhaseComparison, PodiumEntry } from '@/lib/types';

export interface SimulatedBot {
  id: string;
  name: string;
  avatarIndex: AvatarIndex;
  /** Habilidade base (0..1) para manter consistência entre fases até o pódio. */
  skill: number;
  /** Fração do tempo da fase (0.12..0.88) em que este bot envia sua resposta. */
  speedFraction: number;
  totalScore: number;
  lastPhaseScore: number;
}

const BOT_ROSTER: readonly { name: string; avatarIndex: AvatarIndex; skill: number; speedFraction: number }[] = [
  { name: 'Beatriz Costa', avatarIndex: 1, skill: 0.91, speedFraction: 0.22 },
  { name: 'Lucas Mendes', avatarIndex: 0, skill: 0.85, speedFraction: 0.31 },
  { name: 'Mariana Alves', avatarIndex: 4, skill: 0.79, speedFraction: 0.38 },
  { name: 'Gabriel Rocha', avatarIndex: 2, skill: 0.74, speedFraction: 0.45 },
  { name: 'Júlia Ferreira', avatarIndex: 5, skill: 0.68, speedFraction: 0.52 },
  { name: 'Pedro Henrique', avatarIndex: 3, skill: 0.64, speedFraction: 0.60 },
  { name: 'Camila Ribeiro', avatarIndex: 1, skill: 0.58, speedFraction: 0.67 },
  { name: 'Rafael Souza', avatarIndex: 0, skill: 0.52, speedFraction: 0.75 },
  { name: 'Ana Clara', avatarIndex: 2, skill: 0.46, speedFraction: 0.83 },
];

export function createInitialBots(): SimulatedBot[] {
  return BOT_ROSTER.map((entry, idx) => ({
    id: `sim-bot-${idx + 1}`,
    name: entry.name,
    avatarIndex: entry.avatarIndex,
    skill: entry.skill,
    speedFraction: entry.speedFraction,
    totalScore: 0,
    lastPhaseScore: 0,
  }));
}

/**
 * Calcula quantos bots já enviaram dado o progresso temporal da fase (0..1).
 * Quando o cronômetro está fixo/desabilitado (`timerEnabled === false`), retorna
 * um número inicial natural (~5 colegas já enviaram) para a barra parecer viva sem timers de fundo.
 */
export function countSubmittedBots(
  bots: SimulatedBot[],
  elapsedFraction: number,
  timerEnabled: boolean,
): number {
  if (!timerEnabled) {
    return Math.min(bots.length, 5);
  }
  return bots.filter((bot) => elapsedFraction >= bot.speedFraction).length;
}

/** Pontua os bots ao encerrar uma fase de forma determinística-orgânica conforme `phaseIndex`. */
export function advanceBotsForPhase(
  bots: SimulatedBot[],
  maxPhaseScore: number,
  phaseIndex: number,
): SimulatedBot[] {
  return bots.map((bot, idx) => {
    // Oscilação determinística leve por fase para que nem sempre o mesmo bot acerte tudo
    const wave = ((idx * 7 + phaseIndex * 13) % 10) / 10;
    const gotCorrect = wave <= bot.skill;
    const speedFactor = 1 - bot.speedFraction * 0.42;
    const phaseScore = gotCorrect ? Math.max(10, Math.round(maxPhaseScore * speedFactor)) : 0;

    return {
      ...bot,
      lastPhaseScore: phaseScore,
      totalScore: bot.totalScore + phaseScore,
    };
  });
}

export function computeTeamAverage(bots: SimulatedBot[], myTotalScore: number): number {
  const totalParticipants = bots.length + 1;
  const sum = bots.reduce((acc, bot) => acc + bot.totalScore, myTotalScore);
  return Math.round(sum / totalParticipants);
}

export function buildPhaseComparison(
  bots: SimulatedBot[],
  myPhaseScore: number,
  myTotalScore: number,
  correct: boolean | null,
  correctAnswerLabel: string | null,
): PhaseComparison {
  const entries = [
    ...bots.map((bot) => ({ score: bot.lastPhaseScore, isMe: false })),
    { score: myPhaseScore, isMe: true },
  ].sort((a, b) => a.score - b.score || (a.isMe ? 1 : -1));

  const beatenCount = bots.filter((bot) => myPhaseScore > bot.lastPhaseScore).length;
  const percentile = bots.length > 0 ? Math.round((beatenCount / bots.length) * 100) : 100;

  return {
    myScore: myTotalScore,
    phaseScore: myPhaseScore,
    percentile,
    histogram: entries,
    correctAnswerLabel,
    correct,
  };
}

export function buildPodiumEntries(bots: SimulatedBot[], myTotalScore: number): PodiumEntry[] {
  const all: PodiumEntry[] = [
    ...bots.map((bot) => ({
      participantId: bot.id,
      name: bot.name,
      score: bot.totalScore,
      avatarUrl: null,
      avatarIndex: bot.avatarIndex,
    })),
    {
      participantId: 'sim-me',
      name: 'Você',
      score: myTotalScore,
      avatarUrl: null,
      avatarIndex: 3,
    },
  ];

  return all
    .sort((a, b) => b.score - a.score || (a.participantId === 'sim-me' ? -1 : 1))
    .slice(0, 3);
}
