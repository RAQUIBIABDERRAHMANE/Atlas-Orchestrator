/**
 * One value per role, so that things that do the same job move the same way. Springs keep their speed when they are
 * interrupted. The shell turns every movement off when Windows asks for reduced motion; fades stay.
 */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** A selection that glides from one item to the next. */
export const SELECT = { type: 'spring', stiffness: 300, damping: 30 } as const;
/** Things that make room for another one, or settle into a new place. */
export const REFLOW = { type: 'spring', stiffness: 500, damping: 40 } as const;
/** Something new that lands, with a hint of bounce. */
export const LAND = { type: 'spring', stiffness: 280, damping: 24 } as const;
/** A shape that becomes a larger or a smaller one. It stops where it should, without a bounce. */
export const MORPH = { type: 'spring', stiffness: 260, damping: 32 } as const;
export const FADE = { duration: 0.2, ease: EASE_OUT } as const;
export const LEAVE = { duration: 0.15, ease: EASE_OUT } as const;

/** Between two things that arrive together, in seconds. Never more than a short wait for the last one. */
export const stagger = (i: number) => Math.min(i, 5) * 0.05;
