'use client';
import { motion } from 'motion/react';
import { SELECT } from '@/lib/motion';

/** The mark of the selected item. It glides to the next one that draws it with the same `id`. The label needs `relative` to stay above it. */
export const Glide = ({ id, className }: { id: string; className: string }) => <motion.span aria-hidden layoutId={id} transition={SELECT} className={`pointer-events-none absolute ${className}`} />;
