import assert from 'node:assert/strict';

import { computeRulerTicks, detectIdleGaps, formatTimecodeMs } from '../core/timeFormat.ts';
import type { PlaybackKeyframe, PlaybackSpan } from '../core/types.ts';
import {
  buildCollectiveTracks,
  buildIndividualTracks,
  buildMatchScenes,
} from '../match/matchReportAdapter.ts';
import { normalizePhaseContent } from '../match/phaseContentNormalizer.ts';
import {
  buildSubmissionOnlyTelemetry,
  buildTelemetryIndex,
  reconstructStateAt,
} from '../telemetry/reconstructStateAt.ts';
import type { ParticipantPhaseTelemetry, PlaybackTelemetryEvent } from '../telemetry/types.ts';
import { MOCK_DEV_PLAYBACK_TELEMETRY } from '../../reports/mockPlaybackTelemetry.ts';
import { MOCK_DEV_MATCH_REPORT } from '../../reports/reportMockData.ts';

// 1. Formatadores e Régua
assert.equal(formatTimecodeMs(0, true), '00:00.0');
assert.equal(formatTimecodeMs(14_350, true), '00:14.3');
assert.equal(formatTimecodeMs(65_000, false), '01:05');

const ticksZoom1 = computeRulerTicks(60_000, 1);
const ticksZoom4 = computeRulerTicks(60_000, 4);
assert.ok(ticksZoom4.length > ticksZoom1.length, 'Zoom maior deve gerar mais subdivisões na régua');

// 2. Detecção de intervalos ociosos (detectIdleGaps)
const sampleKfs: PlaybackKeyframe[] = [
  { id: 'k1', timeMs: 1000, tone: 'primary', kind: 'submit', label: 'A', trackId: 't1' },
  { id: 'k2', timeMs: 12_000, tone: 'success', kind: 'submit', label: 'B', trackId: 't1' },
];
const subtleSpan: PlaybackSpan[] = [
  { id: 's1', startMs: 0, endMs: 12_000, tone: 'muted', style: 'subtle' },
];
const gaps = detectIdleGaps(sampleKfs, subtleSpan, 20_000, 2500);
assert.equal(gaps.length, 2, 'Deve detectar gap entre 1.35s..11.65s e 12.35s..20s');
assert.ok(gaps[0]!.endMs - gaps[0]!.startMs >= 9000);
assert.ok(gaps[1]!.endMs - gaps[1]!.startMs >= 7000);

// 3. Reconstrução determinística de telemetria + consistência checkpoints vs linear
const manyEvents: PlaybackTelemetryEvent[] = [
  { type: 'phase_opened', timeMs: 0, starterText: '', blankCount: 2 },
];
let cur = 0;
for (let i = 0; i < 120; i++) {
  const ch = i % 10 === 9 ? '\n' : String.fromCharCode(97 + (i % 26));
  manyEvents.push({
    type: 'text_edit',
    timeMs: 100 + i * 50,
    op: 'insert',
    offset: cur,
    deleteCount: 0,
    text: ch,
    cursorOffset: cur + 1,
  });
  cur += 1;
}
// Deleção de 3 caracteres
manyEvents.push({
  type: 'text_edit',
  timeMs: 6500,
  op: 'delete',
  offset: cur - 3,
  deleteCount: 3,
  text: '',
  cursorOffset: cur - 3,
});
cur -= 3;

// Colagem (paste)
manyEvents.push({
  type: 'paste',
  timeMs: 7000,
  offset: cur,
  text: 'PASTED',
  charCount: 6,
});
// Execução de código
manyEvents.push({
  type: 'code_run',
  timeMs: 8000,
  languageId: 'js',
  status: 'success',
  output: 'OK 2/2',
  testsPassed: { passed: 2, total: 2 },
});
// Lacunas e alternativa
manyEvents.push({ type: 'blank_set', timeMs: 8200, blankIndex: 0, word: 'LIFO' });
manyEvents.push({ type: 'option_select', timeMs: 8400, optionId: 'o1' });
manyEvents.push({ type: 'focus_change', timeMs: 8600, focused: false });

const bigTelemetry: ParticipantPhaseTelemetry = {
  participantId: 'test-p',
  phaseId: 'test-ph',
  kind: 'code',
  granularity: 'keystroke',
  initialText: '',
  blankCount: 2,
  events: manyEvents,
};

const indexed = buildTelemetryIndex(bigTelemetry);
assert.equal(indexed.checkpoints.length, 2, '125 eventos devem gerar 2 checkpoints (em #50 e #100)');

for (const probeMs of [0, 1200, 2600, 5200, 6500, 7000, 8000, 8600, 10_000]) {
  const fromIndex = reconstructStateAt(indexed, probeMs);
  const linearOnly = reconstructStateAt({ ...bigTelemetry, events: bigTelemetry.events }, probeMs);
  assert.deepEqual(
    fromIndex,
    linearOnly,
    `Estado reconstruído com checkpoints deve ser idêntico em ${probeMs}ms`,
  );
}

const finalState = reconstructStateAt(indexed, 10_000);
assert.equal(finalState.text.endsWith('PASTED'), true);
assert.equal(finalState.pasteCount, 1);
assert.equal(finalState.runCount, 1);
assert.equal(finalState.runResult?.status, 'success');
assert.equal(finalState.blanks[0], 'LIFO');
assert.equal(finalState.selectedOptionId, 'o1');
assert.equal(finalState.focused, false);
assert.equal(finalState.focusLossCount, 1);

// 4. Valida telemetria sintética de Dev Preview (código com backspace, paste e 2 code_run)
const codeMockTel = MOCK_DEV_PLAYBACK_TELEMETRY['p-1:phase-3-code']!;
const codeIndex = buildTelemetryIndex(codeMockTel);
const midCodeState = reconstructStateAt(codeIndex, 20_000);
assert.ok(midCodeState.text.includes('function solucao'), 'Deve manter starterCode + edições');
const endCodeState = reconstructStateAt(codeIndex, 36_000);
assert.equal(endCodeState.submitted, true);
assert.equal(endCodeState.ready, true);
assert.equal(endCodeState.pasteCount, 1);
assert.equal(endCodeState.runCount, 2);
assert.equal(endCodeState.runResult?.status, 'success');

// 5. Valida matchReportAdapter + normalizePhaseContent nos 4 tipos de fase
const scenes = buildMatchScenes(MOCK_DEV_MATCH_REPORT);
assert.equal(scenes.length, 4);

for (const phase of MOCK_DEV_MATCH_REPORT.phases) {
  const normalized = normalizePhaseContent(phase);
  assert.equal(normalized.kind, phase.kind);

  const collective = buildCollectiveTracks(MOCK_DEV_MATCH_REPORT, phase, {
    compareIds: ['p-1', 'p-2'],
  });
  assert.equal(collective.tracks[0]?.pinned, true, 'Faixa Mestre deve ser fixa');
  assert.equal(collective.tracks.length, 1 + MOCK_DEV_MATCH_REPORT.participants.length);
  assert.equal(collective.tracks[1]?.highlighted, true, 'Participante comparado deve ficar no topo');

  const p1 = MOCK_DEV_MATCH_REPORT.participants[0]!;
  const ans = p1.answers.find((a) => a.phaseId === phase.phaseId);
  const fallbackTel = buildSubmissionOnlyTelemetry(phase, p1.participantId, ans);
  const individual = buildIndividualTracks(phase, p1, ans, fallbackTel);
  assert.equal(individual.tracks.length, 3, 'Visão individual deve gerar 3 faixas de camada');
}

console.log('✓ Todos os testes unitários do motor de Playback e Telemetria passaram!');
