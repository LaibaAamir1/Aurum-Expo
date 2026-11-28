import { createAction } from '@reduxjs/toolkit';

/**
 * Emitted on logout, profile switch and auto-lock.
 * Every slice that holds session-scoped state must reset on this action.
 */
export const sessionEnded = createAction('session/ended');
