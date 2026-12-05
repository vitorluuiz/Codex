'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { Icon } from '@/components/icons/Icons';
import { cx } from '@/lib/cx';
import styles from './VirtualStageViewport.module.css';

const MOBILE_BREAKPOINT_PX = 520;
const DEFAULT_DESKTOP_WIDTH = 1440;
const DEFAULT_SIXTEEN_NINE_HEIGHT = 810;
const DEFAULT_MOBILE_WIDTH = 420;

export interface VirtualStageViewportProps {
  children: ReactNode;
  className?: string;
  desktopBaseWidth?: number;
  mobileBaseWidth?: number;
  /** Mantém proporção fixa 16:9 (ex.: 1440×810) em qualquer largura, igual a um monitor real. */
  lockSixteenNine?: boolean;
  /** Desativa qualquer barra de rolagem interna no palco. */
  noScroll?: boolean;
  /** Retém o overscroll apenas quando o palco está dentro de um modal sobreposto. */
  containOverscroll?: boolean;
  /** Exibe botão discreto "Expandir" em viewports compactos/mobile para abrir em tela cheia. */
  allowMobileExpand?: boolean;
  expandTitle?: string;
  onUserInteract?: () => void;
}

interface Dimensions {
  width: number;
  height: number;
}

/**
 * Container de "viewport virtual" para embutir fases com fidelidade de layout 100%
 * sem `<iframe>`:
 * - Em desktop (`>= 520px`), escala proporcionalmente uma resolução base (`1280px`) para caber no card;
 *   se o container já for `>= 1280px` (como no modal amplo do editor), renderiza em escala 1:1 nativa.
 * - Em mobile (`< 520px`), adapta a resolução base para uma coluna vertical confortável (`420px`) com
 *   scroll interno e botão opcional "Expandir" para tela cheia.
 */
export function VirtualStageViewport({
  children,
  className,
  desktopBaseWidth = DEFAULT_DESKTOP_WIDTH,
  mobileBaseWidth = DEFAULT_MOBILE_WIDTH,
  lockSixteenNine = false,
  noScroll = false,
  containOverscroll = false,
  allowMobileExpand = false,
  expandTitle = 'Modo interativo',
  onUserInteract,
}: VirtualStageViewportProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<Dimensions | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;

    const update = () => {
      setBox({
        width: el.clientWidth,
        height: el.clientHeight,
      });
    };

    update();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(() => update());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  const isMobileScreen = box !== null && box.width > 0 && box.width < MOBILE_BREAKPOINT_PX;
  const useMobileLayout = isMobileScreen && !lockSixteenNine;
  const targetBaseWidth = useMobileLayout ? mobileBaseWidth : desktopBaseWidth;

  const isNativeScale = !lockSixteenNine && box !== null && box.width >= targetBaseWidth;
  const scale =
    box && box.width > 0
      ? lockSixteenNine
        ? box.width / desktopBaseWidth
        : Math.min(1, box.width / targetBaseWidth)
      : 1;
  const virtualWidth = targetBaseWidth;
  const virtualHeight = lockSixteenNine
    ? Math.round((desktopBaseWidth * 9) / 16) || DEFAULT_SIXTEEN_NINE_HEIGHT
    : box && box.height > 0 && scale > 0
      ? Math.round(box.height / scale)
      : DEFAULT_SIXTEEN_NINE_HEIGHT;

  return (
    <>
      <div
        ref={frameRef}
        className={cx(styles.frame, className)}
        onPointerDownCapture={() => onUserInteract?.()}
        onFocusCapture={() => onUserInteract?.()}
      >
        {isNativeScale ? (
          <div
            className={cx(
              styles.canvasNative,
              containOverscroll && !noScroll && styles.canvasContainOverscroll,
              noScroll && styles.canvasNoScroll,
            )}
          >
            {!expanded && children}
          </div>
        ) : (
          <div
            className={cx(
              styles.canvas,
              box !== null && styles.canvasReady,
              containOverscroll && !noScroll && styles.canvasContainOverscroll,
              noScroll && styles.canvasNoScroll,
            )}
            style={{
              width: `${virtualWidth}px`,
              height: `${virtualHeight}px`,
              transform: `scale(${scale})`,
            }}
          >
            {!expanded && children}
          </div>
        )}

        {allowMobileExpand && isMobileScreen && !expanded && (
          <button
            type="button"
            className={styles.expandTrigger}
            onClick={() => {
              onUserInteract?.();
              setExpanded(true);
            }}
            aria-label="Expandir desafio em tela cheia"
          >
            <Icon.Expand size={14} />
            <span>Expandir</span>
          </button>
        )}
      </div>

      {expanded &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className={styles.fullscreenBackdrop} role="dialog" aria-modal="true" aria-label={expandTitle}>
            <header className={styles.fullscreenHeader}>
              <span className={styles.fullscreenTitle}>{expandTitle}</span>
              <button
                type="button"
                className={styles.fullscreenClose}
                onClick={() => setExpanded(false)}
              >
                <Icon.Close size={14} />
                <span>Fechar</span>
              </button>
            </header>
            <div className={styles.fullscreenBody}>{children}</div>
          </div>,
          document.body,
        )}
    </>
  );
}
