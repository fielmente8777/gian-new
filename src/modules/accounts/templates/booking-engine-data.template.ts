/**
 * BookingEngineData: the booking engine's look, footer and payment options, exactly as nexon's /eazotel/createwebsite writes it for the website's onboarding form
 * (plan P1, template "1"). Captured from nexon's own code with placeholders, so live websites and
 * the booking engine read new accounts the same way. Do not edit by hand: regenerate instead.
 *
 * Placeholders: backgroundColor, boardColor, buttonColor, fontColor, hid, hotelAddress, hotelCity, hotelEmail, hotelName, hotelNameNoSpaces, hotelPhone, logo, mapsEmbedUrl, ndid.
 */
export const BOOKING_ENGINE_DATA_TEMPLATE = {
  "ndid": "{{ndid}}",
  "hId": "{{hid}}",
  "Details": {
    "HotelName": "{{hotelName}}",
    "BgImage": "https://images.unsplash.com/photo-1701566352550-98f803b3c675?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
    "Labels": {
      "ReserveBoard": "Reservation",
      "ReserveButton": "Look For Rooms",
      "ConfirmButton": "Book",
      "PayButton": "Pay Now"
    },
    "Colors": {
      "BackgroundColor": "{{backgroundColor}}",
      "BoardColor": "{{boardColor}}",
      "FontColor": "{{fontColor}}",
      "ButtonColor": "{{buttonColor}}"
    },
    "Links": {
      "TwitterRequired": true,
      "Twitter": "https://www.twitter.com/{{hotelNameNoSpaces}}",
      "FacebookRequired": true,
      "Facebook": "https://www.facebook.com/{{hotelNameNoSpaces}}",
      "InstagramRequired": true,
      "Instagram": "https://www.instagram.com/{{hotelNameNoSpaces}}",
      "LinkedinRequired": true,
      "Linkedin": "https://www.linkedin.com/{{hotelNameNoSpaces}}",
      "YoutubeRequired": true,
      "Youtube": "https://www.youtube.com/{{hotelNameNoSpaces}}",
      "PinterestRequired": true,
      "Pinterest": "https://www.pinterest.com/{{hotelNameNoSpaces}}",
      "RedditRequired": true,
      "Reddit": "https://www.reddit.com/{{hotelNameNoSpaces}}",
      "TumblrRequired": true,
      "Tumblr": "https://www.tumblr.com/{{hotelNameNoSpaces}}",
      "SnapchatRequired": true,
      "Snapchat": "https://www.snapchat.com/{{hotelNameNoSpaces}}",
      "WhatsappRequired": true,
      "Whatsapp": "https://www.whatsapp.com/{{hotelNameNoSpaces}}",
      "TripadvisorRequired": true,
      "Tripadvisor": "https://www.tripadvisor.com/{{hotelNameNoSpaces}}"
    },
    "Footer": {
      "Address": "{{hotelAddress}}",
      "Phone": "{{hotelPhone}}",
      "WhatsApp": "{{hotelPhone}}",
      "City": "{{hotelCity}}",
      "Email": "{{hotelEmail}}",
      "AboutText": "At our Hotel you will feel great to stay and have a good fun",
      "NewsLetterText": "Hi this text is for newsletter",
      "Logo": "{{logo}}"
    },
    "Location": "{{mapsEmbedUrl}}",
    "AboutUs": "About us of booking engine",
    "PrivacyPolicy": "Privacy policy",
    "CancellationPolicy": "Cancellation policy",
    "TermsConditions": "TermsConditions policy",
    "Clarity": "",
    "isOnlinePayment": true,
    "isPayatHotel": false,
    "Gateway": {
      "Type": "",
      "SECRET_KEY": "",
      "API_KEY": ""
    },
    "isSemiPayment": false,
    "addTax": true
  }
} as const;
