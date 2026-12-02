import React from 'react';
import { appBridge } from '@/lib/hosts/shell/bridge';
import type { NativeMotionSample } from '@/lib/music/player-visuals';
import { useMotionAllowed } from './player-visuals';

/** The opaque media element keeps its original transport. Only the desktop
 * shell's measured WebView audio levels are requested; never fake PCM/FFT. */
export function useBrowserAudioMeter(active: boolean, identity: string) {
  const meter = React.useRef<NativeMotionSample | null>(null);
  const [available, setAvailable] = React.useState(false);
  const motionAllowed = useMotionAllowed();
  React.useLayoutEffect(() => {
    meter.current = null;
    setAvailable(false);
    const bridge = appBridge();
    if (!active || !motionAllowed || !bridge?.browserAudioMeter) return;
    const request = 'browser-meter-' + crypto.randomUUID();
    let closed = false;
    const clear = () => { meter.current = null; setAvailable(false); };
    const unsubscribe = bridge.subscribe(message => {
      if (closed || message.type !== 'music-browser-meter' || message.request !== request) return;
      if (message.level === null || !Number.isFinite(message.level)) { clear(); return; }
      meter.current = { level: Math.min(1, Math.max(0, message.level)), at: performance.now() };
      setAvailable(true);
    });
    const poll = () => {
      if (closed || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { clear(); return; }
      if (meter.current && performance.now() - meter.current.at >= 650) clear();
      try { bridge.send({ type: 'music-browser-meter', request }); } catch { clear(); }
    };
    poll();
    const timer = window.setInterval(poll, 80);
    return () => {
      closed = true;
      window.clearInterval(timer);
      unsubscribe();
      meter.current = null;
    };
  }, [active, identity, motionAllowed]);
  return { meter, available };
}
