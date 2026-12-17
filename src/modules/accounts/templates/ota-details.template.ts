/**
 * OTADetails: the property's OTA listing details, exactly as nexon's /eazotel/createwebsite writes it for the website's onboarding form
 * (plan P1, template "1"). Captured from nexon's own code with placeholders, so live websites and
 * the booking engine read new accounts the same way. Do not edit by hand: regenerate instead.
 *
 * Placeholders: hid, hotelAddress, hotelCity, hotelCountry, hotelName, hotelPinCode, ndid.
 */
export const OTA_DETAILS_TEMPLATE = {
  "hId": "{{hid}}",
  "ndid": "{{ndid}}",
  "country": "{{hotelCountry}}",
  "street": "{{hotelAddress}}",
  "postcode": "{{hotelPinCode}}",
  "city": "{{hotelCity}}",
  "hotelName": "{{hotelName}}",
  "starRating": "4",
  "hasPool": "false",
  "amenities": [],
  "breakfastOption": [],
  "address": "{{hotelAddress}}",
  "serveBreakfast": "false",
  "breakfastIncluded": "false",
  "parkingAvailability": "false",
  "parkingCost": "200",
  "pricingStructure": "",
  "reservationRequirement": "false",
  "parkingLocation": "underground",
  "parkingType": "best",
  "languages": null,
  "checkInFrom": null,
  "checkInUntil": null,
  "checkOutFrom": null,
  "checkOutUntil": null,
  "allowChildren": null,
  "petCharges": null,
  "allowPets": null,
  "roomDetails": []
} as const;
