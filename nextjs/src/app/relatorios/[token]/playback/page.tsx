import { notFound, redirect } from 'next/navigation';

import {
  MatchPlaybackView,
  type PlaybackViewMode,
} from '@/components/playback/match';
import { getMatchReportById, getReportByShareToken } from '@/lib/api/reports';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface PlaybackPageProps {
  params: Promise<{ token: string }>;
  searchParams: Promise<{
    phase?: string;
    view?: string;
    participant?: string;
    compare?: string;
  }>;
}

function buildQueryString(sp: {
  phase?: string;
  view?: string;
  participant?: string;
  compare?: string;
}): string {
  const qs = new URLSearchParams();
  if (sp.phase) qs.set('phase', sp.phase);
  if (sp.view) qs.set('view', sp.view);
  if (sp.participant) qs.set('participant', sp.participant);
  if (sp.compare) qs.set('compare', sp.compare);
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export default async function RelatorioPlaybackPage({
  params,
  searchParams,
}: PlaybackPageProps) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const decoded = decodeURIComponent(token).trim();

  const initialView: PlaybackViewMode =
    sp.view === 'individual' ? 'individual' : 'collective';
  const initialCompareIds = sp.compare
    ? sp.compare
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    : [];

  if (UUID_REGEX.test(decoded)) {
    const byId = await getMatchReportById(decoded);
    if (!byId) notFound();
    if (byId.shareToken && byId.shareToken !== decoded) {
      redirect(`/relatorios/${byId.shareToken}/playback${buildQueryString(sp)}`);
    }
    return (
      <MatchPlaybackView
        report={byId}
        initialPhaseId={sp.phase}
        initialView={initialView}
        initialParticipantId={sp.participant}
        initialCompareIds={initialCompareIds}
        backHref={`/relatorios/${byId.shareToken}`}
      />
    );
  }

  const report = await getReportByShareToken(decoded);
  if (!report) notFound();

  return (
    <MatchPlaybackView
      report={report}
      initialPhaseId={sp.phase}
      initialView={initialView}
      initialParticipantId={sp.participant}
      initialCompareIds={initialCompareIds}
      backHref={`/relatorios/${report.shareToken}`}
    />
  );
}
