import type { AvatarIndex } from '@/lib/types';

export type PlaybackSpeed = 0.5 | 1 | 2 | 4 | 8;

export const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2, 4, 8];

export type PlaybackTone = 'primary' | 'success' | 'danger' | 'warning' | 'muted' | 'violet';

export interface PlaybackScene {
  id: string;
  index: number;
  label: string;
  shortLabel: string;
  subtitle?: string;
  durationMs: number;
}

export interface PlaybackSpan {
  id: string;
  startMs: number;
  endMs: number;
  tone: PlaybackTone;
  style?: 'solid' | 'subtle' | 'striped';
  label?: string;
}

export interface PlaybackKeyframe {
  id: string;
  timeMs: number;
  tone: PlaybackTone;
  kind: string;
  label: string;
  detail?: string;
  trackId: string;
  actorId?: string;
}

export interface PlaybackTrack {
  id: string;
  label: string;
  sublabel?: string;
  avatarIndex?: AvatarIndex;
  badge?: string;
  badgeTone?: PlaybackTone;
  pinned?: boolean;
  highlighted?: boolean;
  active?: boolean;
  spans: PlaybackSpan[];
  keyframes: PlaybackKeyframe[];
}

export interface PlaybackIdleGap {
  startMs: number;
  endMs: number;
}

export interface PlaybackEventTypeOption {
  kind: string;
  label: string;
  tone: PlaybackTone;
  count: number;
}
