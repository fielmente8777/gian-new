/** A request's status; the dashboard and the guest site show these words. */
export const REQUEST_STATUSES = ["Pending", "In Progress", "Completed", "Cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Who the guest pass is for: one guest in one room of one property. */
export interface GuestClaims {
  ndid: string;
  hid: string;
  room: string;
  roomType: string;
  name: string;
  phone: string;
  /** the guest's booking; the stay is checked against it on every call ("" only on old room passes) */
  bookingId: string;
  /** when the pass stops working (ms since 1970): a few days after check-out, to leave feedback */
  expiresAt: number;
}

export interface RequestedItem {
  item: string;
  quantity: number;
}

/** A guest's service request, in HMSBackend's `requests` shape (GRM's own collection). */
export interface GuestRequestDoc {
  ndid: string;
  hid: string;
  requestId: string;
  guestName: string;
  guestPhoneNumber: string;
  roomNumber: string;
  roomType: string;
  requestedItems: RequestedItem[];
  specialRequest: string;
  status: RequestStatus;
  createdAt: Date;
  updatedAt: Date;
}

/** An emergency alert with the guest's location, in HMSBackend's `locationshareds` shape. */
export interface EmergencyDoc {
  ndid: string;
  hid: string;
  requestId: string;
  guestName: string;
  guestPhoneNumber: string;
  roomNumber: string;
  roomType: string;
  /** Google Maps link with the guest's coordinates, or the guest's words */
  request: string;
  createdAt: Date;
  updatedAt: Date;
}

/** A room found by number in the property's rooms (nexon Rooms.roomNumbers). */
export interface FoundRoom {
  room: string;
  roomType: string;
}

/** The booking a guest logs in with (nexon Bookings). */
export interface FoundBooking {
  bookingId: string;
  checkIn: string;
  checkOut: string;
  cancelled: boolean;
  checkedIn: boolean;
  checkedOut: boolean;
  roomNumbers: string[];
  roomType: string;
  guestName: string;
  /** the guest's phone on the booking, as typed */
  phone: string;
}

/** A guest's feedback at the end of the stay (GRM's own collection `guest_feedback`). */
export interface FeedbackDoc {
  ndid: string;
  hid: string;
  /** one per booking: a second send replaces the first */
  bookingId: string;
  roomNumber: string;
  guestName: string;
  guestPhoneNumber: string;
  /** the stay, 1 (terrible) to 5 (awesome) */
  rating: number;
  comment: string;
  /** for Eazotel: how the guest site could be better */
  suggestion: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestFilter {
  status?: RequestStatus;
  phone?: string;
  skip: number;
  limit: number;
}

/** One property's GRM numbers, for the admin console's overview. */
export interface GrmPropertySummary {
  ndid: string;
  hid: string;
  requests: number;
  pending: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  lastRequestAt: Date | null;
  emergencies: number;
  lastEmergencyAt: Date | null;
}

/** grm_settings (owned by gian-new): what one property's guest site offers. */
export interface GrmSetupDoc {
  ndid: string;
  hid: string;
  /** service key -> offered; a key not saved is offered (every service is on until switched off) */
  services: Record<string, boolean>;
  wifi: { name: string; password: string };
  updatedAt: Date;
  updatedBy: string | null;
}

export interface GuestRequestsStore {
  hotelName(ndid: string, hid: string): Promise<string | null>;
  findRoom(ndid: string, hid: string, room: string): Promise<FoundRoom | null>;
  findBooking(ndid: string, hid: string, bookingId: string): Promise<FoundBooking | null>;
  /** stays in this room around `day` (checking in on or before it, out on or after it), not cancelled */
  staysInRoom(ndid: string, hid: string, room: string, day: string): Promise<FoundBooking[]>;
  /** the hotel's check-out time ("11:00") from its booking engine settings; null = not set */
  checkOutTime(ndid: string, hid: string): Promise<string | null>;
  saveFeedback(doc: FeedbackDoc): Promise<void>;
  feedback(ndid: string, hid: string, skip: number, limit: number): Promise<{ items: FeedbackDoc[]; total: number; average: number | null }>;
  insertRequest(doc: GuestRequestDoc): Promise<void>;
  requests(ndid: string, hid: string, filter: RequestFilter): Promise<{ items: GuestRequestDoc[]; total: number }>;
  /** open (Pending / In Progress) requests from one phone in one property */
  openRequests(ndid: string, hid: string, phone: string): Promise<number>;
  setStatus(ndid: string, hid: string, requestId: string, status: RequestStatus, at: Date): Promise<GuestRequestDoc | null>;
  insertEmergency(doc: EmergencyDoc): Promise<void>;
  emergencies(ndid: string, hid: string, limit: number): Promise<EmergencyDoc[]>;
  /** the newest alert from this phone in this property, to stop repeats */
  lastEmergency(ndid: string, hid: string, phone: string): Promise<Date | null>;
  /** every property with GRM requests or alerts, busiest first */
  summary(): Promise<GrmPropertySummary[]>;
  setup(ndid: string, hid: string): Promise<GrmSetupDoc | null>;
  saveSetup(doc: GrmSetupDoc): Promise<void>;
}

/** What other modules (the admin console) use: the staff side of GRM. */
export interface GuestRequestsPort {
  list(ndid: string, hid: string, q: { status?: RequestStatus; page: number; limit: number }): Promise<{ items: GuestRequestDoc[]; page: number; limit: number; total: number }>;
  setStatus(ndid: string, hid: string, requestId: string, status: RequestStatus): Promise<GuestRequestDoc>;
  emergencies(ndid: string, hid: string, limit: number): Promise<EmergencyDoc[]>;
  feedbackList(ndid: string, hid: string, q: { page: number; limit: number }): Promise<{ items: FeedbackDoc[]; page: number; limit: number; total: number; average: number | null }>;
  summary(): Promise<GrmPropertySummary[]>;
}
