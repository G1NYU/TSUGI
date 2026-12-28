import React from 'react';
import { useElementScrollRestoration } from '@tanstack/react-router';
import { navWait } from '@/lib/input';

/** Allow the real header to paint first, without breaking restored scroll. */
export function AfterHeader({ loading, children }: React.PropsWithChildren<{loading:boolean}>) {
  const saved=useElementScrollRestoration({getElement:()=>window});
  const ready=React.useDeferredValue(true,!!saved?.scrollY);
  return ready&&!loading?children:<div ref={navWait}/>;
}
