/**
 * nexon's 12 room-type slots (constants.room_type_name). A room keeps one slot ("1".."12") because
 * nexon's price and booking code and the live engine look rooms up by it. The hotel's own name for
 * the room is `roomName` (any text). Phase 2 (new engine) drops the slots.
 */
export const ROOM_SLOTS: Readonly<Record<string, string>> = Object.freeze({
  "1": "DELUX",
  "2": "SUPER DELUX",
  "3": "SUITE",
  "4": "PREMIUM",
  "5": "Premiere Retreat",
  "6": "Elite Suite",
  "7": "Grand Deluxe",
  "8": "Imperial Suite",
  "9": "Supreme Retreat",
  "10": "Royal Deluxe",
  "11": "Prestige Suite",
  "12": "Exclusive Retreat",
});

export const MAX_ROOM_TYPES = Object.keys(ROOM_SLOTS).length;

/**
 * Photos per room type. Live rooms have at most 8 (2 on average); more photos cost storage and
 * transfer without selling the room better (direct-booking engines show 5–10).
 */
export const MAX_ROOM_PHOTOS = 8;

export interface AmenityDef {
  /** the key nexon stores in `roomFacilities` (the live engine shows it when it is true) */
  key: string;
  label: string;
  group: AmenityGroup;
}

export type AmenityGroup =
  | "essentials"
  | "beds"
  | "bathroom"
  | "entertainment"
  | "food"
  | "views"
  | "pool"
  | "comfort"
  | "safety"
  | "accessibility";

export const AMENITY_GROUPS: readonly { id: AmenityGroup; label: string }[] = [
  { id: "essentials", label: "Essentials" },
  { id: "beds", label: "Beds & bedding" },
  { id: "bathroom", label: "Bathroom" },
  { id: "entertainment", label: "Entertainment & tech" },
  { id: "food", label: "Food & drink" },
  { id: "views", label: "Views & outdoors" },
  { id: "pool", label: "Pool & wellness" },
  { id: "comfort", label: "Comfort & services" },
  { id: "safety", label: "Safety & hygiene" },
  { id: "accessibility", label: "Accessibility & family" },
];

const a = (key: string, label: string, group: AmenityGroup): AmenityDef => ({ key, label, group });

/**
 * Every amenity nexon stores (model/roomFacilities.py, 128 keys, its spelling kept: the live engine
 * reads these exact keys). A room's `roomFacilities` always holds all of them, true or false.
 */
