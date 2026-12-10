'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { cssVars } from '@/lib/cssVars';
import { cx } from '@/lib/cx';
import { computeRulerTicks, formatTimecodeMs } from './timeFormat';
import type {
  PlaybackEventTypeOption,
  PlaybackIdleGap,
  PlaybackKeyframe,
  PlaybackSpan,
  PlaybackTone,
} from './types';
import styles from './PlaybackTimeline.module.css';

export interface PlaybackTimelineProps {
  durationMs: number;
  currentTimeMs: number;
  zoom: number;
  keyframes: PlaybackKeyframe[];
  spans?: PlaybackSpan[];
  eventTypes?: PlaybackEventTypeOption[];
  hiddenEventKinds?: ReadonlySet<string>;
  onToggleEventKind?: (kind: string) => void;
  onResetEventKinds?: () => void;
  idleGaps?: PlaybackIdleGap[];
  showIdleGaps?: boolean;
  emptyMessage?: string;
  onSeek: (timeMs: number) => void;
  onKeyframeClick?: (keyframe: PlaybackKeyframe) => void;
}

const TONE_CLASS: Record<PlaybackTone, string> = {
  primary: styles.tonePrimary ?? '',
  success: styles.toneSuccess ?? '',
  danger: styles.toneDanger ?? '',
  warning: styles.toneWarning ?? '',
  muted: styles.toneMuted ?? '',
  violet: styles.toneViolet ?? '',
};

