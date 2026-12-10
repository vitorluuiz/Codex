'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  PLAYBACK_SPEEDS,
  type PlaybackIdleGap,
  type PlaybackKeyframe,
  type PlaybackScene,
  type PlaybackSpeed,
} from './types';

export interface UsePlaybackEngineOptions {
  scenes: PlaybackScene[];
  initialSceneId?: string;
  initialTimeMs?: number;
  keyframes: PlaybackKeyframe[];
  idleGaps?: PlaybackIdleGap[];
  onSceneChange?: (sceneId: string) => void;
}

export interface PlaybackEngineController {
  sceneId: string;
  scene: PlaybackScene | null;
  sceneIndex: number;
  durationMs: number;
  currentTimeMs: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  zoom: number;
  skipIdle: boolean;
  autoAdvanceScene: boolean;
  lastSkippedGapMs: number | null;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  restart: () => void;
  seek: (ms: number) => void;
  stepBy: (deltaMs: number) => void;
  setSpeed: (speed: PlaybackSpeed) => void;
  cycleSpeed: (direction: 1 | -1) => void;
  setZoom: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setSkipIdle: (enabled: boolean) => void;
  setAutoAdvanceScene: (enabled: boolean) => void;
  jumpPrevKeyframe: () => void;
  jumpNextKeyframe: () => void;
  selectScene: (id: string, initialTimeMs?: number) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;

export function usePlaybackEngine({
  scenes,
  initialSceneId,
  initialTimeMs = 0,
  keyframes,
  idleGaps = [],
  onSceneChange,
}: UsePlaybackEngineOptions): PlaybackEngineController {
  const [sceneId, setSceneId] = useState<string>(() => {
    if (initialSceneId && scenes.some((s) => s.id === initialSceneId)) {
      return initialSceneId;
    }
    return scenes[0]?.id ?? '';
  });

  const sceneIndex = useMemo(() => {
    const idx = scenes.findIndex((s) => s.id === sceneId);
    return idx >= 0 ? idx : 0;
  }, [scenes, sceneId]);

  const scene = scenes[sceneIndex] ?? null;
  const durationMs = Math.max(1000, scene?.durationMs ?? 1000);

  const [currentTimeMs, setCurrentTimeMs] = useState<number>(() =>
    Math.max(0, Math.min(durationMs, initialTimeMs)),
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeedState] = useState<PlaybackSpeed>(1);
  const [zoom, setZoomState] = useState<number>(1);
  const [skipIdle, setSkipIdle] = useState<boolean>(false);
  const [autoAdvanceScene, setAutoAdvanceScene] = useState<boolean>(false);
  const [lastSkippedGapMs, setLastSkippedGapMs] = useState<number | null>(null);

  const currentTimeRef = useRef(currentTimeMs);
  currentTimeRef.current = currentTimeMs;

  const skipFeedbackTimerRef = useRef<number | null>(null);

  const triggerSkipFeedback = useCallback((skippedMs: number) => {
    setLastSkippedGapMs(skippedMs);
    if (skipFeedbackTimerRef.current !== null) {
      window.clearTimeout(skipFeedbackTimerRef.current);
    }
    skipFeedbackTimerRef.current = window.setTimeout(() => {
      setLastSkippedGapMs(null);
      skipFeedbackTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (skipFeedbackTimerRef.current !== null) {
        window.clearTimeout(skipFeedbackTimerRef.current);
      }
    };
  }, []);

  const sortedKeyframeTimes = useMemo(() => {
    const unique = new Set<number>();
    for (const kf of keyframes) {
      unique.add(Math.max(0, Math.min(durationMs, Math.round(kf.timeMs))));
    }
    return Array.from(unique).sort((a, b) => a - b);
  }, [keyframes, durationMs]);

  const selectScene = useCallback(
    (nextId: string, nextTimeMs = 0) => {
      const target = scenes.find((s) => s.id === nextId);
      if (!target) return;
      const clamped = Math.max(0, Math.min(target.durationMs, Math.round(nextTimeMs)));
      setSceneId(target.id);
      setCurrentTimeMs(clamped);
      currentTimeRef.current = clamped;
      onSceneChange?.(target.id);
    },
    [scenes, onSceneChange],
  );

  const seek = useCallback(
    (ms: number) => {
      const clamped = Math.max(0, Math.min(durationMs, Math.round(ms)));
      currentTimeRef.current = clamped;
      setCurrentTimeMs(clamped);
    },
    [durationMs],
  );

  const play = useCallback(() => {
    if (currentTimeRef.current >= durationMs) {
      currentTimeRef.current = 0;
      setCurrentTimeMs(0);
    }
    setIsPlaying(true);
  }, [durationMs]);

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && currentTimeRef.current >= durationMs) {
        currentTimeRef.current = 0;
        setCurrentTimeMs(0);
      }
      return !prev;
    });
  }, [durationMs]);

  const restart = useCallback(() => {
    currentTimeRef.current = 0;
    setCurrentTimeMs(0);
  }, []);

  const stepBy = useCallback(
    (deltaMs: number) => {
      seek(currentTimeRef.current + deltaMs);
    },
    [seek],
  );

  const setSpeed = useCallback((next: PlaybackSpeed) => {
    setSpeedState(next);
  }, []);

  const cycleSpeed = useCallback((direction: 1 | -1) => {
    setSpeedState((prev) => {
      const idx = PLAYBACK_SPEEDS.indexOf(prev);
      const nextIdx = Math.max(0, Math.min(PLAYBACK_SPEEDS.length - 1, idx + direction));
      return PLAYBACK_SPEEDS[nextIdx] ?? 1;
    });
  }, []);

  const setZoom = useCallback((next: number) => {
    const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(next * 2) / 2));
    setZoomState(clamped);
  }, []);

  const zoomIn = useCallback(() => {
    setZoomState((prev) => Math.min(MAX_ZOOM, prev < 2 ? prev + 0.5 : prev + 1));
  }, []);

  const zoomOut = useCallback(() => {
    setZoomState((prev) => Math.max(MIN_ZOOM, prev <= 2 ? prev - 0.5 : prev - 1));
  }, []);

  const jumpPrevKeyframe = useCallback(() => {
    const now = currentTimeRef.current;
    // Margem de 150ms para permitir clicar "anterior" em sequência sem ficar preso no mesmo ponto
    for (let i = sortedKeyframeTimes.length - 1; i >= 0; i--) {
      const t = sortedKeyframeTimes[i]!;
      if (t < now - 150) {
        seek(t);
        return;
      }
    }
    seek(0);
  }, [sortedKeyframeTimes, seek]);

  const jumpNextKeyframe = useCallback(() => {
    const now = currentTimeRef.current;
    for (let i = 0; i < sortedKeyframeTimes.length; i++) {
      const t = sortedKeyframeTimes[i]!;
      if (t > now + 50) {
        seek(t);
        return;
      }
    }
    seek(durationMs);
  }, [sortedKeyframeTimes, seek, durationMs]);

  // Motor principal de reprodução em milissegundos via requestAnimationFrame
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastFrameAt = performance.now();

    const tick = (now: number) => {
      const deltaRealMs = Math.min(100, Math.max(0, now - lastFrameAt));
      lastFrameAt = now;

      let nextMs = currentTimeRef.current + deltaRealMs * speed;

      if (skipIdle && idleGaps.length > 0) {
        const activeGap = idleGaps.find(
          (gap) => nextMs >= gap.startMs + 250 && nextMs < gap.endMs - 350,
        );
        if (activeGap) {
          const targetMs = Math.min(durationMs, Math.max(nextMs, activeGap.endMs - 300));
          const skipped = Math.round(targetMs - nextMs);
          if (skipped >= 1000) {
            nextMs = targetMs;
            triggerSkipFeedback(skipped);
          }
        }
      }

      if (nextMs >= durationMs) {
        currentTimeRef.current = durationMs;
        setCurrentTimeMs(durationMs);

        if (autoAdvanceScene && sceneIndex + 1 < scenes.length) {
          const nextScene = scenes[sceneIndex + 1]!;
          setSceneId(nextScene.id);
          currentTimeRef.current = 0;
          setCurrentTimeMs(0);
          onSceneChange?.(nextScene.id);
          return;
        }

        setIsPlaying(false);
        return;
      }

      currentTimeRef.current = nextMs;
      setCurrentTimeMs(Math.round(nextMs));
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    isPlaying,
    speed,
    durationMs,
    skipIdle,
    idleGaps,
    autoAdvanceScene,
    sceneIndex,
    scenes,
    onSceneChange,
    triggerSkipFeedback,
  ]);

  return {
    sceneId: scene?.id ?? sceneId,
    scene,
    sceneIndex,
    durationMs,
    currentTimeMs,
    isPlaying,
    speed,
    zoom,
    skipIdle,
    autoAdvanceScene,
    lastSkippedGapMs,
    play,
    pause,
    togglePlay,
    restart,
    seek,
    stepBy,
    setSpeed,
    cycleSpeed,
    setZoom,
    zoomIn,
    zoomOut,
    setSkipIdle,
    setAutoAdvanceScene,
    jumpPrevKeyframe,
    jumpNextKeyframe,
    selectScene,
  };
}
