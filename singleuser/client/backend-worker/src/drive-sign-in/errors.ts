// The sign-in's failures: the api-core error a port rejects with, and the one failure the window
// handles itself, a token endpoint it couldn't reach, which it tries again later.

import { errorResponse } from '@microquant/api-core';

/** The provider's token endpoint couldn't be reached: the window tries again later. */
export class Unreachable extends Error {}

/** The error `Response` a port rejects with, as the gateway's. */
export const failure = (code: number, message: string) => errorResponse({ code, message, details: [] });
