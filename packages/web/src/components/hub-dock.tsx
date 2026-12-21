// Adapted from the Magic UI Dock registry (MIT). See public/licenses/magic-ui.txt.
import React from 'react';
import { useMediaQuery } from '@aiostreams/ui/hooks/media-query';
import { motion, useMotionValue, useSpring, useTransform, type MotionValue } from 'motion/react';
import './hub-dock.css';

const SIZE = 44;
const MAGNIFICATION = 64;
const DISTANCE = 140;
const SPRING = { mass: 0.1, stiffness: 150, damping: 12 };

type DockIconProps = {
  children: React.ReactNode;
  mouseX?: MotionValue<number>;
  size?: number;
  magnification?: number;
};

export function HubDock({ children, still = false }: { children: React.ReactNode; still?: boolean }) {
  const mouseX = useMotionValue(Infinity);
  const pointer = useMediaQuery('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
  const magnification = still || !pointer ? SIZE : MAGNIFICATION;
  React.useEffect(() => { mouseX.set(Infinity); }, [mouseX, magnification]);
  return <div className="tsugi-hub-dock-slot"><motion.div className="tsugi-hub-dock"
    onMouseMove={SIZE !== magnification ? event => mouseX.set(event.clientX) : undefined}
    onMouseLeave={() => mouseX.set(Infinity)}>
    {React.Children.map(children, child => React.isValidElement<DockIconProps>(child) && child.type === HubDockIcon
      ? React.cloneElement(child, { mouseX, size: SIZE, magnification })
      : child)}
  </motion.div></div>;
}

export function HubDockIcon({ children, mouseX, size = SIZE, magnification = MAGNIFICATION }: DockIconProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  const restingX = useMotionValue(Infinity);
  const distanceCalc = useTransform(mouseX ?? restingX, (x: number) => {
    const bounds = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 };
    return x - bounds.x - bounds.width / 2;
  });
  const sizeTransform = useTransform(distanceCalc, [-DISTANCE, 0, DISTANCE], [size, magnification, size]);
  const scaleSize = useSpring(sizeTransform, SPRING);
  const dimension = size === magnification ? size : scaleSize;
  return <motion.div ref={ref} className="tsugi-hub-dock-icon" style={{ width: dimension, height: dimension }}>
    {children}
  </motion.div>;
}
