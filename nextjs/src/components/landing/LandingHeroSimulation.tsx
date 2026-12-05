'use client';

import dynamic from 'next/dynamic';

import { HERO_DEMO_PHASES } from '@/content/landingPhases';
import { cx } from '@/lib/cx';
import styles from './LandingHeroSimulation.module.css';

function StageSkeleton() {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      <div className={styles.skeletonBar} />
      <div className={styles.skeletonBody}>
        <div className={styles.skeletonPrompt} />
        <div className={styles.skeletonGrid}>
          <div className={styles.skeletonTile} />
          <div className={styles.skeletonTile} />
          <div className={styles.skeletonTile} />
          <div className={styles.skeletonTile} />
        </div>
      </div>
    </div>
  );
}

const SimulatedMatch = dynamic(
  () =>
    import('@/components/challenge/simulation/SimulatedMatch').then(
      (mod) => mod.SimulatedMatch,
    ),
  {
    ssr: false,
    loading: () => <StageSkeleton />,
  },
);

export function LandingHeroSimulation({ className }: { className?: string }) {
  return (
    <div
      className={cx(styles.frame, className)}
      role="region"
      aria-label="Demonstração interativa de uma partida no Codex"
    >
      <SimulatedMatch
        phases={HERO_DEMO_PHASES}
        flowMode="full"
        includeIntro={false}
        timerEnabled={false}
        muted
        lockSixteenNine
        noScroll
        allowMobileExpand
        expandTitle="Partida demonstrativa · Codex"
        className={styles.stageFill}
      />
    </div>
  );
}
