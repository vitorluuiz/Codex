'use client';

import { useMemo, useState } from 'react';

import { Avatar } from '@/components/avatar/Avatar';
import { Switch } from '@/components/ds';
import { Icon } from '@/components/icons/Icons';
import { KIND_META } from '@/components/set-editor/phaseKinds';
import { cssVars } from '@/lib/cssVars';
import { cx } from '@/lib/cx';
import type { MatchReport, ReportPhaseAnalysis } from '@/lib/types';
import { formatCompactMs, formatTimecodeMs } from '../core';
import { getPhaseSubmissions } from './matchReportAdapter';
import { normalizePhaseContent } from './phaseContentNormalizer';
import styles from './CollectivePlaybackStage.module.css';

export interface CollectivePlaybackStageProps {
  report: MatchReport;
  phase: ReportPhaseAnalysis;
  currentTimeMs: number;
  compareIds?: string[];
  onSeek: (timeMs: number) => void;
  onInspectParticipant: (participantId: string, timeMs?: number) => void;
}

export function CollectivePlaybackStage({
  report,
  phase,
  currentTimeMs,
  compareIds = [],
  onSeek,
  onInspectParticipant,
}: CollectivePlaybackStageProps) {
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const compareSet = useMemo(() => new Set(compareIds), [compareIds]);
  const normalized = useMemo(() => normalizePhaseContent(phase), [phase]);
  const submissions = useMemo(() => getPhaseSubmissions(report, phase), [report, phase]);

  const durationMs = Math.max(1, phase.timeSeconds) * 1000;
  const remainingMs = Math.max(0, durationMs - currentTimeMs);
  const kindMeta = KIND_META[phase.kind];

  // Submissões que já ocorreram até o instante `t`
  const arrived = useMemo(
    () =>
      submissions
        .filter((s) => s.submitted && s.elapsedMs !== null && s.elapsedMs <= currentTimeMs)
        .sort((a, b) => (a.elapsedMs ?? 0) - (b.elapsedMs ?? 0)),
    [submissions, currentTimeMs],
  );

  const allSubmittedSorted = useMemo(
    () =>
      submissions
        .filter((s) => s.submitted && s.elapsedMs !== null)
        .sort((a, b) => (a.elapsedMs ?? 0) - (b.elapsedMs ?? 0)),
    [submissions],
  );

  const totalParticipants = submissions.length;
  const stillWorkingCount = Math.max(0, totalParticipants - arrived.length);

  // KPIs parciais no instante `t`
  const kpis = useMemo(() => {
    const graded = arrived.filter((s) => s.answer?.grading === 'graded');
    const correct = graded.filter((s) => s.answer?.correct === true).length;
    const accuracyPct = graded.length > 0 ? Math.round((correct / graded.length) * 100) : null;
    const avgScore =
      arrived.length > 0
        ? Math.round(
            arrived.reduce((acc, s) => acc + (s.answer?.score ?? 0), 0) / arrived.length,
          )
        : null;
    const fastestMs = arrived[0]?.elapsedMs ?? null;
    return {
      arrivedCount: arrived.length,
      accuracyPct,
      avgScore,
      fastestMs,
    };
  }, [arrived]);

  // Distribuição parcial para fases Quiz em `t`
  const quizDistribution = useMemo(() => {
    if (phase.kind !== 'quiz') return [];
    const totalArrived = arrived.length;
    return normalized.options.map((opt) => {
      const voters = arrived.filter((s) => {
        const rawOpt = s.answer?.rawAnswer?.optionId;
        if (rawOpt) {
          return rawOpt.toLowerCase() === opt.id.toLowerCase();
        }
        return s.answer?.givenAnswerText.trim().toLowerCase() === opt.label.trim().toLowerCase();
      });
      const pct = totalArrived > 0 ? Math.round((voters.length / totalArrived) * 100) : 0;
      return { ...opt, voters, pct };
    });
  }, [phase.kind, normalized.options, arrived]);

  return (
    <div className={styles.stage}>
      {/* Coluna Esquerda: Desafio & Evolução das Respostas até t */}
      <section className={styles.mainCol} aria-label="Evolução da turma na fase">
        <div className={styles.phaseCard}>
          <div className={styles.phaseHeader}>
            <div className={styles.phaseTitleGroup}>
              <span className={styles.phaseBadge}>Fase {phase.phaseNumber}</span>
              <span
                className={styles.kindChip}
                style={cssVars({ '--kind-color': kindMeta.color })}
              >
                {kindMeta.icon}
                {kindMeta.label}
              </span>
              <h2 className={styles.phaseTitle}>{phase.name}</h2>
            </div>

            <div className={styles.phaseControls}>
              <div
                className={cx(
                  styles.countdown,
                  remainingMs <= 5000 && remainingMs > 0 && styles.countdownWarn,
                  remainingMs === 0 && styles.countdownEnd,
                )}
                title="Tempo restante na fase no instante atual"
              >
                <Icon.Clock size={14} />
                <span>{formatTimecodeMs(remainingMs, false)}</span>
              </div>

              <Switch
                label="Mostrar gabarito"
                checked={showAnswerKey}
                onChange={setShowAnswerKey}
                labelPosition="start"
              />
            </div>
          </div>

          <p className={styles.question}>{phase.question}</p>

          {showAnswerKey && phase.correctAnswerText && phase.kind !== 'quiz' && (
            <div className={styles.answerKeyBanner}>
              <span className={styles.answerKeyLabel}>Gabarito esperado:</span>
              <span className={styles.answerKeyValue}>{phase.correctAnswerText}</span>
            </div>
          )}

          {/* Conteúdo Dinâmico por Tipo de Fase */}
          {phase.kind === 'quiz' ? (
            <div className={styles.quizList}>
              {quizDistribution.map((opt, idx) => (
                <div
                  key={opt.id}
                  className={cx(
                    styles.quizOptionCard,
                    showAnswerKey && opt.isCorrect && styles.quizOptionCorrect,
                  )}
                >
                  <div className={styles.quizOptionTop}>
                    <div className={styles.quizOptionLabelGroup}>
                      <span className={styles.quizLetter}>
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span className={styles.quizOptionLabel}>{opt.label}</span>
                      {showAnswerKey && opt.isCorrect && (
                        <span className={styles.correctTag}>✓ Gabarito</span>
                      )}
                    </div>
                    <span className={styles.quizOptionStat}>
                      <strong>{opt.voters.length}</strong> ({opt.pct}%)
                    </span>
                  </div>

                  <div className={styles.quizBarTrack}>
                    <div
                      className={cx(
                        styles.quizBarFill,
                        showAnswerKey && opt.isCorrect && styles.quizBarFillCorrect,
                      )}
                      style={cssVars({ '--bar-w': `${opt.pct}%` })}
                    />
                  </div>

                  {opt.voters.length > 0 && (
                    <div className={styles.avatarRow}>
                      {opt.voters.map((v) => (
                        <button
                          key={v.participant.participantId}
                          type="button"
                          className={cx(
                            styles.avatarChip,
                            compareSet.has(v.participant.participantId) &&
                              styles.avatarChipCompare,
                          )}
                          onClick={() =>
                            onInspectParticipant(v.participant.participantId, currentTimeMs)
                          }
                          title={`Ver replay de ${v.participant.displayName} (enviou em ${formatCompactMs(v.elapsedMs ?? 0)})`}
                        >
                          <Avatar
                            index={v.participant.avatarIndex}
                            size="sm"
                            name={v.participant.displayName}
                          />
                          <span>{v.participant.displayName}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className={styles.openSubmissionsSection}>
              <div className={styles.openHeader}>
                <span className={styles.openTitle}>
                  Entregas recebidas até {formatTimecodeMs(currentTimeMs, true)} ({arrived.length}/
                  {totalParticipants})
                </span>
                {stillWorkingCount > 0 && currentTimeMs < durationMs && (
                  <span className={styles.workingPill}>
                    {stillWorkingCount} {stillWorkingCount === 1 ? 'aluno elaborando' : 'alunos elaborando'}
                  </span>
                )}
              </div>

              {arrived.length === 0 ? (
                <div className={styles.emptySubmissions}>
                  Nenhuma entrega registrada até {formatTimecodeMs(currentTimeMs, true)}. Avance a
                  agulha ou pressione Play para acompanhar as entregas surgindo ao vivo.
                </div>
              ) : (
                <div className={styles.submissionGrid}>
                  {[...arrived].reverse().map((item) => {
                    const ans = item.answer;
                    const isCode = phase.kind === 'code';
                    const codeText = ans?.rawAnswer?.source ?? ans?.givenAnswerText ?? '';
                    const fullText = ans?.rawAnswer?.value ?? ans?.givenAnswerText ?? '';
                    const isCompared = compareSet.has(item.participant.participantId);

                    return (
                      <article
                        key={item.participant.participantId}
                        className={cx(
                          styles.submissionCard,
                          isCompared && styles.submissionCardCompare,
                        )}
                      >
                        <div className={styles.submissionCardHead}>
                          <div className={styles.submissionPlayer}>
                            <Avatar
                              index={item.participant.avatarIndex}
                              size="sm"
                              name={item.participant.displayName}
                            />
                            <div>
                              <div className={styles.submissionName}>
                                {item.participant.displayName}
                              </div>
                              <div className={styles.submissionMeta}>
                                Enviou em {formatCompactMs(item.elapsedMs ?? 0)} · {ans?.score ?? 0}{' '}
                                / {phase.maxScore} pts
                              </div>
                            </div>
                          </div>

                          <span
                            className={cx(
                              styles.resultPill,
                              ans?.grading === 'pending'
                                ? styles.resultPending
                                : ans?.correct
                                  ? styles.resultCorrect
                                  : styles.resultWrong,
                            )}
                          >
                            {ans?.grading === 'pending'
                              ? 'Pendente'
                              : ans?.correct
                                ? '✓ Correta'
                                : '✗ Incorreta'}
                          </span>
                        </div>

                        {isCode ? (
                          <pre className={styles.codePreview}>{codeText}</pre>
                        ) : (
                          <p className={styles.textPreview}>{fullText}</p>
                        )}

                        <div className={styles.submissionFooter}>
                          <button
                            type="button"
                            className={styles.inspectBtn}
                            onClick={() =>
                              onInspectParticipant(item.participant.participantId, currentTimeMs)
                            }
                          >
                            <Icon.Eye size={14} />
                            Ver replay do aluno
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Coluna Direita: KPIs Instantâneos & Feed Cronológico */}
      <aside className={styles.sideCol} aria-label="Indicadores no instante atual e feed">
        <div className={styles.kpiGrid}>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Entregas em t</span>
            <strong className={styles.kpiValue}>
              {kpis.arrivedCount}/{totalParticipants}
            </strong>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Acerto parcial</span>
            <strong className={styles.kpiValue}>
              {kpis.accuracyPct !== null ? `${kpis.accuracyPct}%` : '—'}
            </strong>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Média parcial</span>
            <strong className={styles.kpiValue}>
              {kpis.avgScore !== null ? `${kpis.avgScore} pts` : '—'}
            </strong>
          </div>
          <div className={styles.kpiCard}>
            <span className={styles.kpiLabel}>Menor tempo</span>
            <strong className={styles.kpiValue}>
              {kpis.fastestMs !== null ? formatCompactMs(kpis.fastestMs) : '—'}
            </strong>
          </div>
        </div>

        <div className={styles.feedCard}>
          <div className={styles.feedHeader}>
            <h3 className={styles.feedTitle}>Feed Cronológico da Fase</h3>
            <span className={styles.feedCount}>
              {arrived.length}/{allSubmittedSorted.length}
            </span>
          </div>

          {allSubmittedSorted.length === 0 ? (
            <div className={styles.feedEmpty}>Nenhum envio registrado nesta fase.</div>
          ) : (
            <ul className={styles.feedList}>
              {allSubmittedSorted.map((item) => {
                const elapsed = item.elapsedMs ?? 0;
                const hasArrived = elapsed <= currentTimeMs;
                const isCompared = compareSet.has(item.participant.participantId);
                const ans = item.answer;

                return (
                  <li
                    key={item.participant.participantId}
                    className={cx(
                      styles.feedItem,
                      hasArrived ? styles.feedItemArrived : styles.feedItemFuture,
                      isCompared && styles.feedItemCompare,
                    )}
                  >
                    <button
                      type="button"
                      className={styles.feedMainBtn}
                      onClick={() => onSeek(elapsed)}
                      title={`Ir para ${formatTimecodeMs(elapsed, true)}`}
                    >
                      <span className={styles.feedTime}>{formatTimecodeMs(elapsed, true)}</span>
                      <Avatar
                        index={item.participant.avatarIndex}
                        size="sm"
                        name={item.participant.displayName}
                      />
                      <div className={styles.feedBody}>
                        <span className={styles.feedName}>{item.participant.displayName}</span>
                        <span className={styles.feedAnswer} title={ans?.givenAnswerText}>
                          {ans?.givenAnswerText}
                        </span>
                      </div>
                      <span
                        className={cx(
                          styles.feedStatus,
                          ans?.grading === 'pending'
                            ? styles.feedStatusPending
                            : ans?.correct
                              ? styles.feedStatusOk
                              : styles.feedStatusErr,
                        )}
                      >
                        {ans?.grading === 'pending' ? '⏳' : ans?.correct ? '✓' : '✗'}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={styles.feedInspectIcon}
                      onClick={() => onInspectParticipant(item.participant.participantId, elapsed)}
                      title={`Abrir visão individual de ${item.participant.displayName}`}
                      aria-label={`Abrir visão individual de ${item.participant.displayName}`}
                    >
                      <Icon.Eye size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
