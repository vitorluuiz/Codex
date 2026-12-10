'use client';

import { useMemo, useState, type ReactNode } from 'react';

import { Avatar } from '@/components/avatar/Avatar';
import { Button, Switch, Tag } from '@/components/ds';
import { Icon } from '@/components/icons/Icons';
import { KIND_META } from '@/components/set-editor/phaseKinds';
import { cssVars } from '@/lib/cssVars';
import { cx } from '@/lib/cx';
import type {
  MatchReport,
  ReportParticipantAnalysis,
  ReportParticipantAnswer,
  ReportPhaseAnalysis,
} from '@/lib/types';
import { formatCompactMs, formatTimecodeMs } from '../core';
import type { ReconstructedStudentState } from '../telemetry';
import { getAnswerElapsedMs } from './matchReportAdapter';
import { normalizePhaseContent } from './phaseContentNormalizer';
import styles from './IndividualPlaybackStage.module.css';

export interface IndividualPlaybackStageProps {
  report: MatchReport;
  phase: ReportPhaseAnalysis;
  participant: ReportParticipantAnalysis;
  answer: ReportParticipantAnswer | undefined;
  state: ReconstructedStudentState;
  currentTimeMs: number;
  onSeek: (timeMs: number) => void;
  onSelectParticipant: (participantId: string) => void;
  onBackToCollective: () => void;
}

const QUIZ_SHAPES = [
  <polygon key="triangle" points="12,2 22,20 2,20" />,
  <rect key="square" x="3" y="3" width="18" height="18" />,
  <circle key="circle" cx="12" cy="12" r="9" />,
  <path key="hexagon" d="M12 2 2 8v8l10 6 10-6V8z" />,
  <polygon key="diamond" points="12,2 22,12 12,22 2,12" />,
  <polygon
    key="star"
    points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"
  />,
];

const QUIZ_TONES = [
  styles.quizTone0,
  styles.quizTone1,
  styles.quizTone2,
  styles.quizTone3,
  styles.quizTone4,
  styles.quizTone5,
];

