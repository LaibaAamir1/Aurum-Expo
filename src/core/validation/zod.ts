import { z } from 'zod';

/**
 * Hermes-safe Zod configuration: never generate validators with `new Function`/eval.
 * Every module must import `z` from here (not from 'zod') so this runs first.
 */
z.config({ jitless: true });

export { z };
