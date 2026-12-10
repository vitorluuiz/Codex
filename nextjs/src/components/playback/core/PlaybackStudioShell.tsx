'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { cssVars } from '@/lib/cssVars';
import styles from './PlaybackStudioShell.module.css';

export interface PlaybackStudioShellProps {
  header: ReactNode;
  stage: ReactNode;
  transport: ReactNode;
  timeline: ReactNode;
  initialTimelineHeight?: number;
}

const MIN_TIMELINE_H = 128;

export function PlaybackStudioShell({
  header,
  stage,
  transport,
  timeline,
  initialTimelineHeight = 168,
}: PlaybackStudioShellProps) {
  const [timelineHeight, setTimelineHeight] = useState<number>(initialTimelineHeight);
  const [dragging, setDragging] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const clampHeight = useCallback((raw: number) => {
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;
    const maxH = Math.max(MIN_TIMELINE_H + 40, Math.round(viewportH * 0.55));
    return Math.max(MIN_TIMELINE_H, Math.min(maxH, Math.round(raw)));
  }, []);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = timelineHeight;
      setDragging(true);

      const handleMove = (moveEvent: PointerEvent) => {
        const delta = startY - moveEvent.clientY;
        setTimelineHeight(clampHeight(startHeight + delta));
      };

      const handleUp = () => {
        setDragging(false);
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
    },
    [timelineHeight, clampHeight],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setTimelineHeight((prev) => clampHeight(prev + 24));
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        setTimelineHeight((prev) => clampHeight(prev - 24));
      }
    },
    [clampHeight],
  );

  useEffect(() => {
    const onResize = () => {
      setTimelineHeight((prev) => clampHeight(prev));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampHeight]);

  return (
    <div
      ref={shellRef}
      className={styles.shell}
      style={cssVars({ '--timeline-panel-h': `${timelineHeight}px` })}
      data-dragging={dragging ? 'true' : undefined}
    >
      <header className={styles.header}>{header}</header>

      <main className={styles.stage}>{stage}</main>

      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionar altura da linha do tempo"
        aria-valuenow={timelineHeight}
        aria-valuemin={MIN_TIMELINE_H}
        tabIndex={0}
        className={styles.splitter}
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
      >
        <span className={styles.splitterHandle} aria-hidden="true" />
      </div>

      <section className={styles.dock} aria-label="Transporte e linha do tempo">
        <div className={styles.transport}>{transport}</div>
        <div className={styles.timeline}>{timeline}</div>
      </section>
    </div>
  );
}
