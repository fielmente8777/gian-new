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
- **Open chats are in memory.** A restart ends them, and it needs gian-new to run as one instance. Caps are in `services/live-chat-desk.ts` and `services/live-chat-streams.ts`.
- **Saved in `live_chats`** (`services/live-chat-saver.ts`): accepted chats with their messages, and
  missed requests. Changes are written together every 5 s and when the server stops, so a crash can
  lose the last seconds. If MongoDB is down the chat goes on and the write is tried again.
  Deleted after 180 days (`KEEP_DAYS`). Up to the newest 200 messages of a chat are kept.
- `GET /live-chat/history?hid=` and `/live-chat/history/:id`: for everyone who can open the property.
- Ended by either side, or after 30 minutes without a message.
- The widget shows the button only on websites whose script has `executiveChat: true`.
