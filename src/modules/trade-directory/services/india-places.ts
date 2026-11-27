/**
 * Works out a contact's state (and city, for the big cities) when a sheet has only a PIN code
 * ("Mumbai Restaurant Data": Pincode 400049) or only a city ("Mumbai"). India Post PIN codes:
 * the first two digits are the postal circle (≈ state), the first three the sorting district.
 */

// first two digits → state; three-digit exceptions below
const STATE_BY_2: Record<string, string> = {
  "11": "Delhi",
  "12": "Haryana",
  "13": "Haryana",
  "14": "Punjab",
  "15": "Punjab",
  "16": "Punjab",
  "17": "Himachal Pradesh",
  "18": "Jammu & Kashmir",
  "19": "Jammu & Kashmir",
  "20": "Uttar Pradesh",
  "21": "Uttar Pradesh",
  "22": "Uttar Pradesh",
  "23": "Uttar Pradesh",
  "24": "Uttar Pradesh",
  "25": "Uttar Pradesh",
  "26": "Uttar Pradesh",
  "27": "Uttar Pradesh",
  "28": "Uttar Pradesh",
  "30": "Rajasthan",
  "31": "Rajasthan",
  "32": "Rajasthan",
  "33": "Rajasthan",
  "34": "Rajasthan",
  "36": "Gujarat",
  "37": "Gujarat",
  "38": "Gujarat",
  "39": "Gujarat",
  "40": "Maharashtra",
  "41": "Maharashtra",
  "42": "Maharashtra",
  "43": "Maharashtra",
  "44": "Maharashtra",
  "45": "Madhya Pradesh",
  "46": "Madhya Pradesh",
  "47": "Madhya Pradesh",
  "48": "Madhya Pradesh",
  "49": "Chhattisgarh",
  "50": "Telangana",
  "51": "Andhra Pradesh",
  "52": "Andhra Pradesh",
  "53": "Andhra Pradesh",
  "56": "Karnataka",
  "57": "Karnataka",
  "58": "Karnataka",
  "59": "Karnataka",
  "60": "Tamil Nadu",
  "61": "Tamil Nadu",
  "62": "Tamil Nadu",
  "63": "Tamil Nadu",
  "64": "Tamil Nadu",
  "67": "Kerala",
  "68": "Kerala",
  "69": "Kerala",
  "70": "West Bengal",
  "71": "West Bengal",
  "72": "West Bengal",
  "73": "West Bengal",
  "74": "West Bengal",
  "75": "Odisha",
  "76": "Odisha",
  "77": "Odisha",
  "78": "Assam",
  "80": "Bihar",
  "81": "Bihar",
  "82": "Jharkhand",
  "83": "Jharkhand",
  "84": "Bihar",
  "85": "Bihar",
};
const STATE_BY_3: Record<string, string> = {
  "160": "Chandigarh",
  "246": "Uttarakhand",
  "247": "Uttarakhand",
  "248": "Uttarakhand",
  "249": "Uttarakhand",
  "262": "Uttarakhand",
  "263": "Uttarakhand",
  "403": "Goa",
  "605": "Puducherry",
  "737": "Sikkim",
  "744": "Andaman & Nicobar",
  "790": "Arunachal Pradesh",
  "791": "Arunachal Pradesh",
  "792": "Arunachal Pradesh",
  "793": "Meghalaya",
  "794": "Meghalaya",
  "795": "Manipur",
  "796": "Mizoram",
  "797": "Nagaland",
  "798": "Nagaland",
  "799": "Tripura",
  "814": "Jharkhand",
  "815": "Jharkhand",
  "816": "Jharkhand",
};
// first three digits → city, only where one PIN district is one well-known city
const CITY_BY_3: Record<string, string> = {
  "110": "Delhi",
  "122": "Gurugram",
  "160": "Chandigarh",
  "226": "Lucknow",
  "302": "Jaipur",
  "380": "Ahmedabad",
  "395": "Surat",
  "400": "Mumbai",
  "411": "Pune",
  "440": "Nagpur",
  "452": "Indore",
  "462": "Bhopal",
  "500": "Hyderabad",
  "530": "Visakhapatnam",
  "560": "Bengaluru",
  "600": "Chennai",
  "641": "Coimbatore",
  "682": "Kochi",
  "700": "Kolkata",
  "751": "Bhubaneswar",
};
// city → state, for sheets with a city but no state
const STATE_OF_CITY: Record<string, string> = {
  mumbai: "Maharashtra",
  "navi mumbai": "Maharashtra",
  thane: "Maharashtra",
  pune: "Maharashtra",
  nagpur: "Maharashtra",
  nashik: "Maharashtra",
  delhi: "Delhi",
  "new delhi": "Delhi",
  gurugram: "Haryana",
  gurgaon: "Haryana",
  noida: "Uttar Pradesh",
  lucknow: "Uttar Pradesh",
  jaipur: "Rajasthan",
  udaipur: "Rajasthan",
  ahmedabad: "Gujarat",
  surat: "Gujarat",
  vadodara: "Gujarat",
  bengaluru: "Karnataka",
  bangalore: "Karnataka",
  mysuru: "Karnataka",
  chennai: "Tamil Nadu",
  coimbatore: "Tamil Nadu",
  hyderabad: "Telangana",
  kolkata: "West Bengal",
  kochi: "Kerala",
  goa: "Goa",
  chandigarh: "Chandigarh",
  indore: "Madhya Pradesh",
  bhopal: "Madhya Pradesh",
  bhubaneswar: "Odisha",
};

export class IndiaPlaces {
  /** "400 049" / "400049.0" → "400049"; null unless it is a 6-digit Indian PIN code */
  static pincode(value: unknown): string | null {
    const d = String(value ?? "").replace(/\.0+$/, "").replace(/\D/g, "");
    return /^[1-8]\d{5}$/.test(d) ? d : null;
  }

  static fromPincode(value: unknown): { state: string | null; city: string | null } {
    const pin = IndiaPlaces.pincode(value);
    if (!pin) return { state: null, city: null };
    return {
      state: STATE_BY_3[pin.slice(0, 3)] ?? STATE_BY_2[pin.slice(0, 2)] ?? null,
      city: CITY_BY_3[pin.slice(0, 3)] ?? null,
    };
  }

  static stateOfCity(city: string | null | undefined): string | null {
    return city ? (STATE_OF_CITY[city.trim().toLowerCase()] ?? null) : null;
  }
}
