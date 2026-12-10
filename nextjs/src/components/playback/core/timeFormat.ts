import type { PlaybackIdleGap, PlaybackKeyframe, PlaybackSpan } from './types';

export interface RulerTick {
  timeMs: number;
  pct: number;
  major: boolean;
  label?: string;
}

/**
 * Formata milissegundos em timecode `MM:SS` ou `MM:SS.d`.
 */
export function formatTimecodeMs(ms: number, showTenths = true): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safe % 1000) / 100);

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return showTenths ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

/**
 * Formata milissegundos em formato compacto de segundos (ex: `14.3s` ou `1m 05s`).
 */
export function formatCompactMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  if (safe < 60_000) {
    const secs = safe / 1000;
    return `${secs < 10 ? secs.toFixed(1) : Math.round(secs * 10) / 10}s`;
  }
  const mins = Math.floor(safe / 60_000);
  const remSecs = Math.round((safe % 60_000) / 1000);
  return `${mins}m ${String(remSecs).padStart(2, '0')}s`;
}

/**
 * Calcula marcações principais e secundárias para a régua de tempo,
 * adaptando a granularidade (10s, 5s, 1s, 500ms, 250ms) conforme duração e zoom.
 */
export function computeRulerTicks(durationMs: number, zoom: number): RulerTick[] {
  const safeDuration = Math.max(1000, durationMs);
  const effectiveDuration = safeDuration / Math.max(1, zoom);

  let majorStepMs = 10_000;
  let minorDivisions = 2;

  if (effectiveDuration <= 4_000) {
    majorStepMs = 1_000;
    minorDivisions = 4; // 250ms
  } else if (effectiveDuration <= 12_000) {
    majorStepMs = 2_000;
    minorDivisions = 4; // 500ms
  } else if (effectiveDuration <= 30_000) {
    majorStepMs = 5_000;
    minorDivisions = 5; // 1s
  } else if (effectiveDuration <= 75_000) {
    majorStepMs = 10_000;
    minorDivisions = 2; // 5s
  } else if (effectiveDuration <= 180_000) {
    majorStepMs = 15_000;
    minorDivisions = 3; // 5s
  } else {
    majorStepMs = 30_000;
    minorDivisions = 3; // 10s
  }

  const minorStepMs = majorStepMs / minorDivisions;
  const ticks: RulerTick[] = [];
  const showTenthsInLabel = majorStepMs < 1_000;

  for (let t = 0; t <= safeDuration; t += minorStepMs) {
    const rounded = Math.round(t);
    const isMajor = rounded % majorStepMs === 0 || rounded === 0;
    const pct = (rounded / safeDuration) * 100;
    ticks.push({
      timeMs: rounded,
      pct,
      major: isMajor,
      label: isMajor ? formatTimecodeMs(rounded, showTenthsInLabel) : undefined,
    });
  }

  const last = ticks[ticks.length - 1];
  if (!last || last.timeMs < safeDuration) {
    ticks.push({
      timeMs: safeDuration,
      pct: 100,
      major: true,
      label: formatTimecodeMs(safeDuration, false),
    });
  }

  return ticks;
}

/**
 * Detecta intervalos ociosos (`>= minGapMs`) sem keyframes nem spans ativos (`solid`).
 * Spans `subtle` (como "elaboração genérica" sem telemetria granular) não bloqueiam
 * a detecção de inatividade para que "Pular inatividade" funcione entre eventos reais.
 */
export function detectIdleGaps(
  keyframes: readonly PlaybackKeyframe[],
  spans: readonly PlaybackSpan[],
  durationMs: number,
  minGapMs = 2500,
): PlaybackIdleGap[] {
  const safeDuration = Math.max(0, durationMs);
  if (safeDuration < minGapMs) return [];

  const activeWindows: Array<[number, number]> = [];
  const paddingMs = 350;

  for (const kf of keyframes) {
    const start = Math.max(0, kf.timeMs - paddingMs);
    const end = Math.min(safeDuration, kf.timeMs + paddingMs);
    activeWindows.push([start, end]);
  }

  for (const span of spans) {
    if (span.style === 'subtle') continue;
    const start = Math.max(0, span.startMs);
    const end = Math.min(safeDuration, span.endMs);
    if (end > start) {
      activeWindows.push([start, end]);
    }
  }

  if (activeWindows.length === 0) {
    return [{ startMs: 0, endMs: safeDuration }];
  }

  activeWindows.sort((a, b) => a[0] - b[0]);

  const merged: Array<[number, number]> = [];
  for (const [start, end] of activeWindows) {
    const prev = merged[merged.length - 1];
    if (!prev || start > prev[1]) {
      merged.push([start, end]);
    } else {
      prev[1] = Math.max(prev[1], end);
    }
  }

  const gaps: PlaybackIdleGap[] = [];
  let cursor = 0;

  for (const [start, end] of merged) {
    if (start - cursor >= minGapMs) {
      gaps.push({ startMs: Math.round(cursor), endMs: Math.round(start) });
    }
    cursor = Math.max(cursor, end);
  }

  if (safeDuration - cursor >= minGapMs) {
    gaps.push({ startMs: Math.round(cursor), endMs: Math.round(safeDuration) });
  }

  return gaps;
}
