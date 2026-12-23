import type { Router } from "express";

import type { Mailer } from "../../integrations/mail/mailer.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { UsersPort } from "../users/index.js";
import type { TeamConfig } from "./config/team.config.js";
import { TeamController } from "./controllers/team.controller.js";
import { ActivityLogRepository } from "./repositories/activity-log.repository.js";
import { WelcomeEmailRepository } from "./repositories/welcome-email.repository.js";
import { TeamRoutes } from "./routes/team.routes.js";
import { TeamDashboardService, type HotelLookup, type StaffActivitySink } from "./services/team-dashboard.service.js";
import { TeamMembersService } from "./services/team-members.service.js";
import { WelcomeEmailMessage } from "./services/welcome-email.mailer.js";
import { WelcomeEmailQueue } from "./services/welcome-email.queue.js";
import { TeamSeatsService } from "./services/team-seats.service.js";
import type { ActivityStore, SeatAllowanceLookup, TeamPort, WelcomeEmailStore } from "./types/team.types.js";

export interface TeamModuleDeps {
  config: TeamConfig;
  logger: Logger;
  mailer: Mailer;
  auth: AuthenticateMiddleware;
  users: Pick<
    UsersPort,
    "listByNdid" | "emailsInUse" | "createTeamMember" | "updateTeamMember" | "removeTeamMember" | "findByEmail" | "findById"
  >;
  /** the client's name and properties (profiles module) */
  hotels: HotelLookup;
  /** signs a person out of every device (auth module), after a password change or removal */
  endSessions?: (userId: string) => Promise<void>;
  /** how many users the client's plan pays for (billing module); left out = no limit */
  seats?: SeatAllowanceLookup;
  /** what Eazotel staff do inside a client's dashboard (admin audit log); left out = hotel log */
  staffActivity?: StaffActivitySink;
  /** Tests replace the Mongo stores, the clock and the pause between emails. */
  overrides?: {
    welcomeEmails?: WelcomeEmailStore;
    activity?: ActivityStore;
    now?: () => Date;
    sleep?: (ms: number) => Promise<void>;
  };
}

/**
 * A hotel's dashboard team (Zucks_users members, same shape as nexon writes), the "your
 * account is ready" welcome email, and the hotel activity log. See README.md.
 * Owns: team_welcome_emails, hotel_activity_logs. Writes team members into Zucks_users.
 */
export class TeamModule implements AppModule {
  readonly name = "team";
  readonly router: Router;
  readonly port: TeamPort;
  readonly welcomeQueue: WelcomeEmailQueue;

  private readonly activity: ActivityStore;

  constructor(deps: TeamModuleDeps) {
    const { config, logger, mailer, users, overrides = {} } = deps;
    const now = overrides.now ?? (() => new Date());
    const welcomeStore = overrides.welcomeEmails ?? new WelcomeEmailRepository();
    this.activity = overrides.activity ?? new ActivityLogRepository(config.TEAM_ACTIVITY_RETENTION_DAYS);

    this.welcomeQueue = new WelcomeEmailQueue(welcomeStore, mailer, new WelcomeEmailMessage(config.TEAM_DASHBOARD_URL), logger, {
      gapMs: config.TEAM_WELCOME_EMAIL_GAP_MS,
      mode: config.TEAM_WELCOME_EMAIL_SENDER === "gian" ? "hand_off" : "send",
      link: config.TEAM_DASHBOARD_URL,
      now,
      ...(overrides.sleep ? { sleep: overrides.sleep } : {}),
    });
    const members = new TeamMembersService(users, this.welcomeQueue, welcomeStore, this.activity, now, deps.endSessions);
    const seats = new TeamSeatsService(users, deps.seats ?? null);
    const dashboard = new TeamDashboardService(members, users, deps.hotels, this.activity, now, seats, deps.staffActivity ?? null);

    const activity = this.activity;
    this.port = {
      members: (...args) => members.members(...args),
      add: (...args) => members.add(...args),
      update: (...args) => members.update(...args),
      remove: (...args) => members.remove(...args),
      seats: (ndid) => seats.seats(ndid),
      sendWelcome: (...args) => members.sendWelcome(...args),
      activity: {
        record: (entries) => activity.create(entries, now()),
        list: (query) => activity.list(query),
      },
    };

    this.router = new TeamRoutes(new TeamController(dashboard), deps.auth, {
      // a person adds a few members a minute; this stops a loop from flooding the mail queue
      welcome: RateLimiter.create({ windowMs: 60_000, limit: 30 }),
      // the dashboard batches its events; 60 calls a minute per address is far above normal use
      report: RateLimiter.create({ windowMs: 60_000, limit: 60 }),
      // a bulk add is up to 100 people; 10 calls a minute (checks included) is plenty
      add: RateLimiter.create({ windowMs: 60_000, limit: 10 }),
      // changing or removing people one at a time; 30 a minute is far above a person clicking
      change: RateLimiter.create({ windowMs: 60_000, limit: 30 }),
    }).router;
  }

  async init(): Promise<void> {
    if (this.activity instanceof ActivityLogRepository) await this.activity.ensureIndexes();
  }

  /** Lets emails already waiting go out before the process stops (best effort, 20 s at most). */
  async shutdown(): Promise<void> {
    await Promise.race([this.welcomeQueue.drain(), new Promise((resolve) => setTimeout(resolve, 20_000).unref())]);
  }
}
