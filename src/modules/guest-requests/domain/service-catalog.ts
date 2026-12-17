/**
 * The services the guest site (grm.eazotel.com) offers, in the order and groups it shows them.
 * A hotel switches each one on or off in the dashboard (GRM → Configuration); the site shows
 * only those switched on. Keys are stable: they are what is saved. Emergency is always on, so
 * a guest can always call for help.
 */
export const GRM_SERVICE_GROUPS = [
  { key: "help", label: "Quick help" },
  { key: "amenities", label: "Housekeeping: amenities" },
  { key: "rooms", label: "Housekeeping: rooms & bathrooms" },
  { key: "maintenance", label: "Maintenance" },
] as const;

export type GrmServiceGroup = (typeof GRM_SERVICE_GROUPS)[number]["key"];

export interface GrmServiceDef {
  key: string;
  label: string;
  group: GrmServiceGroup;
  /** always on (not switchable) */
  fixed?: boolean;
}

export const GRM_SERVICES: readonly GrmServiceDef[] = [
  { key: "wifi", label: "Wi-Fi details", group: "help" },
  { key: "emergency", label: "Emergency (with location)", group: "help", fixed: true },
  { key: "luggage", label: "Luggage help", group: "help" },
  { key: "medical", label: "Medical help", group: "help" },
  { key: "pillows", label: "Pillows", group: "amenities" },
  { key: "blankets", label: "Blankets", group: "amenities" },
  { key: "towels", label: "Towels", group: "amenities" },
  { key: "toiletries", label: "Toiletries", group: "amenities" },
  { key: "room_cleaning", label: "Room cleaning", group: "rooms" },
  { key: "bathroom_cleaning", label: "Bathroom cleaning", group: "rooms" },
  { key: "plumbing", label: "Plumbing", group: "maintenance" },
  { key: "electricity", label: "Electricity", group: "maintenance" },
  { key: "hot_water", label: "Hot water", group: "maintenance" },
];

export const GRM_SERVICE_KEYS = GRM_SERVICES.map((s) => s.key);
