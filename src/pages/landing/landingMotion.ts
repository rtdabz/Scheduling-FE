import { useEffect, type CSSProperties, type RefObject } from 'react';

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function stagger(index: number): CSSProperties {
  return { '--landing-order': index } as CSSProperties;
}

/** Reveal each marked element once. The default CSS keeps every element visible. */
export function useLandingReveals(pageRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const page = pageRef.current;
    if (!page || !window.matchMedia || typeof IntersectionObserver === 'undefined') return;

    const preference = window.matchMedia(REDUCED_MOTION_QUERY);
    const targets = [...page.querySelectorAll('[data-landing-reveal]')];
    let observer: IntersectionObserver | undefined;

    const observe = () => {
      observer?.disconnect();
      observer = undefined;
      if (preference.matches) {
        for (const target of targets) {
          if (target.hasAttribute('data-landing-revealed')) {
            target.setAttribute('data-landing-revealed', 'settled');
          }
        }
        return;
      }

      observer = new IntersectionObserver((entries, current) => {
        if (current !== observer || preference.matches) return;
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          target.setAttribute('data-landing-revealed', '');
          current.unobserve(target);
        }
      }, { rootMargin: '0px 0px 16px 0px' });

      for (const target of targets) {
        if (!target.hasAttribute('data-landing-revealed')) observer.observe(target);
      }
    };

    observe();
    preference.addEventListener('change', observe);
    return () => {
      preference.removeEventListener('change', observe);
      observer?.disconnect();
    };
  }, [pageRef]);
}
