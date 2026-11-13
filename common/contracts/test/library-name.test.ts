// A new workspace's library name, from the repo or folder it's kept in.
import { describe, expect, it } from 'vitest';
import { isPackageName, libraryNameFor, NEW_WORKSPACE_LIBRARY, UNNAMED_LIBRARY } from '../src/repo-layout.ts';

describe("a new workspace's library name", () => {
  it("comes from a repo's owner and name, with or without its host, and from a folder's name", () => {
    expect(libraryNameFor('github.com/ada/dagboards')).toBe('ada_dagboards');
    expect(libraryNameFor('ada/dagboards')).toBe('ada_dagboards');
    expect(libraryNameFor('ada/dagboards.git')).toBe('ada_dagboards');
    expect(libraryNameFor('gitlab.com/acme/rates/fx')).toBe('acme_rates_fx');
    expect(libraryNameFor('dagboard.workspace')).toBe('dagboard_workspace');
    expect(libraryNameFor('Ada’s Dagboards')).toBe('ada_s_dagboards');
    expect(libraryNameFor('Café Reports')).toBe('cafe_reports');
  });

  it('is a Python package name: no leading digit, no keyword, none of the names taken', () => {
    expect(libraryNameFor('2024 reports')).toBe('lib_2024_reports');
    expect(libraryNameFor('import')).toBe('import_');
    expect(libraryNameFor('brickutils', ['brickutils'])).toBe('brickutils_2');
    expect(libraryNameFor('brickutils', ['brickutils', 'brickutils_2'])).toBe('brickutils_3');
    for (const place of ['ada/dagboards', '2024', 'import', 'Ünïcode Ñame', 'x'.repeat(200)]) {
      expect(isPackageName(libraryNameFor(place))).toBe(true);
    }
  });

  it("is dagboard_workspace where the place's name gives nothing, or only the unnamed default", () => {
    expect(libraryNameFor('')).toBe(NEW_WORKSPACE_LIBRARY);
    expect(libraryNameFor('---')).toBe(NEW_WORKSPACE_LIBRARY);
    expect(libraryNameFor('Workspace')).toBe(NEW_WORKSPACE_LIBRARY);
    expect(UNNAMED_LIBRARY).toBe('workspace');
  });

  it('takes lower-case package names that are no keyword', () => {
    expect(isPackageName('ada_dagboards')).toBe(true);
    expect(isPackageName('_private')).toBe(true);
    expect(isPackageName('Ada')).toBe(false);
    expect(isPackageName('2x')).toBe(false);
    expect(isPackageName('my-lib')).toBe(false);
    expect(isPackageName('class')).toBe(false);
  });
});
