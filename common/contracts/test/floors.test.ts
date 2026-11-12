// A library's version floors beside an environment's versions: Python's order, as PEP 440 says,
// R's, as package_version says, whether a version meets a floor, and the floors a release doesn't meet.

import { describe, expect, it } from 'vitest';
import {
  compareFloors, comparePythonVersions, compareRPackageVersions, meetsFloor, RepoLayoutError,
} from '../src/repo-layout.ts';

const sign = (n: number): number => Math.sign(n);

describe("a library's version floors", () => {
  it("orders Python's versions as PEP 440 does", () => {
    const ordered = ['1.0.dev1', '1.0a1', '1.0a2.dev3', '1.0a2', '1.0b1', '1.0rc1', '1.0', '1.0.post1', '1.0.1', '1.9', '1.10', '2!0.1'];
    for (let i = 0; i < ordered.length - 1; i++) {
      expect(sign(comparePythonVersions(ordered[i]!, ordered[i + 1]!)), `${ordered[i]} < ${ordered[i + 1]}`).toBe(-1);
      expect(sign(comparePythonVersions(ordered[i + 1]!, ordered[i]!))).toBe(1);
    }
    // Trailing zeros, case, spellings and a local label don't count
    expect(comparePythonVersions('3.0', '3')).toBe(0);
    expect(comparePythonVersions('3.0.0', '3.0')).toBe(0);
    expect(comparePythonVersions('1.0RC1', '1.0-rc.1')).toBe(0);
    expect(comparePythonVersions('1.0-1', '1.0.post1')).toBe(0);
    expect(comparePythonVersions('2.4.6+local.1', '2.4.6')).toBe(0);
    expect(comparePythonVersions('2026.10.23', '2026.9.1')).toBeGreaterThan(0);
    expect(() => comparePythonVersions('one', '1')).toThrow(RepoLayoutError);
  });

  it("orders R's versions as package_version does, where one that ends first is older", () => {
    expect(sign(compareRPackageVersions('3.8-12', '3.8.2'))).toBe(1);
    expect(sign(compareRPackageVersions('4.6', '4.6.0'))).toBe(-1);
    expect(compareRPackageVersions('7.3-66', '7.3.66')).toBe(0);
    expect(() => compareRPackageVersions('4.6a', '4.6')).toThrow(RepoLayoutError);
  });

  it('meets a floor at or above it, any version for *, and says nothing of what it cannot compare', () => {
    expect(meetsFloor('3.0.2', '>=3.0', 'python')).toBe(true);
    expect(meetsFloor('3.0.2', '>=3.1', 'python')).toBe(false);
    expect(meetsFloor('3.1rc1', '>=3.1', 'python')).toBe(false);
    expect(meetsFloor('anything', '*', 'python')).toBe(true);
    expect(meetsFloor('4.6.0', '>=4.4', 'r')).toBe(true);
    expect(meetsFloor('3.8-12', '>=3.9', 'r')).toBe(false);
    expect(meetsFloor('3.0.2', '==3.0.2', 'python')).toBeUndefined();
    expect(meetsFloor('not a version', '>=1.0', 'python')).toBeUndefined();
  });

  it("names each floor the environment's versions don't meet, by name, leaving out the packages it doesn't hold", () => {
    const python = [{ name: 'pandas', version: '3.0.2' }, { name: 'numpy', version: '2.4.6' }, { name: 'scikit-learn', version: '1.7.2' }];
    expect(compareFloors({ pandas: '>=3.1', numpy: '>=2.1.2', Scikit_Learn: '>=1.8', yfinance: '>=0.2', scipy: '*' }, python, 'python')).toEqual([
      { package: 'Scikit_Learn', floor: '>=1.8', version: '1.7.2' },
      { package: 'pandas', floor: '>=3.1', version: '3.0.2' },
    ]);
    // R's names are as they are
    const r = [{ name: 'survival', version: '3.8-12' }, { name: 'MASS', version: '7.3-66' }];
    expect(compareFloors({ survival: '>=3.9', mass: '>=99', MASS: '>=7.3' }, r, 'r')).toEqual([{ package: 'survival', floor: '>=3.9', version: '3.8-12' }]);
    expect(compareFloors({}, python, 'python')).toEqual([]);
  });
});
