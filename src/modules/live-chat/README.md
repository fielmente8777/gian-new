# live-chat

"Speak to our executive" on the website chatbot (repo `chat-bot-booking`), answered in the
dashboard (`dashboard-new`, `components/EazbotExecutive`).

1. The visitor asks: `POST /api/v1/public/live-chat`. The request rings for 15 s.
2. Every dashboard that can open that property hears `ring` on `GET /api/v1/live-chat/stream`
   (server-sent events) and reads who it is from `/live-chat/ringing`.
3. The first `POST /live-chat/:id/accept` wins and the chat opens. The widget polls every 3 s;
   the dashboard hears `chat` and reads the new messages. Nobody accepts: `missed`, "busy".

- Only the visitor's property hears it. The account and properties come from the login.
- The stream carries ids only, never a name, phone number or message.
- **Memory only.** Chats are not saved, a restart ends the open ones, and it needs gian-new to
  run as one instance. Caps are in `services/live-chat-desk.ts` and `services/live-chat-streams.ts`.
- Ended by either side, or after 30 minutes without a message.
- The widget shows the button only on websites whose script has `executiveChat: true`.
