'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Tooltip } from '@/components/ds';
import { Icon } from '@/components/icons/Icons';
import { cx } from '@/lib/cx';
import type { DraftPhase } from '@/lib/types';
import type { ChallengeScreen } from '../types';
import { SimulatedStage } from './SimulatedMatch';
import { useSimulatedMatch } from './useSimulatedMatch';
import { VirtualStageViewport } from './VirtualStageViewport';
import styles from './PhaseSimulationModal.module.css';

type SimulationScope = 'single' | 'set';

const SCREEN_SHORTCUTS: { id: ChallengeScreen; label: string }[] = [
  { id: 'intro', label: 'Intro' },
  { id: 'challenge', label: 'Desafio' },
  { id: 'individual', label: 'Feedback' },
  { id: 'collective', label: 'Comparação' },
  { id: 'podium', label: 'Pódio' },
];

export interface PhaseSimulationModalProps {
  open: boolean;
  phases: DraftPhase[];
  activePhaseId?: string | null;
  onClose: () => void;
}

export function PhaseSimulationModal({
  open,
  phases,
  activePhaseId,
  onClose,
}: PhaseSimulationModalProps) {
  if (!open || phases.length === 0 || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <PhaseSimulationModalInner
      phases={phases}
      activePhaseId={activePhaseId}
      onClose={onClose}
    />,
    document.body,
  );
}

function PhaseSimulationModalInner({
  phases,
  activePhaseId,
  onClose,
}: Omit<PhaseSimulationModalProps, 'open'>) {
  const modalRef = useRef<HTMLDivElement | null>(null);

  const selectedIndex = useMemo(() => {
    if (!activePhaseId) return 0;
    const found = phases.findIndex((p) => p.id === activePhaseId);
    return found >= 0 ? found : 0;
  }, [phases, activePhaseId]);

  const [scope, setScope] = useState<SimulationScope>('single');
  const [timerEnabled, setTimerEnabled] = useState<boolean>(true);

  const effectivePhases = useMemo(
    () => (scope === 'single' ? [phases[selectedIndex]!] : phases),
    [scope, phases, selectedIndex],
  );

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    modalRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      className={styles.backdrop}
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={modalRef}
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-label="Simulação da fase como participante"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <SimulationWorkspace
          key={scope}
          phases={effectivePhases}
          totalSetCount={phases.length}
          canSwitchScope={phases.length > 1}
          scope={scope}
          onChangeScope={setScope}
          timerEnabled={timerEnabled}
          onToggleTimer={() => setTimerEnabled((prev) => !prev)}
          onClose={onClose}
        />
      </div>
    </div>
  );
}

interface SimulationWorkspaceProps {
  phases: DraftPhase[];
  totalSetCount: number;
  canSwitchScope: boolean;
  scope: SimulationScope;
  onChangeScope: (next: SimulationScope) => void;
  timerEnabled: boolean;
  onToggleTimer: () => void;
  onClose: () => void;
}

function SimulationWorkspace({
  phases,
  totalSetCount,
  canSwitchScope,
  scope,
  onChangeScope,
  timerEnabled,
  onToggleTimer,
  onClose,
}: SimulationWorkspaceProps) {
  const controller = useSimulatedMatch({
    phases,
    initialPhaseIndex: 0,
    flowMode: 'full',
    includeIntro: true,
    timerEnabled,
    autoResetOnIdleTimeout: false,
  });

  const warningSummary = controller.warnings.join(' · ');

  function handleRestart() {
    if (controller.screen === 'podium') {
      controller.restartMatch(0);
    } else {
      controller.restartPhase();
    }
  }

  return (
    <>
      <header className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <span className={styles.simBadge}>
            <Icon.Play size={13} />
            Simulação · Participante
          </span>

          {canSwitchScope && (
            <div className={styles.segmented} role="group" aria-label="Escopo da simulação">
              <button
                type="button"
                className={cx(
                  styles.segmentBtn,
                  scope === 'single' && styles.segmentBtnActive,
                )}
                onClick={() => onChangeScope('single')}
              >
                Fase atual
              </button>
              <button
                type="button"
                className={cx(
                  styles.segmentBtn,
                  scope === 'set' && styles.segmentBtnActive,
                )}
                onClick={() => onChangeScope('set')}
              >
                Conjunto inteiro ({totalSetCount})
              </button>
            </div>
          )}

          {scope === 'set' && phases.length > 1 && controller.screen !== 'podium' && (
            <div className={styles.segmented} role="group" aria-label="Navegar entre fases">
              <button
                type="button"
                className={styles.segmentBtn}
                disabled={controller.phaseIndex <= 0}
                onClick={() => controller.selectPhaseIndex(controller.phaseIndex - 1)}
                aria-label="Fase anterior"
              >
                ‹
              </button>
              <span className={styles.segmentBtn} aria-live="polite">
                Fase {controller.phaseNumber}/{controller.totalPhases}
              </span>
              <button
                type="button"
                className={styles.segmentBtn}
                disabled={controller.phaseIndex >= controller.totalPhases - 1}
                onClick={() => controller.selectPhaseIndex(controller.phaseIndex + 1)}
                aria-label="Próxima fase"
              >
                ›
              </button>
            </div>
          )}

          {controller.warnings.length > 0 && (
            <Tooltip label={`Rascunho incompleto (usando placeholders): ${warningSummary}`}>
              <span className={styles.warningChip}>
                <Icon.Alert size={14} />
                <span>{controller.warnings[0]}</span>
                {controller.warnings.length > 1 && (
                  <span>+{controller.warnings.length - 1}</span>
                )}
              </span>
            </Tooltip>
          )}
        </div>

        <div className={styles.toolbarGroup}>
          <div className={styles.segmented} role="tablist" aria-label="Atalhos de telas">
            {SCREEN_SHORTCUTS.map((item) => {
              const isCurrent =
                controller.screen === item.id ||
                (item.id === 'individual' &&
                  (controller.screen === 'waiting' || controller.screen === 'timeup'));
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  className={cx(styles.segmentBtn, isCurrent && styles.segmentBtnActive)}
                  onClick={() => controller.jumpToScreen(item.id)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={cx(styles.toolBtn, timerEnabled && styles.toolBtnActive)}
            onClick={onToggleTimer}
            title={
              timerEnabled
                ? 'Cronômetro em contagem regressiva (clique para travar)'
                : 'Cronômetro fixo (clique para ativar contagem)'
            }
          >
            <Icon.Clock size={14} />
            <span>{timerEnabled ? 'Relógio ativo' : 'Relógio fixo'}</span>
          </button>

          <button
            type="button"
            className={styles.toolBtn}
            onClick={handleRestart}
            title="Reiniciar tentativa atual"
          >
            <Icon.Restart size={14} />
            <span>Reiniciar</span>
          </button>

          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Fechar simulação"
          >
            <Icon.Close size={14} />
            <span>Fechar</span>
          </button>
        </div>
      </header>

      <div className={styles.stageBody}>
        <VirtualStageViewport
          className={styles.viewportFill}
          containOverscroll
          allowMobileExpand={false}
        >
          <SimulatedStage controller={controller} flowMode="full" muted={false} />
        </VirtualStageViewport>
      </div>
    </>
  );
}
