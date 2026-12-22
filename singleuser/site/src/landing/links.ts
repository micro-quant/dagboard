// The landing page's links, which are all on the app's own origin but those out to the community.

/** A docs page, such as `getting-started` or `r-bricks`. */
export const docsUrl = (page: string): string => `/docs/${page}/`;

/** dagboard.ai's MCP server, as Claude Code adds it. The docs' page on it gives the same command. */
export const MCP_COMMAND = 'claude mcp add dagboard-ai -- npx -y @micro-quant/mcp';

/** Whether a link leaves the site. */
export const isExternal = (href: string): boolean => /^https?:\/\//.test(href);
