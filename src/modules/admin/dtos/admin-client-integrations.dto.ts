import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { capabilitiesSchema, disconnectResultSchema, propertyIntegrationsSchema } from "../../integrations/dtos/integrations.dto.js";
import { DISCONNECTABLE_APPS } from "../../integrations/index.js";

const ndid = z.string().trim().min(1).max(64);
const hid = z.string().trim().min(1).max(64);
const key = z.string().trim().min(1).max(500);

export class ClientIntegrationAppParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid, app: z.enum(DISCONNECTABLE_APPS) });
}
export type ClientIntegrationAppParams = z.infer<typeof ClientIntegrationAppParamsDto.schema>;

export class ClientPropertyBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}
export type ClientPropertyBody = z.infer<typeof ClientPropertyBodyDto.schema>;

export class ExotelKeysDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    apiKey: key,
    authToken: key,
    accountSID: key,
    // e.g. api.exotel.com or api.in.exotel.com
    subDomain: key,
    virtualNumber: z.string().trim().min(5).max(20),
  });
}
export type ExotelKeysBody = z.infer<typeof ExotelKeysDto.schema>;

export const clientIntegrationsSchema = z.object({
  ndid: z.string(),
  hotelName: z.string().nullable(),
  properties: z.array(propertyIntegrationsSchema.extend({ name: z.string().nullable() })),
  capabilities: capabilitiesSchema,
});
export { disconnectResultSchema };
export const metaSignInLinkSchema = z.object({ url: z.string(), expiresInDays: z.number() });
