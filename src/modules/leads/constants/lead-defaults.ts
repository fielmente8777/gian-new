/** nexon form_field_array.default_form_fields: every new lead form starts with these. */
export const DEFAULT_FORM_FIELDS = [
  {
    field_type: "text",
    field_label: "Name",
    field_placeholder: "Enter your name",
    is_required: true,
    step: 1,
    validation: { min_length: 2, max_length: 50, pattern: "^[a-zA-Z ]+$" },
    index: 0,
    status: true,
  },
  {
    field_type: "email",
    field_label: "Email",
    field_placeholder: "Enter your email",
    is_required: true,
    step: 1,
    validation: { pattern: "^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$" },
    index: 1,
    status: true,
  },
  {
    field_type: "phone",
    field_label: "Phone Number",
    field_placeholder: "Enter your phone number",
    is_required: true,
    step: 1,
    validation: { pattern: "^\\+?[0-9]{10,15}$" },
    index: 2,
    status: true,
  },
  {
    field_type: "textarea",
    field_label: "Message",
    field_placeholder: "Enter your message",
    is_required: false,
    step: 2,
    validation: { min_length: 10, max_length: 500 },
    index: 2,
    status: true,
  },
];

/** nexon's look of a new lead form (form_cms). */
export const DEFAULT_FORM_CMS = {
  bg_color: "#ffffff",
  text_color: "#000000",
  button_color: "#007bff",
  button_text_color: "#ffffff",
  button_text: "Submit",
  border_color: "#000000",
  border_radius: "5px",
  bg_image_url: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcSxCAOltKzWe9ICbwuCKzpWS-B0nsvHVgB89w&s",
  logo_url: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcST8qp3Nq1klrG-ADP9gZmRQZvog7WJZ-Qlkg&s",
  banner_image_url: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTh-_ilTx-cg8DUxNkZ8J_nw_Qlv_ANNQjb-g&s",
  banner_text: "Welcome to our service!",
  banner_link: "https://example.com",
};

export const FORM_CMS_KEYS = Object.keys(DEFAULT_FORM_CMS) as (keyof typeof DEFAULT_FORM_CMS)[];

/**
 * nexon form_field_array.chat_flows: a new bot's questions when none are sent. The `services`
 * question is off: the owner turned it off on every bot on 2026-10-21 (it asked about Eazotel's
 * own services, not the hotel's).
 */
export const DEFAULT_CHAT_FLOW = [
  { key: "name", question: "What's your Name?", type: "text", active: false },
  { key: "phone", question: "What's your Phone Number?", type: "number", active: false },
  { key: "email", question: "What's your Email ?", type: "email", active: false },
  { key: "check-in", question: "Check-in date!", type: "date", active: false },
  { key: "check-out", question: "Check-out date!", type: "date", active: false },
  { key: "number of guest", question: "Number of guest!", type: "text", active: false },
  {
    key: "services",
    question: "What services are you looking for?(option type)",
    type: "text",
    active: false,
    options: [
      { label: "Hotel Marketing", value: "Hotel Marketing" },
      { label: "Resort Marketing", value: "Resort Marketing" },
      { label: "Restaurant Marketing", value: "Restaurant Marketing" },
      { label: "Cloud Kitchen", value: "Cloud Kitchen" },
      { label: "Villa/ Homestay", value: "Villa/ Homestay" },
    ],
  },
];

/** The bot texts nexon fills in when the dashboard leaves them out. */
export const EAZBOT_DEFAULTS = {
  welcome_message: "Hello! How can I assist you today?",
  fallback_message: "I'm sorry, I didn't understand that. Can you please rephrase?",
  chat_terminate_message:
    "Thank you so much for filling up the details, one of our representative will speak to you as soon as possible!",
  bg_color: "#ffffff",
  text_color: "#000000",
  button_color: "#007bff",
  button_text_color: "#ffffff",
};

/** The lead sources the dashboard's Add lead form offers; kept as chosen. */
export const DASHBOARD_LEAD_SOURCES = [
  "eazbot", "webform", "whatsapp", "facebook", "google", "visitors", "exotel", "insta_ad_dm",
  "instagram", "messenger", "front_desk", "booking_engine", "email", "other",
] as const;

/** The dashboard's lead stages (ContactUs.status); a new lead is "Open". */
export const LEAD_STAGES = [
  "Open", "Contacted", "Converted", "Out Of Budget", "Potential", "Quotation Provided", "Dead Lead",
  "Date Sold Out", "Duplicate", "Follow Up", "Follow Up 2", "Follow Up 3", "Not Respond", "Qualified",
  "Not Qualified",
] as const;
