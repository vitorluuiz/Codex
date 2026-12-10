'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { Icon } from '@/components/icons/Icons';
import { KIND_META } from '@/components/set-editor/phaseKinds';
import { cx } from '@/lib/cx';
import type { MatchReport } from '@/lib/types';
import {
  PlaybackStudioShell,
  PlaybackTimeline,
  PlaybackTransportBar,
  usePlaybackEngine,
  usePlaybackShortcuts,
  type PlaybackKeyframe,
  type PlaybackTrack,
} from '../core';
import {
  buildSubmissionOnlyTelemetry,
  buildTelemetryIndex,
  reconstructStateAt,
  type ParticipantPhaseTelemetry,
} from '../telemetry';
import { CollectivePlaybackStage } from './CollectivePlaybackStage';
import { IndividualPlaybackStage } from './IndividualPlaybackStage';
import {
  buildCollectiveTracks,
  buildIndividualTracks,
  buildMatchScenes,
  type ParticipantFilterResult,
} from './matchReportAdapter';
import styles from './MatchPlaybackView.module.css';

export type PlaybackViewMode = 'collective' | 'individual';

export interface MatchPlaybackViewProps {
  report: MatchReport;
  initialPhaseId?: string;
  initialView?: PlaybackViewMode;
  initialParticipantId?: string;
  initialCompareIds?: string[];
  backHref?: string;
  backLabel?: string;
  devBanner?: string;
  /** Mapa opcional `${participantId}:${phaseId}` -> telemetria granular tecla a tecla. */
  telemetryByKey?: Record<string, ParticipantPhaseTelemetry>;
}

