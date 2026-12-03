'use client';

import { useEffect, useState } from 'react';
import '@/styles/forma.css';
import { formaFontClassName } from '@/lib/fonts';

const PORTAL_ROOT_ID = 'fm-portal-root';

export function useFmPortalContainer(anchorRef?: React.RefObject<HTMLElement | null>): HTMLElement | undefined {
  const [container, setContainer] = useState<HTMLElement | undefined>(undefined);

  useEffect(() => {
    const ancestor = anchorRef?.current?.closest('.fm-app') as HTMLElement | null;
    if (ancestor) {
      setContainer(ancestor);
      return;
    }

    let root = document.getElementById(PORTAL_ROOT_ID);
    if (!root) {
      root = document.createElement('div');
      root.id = PORTAL_ROOT_ID;
      root.className = `fm-app ${formaFontClassName}`;
      root.style.minHeight = '0';
      document.body.appendChild(root);
    }
    setContainer(root);
  }, [anchorRef]);

  return container;
}
