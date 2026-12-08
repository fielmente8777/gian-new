/**
 * `ndid=all`: an Eazotel-wide guest login, from the engine's home page (no hotel open).
 * Such a session sees the guest's bookings at every hotel; a hotel's own login sees only that hotel.
 */
export const ALL_HOTELS = "all";

export const isAllHotels = (ndid: string): boolean => ndid === ALL_HOTELS;
