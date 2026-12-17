export type BalanceLevel = "ok" | "low" | "empty";
/** admin: amount, days left, recharge link. caller: only that calls will stop. */
export type BalanceAudience = "admin" | "caller";

export interface BalanceReading {
  amount: number;
  at: Date;
}

export interface BalanceForecast {
  level: BalanceLevel;
  amount: number;
  dailySpend: number | null;
  daysLeft: number | null;
  runsOutAt: string | null;
}

/** What the dashboard's daily pop-up shows (gian's TBalanceAlert). */
export interface BalanceAlert {
  level: BalanceLevel | "none";
  audience: BalanceAudience | null;
  title?: string;
  message?: string;
  alertKey?: string;
  amount?: number;
  currency?: string;
  daysLeft?: number | null;
  runsOutAt?: string | null;
  rechargeUrl?: string;
}

/** The user's dashboard record: who they are on the account. */
export interface CallingUser {
  isActive?: boolean;
  isAdmin?: boolean | string;
  accessScope?: Record<string, unknown> | null;
  assigned_location?: { accessScope?: Record<string, unknown> | null }[];
}

/** gian's Exotel data: the connection, and the balance readings its hourly job saves. */
export interface CallingStore {
  user(email: string): Promise<CallingUser | null>;
  connected(ndid: string): Promise<boolean>;
  /** readings since `since`, oldest first */
  readings(ndid: string, since: Date): Promise<BalanceReading[]>;
}
