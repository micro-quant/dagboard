// Whether the app is rendering the build's copy of the first visit's home (src/prerender.tsx),
// rather than in a visitor's browser. What depends on the visitor's browser, the day or the network,
// such as the launch's banner, the browser note and the star count, shows nothing then, since the
// copy is the same for every visitor, and shows once the app takes over.

/** Set once by src/prerender.tsx, before it renders. */
export const PRERENDER = { active: false };
