# ai-access

`GET /api/v1/ai-credits/status`: is AI on for the signed-in account (replaces gian's route of
the same path). Reads gian's AI wallet and credit settings through the ai-credits module.

Paused when charging is on (admin console switch) and the wallet is suspended
(`wallet_suspended`) or has less than 0.01 credits (`insufficient_credits`). Charging off: never
paused. Answer: `{ paused, reason, availableCredits, requiredCredits, chargingEnabled }`.
