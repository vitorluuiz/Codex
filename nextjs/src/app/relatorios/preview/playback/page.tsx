import { notFound } from 'next/navigation';

import {
  MatchPlaybackView,
  type PlaybackViewMode,
} from '@/components/playback/match';
import { MOCK_DEV_PLAYBACK_TELEMETRY } from '@/components/reports/mockPlaybackTelemetry';
import { MOCK_DEV_MATCH_REPORT } from '@/components/reports/reportMockData';
import { getMatchReportById, getReportByShareToken } from '@/lib/api/reports';
import type { MatchReport } from '@/lib/types';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PlaybackPreviewPageProps {
  searchParams: Promise<{
    token?: string;
    phase?: string;
    view?: string;
    participant?: string;
    compare?: string;
  }>;
}

export default async function PlaybackDevPreviewPage({
  searchParams,
}: PlaybackPreviewPageProps) {
  if (process.env.NODE_ENV === 'production') {
    notFound();
  }

  const sp = await searchParams;
  let report: MatchReport | null = null;

  if (sp.token) {
    const trimmed = sp.token.trim();
    report = UUID_REGEX.test(trimmed)
      ? await getMatchReportById(trimmed)
      : await getReportByShareToken(trimmed);
  }

  const effectiveReport = report ?? MOCK_DEV_MATCH_REPORT;
  const isMock = !report;
  const initialView: PlaybackViewMode =
    sp.view === 'individual' ? 'individual' : isMock ? 'individual' : 'collective';
  const initialPhaseId = sp.phase ?? (isMock ? 'phase-3-code' : effectiveReport.phases[0]?.phaseId);
  const initialParticipantId = sp.participant ?? (isMock ? 'p-1' : undefined);
  const initialCompareIds = sp.compare
    ? sp.compare
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    : [];

  return (
    <MatchPlaybackView
      report={effectiveReport}
      initialPhaseId={initialPhaseId}
      initialView={initialView}
      initialParticipantId={initialParticipantId}
      initialCompareIds={initialCompareIds}
      backHref="/relatorios/preview"
      backLabel="Voltar à Prévia Dev"
      devBanner={
        isMock
          ? 'Dev Preview do Playback — Telemetria tecla a tecla ativa para Ana Beatriz Souza (F1–F4), incluindo digitação, colagem (paste) e execução de código.'
          : 'Dev Preview do Playback carregado com relatório real.'
      }
      telemetryByKey={isMock ? MOCK_DEV_PLAYBACK_TELEMETRY : undefined}
    />
  );
}