export const AMENITIES: readonly AmenityDef[] = Object.freeze([
  a("wifi", "Wi-Fi", "essentials"),
  a("airConditonar", "Air Conditioning", "essentials"),
  a("Heating", "Heater", "essentials"),
  a("Fan", "Fan", "essentials"),
  a("tableWithChair", "Table and chair", "essentials"),
  a("Desk", "Desk", "essentials"),
  a("fridge", "Refrigerator", "essentials"),
  a("electronicLocker", "Safety Box", "essentials"),
  a("Lockers", "Lockers", "essentials"),
  a("Key_card_access", "Key card access", "essentials"),
  a("Key_access", "Key access", "essentials"),
  a("Adapter", "Power adapter", "essentials"),
  a("Iron", "Iron", "essentials"),
  a("Ironingfacilities", "Ironing facilities", "essentials"),
  a("Clothesrack", "Clothes rack", "essentials"),
  a("Dressingroom", "Dressing room", "essentials"),
  a("Trashcans", "Trash cans", "essentials"),
  a("RoomAmenities", "Room amenities", "essentials"),

  a("Cots", "Cot", "beds"),
  a("FoldupBed", "Fold-up bed", "beds"),
  a("SofaBed", "Sofa bed", "beds"),
  a("Sofa", "Sofa", "beds"),
  a("SeatingArea", "Seating area", "beds"),
  a("Hypoallergenic", "Hypoallergenic bedding", "beds"),
  a("Featherpillow", "Feather pillow", "beds"),
  a("Non_feather_pillow", "Non-feather pillow", "beds"),
  a("Linen", "Linens", "beds"),
  a("Blanket", "Blanket", "beds"),
  a("Extra_blankets", "Extra blankets", "beds"),
  a("Pillow", "Pillow", "beds"),
  a("Pajamas", "Pyjamas", "beds"),
  a("Yukata", "Yukata", "beds"),
  a("Mosquitonet", "Mosquito net", "beds"),

  a("Bathroom", "Bathroom", "bathroom"),
  a("Privatebathroom", "Private bathroom", "bathroom"),
  a("Shared_bathroom", "Shared bathroom", "bathroom"),
  a("Additional_bathroom", "Additional bathroom", "bathroom"),
  a("Toilet", "Toilet", "bathroom"),
  a("Shared_toilet", "Shared toilet", "bathroom"),
  a("Additional_toilet", "Additional toilet", "bathroom"),
  a("bathroomWithShower", "Bathroom with shower", "bathroom"),
  a("Shower", "Shower", "bathroom"),
  a("Bath", "Bathtub", "bathroom"),
  a("Bath_shower", "Bath or shower", "bathroom"),
  a("Spabath", "Spa bath", "bathroom"),
  a("Hottub", "Hot Tub", "bathroom"),
  a("Bidet", "Bidet", "bathroom"),
  a("hairdryers", "Hair Dryer", "bathroom"),
  a("Hairdryer", "Hairdryer", "bathroom"),
  a("Towels", "Towels", "bathroom"),
  a("Bathrobe", "Bathrobe", "bathroom"),
  a("Slippers", "Slippers", "bathroom"),
  a("Free_toiletries", "Toiletries", "bathroom"),
  a("Shampoo", "Shampoo", "bathroom"),
  a("Conditioner", "Conditioner", "bathroom"),
  a("Toothbrush", "Toothbrush", "bathroom"),
  a("Toilet_paper", "Toilet Paper", "bathroom"),

  a("television", "TV", "entertainment"),
  a("Tv", "Television", "entertainment"),
  a("FlatscreenTV", "Flat-screen TV", "entertainment"),
  a("Satellitechannels", "Satellite channels", "entertainment"),
  a("Streamingservice_like_Netflix", "Streaming service (Netflix etc.)", "entertainment"),
  a("Radio", "Radio", "entertainment"),
  a("Cd_player", "CD player", "entertainment"),
  a("Dvd_player", "DVD player", "entertainment"),
  a("DVDs", "DVDs", "entertainment"),
  a("Books", "Books", "entertainment"),
  a("Telephone", "Telephone", "entertainment"),
  a("directDial", "Direct dial phone", "entertainment"),
  a("Smartphone", "Smartphone", "entertainment"),
  a("Fax", "Fax", "entertainment"),
  a("alarmclock", "Alarm clock", "entertainment"),
  a("Alarm_clock", "Alarm clock (extra)", "entertainment"),

  a("freeBreakfast", "Breakfast Included", "food"),
  a("coffeeMakers", "Coffee Maker", "food"),
  a("Electrickettle", "Electric kettle", "food"),
  a("Minibar", "Mini Bar", "food"),
  a("Kitchen", "Kitchen", "food"),
  a("Oven", "Oven", "food"),
  a("Stovetop", "Stove", "food"),
  a("Toaster", "Toaster", "food"),
  a("Dishwasher", "Dishwasher", "food"),
  a("Dining_table", "Dining table", "food"),
  a("Bottle_of_water", "Bottle of water", "food"),
  a("Chocolate_or_cookies", "Chocolate or cookies", "food"),
  a("Fruits", "Fruits", "food"),
  a("Barbecue", "BBQ Grill", "food"),

  a("View", "View", "views"),
  a("City_view", "City View", "views"),
  a("Garden_view", "Garden View", "views"),
  a("Lake_view", "Lake View", "views"),
  a("Landmark_view", "Landmark view", "views"),
  a("Mountain_view", "Mountain View", "views"),
  a("Pool_view", "Pool view", "views"),
  a("River_view", "River view", "views"),
  a("Sea_view", "Sea View", "views"),
  a("Balcony", "Balcony", "views"),
  a("Patio", "Terrace", "views"),
  a("Outdoor_furniture", "Outdoor Furniture", "views"),
  a("PrivateEntrance", "Private Entrance", "views"),

  a("Privatepool", "Private pool", "pool"),
  a("Heatedpool", "Heated pool", "pool"),
  a("Infinitypool", "Infinity pool", "pool"),
  a("Plungepool", "Plunge pool", "pool"),
  a("Rooftoppool", "Rooftop pool", "pool"),
  a("Poolcover", "Pool cover", "pool"),
  a("Pooltowels", "Pool towels", "pool"),
  a("Sauna", "Sauna", "pool"),

  a("Fireplace", "Fireplace", "comfort"),
  a("Soundproofing", "Soundproofing", "comfort"),
  a("Washingmachine", "Washer", "comfort"),
  a("Pantspress", "Trouser press", "comfort"),
  a("Cleaningproducts", "Cleaning products", "comfort"),
  a("Wake_up_service", "Wake-up service", "comfort"),

  a("Smokealarm", "Smoke Detector", "safety"),
  a("Fire_extinguisher", "Fire Extinguisher", "safety"),
  a("Safety_features", "First Aid Kit", "safety"),
  a("Air_purifiers", "Air purifier", "safety"),
  a("Physicaldistancing", "Physical distancing", "safety"),
  a("Handsanitiser", "Hand sanitiser", "safety"),

  a("Hearingaccessible", "Hearing accessible", "accessibility"),
  a("Adaptedbath", "Adapted bath", "accessibility"),
  a("Raisedtoilet", "Raised toilet", "accessibility"),
  a("Loweredsink", "Lowered sink", "accessibility"),
  a("Showerchair", "Shower chair", "accessibility"),
  a("kidEquipment", "Kids' equipment", "accessibility"),
  a("Baby_safety_gates", "Baby safety gates", "accessibility"),
  a("Entertainment_family_services", "Family entertainment", "accessibility"),
]);

