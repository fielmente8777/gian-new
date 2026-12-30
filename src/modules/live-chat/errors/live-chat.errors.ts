import { AppError } from "../../../shared/errors/app-error.js";

/** Stable codes: the widget and the dashboard switch on the status and `code`, never on the message. */
export class LiveChatError extends AppError {
  static off() {
    return new LiveChatError(403, "LIVE_CHAT_OFF", "This chat is not available right now.");
  }
  static propertyNotFound() {
    return new LiveChatError(404, "PROPERTY_NOT_FOUND", "This hotel was not found.");
  }
  static busy() {
    return new LiveChatError(429, "LIVE_CHAT_BUSY", "Our team is busy right now.");
  }
  static requestNotFound() {
    return new LiveChatError(404, "REQUEST_NOT_FOUND", "Request not found.");
  }
  static chatNotFound() {
    return new LiveChatError(404, "CHAT_NOT_FOUND", "Chat not found.");
  }
  static taken() {
    return new LiveChatError(409, "REQUEST_TAKEN", "Someone from your team already took this chat.");
  }
  static missed() {
    return new LiveChatError(410, "REQUEST_MISSED", "The visitor stopped waiting.");
  }
  static ended() {
    return new LiveChatError(410, "CHAT_ENDED", "This chat has ended.");
  }
  static tooManyStreams() {
    return new LiveChatError(503, "TOO_MANY_STREAMS", "Too many open dashboards. Live updates will retry.");
  }
}
