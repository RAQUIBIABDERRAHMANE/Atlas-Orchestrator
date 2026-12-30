'use client';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { type ComponentProps, createContext, type Key, type ReactElement, useContext, useEffect, useRef, useState } from 'react';
import { FADE, LAND, LEAVE, stagger } from '@/lib/motion';

const Order = createContext(0);

/** A list whose new items land one after the other. What is there when the page opens does not move. Each child holds an `Arrive`. */
export function Arrivals({ children }: { children: ReactElement[] }) {
  const known = useRef<Set<Key | null>>(null);
  let fresh = 0;
  const placed = children.map((c) => (
    <Order key={c.key} value={known.current && !known.current.has(c.key) ? fresh++ : 0}>
      {c}
    </Order>
  ));
  useEffect(() => {
    known.current = new Set(children.map((c) => c.key));
  });
  return <AnimatePresence initial={false}>{placed}</AnimatePresence>;
}

/** While it leaves, it can no longer be used, and nobody hears of it. */
export function Arrive(props: ComponentProps<typeof motion.li>) {
  const order = useContext(Order);
  const [delay] = useState(() => stagger(order));
  const present = useIsPresent();
  return (
    <motion.li
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0, transition: { y: { ...LAND, delay }, opacity: { ...FADE, delay } } }}
      exit={{ opacity: 0, transition: LEAVE }}
      {...props}
      inert={!present}
      aria-hidden={present ? undefined : true}
    />
  );
}
