import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";

const optional = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z.object({
  /**
   * The OpenAI organization Admin key (sk-admin-…, made under Organization settings → Admin keys).
   * Only used to read costs for the admin console. Empty: the AI credits screens still work, but
   * the OpenAI pool, spend and reconciliation show "not configured".
   */
  OPENAI_ADMIN_KEY: optional,
  /**
   * A normal OpenAI API key (sk-…), for small AI jobs inside gian-new, such as working out what
   * an imported sheet is (Trade Directory: category and columns). Empty: those use rules instead.
   */
  OPENAI_API_KEY: optional,
  /** the chat model for those jobs */
  OPENAI_CHAT_MODEL: z.string().trim().min(1).default("gpt-4o-mini"),
});

export const openAiAdminConfig = new ConfigSection("openai", schema);
export type OpenAiAdminConfig = ConfigValue<typeof openAiAdminConfig>;
