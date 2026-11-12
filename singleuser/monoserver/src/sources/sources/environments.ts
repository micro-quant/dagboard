// The sources (sources.ts) and the managed environments: the preview of a source before it's added,
// with where the environment it was made in differs from the workspace's
// (environment-differences.ts) and the packages it offers the workspace's own pyenv.json, and the
// libraries of the sources added that require a release of the managed environment.

import type { AddSourceRequest, SourcePreview } from '@microquant/contracts/sources';
import { compareEnvironment } from '../environment-differences.ts';
import type { AddedSources } from './added.ts';
import type { SourcesContext } from './context.ts';

/** The environments of the sources, for Sources. */
export class SourceEnvironments {
  private readonly ctx: SourcesContext;
  private readonly added: AddedSources;

  constructor(ctx: SourcesContext, added: AddedSources) {
    this.ctx = ctx;
    this.added = added;
  }

  async preview(request: AddSourceRequest): Promise<SourcePreview> {
    const { located, access } = await this.added.plan(request, { dryRun: true });
    const { workspace, differences, update, blocked, fixes } = await compareEnvironment(located, this.ctx.environments);
    return {
      title: request.title?.trim() || located.title, library: located.library, ...(located.location !== undefined && { location: located.location }), access,
      ...(workspace !== undefined && { workspace }), differences, ...(update !== undefined && { update }), blocked, ...(fixes.length > 0 && { fixes }),
    };
  }

  async requiringLibraries(): Promise<{ name: string; source: string; release: string }[]> {
    return (await this.ctx.added()).flatMap(({ library, namespace, requiresEnvironment }) =>
      (requiresEnvironment === undefined ? [] : [{ name: library, source: namespace, release: requiresEnvironment }]));
  }
}
