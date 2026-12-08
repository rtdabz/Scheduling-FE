import { useLayoutEffect } from 'react';

let openModalCount = 0;

export function useModalScrollLock(open: boolean) {
  useLayoutEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    if (openModalCount++ === 0) {
      root.classList.add('modal-scroll-locked');
    }
    return () => {
      if (--openModalCount === 0) root.classList.remove('modal-scroll-locked');
    };
  }, [open]);
}
