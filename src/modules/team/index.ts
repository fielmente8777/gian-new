// Public API of the team module. Other modules import from here only.
export { TeamModule, type TeamModuleDeps } from "./team.module.js";
export { teamConfig, type TeamConfig } from "./config/team.config.js";
export {
  FRONT_DESK_AREAS,
  TEAM_ACCESS_AREAS,
  TEAM_ACCESS_AREA_IDS,
  type TeamAccessAreaId,
  type TeamMemberKind,
} from "./constants/team-access.js";
export { MAX_ROWS_PER_ADD } from "./services/team-members.service.js";
export type { StaffActivitySink } from "./services/team-dashboard.service.js";
export type {
  ActivityActor,
  ActivityEntry,
  AddMembersResult,
  ClientProperty,
  MemberChangesInput,
  NewActivityEntry,
  NewMemberInput,
  RowProblem,
  TeamMemberView,
  TeamSeats,
  TeamPort,
  WelcomeEmailState,
  WelcomeRequestOutcome,
} from "./types/team.types.js";
