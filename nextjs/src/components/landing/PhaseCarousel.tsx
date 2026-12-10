'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Tag } from '@/components/ds';
import { Icon } from '@/components/icons/Icons';
import type { PhaseSlide } from '@/content/landing';
import { CAROUSEL_DEMO_PHASES } from '@/content/landingPhases';
import { cssVars } from '@/lib/cssVars';
import { cx } from '@/lib/cx';
import styles from './PhaseCarousel.module.css';

const AUTOPLAY_MS = 4500;

const SimulatedMatch = dynamic(
  () =>
    import('@/components/challenge/simulation/SimulatedMatch').then(
      (mod) => mod.SimulatedMatch,
    ),
  {
    ssr: false,
    loading: () => <div className={styles.stagePlaceholder} aria-hidden="true" />,
  },
);

export function PhaseCarousel({ slides }: { slides: PhaseSlide[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [lockedByUser, setLockedByUser] = useState(false);
  const [inView, setInView] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval>>(undefined);

  const goTo = useCallback(
    (next: number) => {
      setIndex(((next % slides.length) + slides.length) % slides.length);
    },
    [slides.length],
  );

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (paused || lockedByUser) return;
    timerRef.current = setInterval(
      () => setIndex((i) => (i + 1) % slides.length),
      AUTOPLAY_MS,
    );
    return () => clearInterval(timerRef.current);
  }, [paused, lockedByUser, slides.length, index]);

  return (
    <div>
      <div
        ref={viewportRef}
        className={styles.viewport}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={() => setPaused(false)}
        aria-roledescription="carrossel"
        aria-label="Tipos de fase"
      >
        <div className={styles.rail} style={cssVars({ '--carousel-offset': `${-index * 100}%` })}>
          {slides.map((slide, i) => {
            const isActiveSlide = i === index;
            const demoPhase = CAROUSEL_DEMO_PHASES[slide.id];

            return (
              <div
                key={slide.id}
                className={styles.slide}
                role="group"
                aria-roledescription="slide"
                aria-label={`${i + 1} de ${slides.length}: ${slide.title}`}
                aria-hidden={!isActiveSlide}
              >
                <div className={styles.slideStage}>
                  {inView && isActiveSlide ? (
                    <SimulatedMatch
                      key={slide.id}
                      phases={[demoPhase]}
                      flowMode="single-direct"
                      includeIntro={false}
                      timerEnabled={false}
                      muted
                      lockSixteenNine
                      noScroll
                      allowMobileExpand
                      expandTitle={`${slide.tagLabel} · ${slide.title}`}
                      className={styles.stageFill}
                      onInteract={() => setLockedByUser(true)}
                    />
                  ) : (
                    <div className={styles.stagePlaceholder} aria-hidden="true" />
                  )}
                </div>

                <div className={styles.slideBody}>
                  <Tag tone={slide.tone}>{slide.tagLabel}</Tag>
                  <h3 className={styles.slideTitle}>{slide.title}</h3>
                  <p className={styles.slideText}>{slide.description}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={styles.controls}>
        <button
          type="button"
          className={styles.arrow}
          aria-label="Anterior"
          onClick={() => goTo(index - 1)}
        >
          <Icon.ChevronLeft size={20} />
        </button>
        <div className={styles.dots}>
          {slides.map((slide, i) => (
            <button
              key={slide.id}
              type="button"
              aria-label={`Ir para ${slide.title}`}
              aria-current={i === index}
              onClick={() => goTo(i)}
              className={cx(styles.dot, i === index && styles.dotActive)}
            />
          ))}
        </div>
        <button
          type="button"
          className={styles.arrow}
          aria-label="Próximo"
          onClick={() => goTo(index + 1)}
        >
          <Icon.ChevronRight size={20} />
        </button>
      </div>
    </div>
  );
}
