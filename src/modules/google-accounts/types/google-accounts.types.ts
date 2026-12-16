export type GoogleProduct = "gmail" | "drive";

/** A sign-in someone started; Google's redirect brings back its state. */
export interface ConnectSession {
  product: GoogleProduct;
  ndid: string;
  /** Gmail is per property; Drive is per client (null) */
  hid: string | null;
  userId: string;
  /** the dashboard page that started it: the answer goes back there */
  origin: string;
}

/** A client's Google Drive connection, as gian's media imports read it (googledriveintegrations). */
export interface DriveRecord {
  connected: boolean;
  email: string | null;
  connectedAt: Date | null;
  lastError: string | null;
  sealedToken: string | null;
}

export interface DriveStatus {
  configured: boolean;
  /** folders shared "Anyone with the link" import without connecting (gian reads them) */
  publicAccess: true;
  connected: boolean;
  email: string | null;
  connectedAt: Date | null;
  reconnectRequired: boolean;
}

/** The records Gmail and Drive connections are kept in; the same documents gian reads. */
export interface GoogleAccountsStore {
  startConnect(session: ConnectSession, ttlMs: number): Promise<string>;
  /** Once only: a used or expired state answers null. */
  takeConnect(state: string): Promise<ConnectSession | null>;
  /** gmailconnections (one mailbox per property) + the property's integrations.gmail flag */
  saveGmail(ndid: string, hid: string, email: string, sealedToken: string): Promise<void>;
  drive(ndid: string): Promise<DriveRecord | null>;
  saveDrive(ndid: string, email: string | null, sealedToken: string, scopes: string[]): Promise<void>;
  /** Forgets the Drive sign-in; answers the sealed token it held. */
  clearDrive(ndid: string): Promise<string | null>;
}