function renderInlineCode(statement: string): ReactNode {
  return statement.split(/(`[^`]+`)/g).map((chunk, index) =>
    chunk.startsWith('`') && chunk.endsWith('`') ? (
      <code key={index} className={styles.inlineCode}>
        {chunk.slice(1, -1)}
      </code>
    ) : (
      chunk
    ),
  );
}

/**
 * Renderiza texto/código com cursor visual e destaque de trecho recém-colado (paste).
 */
function renderReconstructedText(
  text: string,
  cursorOffset: number,
  showCursor: boolean,
  lastPaste: ReconstructedStudentState['lastPaste'],
  currentTimeMs: number,
): ReactNode {
  const isPasteRecent =
    lastPaste !== null &&
    currentTimeMs >= lastPaste.timeMs &&
    currentTimeMs - lastPaste.timeMs <= 4000;

  const safeCursor = Math.max(0, Math.min(text.length, cursorOffset));

  if (isPasteRecent && lastPaste) {
    const start = Math.max(0, Math.min(text.length, lastPaste.offset));
    const end = Math.max(start, Math.min(text.length, start + lastPaste.length));
    return (
      <>
        {text.slice(0, start)}
        <mark className={styles.pasteHighlight} title={`Colagem (${lastPaste.charCount} chars)`}>
          {text.slice(start, end)}
        </mark>
        {text.slice(end)}
        {showCursor && <span className={styles.caret} aria-hidden="true" />}
      </>
    );
  }

  if (!showCursor) {
    return text;
  }

  return (
    <>
      {text.slice(0, safeCursor)}
      <span className={styles.caret} aria-hidden="true" />
      {text.slice(safeCursor)}
    </>
  );
}

export function IndividualPlaybackStage({
  report,
  phase,
  participant,
  answer,
  state,
  currentTimeMs,
  onSeek,
  onSelectParticipant,
  onBackToCollective,
}: IndividualPlaybackStageProps) {
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const [peekFinalDraft, setPeekFinalDraft] = useState(false);

  const normalized = useMemo(() => normalizePhaseContent(phase), [phase]);
  const durationMs = Math.max(1, phase.timeSeconds) * 1000;
  const remainingMs = Math.max(0, durationMs - currentTimeMs);
  const submitMs = getAnswerElapsedMs(answer, durationMs);
  const kindMeta = KIND_META[phase.kind];

  const participantIdx = report.participants.findIndex(
    (p) => p.participantId === participant.participantId,
  );
  const prevParticipant =
    participantIdx > 0 ? report.participants[participantIdx - 1] : null;
  const nextParticipant =
    participantIdx >= 0 && participantIdx < report.participants.length - 1
      ? report.participants[participantIdx + 1]
      : null;

  const isElaboratingSubmissionOnly =
    state.granularity === 'submission_only' &&
    !state.submitted &&
    submitMs !== null &&
    currentTimeMs < submitMs;

  const effectiveText = useMemo(() => {
    if (isElaboratingSubmissionOnly && peekFinalDraft && answer) {
      return answer.rawAnswer?.source ?? answer.rawAnswer?.value ?? answer.givenAnswerText;
    }
    return state.text;
  }, [isElaboratingSubmissionOnly, peekFinalDraft, answer, state.text]);

  const effectiveSelectedOptionId = useMemo(() => {
    if (isElaboratingSubmissionOnly && peekFinalDraft && answer?.rawAnswer?.optionId) {
      return answer.rawAnswer.optionId;
    }
    if (state.selectedOptionId) return state.selectedOptionId;
    if (state.submitted && answer && phase.kind === 'quiz') {
      const byLabel = normalized.options.find(
        (o) => o.label.trim().toLowerCase() === answer.givenAnswerText.trim().toLowerCase(),
      );
      return byLabel?.id ?? null;
    }
    return null;
  }, [
    isElaboratingSubmissionOnly,
    peekFinalDraft,
    answer,
    state.selectedOptionId,
    state.submitted,
    phase.kind,
    normalized.options,
  ]);

  const effectiveBlanks = useMemo(() => {
    if (isElaboratingSubmissionOnly && peekFinalDraft && answer?.rawAnswer?.blanks) {
      return answer.rawAnswer.blanks;
    }
    if (state.blanks.some(Boolean)) return state.blanks;
    if (state.submitted && answer && phase.kind === 'fill') {
      if (answer.rawAnswer?.blanks) return answer.rawAnswer.blanks;
      return answer.givenAnswerText.split('·').map((w) => w.trim());
    }
    return state.blanks;
  }, [isElaboratingSubmissionOnly, peekFinalDraft, answer, state.blanks, state.submitted, phase.kind]);

  const wordCount = effectiveText.trim()
    ? effectiveText.trim().split(/\s+/).length
    : 0;

  return (
    <div className={styles.stage}>
      {/* Barra Contextual do Aluno */}
      <div className={styles.contextBar}>
        <div className={styles.studentNav}>
          <Button variant="secondary" size="sm" onClick={onBackToCollective}>
            <Icon.ArrowLeft size={14} />
            Voltar à Visão Coletiva (manter tempo)
          </Button>

          <div className={styles.studentSwitcher}>
            <button
              type="button"
              className={styles.navIconBtn}
              disabled={!prevParticipant}
              onClick={() => prevParticipant && onSelectParticipant(prevParticipant.participantId)}
              aria-label="Participante anterior"
              title="Participante anterior"
            >
              <Icon.ChevronLeft size={15} />
            </button>

            <div className={styles.studentPill}>
              <Avatar index={participant.avatarIndex} size="sm" name={participant.displayName} />
              <select
                className={styles.studentSelect}
                value={participant.participantId}
                onChange={(e) => onSelectParticipant(e.target.value)}
                aria-label="Selecionar participante"
              >
                {report.participants.map((p) => (
                  <option key={p.participantId} value={p.participantId}>
                    #{p.rank} · {p.displayName} ({p.totalScore} pts)
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              className={styles.navIconBtn}
              disabled={!nextParticipant}
              onClick={() => nextParticipant && onSelectParticipant(nextParticipant.participantId)}
              aria-label="Próximo participante"
              title="Próximo participante"
            >
              <Icon.ChevronRight size={15} />
            </button>
          </div>
        </div>

        <div className={styles.contextMeta}>
          <span
            className={styles.kindChip}
            style={cssVars({ '--kind-color': kindMeta.color })}
          >
            {kindMeta.icon}
            Fase {phase.phaseNumber} · {kindMeta.label}
          </span>

          <span className={styles.granularityBadge}>
            {state.granularity === 'keystroke' ? 'Telemetria tecla a tecla' : 'Modo envio final'}
          </span>

          {state.pasteCount > 0 && (
            <Tag tone="amber">
              {state.pasteCount} colagem(ns)
            </Tag>
          )}

          {!state.focused && (
            <Tag tone="pink">Fora de foco</Tag>
          )}

          <div className={styles.countdown}>
            <Icon.Clock size={13} />
            <span>{formatTimecodeMs(remainingMs, false)}</span>
          </div>

          <Switch
            label="Gabarito"
            checked={showAnswerKey}
            onChange={setShowAnswerKey}
            labelPosition="start"
          />
        </div>
      </div>

      {/* Banner de elaboração quando granularity === 'submission_only' e t < elapsedMs */}
      {isElaboratingSubmissionOnly && submitMs !== null && (
        <div className={styles.elaboratingBanner}>
          <div className={styles.elaboratingInfo}>
            <strong>Aluno elaborando resposta...</strong>
            <span>
              Esta partida gravou apenas a submissão final (enviada em {formatCompactMs(submitMs)}).
            </span>
          </div>
          <div className={styles.elaboratingActions}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setPeekFinalDraft((prev) => !prev)}
            >
              <Icon.Eye size={14} />
              {peekFinalDraft ? 'Ocultar rascunho final' : 'Espiar resposta final em rascunho'}
            </Button>
            <Button size="sm" onClick={() => onSeek(submitMs)}>
              Ir para o instante do envio ({formatCompactMs(submitMs)})
            </Button>
          </div>
        </div>
      )}

      {/* Reprodução Fiel e Somente-Leitura do Desafio */}
      <div className={styles.challengeFrame}>
        {phase.kind === 'code' && (
          <div className={styles.codeLayout}>
            <div className={styles.codeStatementCol}>
              <div className={styles.codeHeaderBadges}>
                <Tag tone="blue">Código</Tag>
                <Tag tone="amber">{state.languageId.toUpperCase()}</Tag>
              </div>
              <h2 className={styles.challengeTitle}>{phase.name}</h2>
              <p className={styles.statementText}>{renderInlineCode(phase.question)}</p>

              {normalized.examples.length > 0 && (
                <div className={styles.exampleBox}>
                  <span className={styles.boxLabel}>Exemplos</span>
                  <pre className={styles.examplePre}>
                    {normalized.examples
                      .map((ex) => `Entrada: ${ex.input}\nSaída: ${ex.output}`)
                      .join('\n\n')}
                  </pre>
                </div>
              )}

              <div className={styles.consoleBox}>
                <div className={styles.consoleBar}>
                  <span>Console ({state.runCount} execuções até t)</span>
                  {state.runResult && (
                    <span
                      className={cx(
                        styles.consoleStatus,
                        state.runResult.status === 'success'
                          ? styles.consoleOk
                          : styles.consoleErr,
                      )}
                    >
                      {state.runResult.status === 'success' ? 'Sucesso' : 'Erro'}
                      {state.runResult.testsPassed
                        ? ` · ${state.runResult.testsPassed.passed}/${state.runResult.testsPassed.total} testes`
                        : ''}
                    </span>
                  )}
                </div>
                <pre
                  className={cx(
                    styles.consoleOutput,
                    state.runResult?.status === 'error' && styles.consoleOutputErr,
                  )}
                >
                  {state.runResult
                    ? state.runResult.output
                    : 'Nenhuma execução de código registrada até este instante.'}
                </pre>
              </div>
            </div>

            <div className={styles.codeEditorCol}>
              <div className={styles.editorFileBar}>
                <span className={styles.fileName}>
                  solucao.{state.languageId || 'js'}
                </span>
                <span className={styles.editorMeta}>
                  {effectiveText.split('\n').length} linhas · {effectiveText.length} chars
                </span>
              </div>
              <pre className={styles.codeSurface}>
                {renderReconstructedText(
                  effectiveText,
                  state.cursorOffset,
                  state.granularity === 'keystroke' && !state.submitted,
                  state.lastPaste,
                  currentTimeMs,
                )}
              </pre>
            </div>
          </div>
        )}

        {phase.kind === 'text' && (
          <div className={styles.textLayout}>
            <div className={styles.promptBlock}>
              <span className={styles.eyebrow}>Dissertativa</span>
              <h2 className={styles.challengeTitle}>{phase.name}</h2>
              <p className={styles.statementText}>{phase.question}</p>
            </div>

            <div className={styles.essaySurface}>
              <div className={styles.essayBar}>
                <span>Resposta do aluno em {formatTimecodeMs(currentTimeMs, true)}</span>
                <span className={styles.editorMeta}>
                  {wordCount} palavras · {effectiveText.length} caracteres
                </span>
              </div>
              <div className={styles.essayBody}>
                {effectiveText ? (
                  renderReconstructedText(
                    effectiveText,
                    state.cursorOffset,
                    state.granularity === 'keystroke' && !state.submitted,
                    state.lastPaste,
                    currentTimeMs,
                  )
                ) : (
                  <span className={styles.placeholderText}>
                    Aguardando digitação ou envio da resposta...
                  </span>
                )}
              </div>
            </div>

            {showAnswerKey && normalized.expectedAnswer && (
              <div className={styles.expectedBox}>
                <span className={styles.boxLabel}>Gabarito / Resposta esperada</span>
                <p className={styles.expectedText}>{normalized.expectedAnswer}</p>
              </div>
            )}
          </div>
        )}

        {phase.kind === 'fill' && (
          <div className={styles.fillLayout}>
            <div className={styles.promptBlock}>
              <span className={styles.eyebrow}>Preencher lacunas</span>
              <h2 className={styles.challengeTitle}>{phase.name}</h2>
            </div>

            <div className={styles.fillSentence}>
              {normalized.segments.length > 0 ? (
                normalized.segments.map((seg, idx) => {
                  if (seg.type === 'text') {
                    return (
                      <span key={`txt-${idx}`} className={styles.fillText}>
                        {seg.value}
                      </span>
                    );
                  }
                  const value = effectiveBlanks[seg.index] ?? null;
                  const expected = normalized.correctWords[seg.index] ?? '';
                  const showResult = state.submitted && showAnswerKey;
                  const isRight =
                    Boolean(value) &&
                    expected.trim().toLowerCase() === (value ?? '').trim().toLowerCase();

                  return (
                    <span
                      key={`blank-${seg.index}`}
                      className={cx(
                        styles.fillBlank,
                        value && styles.fillBlankFilled,
                        showResult && (isRight ? styles.fillBlankOk : styles.fillBlankErr),
                      )}
                    >
                      {value ?? `Lacuna ${seg.index + 1}`}
                    </span>
                  );
                })
              ) : (
                <p className={styles.statementText}>{phase.question}</p>
              )}
            </div>

            {normalized.words.length > 0 && (
              <div className={styles.wordBank}>
                <span className={styles.boxLabel}>Banco de palavras</span>
                <div className={styles.wordChips}>
                  {normalized.words.map((word, idx) => {
                    const used = effectiveBlanks.includes(word);
                    return (
                      <span
                        key={`${word}-${idx}`}
                        className={cx(styles.wordChip, used && styles.wordChipUsed)}
                      >
                        {word}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {showAnswerKey && normalized.correctWords.length > 0 && (
              <div className={styles.expectedBox}>
                <span className={styles.boxLabel}>Sequência correta</span>
                <p className={styles.expectedText}>{normalized.correctWords.join(' · ')}</p>
              </div>
            )}
          </div>
        )}

        {phase.kind === 'quiz' && (
          <div className={styles.quizLayout}>
            <div className={styles.promptBlock}>
              <span className={styles.eyebrow}>Múltipla escolha</span>
              <h2 className={styles.challengeTitle}>{phase.question}</h2>
            </div>

            <div className={styles.quizTiles}>
              {normalized.options.map((option, idx) => {
                const isSelected =
                  effectiveSelectedOptionId !== null &&
                  effectiveSelectedOptionId.toLowerCase() === option.id.toLowerCase();
                return (
                  <div
                    key={option.id}
                    className={cx(
                      styles.quizTile,
                      QUIZ_TONES[idx % QUIZ_TONES.length],
                      isSelected && styles.quizTileSelected,
                      showAnswerKey && option.isCorrect && styles.quizTileCorrect,
                      effectiveSelectedOptionId &&
                        !isSelected &&
                        !(showAnswerKey && option.isCorrect) &&
                        styles.quizTileDimmed,
                    )}
                  >
                    <svg
                      className={styles.quizShape}
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      {QUIZ_SHAPES[idx % QUIZ_SHAPES.length]}
                    </svg>
                    <span className={styles.quizTileLabel}>{option.label}</span>
                    {isSelected && <span className={styles.quizTileTag}>Escolha do aluno</span>}
                    {showAnswerKey && option.isCorrect && (
                      <span className={styles.quizTileTagCorrect}>✓ Correta</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Card de Correção / Nota revelado quando t >= submittedAtMs */}
      {state.submitted && (
        <div
          className={cx(
            styles.gradingCard,
            state.grading === 'pending'
              ? styles.gradingPending
              : state.correct
                ? styles.gradingCorrect
                : styles.gradingWrong,
          )}
        >
          <div className={styles.gradingLeft}>
            <strong className={styles.gradingHeadline}>
              {state.grading === 'pending'
                ? 'Submissão pendente de correção'
                : state.correct
                  ? 'Resposta Correta'
                  : 'Resposta Incorreta'}
            </strong>
            <span className={styles.gradingMeta}>
              Enviada em {formatCompactMs(state.submittedAtMs ?? 0)} · Pontuação:{' '}
              <strong>
                {state.score ?? 0} / {phase.maxScore} pts
              </strong>
              {state.testsPassed
                ? ` · Testes: ${state.testsPassed.passed}/${state.testsPassed.total}`
                : ''}
            </span>
          </div>
          {state.explanation && (
            <p className={styles.gradingExplanation}>{state.explanation}</p>
          )}
        </div>
      )}
    </div>
  );
}
