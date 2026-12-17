/**
 * What the mobile app counts (its lib/core/analytics/app_analytics.dart, AppEvent): the event name
 * and how the console shows it. A feature nobody used still shows, with 0, so add new events here too.
 */
export const APP_FEATURES: Readonly<Record<string, string>> = {
  lead_added: "Lead added",
  lead_stage_changed: "Lead stage changed",
  leads_exported: "Leads exported",
  leads_imported: "Leads imported",
  booking_created: "Booking created from a lead",
  call_made: "Call made",
  whatsapp_message_sent: "WhatsApp message sent",
  whatsapp_template_sent: "WhatsApp template sent",
  whatsapp_quick_reply_sent: "WhatsApp quick reply sent",
  whatsapp_campaign_created: "WhatsApp campaign created",
  instagram_message_sent: "Instagram message sent",
  email_campaign_sent: "Email campaign sent",
  ai_question_asked: "Asked Eazotel AI",
  review_reply_posted: "Google review reply posted",
};
