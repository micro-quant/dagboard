// The app's config: where its links out go. The sidebar's Learn more links Discord and
// GitHub only once their URLs are set here: Discord's invite once there's a server,
// and GitHub once there's a public repo for users' issues. The site's footer links
// the same community, and the welcome's Community section too, with the mailing list once it has
// one. Its docs and legal documents are the app's own pages. Settings → AI's Local AI
// apps tell the user to run @micro-quant/mcp from npm only once the release says it's there. The
// launch's banner on the welcome shows on the days `launch` names (home/launch-banner.tsx). The
// question after the third visit links where its answer goes (feedback.tsx).

/** The welcome's banner for the public launch: the days it shows, and what it links. */
export interface LaunchConfig {
  /**
   * The day the source opens, as `YYYY-MM-DD` in `timeZone`, on which the banner asks for a star on
   * GitHub, at `githubUrl`. Without `githubUrl`, the day has no banner.
   */
  openSourceDay: string;
  /** The day of the Product Hunt launch, as `YYYY-MM-DD` in `timeZone`, on which the banner links `productHuntUrl`. */
  productHuntDay: string;
  /** The launch's page on Product Hunt. Without it, the Product Hunt day has no banner. */
  productHuntUrl?: string;
  /** The IANA time zone the days are in: Product Hunt's days start at midnight in Los Angeles. */
  timeZone: string;
}

/** The app's links out. */
export interface AppConfig {
  /** The community's Discord server. Without it, Learn more has no Discord. */
  discordUrl?: string;
  /**
   * The public repository, `https://github.com/<owner>/<repo>`. Without it, Learn more has no
   * GitHub, and the welcome doesn't say the app is open source.
   */
  githubUrl?: string;
  /**
   * Where the question "What did you build?" sends the answer, as a link the user opens in a new
   * tab, with their text as its `body` parameter: a form that takes it so, such as a GitHub
   * Discussions category's new discussion, or a repo's new issue. Without it, the public repo's
   * Discussions in its Ideas category, from `githubUrl`; without either, the question isn't asked
   * (feedback.tsx).
   */
  feedbackUrl?: string;
  /** The page where visitors join the mailing list. Without it, the welcome and the site's footer list none. */
  mailingListUrl?: string;
  /** The launch's banner on the welcome. Without it, there's none. */
  launch?: LaunchConfig;
  /**
   * Whether `@micro-quant/mcp` is on npm, so Settings → AI's Local AI apps say how to add it to an
   * AI app, and let it use the workspace. Without it, they say they're coming soon, unless this
   * browser's flags turn them on (flags.ts), and the page doesn't connect to an MCP server.
   */
  mcpOnNpm?: boolean;
  /**
   * Claude Desktop's extension of the MCP server, `dagboard-ai.mcpb`, from the server's release, which
   * Settings → AI's Local AI apps link first, as it installs with no terminal or Node. Without it,
   * they give only the command.
   */
  mcpExtensionUrl?: string;
}

export const APP_CONFIG: AppConfig = {
  // An invite that never expires and has no use limit
  discordUrl: 'https://discord.gg/JAra84ZFuR',
  githubUrl: 'https://github.com/micro-quant/dagboard',
  mcpOnNpm: true,
  // The release of @micro-quant/mcp's version (config.test.ts)
  mcpExtensionUrl: 'https://github.com/micro-quant/dagboard/releases/download/mcp/v0.1.0/dagboard-ai.mcpb',
  launch: {
    openSourceDay: '2026-12-03',
    productHuntDay: '2026-12-02',
    timeZone: 'America/Los_Angeles',
  },
};
