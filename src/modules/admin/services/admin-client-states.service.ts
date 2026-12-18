import type { ProfileSearch, ProfilesPort } from "../../profiles/index.js";
import type { SubscriptionState, SubscriptionsPort } from "../../subscriptions/index.js";

const CACHE_MS = 30_000;

/** The subscription states, plus "none": a client that never had a subscription. */
export const CLIENT_STATES = ["active", "ending", "ended", "stopped", "none"] as const;
export type ClientState = (typeof CLIENT_STATES)[number];

/** How many clients a list holds in each state; `all` is every client of the list. */
export type ClientStateCounts = Record<"all" | ClientState, number>;

/** Which clients a list may show: only these ndids, never those, or nothing at all. */
export interface ClientScope {
  ndids?: string[];
  excludeNdids?: string[];
  empty?: boolean;
}

/** The part of a profile search that is not about states or pages. */
export type ClientSearch = Pick<ProfileSearch, "search" | "orNdids" | "businessCategory">;

/**
 * Lets every client list in the console show and filter by subscription state, the way the
 * Subscriptions screen does (All / Active / Ending soon / Ended / Paused, plus No subscription).
 *
 * The states come from the subscriptions collection in one query, read at most every 30 seconds:
 * a state is "Ending soon" for 7 days, so half a minute of delay changes nothing anyone sees.
 * A state filter is turned into ndids / excludeNdids, so the profile lists keep their own
 * search, order and cursor.
 */
export class AdminClientStates {
  private cache: { at: number; states: Map<string, SubscriptionState> } | null = null;

  constructor(
    private readonly subscriptions: Pick<SubscriptionsPort, "states">,
    private readonly profiles: Pick<ProfilesPort, "count">,
    private readonly cacheMs = CACHE_MS,
  ) {}

  /** ndid → state for every client that has a subscription. */
  async states(): Promise<Map<string, SubscriptionState>> {
    if (this.cache && Date.now() - this.cache.at < this.cacheMs) return this.cache.states;
    const states = await this.subscriptions.states();
    this.cache = { at: Date.now(), states };
    return states;
  }

  /** The state of each of these clients ("none" when it has no subscription). */
  async of(ndids: string[]): Promise<Record<string, ClientState>> {
    const states = await this.states();
    return Object.fromEntries(ndids.map((ndid) => [ndid, states.get(ndid) ?? "none"]));
  }

  /** Narrows a list's scope to the clients in one state; no state leaves it as it is. */
  async narrow(scope: ClientScope, state?: ClientState): Promise<ClientScope> {
    if (!state || scope.empty) return scope;
    const states = await this.states();
    if (state === "none") {
      const excludeNdids = [...new Set([...(scope.excludeNdids ?? []), ...states.keys()])];
      return { ...scope, excludeNdids };
    }
    const inState = new Set([...states].filter(([, s]) => s === state).map(([ndid]) => ndid));
    const ndids = scope.ndids ? scope.ndids.filter((n) => inState.has(n)) : [...inState];
    return { ...scope, ndids, empty: ndids.length === 0 };
  }

  /** The boxes above a list: how many of its clients (matching the search) are in each state. */
  async counts(scope: ClientScope, search: ClientSearch): Promise<ClientStateCounts> {
    const count = async (state?: ClientState) => {
      const narrowed = await this.narrow(scope, state);
      if (narrowed.empty) return 0;
      return this.profiles.count({
        ...AdminClientStates.searchPart(search),
        ...(narrowed.ndids ? { ndids: narrowed.ndids } : {}),
        ...(narrowed.excludeNdids?.length ? { excludeNdids: narrowed.excludeNdids } : {}),
      });
    };
    const [all, ...each] = await Promise.all([undefined, ...CLIENT_STATES].map((s) => count(s)));
    return {
      all: all!,
      ...(Object.fromEntries(CLIENT_STATES.map((s, i) => [s, each[i]!])) as Record<ClientState, number>),
    };
  }

  static readonly emptyCounts: ClientStateCounts = { all: 0, active: 0, ending: 0, ended: 0, stopped: 0, none: 0 };

  private static searchPart({ search, orNdids, businessCategory }: ClientSearch): ClientSearch {
    return {
      ...(search ? { search } : {}),
      ...(orNdids?.length ? { orNdids } : {}),
      ...(businessCategory ? { businessCategory } : {}),
    };
  }
}
