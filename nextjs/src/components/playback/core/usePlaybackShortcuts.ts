'use client';

import { useEffect } from 'react';

import type { PlaybackEngineController } from './usePlaybackEngine';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export function usePlaybackShortcuts(
  engine: PlaybackEngineController,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      const key = event.key;

      if (key === ' ' || key.toLowerCase() === 'k') {
        event.preventDefault();
        engine.togglePlay();
        return;
      }

      if (key.toLowerCase() === 'j') {
        event.preventDefault();
        if (event.shiftKey) {
          engine.cycleSpeed(-1);
        } else {
          engine.stepBy(-5000);
        }
        return;
      }

      if (key.toLowerCase() === 'l') {
        event.preventDefault();
        if (event.shiftKey) {
          engine.cycleSpeed(1);
        } else {
          engine.stepBy(5000);
        }
        return;
      }

      if (key === 'ArrowLeft') {
        event.preventDefault();
        engine.stepBy(event.shiftKey ? -100 : -1000);
        return;
      }

      if (key === 'ArrowRight') {
        event.preventDefault();
        engine.stepBy(event.shiftKey ? 100 : 1000);
        return;
      }

      if (key === '[') {
        event.preventDefault();
        engine.jumpPrevKeyframe();
        return;
      }

      if (key === ']') {
        event.preventDefault();
        engine.jumpNextKeyframe();
        return;
      }

      if (key === '+' || key === '=') {
        event.preventDefault();
        engine.zoomIn();
        return;
      }

      if (key === '-' || key === '_') {
        event.preventDefault();
        engine.zoomOut();
        return;
      }

      if (key === 'Home') {
        event.preventDefault();
        engine.seek(0);
        return;
      }

      if (key === 'End') {
        event.preventDefault();
        engine.seek(engine.durationMs);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [engine, enabled]);
}