export function MatchPlaybackView({
  report,
  initialPhaseId,
  initialView = 'collective',
  initialParticipantId,
  initialCompareIds = [],
  backHref,
  backLabel = 'Voltar ao relatório',
  devBanner,
  telemetryByKey,
}: MatchPlaybackViewProps) {
  const scenes = useMemo(() => buildMatchScenes(report), [report]);

  const [viewMode, setViewMode] = useState<PlaybackViewMode>(() => {
    if (initialView === 'individual' && report.participants.length > 0) {
      return 'individual';
    }
    return 'collective';
  });

  const [selectedParticipantId, setSelectedParticipantId] = useState<string>(() => {
    if (
      initialParticipantId &&
      report.participants.some((p) => p.participantId === initialParticipantId)
    ) {
      return initialParticipantId;
    }
    return report.participants[0]?.participantId ?? '';
  });

  const [compareIds, setCompareIds] = useState<string[]>(() =>
    initialCompareIds.filter((id) =>
      report.participants.some((p) => p.participantId === id),
    ),
  );

  const [trackSearch, setTrackSearch] = useState('');
  const [resultFilter, setResultFilter] = useState<ParticipantFilterResult>('all');

  const resolvedInitialPhaseId = useMemo(() => {
    if (initialPhaseId && report.phases.some((p) => p.phaseId === initialPhaseId)) {
      return initialPhaseId;
    }
    return report.phases[0]?.phaseId ?? '';
  }, [initialPhaseId, report.phases]);

  // Estado da fase ativa é mantido sincronizado com o engine
  const [activePhaseId, setActivePhaseId] = useState<string>(resolvedInitialPhaseId);

  const activePhase = useMemo(
    () =>
      report.phases.find((p) => p.phaseId === activePhaseId) ??
      report.phases[0] ??
      null,
    [report.phases, activePhaseId],
  );

  const selectedParticipant = useMemo(
    () =>
      report.participants.find((p) => p.participantId === selectedParticipantId) ??
      report.participants[0] ??
      null,
    [report.participants, selectedParticipantId],
  );

  const selectedAnswer = useMemo(() => {
    if (!selectedParticipant || !activePhase) return undefined;
    return selectedParticipant.answers.find((a) => a.phaseId === activePhase.phaseId);
  }, [selectedParticipant, activePhase]);

  const activeTelemetry = useMemo<ParticipantPhaseTelemetry | null>(() => {
    if (!activePhase || !selectedParticipant) return null;
    const key = `${selectedParticipant.participantId}:${activePhase.phaseId}`;
    const custom = telemetryByKey?.[key];
    if (custom) return custom;
    return buildSubmissionOnlyTelemetry(
      activePhase,
      selectedParticipant.participantId,
      selectedAnswer,
    );
  }, [activePhase, selectedParticipant, selectedAnswer, telemetryByKey]);

  const telemetryIndex = useMemo(
    () => (activeTelemetry ? buildTelemetryIndex(activeTelemetry) : null),
    [activeTelemetry],
  );

  // Calcula tracks, keyframes e idleGaps para o modo atual
  const timelineData = useMemo(() => {
    if (!activePhase) {
      return { tracks: [], allKeyframes: [], idleGaps: [] };
    }

    if (viewMode === 'individual' && selectedParticipant && activeTelemetry) {
      return buildIndividualTracks(
        activePhase,
        selectedParticipant,
        selectedAnswer,
        activeTelemetry,
      );
    }

    return buildCollectiveTracks(report, activePhase, {
      search: trackSearch,
      result: resultFilter,
      compareIds,
    });
  }, [
    activePhase,
    viewMode,
    selectedParticipant,
    selectedAnswer,
    activeTelemetry,
    report,
    trackSearch,
    resultFilter,
    compareIds,
  ]);

  const engine = usePlaybackEngine({
    scenes,
    initialSceneId: resolvedInitialPhaseId,
    keyframes: timelineData.allKeyframes,
    idleGaps: timelineData.idleGaps,
    onSceneChange: setActivePhaseId,
  });

  usePlaybackShortcuts(engine, true);

  // Sincroniza query params na URL sem recarregar a página no servidor
  useEffect(() => {
    if (typeof window === 'undefined' || !activePhase) return;
    const url = new URL(window.location.href);
    url.searchParams.set('phase', activePhase.phaseId);
    url.searchParams.set('view', viewMode);
    if (viewMode === 'individual' && selectedParticipant) {
      url.searchParams.set('participant', selectedParticipant.participantId);
    } else {
      url.searchParams.delete('participant');
    }
    if (compareIds.length > 0) {
      url.searchParams.set('compare', compareIds.join(','));
    } else {
      url.searchParams.delete('compare');
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  }, [activePhase, viewMode, selectedParticipant, compareIds]);

  const handleInspectParticipant = useCallback(
    (participantId: string, timeMs?: number) => {
      setSelectedParticipantId(participantId);
      setViewMode('individual');
      if (timeMs !== undefined) {
        engine.seek(timeMs);
      }
    },
    [engine],
  );

  const handleTrackClick = useCallback(
    (track: PlaybackTrack) => {
      if (viewMode !== 'collective') return;
      if (track.id === 'master') return;
      handleInspectParticipant(track.id);
    },
    [viewMode, handleInspectParticipant],
  );

  const handleKeyframeClick = useCallback(
    (kf: PlaybackKeyframe) => {
      engine.seek(kf.timeMs);
    },
    [engine],
  );

  const reconstructedState = useMemo(() => {
    if (!telemetryIndex) return null;
    return reconstructStateAt(telemetryIndex, engine.currentTimeMs);
  }, [telemetryIndex, engine.currentTimeMs]);

  const resolvedBackHref = backHref ?? `/relatorios/${report.shareToken}`;

  const headerNode = (
    <div className={styles.headerRoot}>
      {devBanner && (
        <div className={styles.devBanner}>
          <span>⚡ {devBanner}</span>
        </div>
      )}

      <div className={styles.headerTop}>
        <div className={styles.headerLeft}>
          <Link href={resolvedBackHref} className={styles.backBtn}>
            <Icon.ArrowLeft size={15} />
            <span>{backLabel}</span>
          </Link>

          <div className={styles.matchMeta}>
            <span className={styles.studioTag}>
              <Icon.Film size={13} />
              Playback
            </span>
            <h1 className={styles.matchTitle}>{report.title}</h1>
            <span className={styles.roomBadge}>Sala {report.roomCode}</span>
          </div>
        </div>

        <div className={styles.headerRight}>
          {compareIds.length > 0 && (
            <div className={styles.compareChip}>
              <span>Comparando {compareIds.length} aluno(s)</span>
              <button
                type="button"
                className={styles.compareClear}
                onClick={() => setCompareIds([])}
                aria-label="Limpar comparação"
                title="Limpar destaque de comparação"
              >
                <Icon.Close size={11} />
              </button>
            </div>
          )}

          {/* Navegação entre Fases dentro do header */}
          <div className={styles.phaseStrip} role="tablist" aria-label="Selecionar fase">
            {report.phases.map((ph) => {
              const isActive = activePhase?.phaseId === ph.phaseId;
              const meta = KIND_META[ph.kind];
              return (
                <button
                  key={ph.phaseId}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={cx(styles.phaseTab, isActive && styles.phaseTabActive)}
                  onClick={() => engine.selectScene(ph.phaseId, 0)}
                  title={`Fase ${ph.phaseNumber}: ${ph.name} (${meta.label})`}
                >
                  <span className={styles.phaseTabNum}>F{ph.phaseNumber}</span>
                  <span className={styles.phaseTabName}>{ph.name}</span>
                  <span className={styles.phaseTabAcc}>{ph.accuracyRate}%</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );

  const stageNode =
    !activePhase ? (
      <div className={styles.emptyStage}>Nenhuma fase disponível nesta partida.</div>
    ) : viewMode === 'individual' && selectedParticipant && reconstructedState ? (
      <IndividualPlaybackStage
        report={report}
        phase={activePhase}
        participant={selectedParticipant}
        answer={selectedAnswer}
        state={reconstructedState}
        currentTimeMs={engine.currentTimeMs}
        onSeek={engine.seek}
        onSelectParticipant={setSelectedParticipantId}
        onBackToCollective={() => setViewMode('collective')}
      />
    ) : (
      <CollectivePlaybackStage
        report={report}
        phase={activePhase}
        currentTimeMs={engine.currentTimeMs}
        compareIds={compareIds}
        onSeek={engine.seek}
        onInspectParticipant={handleInspectParticipant}
      />
    );

  const timelineHeaderSlot =
    viewMode === 'collective' ? (
      <div className={styles.filterSlot}>
        <input
          type="search"
          className={styles.searchInput}
          placeholder="Buscar aluno..."
          value={trackSearch}
          onChange={(e) => setTrackSearch(e.target.value)}
          aria-label="Filtrar faixas por nome do aluno"
        />
        <select
          className={styles.resultSelect}
          value={resultFilter}
          onChange={(e) => setResultFilter(e.target.value as ParticipantFilterResult)}
          aria-label="Filtrar faixas por resultado"
        >
          <option value="all">Todos</option>
          <option value="correct">Acertos</option>
          <option value="wrong">Erros</option>
          <option value="unanswered">Em branco</option>
          <option value="pending">Pendentes</option>
        </select>
      </div>
    ) : (
      <span className={styles.layerTitle}>
        Camadas · {selectedParticipant?.displayName ?? 'Aluno'}
      </span>
    );

  return (
    <PlaybackStudioShell
      header={headerNode}
      stage={stageNode}
      transport={
        <PlaybackTransportBar engine={engine} sceneCount={scenes.length} />
      }
      timeline={
        <PlaybackTimeline
          durationMs={engine.durationMs}
          currentTimeMs={engine.currentTimeMs}
          zoom={engine.zoom}
          tracks={timelineData.tracks}
          idleGaps={timelineData.idleGaps}
          showIdleGaps={engine.skipIdle}
          headerSlot={timelineHeaderSlot}
          onSeek={engine.seek}
          onTrackClick={viewMode === 'collective' ? handleTrackClick : undefined}
          onKeyframeClick={handleKeyframeClick}
        />
      }
    />
  );
}
