// A stand-in for the paid side's contract of invite requests, which the free build doesn't have:
// the account service's route, the choices the form offers, the limits on each text, and readers
// that check and trim a request as the paid side's do, so that the app's tests of the Pro &
// Enterprise page run without it.
import type { Hosting, InterestContract, InterestRequest, InterestState, InterestTier, InviteRequest, TeamSize } from '../src/paid-slots.ts';

const TIERS: readonly InterestTier[] = ['pro', 'enterprise'];
const TEAM_SIZES: readonly TeamSize[] = ['1-10', '11-50', '51-250', '251+'];
const HOSTING: readonly Hosting[] = ['hosted', 'on_premise', 'either', 'gcp', 'aws'];
const STATES: readonly InterestState[] = ['new', 'invited', 'declined'];
const MAX_COMPANY = 200;
const MAX_USE_CASE = 1000;

const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T => (values as readonly unknown[]).includes(value);

function readInviteRequest(value: unknown): InviteRequest | { problem: string } {
  const it = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  if (!isOneOf(TIERS, it.tier)) return { problem: 'The tier is pro or enterprise' };
  const company = typeof it.company === 'string' ? it.company.trim() : '';
  if (company === '' || company.length > MAX_COMPANY) return { problem: `Name the company or team, in at most ${MAX_COMPANY} characters` };
  if (!isOneOf(TEAM_SIZES, it.size) || !isOneOf(HOSTING, it.hosting)) return { problem: 'Pick a size and where it runs' };
  const useCase = typeof it.useCase === 'string' ? it.useCase.trim() : '';
  if (useCase.length > MAX_USE_CASE) return { problem: `What you'd build is at most ${MAX_USE_CASE} characters` };
  if (it.contact !== true) return { problem: 'Agree to be contacted about your invite' };
  return { tier: it.tier, company, size: it.size, hosting: it.hosting, ...(useCase !== '' && { useCase }), contact: true };
}

function readInterestRequest(value: unknown): InterestRequest | undefined {
  const it = value as Partial<InterestRequest> | null;
  if (typeof it !== 'object' || it === null) return undefined;
  if (!isOneOf(TIERS, it.tier) || !isOneOf(TEAM_SIZES, it.size) || !isOneOf(HOSTING, it.hosting) || !isOneOf(STATES, it.state)) return undefined;
  if (typeof it.company !== 'string' || typeof it.email !== 'string' || typeof it.requested !== 'string' || typeof it.updated !== 'string') return undefined;
  return it as InterestRequest;
}

export const FAKE_INTEREST: InterestContract = {
  route: '/v1/interest',
  teamSizes: TEAM_SIZES,
  hosting: HOSTING,
  maxCompany: MAX_COMPANY,
  maxUseCase: MAX_USE_CASE,
  readInviteRequest,
  readInterestRequest,
  readInterestRequests(value) {
    const requests = (value as { requests?: unknown } | null)?.requests;
    if (!Array.isArray(requests)) return undefined;
    const read = requests.map(readInterestRequest);
    return read.every((one) => one !== undefined) ? { requests: read } : undefined;
  },
};