export const AMENITY_KEYS: ReadonlySet<string> = new Set(AMENITIES.map((x) => x.key));

/**
 * Amenities are kept as the names the hotel picked (any text, the dashboard's list or its own).
 * A name that matches one of these (case ignored) also turns its nexon key on, so today's live
 * engine shows it. The labels above are the dashboard's own names where both lists have the item.
 */
const ALIASES: Record<string, string> = {
  wifi: "wifi",
  "wi fi": "wifi",
  "air conditioner": "airConditonar",
  ac: "airConditonar",
  heating: "Heating",
  fridge: "fridge",
  minibar: "Minibar",
  tv: "television",
  television: "television",
  "flat screen tv": "FlatscreenTV",
  "hair dryer": "hairdryers",
  bath: "Bath",
  toiletries: "Free_toiletries",
  "free toiletries": "Free_toiletries",
  linen: "Linen",
  stovetop: "Stovetop",
  "washing machine": "Washingmachine",
  barbecue: "Barbecue",
  bbq: "Barbecue",
  patio: "Patio",
  "smoke alarm": "Smokealarm",
  "electronic safe": "electronicLocker",
  safe: "electronicLocker",
  breakfast: "freeBreakfast",
  "free breakfast": "freeBreakfast",
  "kettle": "Electrickettle",
};

const normalizeName = (name: string) => name.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

const KEY_BY_NAME: ReadonlyMap<string, string> = new Map([
  ...AMENITIES.map((x) => [normalizeName(x.label), x.key] as const),
  ...Object.entries(ALIASES).map(([name, key]) => [normalizeName(name), key] as const),
]);

/** the nexon key an amenity name turns on, if any */
export const amenityKeyFor = (name: string): string | undefined => KEY_BY_NAME.get(normalizeName(name));

/** the name shown for a nexon key (rooms saved before names were kept) */
export const amenityLabelFor = (key: string): string => AMENITIES.find((x) => x.key === key)?.label ?? key;
