'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { Avatar } from '@/components/avatar/Avatar';
import { cssVars } from '@/lib/cssVars';
import { cx } from '@/lib/cx';
import { computeRulerTicks, formatTimecodeMs } from './timeFormat';
import type {
  PlaybackIdleGap,
  PlaybackKeyframe,
  PlaybackTone,
  PlaybackTrack,
} from './types';
import styles from './PlaybackTimeline.module.css';

export interface PlaybackTimelineProps {
  durationMs: number;
  currentTimeMs: number;
  zoom: number;
  tracks: PlaybackTrack[];
  idleGaps?: PlaybackIdleGap[];
  showIdleGaps?: boolean;
  headerSlot?: ReactNode;
  emptyMessage?: string;
  onSeek: (timeMs: number) => void;
  onTrackClick?: (track: PlaybackTrack) => void;
  onKeyframeClick?: (keyframe: PlaybackKeyframe, track: PlaybackTrack) => void;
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
  tracks,
  idleGaps = [],
  showIdleGaps = true,
  headerSlot,
  emptyMessage = 'Nenhuma faixa disponível para os filtros atuais.',
  onSeek,
  onTrackClick,
  onKeyframeClick,
}: PlaybackTimelineProps) {
  const safeDuration = Math.max(1000, durationMs);
  const playheadPct = Math.max(0, Math.min(100, (currentTimeMs / safeDuration) * 100));

  const pinnedTracks = useMemo(() => tracks.filter((t) => t.pinned), [tracks]);
  const scrollableTracks = useMemo(() => tracks.filter((t) => !t.pinned), [tracks]);
  const ticks = useMemo(() => computeRulerTicks(safeDuration, zoom), [safeDuration, zoom]);

  const rightScrollRef = useRef<HTMLDivElement | null>(null);
  const leftBodyRef = useRef<HTMLDivElement | null>(null);
  const rightBodyRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const [hoverTimeMs, setHoverTimeMs] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  // Auto-scroll horizontal suave mantendo a agulha visível quando zoom > 1
  useEffect(() => {
    const scroller = rightScrollRef.current;
    if (!scroller || zoom <= 1 || scrubbing) return;
    const totalW = scroller.scrollWidth;
    const viewW = scroller.clientWidth;
    if (totalW <= viewW) return;

    const headX = (playheadPct / 100) * totalW;
    const margin = Math.min(80, viewW * 0.2);
    if (headX < scroller.scrollLeft + margin) {
      scroller.scrollLeft = Math.max(0, headX - margin);
    } else if (headX > scroller.scrollLeft + viewW - margin) {
      scroller.scrollLeft = Math.min(totalW - viewW, headX - viewW + margin);
    }
  }, [playheadPct, zoom, scrubbing]);

  // Sincroniza scroll vertical entre a coluna esquerda (cabeçalhos) e direita (faixas)
  const syncVerticalScroll = useCallback((source: 'left' | 'right') => {
    const left = leftBodyRef.current;
    const right = rightBodyRef.current;
    if (!left || !right) return;
    if (source === 'left') {
      if (right.scrollTop !== left.scrollTop) right.scrollTop = left.scrollTop;
    } else {
      if (left.scrollTop !== right.scrollTop) left.scrollTop = right.scrollTop;
    }
  }, []);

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

  const handleRulerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setScrubbing(true);
      const t = clientXToTimeMs(event.clientX);
      setHoverTimeMs(t);
      onSeek(t);
    },
    [clientXToTimeMs, onSeek],
  );

  const handleRulerPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const t = clientXToTimeMs(event.clientX);
      setHoverTimeMs(t);
      if (scrubbing) {
        onSeek(t);
      }
    },
    [clientXToTimeMs, scrubbing, onSeek],
  );

  const handleRulerPointerUp = useCallback(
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

  const renderTrackHeader = (track: PlaybackTrack) => {
    const clickable = Boolean(onTrackClick);
    const Tag = clickable ? 'button' : 'div';
    return (
      <Tag
        key={track.id}
        type={clickable ? 'button' : undefined}
        className={cx(
          styles.trackHeader,
          track.pinned && styles.trackHeaderPinned,
          track.highlighted && styles.trackHeaderHighlighted,
          track.active && styles.trackHeaderActive,
          clickable && styles.trackHeaderClickable,
        )}
        onClick={clickable ? () => onTrackClick?.(track) : undefined}
      >
        {track.avatarIndex !== undefined ? (
          <Avatar index={track.avatarIndex} size="sm" name={track.label} />
        ) : (
          <span
            className={cx(
              styles.trackDot,
              TONE_CLASS[track.badgeTone ?? 'primary'],
            )}
            aria-hidden="true"
          />
        )}
        <div className={styles.trackMeta}>
          <span className={styles.trackLabel} title={track.label}>
            {track.label}
          </span>
          {track.sublabel && (
            <span className={styles.trackSublabel} title={track.sublabel}>
              {track.sublabel}
            </span>
          )}
        </div>
        {track.badge && (
          <span className={cx(styles.trackBadge, TONE_CLASS[track.badgeTone ?? 'muted'])}>
            {track.badge}
          </span>
        )}
      </Tag>
    );
  };

  const renderTrackLane = (track: PlaybackTrack) => {
    return (
      <div
        key={track.id}
        className={cx(
          styles.lane,
          track.pinned && styles.lanePinned,
          track.highlighted && styles.laneHighlighted,
          track.active && styles.laneActive,
        )}
        onClick={(event) => {
          // Clicar na área vazia da faixa posiciona a agulha naquele tempo
          if ((event.target as HTMLElement).closest('button')) return;
          onSeek(clientXToTimeMs(event.clientX));
        }}
      >
        {/* Zonas de inatividade hachuradas */}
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

        {/* Spans (barras de elaboração / estado) */}
        {track.spans.map((span) => {
          const leftPct = Math.max(0, Math.min(100, (span.startMs / safeDuration) * 100));
          const endPct = Math.max(leftPct, Math.min(100, (span.endMs / safeDuration) * 100));
          const widthPct = Math.max(0.4, endPct - leftPct);
          return (
            <div
              key={span.id}
              className={cx(
                styles.spanBar,
                TONE_CLASS[span.tone],
                span.style === 'subtle' && styles.spanSubtle,
                span.style === 'striped' && styles.spanStriped,
              )}
              style={cssVars({
                '--span-left': `${leftPct}%`,
                '--span-width': `${widthPct}%`,
              })}
              title={span.label}
            >
              {span.label && widthPct > 10 && (
                <span className={styles.spanLabel}>{span.label}</span>
              )}
            </div>
          );
        })}

        {/* Keyframes (losangos/marcadores clicáveis) */}
        {track.keyframes.map((kf) => {
          const leftPct = Math.max(0, Math.min(100, (kf.timeMs / safeDuration) * 100));
          const passed = kf.timeMs <= currentTimeMs;
          const tooltipText = `${formatTimecodeMs(kf.timeMs, true)} · ${kf.label}${kf.detail ? ` — ${kf.detail}` : ''}`;
          return (
            <button
              key={kf.id}
              type="button"
              className={cx(
                styles.keyframe,
                TONE_CLASS[kf.tone],
                passed && styles.keyframePassed,
              )}
              style={cssVars({ '--kf-left': `${leftPct}%` })}
              title={tooltipText}
              aria-label={tooltipText}
              onClick={(event) => {
                event.stopPropagation();
                onSeek(kf.timeMs);
                onKeyframeClick?.(kf, track);
              }}
            >
              <span className={styles.keyframeDiamond} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    );
  };

  const hoverPct =
    hoverTimeMs !== null ? Math.max(0, Math.min(100, (hoverTimeMs / safeDuration) * 100)) : null;

  return (
    <div className={styles.root}>
      {/* Coluna Esquerda: Filtros + Cabeçalhos das Faixas */}
      <div className={styles.leftCol}>
        <div className={styles.leftTop}>
          {headerSlot ?? <span className={styles.leftTitle}>Faixas</span>}
        </div>

        {pinnedTracks.length > 0 && (
          <div className={styles.pinnedHeaders}>
            {pinnedTracks.map(renderTrackHeader)}
          </div>
        )}

        <div
          ref={leftBodyRef}
          className={styles.leftBody}
          onScroll={() => syncVerticalScroll('left')}
        >
          {scrollableTracks.length === 0 ? (
            <div className={styles.emptyLeft}>{emptyMessage}</div>
          ) : (
            scrollableTracks.map(renderTrackHeader)
          )}
        </div>
      </div>

      {/* Coluna Direita: Régua + Canvas de Faixas com Zoom horizontal */}
      <div ref={rightScrollRef} className={styles.rightCol}>
        <div
          ref={canvasRef}
          className={styles.canvas}
          style={cssVars({
            '--timeline-zoom-width': `${Math.round(zoom * 100)}%`,
            '--playhead-pct': `${playheadPct}%`,
          })}
        >
          {/* Régua graduada clicável e arrastável */}
          <div
            className={styles.ruler}
            onPointerDown={handleRulerPointerDown}
            onPointerMove={handleRulerPointerMove}
            onPointerUp={handleRulerPointerUp}
            onPointerLeave={() => {
              if (!scrubbing) setHoverTimeMs(null);
            }}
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
                key={`${tick.timeMs}-${idx}`}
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

          {/* Faixas fixas (Faixa Mestre) */}
          {pinnedTracks.length > 0 && (
            <div className={styles.pinnedLanes}>
              {pinnedTracks.map(renderTrackLane)}
            </div>
          )}

          {/* Faixas roláveis */}
          <div
            ref={rightBodyRef}
            className={styles.rightBody}
            onScroll={() => syncVerticalScroll('right')}
          >
            {scrollableTracks.length === 0 ? (
              <div className={styles.emptyRight} />
            ) : (
              scrollableTracks.map(renderTrackLane)
            )}
          </div>

          {/* Hover ghost cursor vertical */}
          {hoverPct !== null && (
            <div
              className={styles.ghostCursor}
              style={cssVars({ '--hover-pct': `${hoverPct}%` })}
              aria-hidden="true"
            />
          )}

          {/* Agulha principal (Playhead) atravessando toda a timeline */}
          <div className={styles.playhead} aria-hidden="true">
            <span className={styles.playheadCap} />
          </div>
        </div>
      </div>
    </div>
  );
}
