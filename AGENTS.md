# Instructions for AI agents (Claude Code, ChatGPT/Codex, Cursor …)

**Read [SERVER-SAFETY.md](SERVER-SAFETY.md) before writing or changing any code.** It lists the
rules every feature and fix must follow so the server never crashes and outside services
(mail servers, Meta, WhatsApp, Google, OpenAI) are never flooded: batching and pacing,
claims so nothing runs twice, memory caps, timeouts, background jobs, safe schedules.
In your answer, say which of those rules your change touches and how it follows them.

Then read README.md for how this backend is laid out.