export function PlaybackTimeline({
  durationMs,
  currentTimeMs,
  zoom,
  keyframes,
  spans = [],
  eventTypes = [],
  hiddenEventKinds,
  onToggleEventKind,
  onResetEventKinds,
  idleGaps = [],
  showIdleGaps = false,
  emptyMessage = 'Nenhum evento visível nesta fase.',
  onSeek,
  onKeyframeClick,
}: PlaybackTimelineProps) {
  const safeDuration = Math.max(1000, durationMs);
  const playheadPct = Math.max(0, Math.min(100, (currentTimeMs / safeDuration) * 100));

  const ticks = useMemo(() => computeRulerTicks(safeDuration, zoom), [safeDuration, zoom]);

  const visibleKeyframes = useMemo(() => {
    if (!hiddenEventKinds || hiddenEventKinds.size === 0) return keyframes;
    return keyframes.filter((kf) => !hiddenEventKinds.has(kf.kind));
  }, [keyframes, hiddenEventKinds]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const [hoverTimeMs, setHoverTimeMs] = useState<number | null>(null);
  const [hoveredKf, setHoveredKf] = useState<PlaybackKeyframe | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  // Auto-scroll horizontal suave mantendo a agulha visível quando zoom > 1
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || zoom <= 1 || scrubbing) return;
    const totalW = scroller.scrollWidth;
    const viewW = scroller.clientWidth;
    if (totalW <= viewW) return;

    const headX = (playheadPct / 100) * totalW;
    const margin = Math.min(90, viewW * 0.2);
    if (headX < scroller.scrollLeft + margin) {
      scroller.scrollLeft = Math.max(0, headX - margin);
    } else if (headX > scroller.scrollLeft + viewW - margin) {
      scroller.scrollLeft = Math.min(totalW - viewW, headX - viewW + margin);
    }
  }, [playheadPct, zoom, scrubbing]);

  const clientXToTimeMs = useCallback(
    (clientX: number): number => {
      const canvas = canvasRef.current;
      if (!canvas) return 0;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return Math.round(ratio * safeDuration);
    },
    [safeDuration],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if ((event.target as HTMLElement).closest('button')) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setScrubbing(true);
      const t = clientXToTimeMs(event.clientX);
      setHoverTimeMs(t);
      onSeek(t);
    },
    [clientXToTimeMs, onSeek],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const t = clientXToTimeMs(event.clientX);
      setHoverTimeMs(t);
      if (scrubbing) {
        onSeek(t);
      }
    },
    [clientXToTimeMs, scrubbing, onSeek],
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (scrubbing) {
        setScrubbing(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }
    },
    [scrubbing],
  );

  const hoverPct =
    hoverTimeMs !== null ? Math.max(0, Math.min(100, (hoverTimeMs / safeDuration) * 100)) : null;

  const hasHiddenFilters = Boolean(hiddenEventKinds && hiddenEventKinds.size > 0);

  return (
    <div className={styles.root}>
      {/* Barra de Filtro de Tipos de Eventos */}
      <div className={styles.filterBar} role="group" aria-label="Filtrar tipos de eventos na linha do tempo">
        <div className={styles.filterLeft}>
          <span className={styles.filterLabel}>Eventos:</span>
          {eventTypes.length === 0 ? (
            <span className={styles.filterEmpty}>Sem eventos nesta cena</span>
          ) : (
            <div className={styles.filterChips}>
              {eventTypes.map((et) => {
                const isHidden = hiddenEventKinds?.has(et.kind) ?? false;
                return (
                  <button
                    key={et.kind}
                    type="button"
                    className={cx(
                      styles.filterChip,
                      TONE_CLASS[et.tone],
                      isHidden && styles.filterChipHidden,
                    )}
                    onClick={() => onToggleEventKind?.(et.kind)}
                    aria-pressed={!isHidden}
                    title={isHidden ? `Mostrar ${et.label}` : `Ocultar ${et.label}`}
                  >
                    <span className={styles.filterSwatch} aria-hidden="true" />
                    <span>{et.label}</span>
                    <span className={styles.filterCount}>{et.count}</span>
                  </button>
                );
              })}

              {hasHiddenFilters && onResetEventKinds && (
                <button
                  type="button"
                  className={styles.resetBtn}
                  onClick={onResetEventKinds}
                >
                  Mostrar todos
                </button>
              )}
            </div>
          )}
        </div>

        <div className={styles.filterRight}>
          {hoveredKf ? (
            <div className={cx(styles.hoveredReadout, TONE_CLASS[hoveredKf.tone])}>
              <span className={styles.hoveredDot} aria-hidden="true" />
              <span className={styles.hoveredTime}>
                {formatTimecodeMs(hoveredKf.timeMs, true)}
              </span>
              <strong className={styles.hoveredLabel}>{hoveredKf.label}</strong>
              {hoveredKf.detail && (
                <span className={styles.hoveredDetail}>— {hoveredKf.detail}</span>
              )}
            </div>
          ) : (
            <span className={styles.visibleSummary}>
              {visibleKeyframes.length} de {keyframes.length} evento(s)
            </span>
          )}
        </div>
      </div>

      {/* Trilha Única Principal (Estilo Editor de Música / DAW) */}
      <div ref={scrollRef} className={styles.scrollArea}>
        <div
          ref={canvasRef}
          className={styles.canvas}
          style={cssVars({
            '--timeline-zoom-width': `${Math.round(zoom * 100)}%`,
            '--playhead-pct': `${playheadPct}%`,
          })}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            if (!scrubbing) {
              setHoverTimeMs(null);
              setHoveredKf(null);
            }
          }}
        >
          {/* Régua de tempo superior */}
          <div
            className={styles.ruler}
            role="slider"
            aria-label="Linha do tempo"
            aria-valuemin={0}
            aria-valuemax={safeDuration}
            aria-valuenow={currentTimeMs}
            aria-valuetext={formatTimecodeMs(currentTimeMs, true)}
            tabIndex={0}
          >
            {ticks.map((tick, idx) => (
              <div
                key={`ruler-${tick.timeMs}-${idx}`}
                className={cx(styles.tick, tick.major ? styles.tickMajor : styles.tickMinor)}
                style={cssVars({ '--tick-left': `${tick.pct}%` })}
              >
                {tick.label && <span className={styles.tickLabel}>{tick.label}</span>}
              </div>
            ))}

            {hoverPct !== null && hoverTimeMs !== null && (
              <div
                className={styles.hoverBadge}
                style={cssVars({ '--hover-pct': `${hoverPct}%` })}
              >
                {formatTimecodeMs(hoverTimeMs, true)}
              </div>
            )}
          </div>

          {/* Faixa Principal Única */}
          <div className={styles.mainTrack}>
            {/* Grade vertical sutil alinhada aos ticks principais */}
            {ticks
              .filter((t) => t.major && t.pct > 0 && t.pct < 100)
              .map((tick, idx) => (
                <div
                  key={`grid-${tick.timeMs}-${idx}`}
                  className={styles.gridLine}
                  style={cssVars({ '--tick-left': `${tick.pct}%` })}
                  aria-hidden="true"
                />
              ))}

            {/* Preenchimento sutil de progresso percorrido até a agulha */}
            <div className={styles.playedFill} aria-hidden="true" />

            {/* Zonas de inatividade (quando "Pular inatividade" está ativo) */}
            {showIdleGaps &&
              idleGaps.map((gap, idx) => {
                const leftPct = (gap.startMs / safeDuration) * 100;
                const widthPct = ((gap.endMs - gap.startMs) / safeDuration) * 100;
                return (
                  <div
                    key={`idle-${idx}`}
                    className={styles.idleGap}
                    style={cssVars({
                      '--span-left': `${leftPct}%`,
                      '--span-width': `${widthPct}%`,
                    })}
                    aria-hidden="true"
                  />
                );
              })}

            {/* Faixas sutis de atividade/concentração na base da trilha */}
            {spans
              .filter((s) => s.style === 'solid')
              .map((span) => {
                const leftPct = Math.max(0, Math.min(100, (span.startMs / safeDuration) * 100));
                const endPct = Math.max(leftPct, Math.min(100, (span.endMs / safeDuration) * 100));
                const widthPct = Math.max(0.4, endPct - leftPct);
                return (
                  <div
                    key={span.id}
                    className={cx(styles.ambientBand, TONE_CLASS[span.tone])}
                    style={cssVars({
                      '--span-left': `${leftPct}%`,
                      '--span-width': `${widthPct}%`,
                    })}
                    aria-hidden="true"
                  />
                );
              })}

            {/* Linhas verticais representando cada evento */}
            {visibleKeyframes.length === 0 ? (
              <div className={styles.emptyTrack}>{emptyMessage}</div>
            ) : (
              visibleKeyframes.map((kf) => {
                const leftPct = Math.max(0, Math.min(100, (kf.timeMs / safeDuration) * 100));
                const passed = kf.timeMs <= currentTimeMs;
                const isHovered = hoveredKf?.id === kf.id;
                const tooltipText = `${formatTimecodeMs(kf.timeMs, true)} · ${kf.label}${kf.detail ? ` — ${kf.detail}` : ''}`;

                return (
                  <button
                    key={kf.id}
                    type="button"
                    className={cx(
                      styles.eventMarker,
                      TONE_CLASS[kf.tone],
                      passed && styles.eventMarkerPassed,
                      isHovered && styles.eventMarkerHovered,
                    )}
                    style={cssVars({ '--ev-left': `${leftPct}%` })}
                    title={tooltipText}
                    aria-label={tooltipText}
                    onMouseEnter={() => setHoveredKf(kf)}
                    onMouseLeave={() => setHoveredKf((prev) => (prev?.id === kf.id ? null : prev))}
                    onFocus={() => setHoveredKf(kf)}
                    onBlur={() => setHoveredKf((prev) => (prev?.id === kf.id ? null : prev))}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSeek(kf.timeMs);
                      onKeyframeClick?.(kf);
                    }}
                  >
                    <span className={styles.eventHead} aria-hidden="true" />
                    <span className={styles.eventStem} aria-hidden="true" />
                  </button>
                );
              })
            )}
          </div>

          {/* Cursor fantasma ao passar o mouse */}
          {hoverPct !== null && (
            <div
              className={styles.ghostCursor}
              style={cssVars({ '--hover-pct': `${hoverPct}%` })}
              aria-hidden="true"
            />
          )}

          {/* Agulha principal (Playhead) */}
          <div className={styles.playhead} aria-hidden="true">
            <span className={styles.playheadCap} />
          </div>
        </div>
      </div>
    </div>
  );
}
