import { VIEWER_ROLE, type UserRecord, type UsersPort } from "../../users/index.js";
import { TeamAccess, type TeamMemberKind } from "../constants/team-access.js";
import { TeamSeatsFullError } from "../errors/team.errors.js";
import type { SeatAllowanceLookup, TeamSeatAllowance, TeamSeats } from "../types/team.types.js";

const UNLIMITED = -1;

/** Nothing counted: used when no billing lookup is wired (tests, scripts). */
const OPEN: TeamSeatAllowance = {
  enforced: false,
  planName: null,
  fullUsers: UNLIMITED,
  frontDeskUsers: UNLIMITED,
  extraUserPrice: 0,
  frontDeskUserPrice: 0,
};

/** How a change moves the counts: +1 for a new member of that kind, -1 for one who leaves it. */
export interface SeatChange {
  full: number;
  frontDesk: number;
}

/**
 * Users on the team against the users the hotel's plan pays for. Full users = the account
 * holder, admins and anyone with an area beyond the front desk; front-desk users = members with
 * only the front desk and the reservation desk. View-only logins are not counted.
 *
 * A front-desk user may take a free full-user place (a full place covers more), never the
 * other way round. Only a change that adds people is checked, so a hotel already over its
 * plan (it removed users at renewal) can still edit and remove members.
 */
export class TeamSeatsService {
  constructor(
    private readonly users: Pick<UsersPort, "listByNdid">,
    private readonly allowance: SeatAllowanceLookup | null,
  ) {}

  static kindOf(user: UserRecord): TeamMemberKind {
    return TeamAccess.kindOf(
      user.isAdmin,
      user.locations.map((l) => ({ areas: TeamAccess.areasOf(l.scopes) })),
    );
  }

  static count(users: UserRecord[]): { full: number; frontDesk: number } {
    let full = 0;
    let frontDesk = 0;
    for (const user of users) {
      if (user.role === VIEWER_ROLE) continue;
      if (TeamSeatsService.kindOf(user) === "front_desk") frontDesk += 1;
      else full += 1;
    }
    return { full, frontDesk };
  }

  async seats(ndid: string): Promise<TeamSeats> {
    const [users, allowance] = await Promise.all([
      this.users.listByNdid(ndid),
      this.allowance ? this.allowance(ndid) : Promise.resolve(OPEN),
    ]);
    const used = TeamSeatsService.count(users);
    return {
      enforced: allowance.enforced,
      planName: allowance.planName,
      full: { allowed: allowance.fullUsers, used: used.full },
      frontDesk: { allowed: allowance.frontDeskUsers, used: used.frontDesk },
      extraUserPrice: allowance.extraUserPrice,
      frontDeskUserPrice: allowance.frontDeskUserPrice,
    };
  }

  /** Throws TeamSeatsFullError when the change needs more users than the plan pays for. */
  async assertRoom(ndid: string, change: SeatChange): Promise<void> {
    if (change.full <= 0 && change.frontDesk <= 0) return;
    const seats = await this.seats(ndid);
    const problem = TeamSeatsService.problem(seats, change);
    if (problem) throw problem;
  }

  /** Pure, for the unit tests: the error the change would hit, or null. */
  static problem(seats: TeamSeats, change: SeatChange): TeamSeatsFullError | null {
    if (!seats.enforced) return null;
    const full = seats.full.used + change.full;
    const frontDesk = seats.frontDesk.used + change.frontDesk;
    const plan = seats.planName ? `Your ${seats.planName} plan` : "Your plan";
    const fullAllowed = seats.full.allowed;
    const fdAllowed = seats.frontDesk.allowed;

    if (change.full > 0 && fullAllowed >= 0 && full > fullAllowed)
      return new TeamSeatsFullError(
        `${plan} has ${fullAllowed} full ${fullAllowed === 1 ? "user" : "users"}, all in use. Add more users on the Plans page, or give this person only Front desk and Reservation desk to add them as a front-desk user.`,
        "full",
        fullAllowed,
        seats.full.used,
      );
    if (change.frontDesk > 0 && fdAllowed >= 0) {
      const overflow = Math.max(0, frontDesk - fdAllowed);
      const freeFull = fullAllowed < 0 ? Number.POSITIVE_INFINITY : Math.max(0, fullAllowed - full);
      if (overflow > freeFull)
        return new TeamSeatsFullError(
          fdAllowed === 0
            ? `${plan} has no front-desk users and every full-user place is taken. Add front-desk users on the Plans page.`
            : `${plan} has ${fdAllowed} front-desk ${fdAllowed === 1 ? "user" : "users"}, all in use. Add more on the Plans page.`,
          "front_desk",
          fdAllowed,
          seats.frontDesk.used,
        );
    }
    return null;
  }
}
