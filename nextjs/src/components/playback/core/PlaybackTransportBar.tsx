'use client';

import { useState } from 'react';

import { Tooltip } from '@/components/ds';
import { Icon } from '@/components/icons/Icons';
import { cx } from '@/lib/cx';
import { formatTimecodeMs } from './timeFormat';
import { PLAYBACK_SPEEDS } from './types';
import type { PlaybackEngineController } from './usePlaybackEngine';
import styles from './PlaybackTransportBar.module.css';

export interface PlaybackTransportBarProps {
  engine: PlaybackEngineController;
  sceneCount?: number;
}

export function PlaybackTransportBar({
  engine,
  sceneCount = 1,
}: PlaybackTransportBarProps) {
  const [showShortcuts, setShowShortcuts] = useState(false);

  return (
    <div className={styles.bar} role="toolbar" aria-label="Controles de reprodução">
      {/* Esquerda: Botões de transporte + Timecode */}
      <div className={styles.group}>
        <Tooltip label="Reiniciar cena (Home)" openDirection="top">
          <button
            type="button"
            className={styles.iconBtn}
            onClick={engine.restart}
            aria-label="Reiniciar cena"
          >
            <Icon.Restart size={16} />
          </button>
        </Tooltip>

        <Tooltip label="Evento anterior ([)" openDirection="top">
          <button
            type="button"
            className={styles.iconBtn}
            onClick={engine.jumpPrevKeyframe}
            aria-label="Evento anterior"
          >
            <Icon.SkipPrev size={16} />
          </button>
        </Tooltip>

        <Tooltip
          label={engine.isPlaying ? 'Pausar (Espaço ou K)' : 'Reproduzir (Espaço ou K)'}
          openDirection="top"
        >
          <button
            type="button"
            className={cx(styles.playBtn, engine.isPlaying && styles.playBtnActive)}
            onClick={engine.togglePlay}
            aria-label={engine.isPlaying ? 'Pausar' : 'Reproduzir'}
          >
            {engine.isPlaying ? <Icon.Pause size={18} /> : <Icon.Play size={18} />}
          </button>
        </Tooltip>

        <Tooltip label="Próximo evento (])" openDirection="top">
          <button
            type="button"
            className={styles.iconBtn}
            onClick={engine.jumpNextKeyframe}
            aria-label="Próximo evento"
          >
            <Icon.SkipNext size={16} />
          </button>
        </Tooltip>

        <div className={styles.timecode} aria-live="off">
          <span className={styles.timeCurrent}>{formatTimecodeMs(engine.currentTimeMs, true)}</span>
          <span className={styles.timeSlash}>/</span>
          <span className={styles.timeDuration}>{formatTimecodeMs(engine.durationMs, true)}</span>
        </div>

        {engine.lastSkippedGapMs !== null && (
          <span className={styles.skipToast} role="status">
            Saltou {(engine.lastSkippedGapMs / 1000).toFixed(1)}s sem atividade
          </span>
        )}
      </div>

      {/* Centro: Velocidades */}
      <div className={styles.speedGroup} role="group" aria-label="Velocidade de reprodução">
        {PLAYBACK_SPEEDS.map((spd) => (
          <button
            key={spd}
            type="button"
            className={cx(styles.speedBtn, engine.speed === spd && styles.speedBtnActive)}
            onClick={() => engine.setSpeed(spd)}
            aria-pressed={engine.speed === spd}
          >
            {spd}x
          </button>
        ))}
      </div>

      {/* Direita: Pular inatividade, Auto-avançar, Zoom, Atalhos */}
      <div className={styles.group}>
        <Tooltip
          label="Pula automaticamente intervalos >= 2,5s sem atividade"
          openDirection="top"
        >
          <button
            type="button"
            className={cx(styles.toggleChip, engine.skipIdle && styles.toggleChipActive)}
            onClick={() => engine.setSkipIdle(!engine.skipIdle)}
            aria-pressed={engine.skipIdle}
          >
            <Icon.FastForward size={14} />
            <span>Pular inatividade</span>
          </button>
        </Tooltip>

        {sceneCount > 1 && (
          <Tooltip label="Avança automaticamente para a próxima fase ao terminar" openDirection="top">
            <button
              type="button"
              className={cx(
                styles.toggleChip,
                engine.autoAdvanceScene && styles.toggleChipActive,
              )}
              onClick={() => engine.setAutoAdvanceScene(!engine.autoAdvanceScene)}
              aria-pressed={engine.autoAdvanceScene}
            >
              <span>Auto-avançar</span>
            </button>
          </Tooltip>
        )}

        <div className={styles.zoomGroup} role="group" aria-label="Zoom da timeline">
          <Tooltip label="Diminuir zoom (-)" openDirection="top">
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={engine.zoomOut}
              disabled={engine.zoom <= 1}
              aria-label="Diminuir zoom"
            >
              <Icon.ZoomOut size={14} />
            </button>
          </Tooltip>
          <span className={styles.zoomValue}>{Math.round(engine.zoom * 100)}%</span>
          <Tooltip label="Aumentar zoom (+)" openDirection="top">
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={engine.zoomIn}
              disabled={engine.zoom >= 6}
              aria-label="Aumentar zoom"
            >
              <Icon.ZoomIn size={14} />
            </button>
          </Tooltip>
        </div>

        <div className={styles.shortcutsWrap}>
          <button
            type="button"
            className={cx(styles.iconBtn, showShortcuts && styles.iconBtnActive)}
            onClick={() => setShowShortcuts((prev) => !prev)}
            aria-expanded={showShortcuts}
            aria-label="Atalhos de teclado"
            title="Atalhos de teclado"
          >
            <Icon.Info size={16} />
          </button>

          {showShortcuts && (
            <div className={styles.shortcutsPopover} role="dialog" aria-label="Atalhos de teclado">
              <div className={styles.shortcutsHeader}>
                <span>Atalhos do Estúdio</span>
                <button
                  type="button"
                  className={styles.shortcutsClose}
                  onClick={() => setShowShortcuts(false)}
                  aria-label="Fechar atalhos"
                >
                  <Icon.Close size={12} />
                </button>
              </div>
              <dl className={styles.shortcutsList}>
                <div>
                  <dt><kbd>Espaço</kbd> / <kbd>K</kbd></dt>
                  <dd>Play / Pause</dd>
                </div>
                <div>
                  <dt><kbd>J</kbd> / <kbd>L</kbd></dt>
                  <dd>-5s / +5s (Shift: velocidade)</dd>
                </div>
                <div>
                  <dt><kbd>←</kbd> / <kbd>→</kbd></dt>
                  <dd>-1s / +1s (Shift: ±100ms)</dd>
                </div>
                <div>
                  <dt><kbd>[</kbd> / <kbd>]</kbd></dt>
                  <dd>Evento anterior / próximo</dd>
                </div>
                <div>
                  <dt><kbd>+</kbd> / <kbd>-</kbd></dt>
                  <dd>Zoom na régua</dd>
                </div>
                <div>
                  <dt><kbd>Home</kbd> / <kbd>End</kbd></dt>
                  <dd>Início / Fim da cena</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
