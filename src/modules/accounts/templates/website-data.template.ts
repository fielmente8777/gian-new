/**
 * WebsiteData: the hotel website's content (template 1), exactly as nexon's /eazotel/createwebsite writes it for the website's onboarding form
 * (plan P1, template "1"). Captured from nexon's own code with placeholders, so live websites and
 * the booking engine read new accounts the same way. Do not edit by hand: regenerate instead.
 *
 * Placeholders: backgroundColor, boardColor, buttonColor, domain, engineLink, fontColor, hid, hotelAddress, hotelCity, hotelEmail, hotelName, hotelNameNoSpaces, hotelPhone, logo, mapsEmbedUrl, ndid.
 */
export const WEBSITE_DATA_TEMPLATE = {
  "Domain": "{{domain}}",
  "Maintainance": false,
  "ndid": "{{ndid}}",
  "hotels": {
    "{{hid}}": {
      "Navbar": {
        "Home": true,
        "About": true,
        "Gallery": true,
        "Nearby": true,
        "Blogs": true,
        "Restaurant": true,
        "Room": true,
        "Facilities": true,
        "Service": true,
        "Contact": true
      },
      "Banner": [
        {
          "Heading": "Unrivaled Luxury at {{hotelName}}",
          "Subhead": "",
          "url": "https://images.unsplash.com/photo-1662982693758-f69fcb81e7d2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "video": "https://player.vimeo.com/external/579447409.hd.mp4?s=0b8559e223f09c5208d8b3431ee572b538ff83bd&profile_id=170&oauth2_token_id=57447761"
        },
        {
          "Heading": "Unparalleled Tranquility at {{hotelName}}",
          "Subhead": "",
          "url": "https://images.unsplash.com/photo-1570560258879-af7f8e1447ac?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "video": "https://player.vimeo.com/external/412408254.hd.mp4?s=49ad494f28c0df45103ca8a6ebfaed6188a6d870&profile_id=175&oauth2_token_id=57447761"
        },
        {
          "Heading": "Where Luxury Meets Hospitality at {{hotelName}}",
          "Subhead": "",
          "url": "https://images.unsplash.com/photo-1657456322310-8dd2ac05e6ba?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "video": "https://player.vimeo.com/external/451496538.sd.mp4?s=99054cf3f10833c0951bd46cdd29b0d4dbe4ba09&profile_id=165&oauth2_token_id=57447761"
        }
      ],
      "HotelAdvr": {
        "heading": "Unparalleled Tranquility at",
        "video": "https://player.vimeo.com/external/530201183.hd.mp4?s=c3bf66913e46aaeaa9efec0e94508cb8d57ad5e3&profile_id=170&oauth2_token_id=57447761",
        "Image": "https://images.unsplash.com/photo-1505275350441-83dcda8eeef5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
      },
      "Links": {},
      "Engine": "{{engineLink}}",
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
      "About": {
        "Heading": "About {{hotelName}}",
        "Text": "Nestled in the heart of {{hotelCity}}, {{hotelName}} stands as a beacon of luxury and refinement, offering discerning travelers a haven of unparalleled sophistication. From the moment you step through our doors, you're greeted by an ambiance that seamlessly blends timeless elegance with contemporary allure. Each facet of {{hotelName}}, from our meticulously appointed rooms to our world-class amenities, is designed to exceed the expectations of even the most discerning guests. Indulge in the epitome of relaxation at our exclusive spa, where skilled therapists transport you to a realm of serenity with an array of rejuvenating treatments. Meanwhile, our culinary offerings tantalize the palate with a fusion of global flavors, crafted with the freshest local ingredients and presented with impeccable artistry. At {{hotelName}}, we invite you to immerse yourself in a world of refined luxury, where every moment is crafted to inspire and delight.\nExperience the vibrant pulse of {{hotelCity}} from the unparalleled comfort of {{hotelName}}. Situated amidst the bustling energy of the city, our hotel offers a retreat like no other, where guests can immerse themselves in the cultural richness and dynamic spirit of their surroundings. Whether you're exploring the historic landmarks that dot the cityscape or indulging in a shopping spree at nearby boutiques, {{hotelName}} serves as your luxurious home base, providing a sanctuary of tranquility amidst the urban hustle. After a day of adventure, unwind in the elegant comfort of our well-appointed accommodations, where every detail is meticulously curated to ensure a restful stay. From our attentive concierge service to our array of bespoke amenities, we strive to elevate your experience at every turn, creating memories that linger long after your departure.",
        "url": "https://images.unsplash.com/photo-1668353750392-fa92b3dbb6de?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
        "video_url": ""
      },
      "Facilities": {
        "FrontDesk": false,
        "Wifi": false,
        "Board": false,
        "Rooftop_Cafe": false,
        "Health_Club": false,
        "Express_checks": false,
        "Wave_Bar": false,
        "Conference_Hall": false,
        "Alchemy": false,
        "Suncafe": false,
        "Doctor": false,
        "Spa": false,
        "Babysitting": false,
        "Electricity": false,
        "Concierge": false,
        "Conditinoer": false,
        "Security": false,
        "TravelTour": false,
        "Currency_Exchange": false,
        "Laundry": false,
        "Casino": false,
        "Parking": false,
        "Elevator": false,
        "Jacuzzi": false,
        "Room_Service": false,
        "Accept_Cards": false,
        "Child_Care": false,
        "Conference_Rooms": false,
        "Fitness_Center": false,
        "Health_&_Beauty": false,
        "Restaurant": false,
        "Swimming_Pool": false,
        "Housekeep": false,
        "cofeemaker": false,
        "minibar": false,
        "Evpoint": false,
        "SaunaStream": false
      },
      "Images": [],
      "Faq": [
        {
          "Question": "What is the check-in/check-out time?",
          "Answer": "Guests typically check in after 3:00 PM and check out before 11:00 AM. However, these times can vary, so it's always good to check with the specific hotel."
        },
        {
          "Question": "Is Wi-Fi available, and is it free?",
          "Answer": "Most hotels offer Wi-Fi, but some may charge a fee. Confirm the Wi-Fi details at check-in."
        },
        {
          "Question": "Do you provide parking facilities?",
          "Answer": "Inquire about parking options, whether they have on-site parking, valet services, or partnerships with nearby garages."
        },
        {
          "Question": "Are pets allowed?",
          "Answer": "Check the hotel's pet policy, including any fees, restrictions, and amenities for guests with pets."
        },
        {
          "Question": "Can I request a late check-out?",
          "Answer": "Some hotels may accommodate late check-outs based on availability. Confirm the policy and any associated fees."
        },
        {
          "Question": "What amenities are included in the room?",
          "Answer": "Clarify what is provided in the room, such as toiletries, towels, a hairdryer, and if there's a minibar or coffee maker."
        }
      ],
      "TermsConditions": [
        {
          "Privacy": "Privacy policy Data"
        },
        {
          "Cancellation": "Cancellation policy Data"
        },
        {
          "TermsServices": "TermsServices policy Data"
        }
      ],
      "Menu": [
        {
          "Image": "https://c.ndtvimg.com/2020-09/if4pp5j8_vegetarian_625x300_30_September_20.jpg",
          "Name": "",
          "Price": "",
          "Description": ""
        },
        {
          "Image": "https://media.istockphoto.com/id/1040749178/photo/thali-meal-indian-food.jpg?s=612x612&w=0&k=20&c=rFN8W5zVH-lCOLzf3n_wLWXBvOOIX4WP2Jh3bZ0YAgU=",
          "Name": "",
          "Price": "",
          "Description": ""
        },
        {
          "Image": "https://assets.zeezest.com/blogs/PROD_Veg-Food-Banner_1645021052320_thumb_1200.jpeg",
          "Name": "",
          "Price": "",
          "Description": ""
        },
        {
          "Image": "https://www.gigadocs.com/blog/wp-content/uploads/2020/03/istock-955998758.jpg",
          "Name": "",
          "Price": "",
          "Description": ""
        },
        {
          "Image": "https://media.istockphoto.com/id/186087388/photo/thali-with-rice-and-vegetables-on-green-painted-wooden-table.jpg?s=612x612&w=0&k=20&c=XSo8ePZ8Iy3Y1JGPK68uEmMeTx9S6tkTFaqTbsBc-no=",
          "Name": "",
          "Price": "",
          "Description": ""
        },
        {
          "Image": "https://upload.wikimedia.org/wikipedia/commons/thumb/6/62/South_Indian_non-veg_Meals.jpg/800px-South_Indian_non-veg_Meals.jpg",
          "Name": "",
          "Price": "",
          "Description": ""
        }
      ],
      "Gallery": [
        {
          "Category": "Events",
          "Required": true,
          "Images": [
            "https://images.unsplash.com/photo-1511795409834-ef04bbd61622?q=80&w=1000&auto=format&fit=crop&ixlib=rb-4.0.3&ixid=M3wxMjA3fDB8MHxzZWFyY2h8Nnx8ZXZlbnR8ZW58MHx8MHx8fDA%3D"
          ]
        },
        {
          "Category": "Restaurants",
          "Required": true,
          "Images": [
            "https://images.pexels.com/photos/262978/pexels-photo-262978.jpeg"
          ]
        },
        {
          "Category": "Hotels",
          "Required": true,
          "Images": [
            "https://cdn.britannica.com/96/115096-050-5AFDAF5D/Bellagio-Hotel-Casino-Las-Vegas.jpg"
          ]
        },
        {
          "Category": "Nearby",
          "Required": true,
          "Images": [
            "https://cdn.britannica.com/96/115096-050-5AFDAF5D/Bellagio-Hotel-Casino-Las-Vegas.jpg"
          ]
        },
        {
          "Category": "View",
          "Required": true,
          "Images": [
            "https://cdn.britannica.com/96/115096-050-5AFDAF5D/Bellagio-Hotel-Casino-Las-Vegas.jpg"
          ]
        },
        {
          "Category": "Rooms",
          "Required": true,
          "Images": [
            "https://images.pexels.com/photos/164595/pexels-photo-164595.jpeg?auto=compress&cs=tinysrgb&dpr=1&w=500"
          ]
        },
        {
          "Category": "Lobby",
          "Required": true,
          "Images": [
            "https://novoxinc.com/cdn/shop/articles/novox_5_hotel_lobby_design_ideas_that_will_inspire-you_hero_image_1024x576px_1024x.jpg?v=1659361242"
          ]
        },
        {
          "Category": "Bar",
          "Required": true,
          "Images": [
            "https://images.pexels.com/photos/63633/bar-local-cong-ireland-63633.jpeg"
          ]
        },
        {
          "Category": "Playzone",
          "Required": true,
          "Images": [
            "https://funcity.in/image/playzone4.jpeg"
          ]
        }
      ],
      "Services": [
        {
          "Title": "Service 1",
          "Text": "",
          "Image": "https://thumbs.dreamstime.com/b/all-you-need-waitress-uniform-delivering-tray-food-room-hotel-room-service-focus-tableware-waitress-174457737.jpg"
        },
        {
          "Title": "Service 2",
          "Text": "",
          "Image": "https://media.istockphoto.com/id/139984085/photo/luggage-in-hotel-room.jpg?s=612x612&w=0&k=20&c=C8HVRQLlDmYiVOYczyxuYGYV39ekWXS6K1wqD77mp_k="
        },
        {
          "Title": "Service 3",
          "Text": "",
          "Image": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a2/Boon_Hotel_%2B_Spa_-_Sarah_Stierch_-_April_2019_-_9.jpg/800px-Boon_Hotel_%2B_Spa_-_Sarah_Stierch_-_April_2019_-_9.jpg"
        },
        {
          "Title": "Service 4",
          "Text": "",
          "Image": "https://grandpalaceriga.com/wp-content/uploads/2015/04/Seasons-1_compressed-min.jpg"
        },
        {
          "Title": "Service 5",
          "Text": "",
          "Image": "https://arcmaxarchitect.com/sites/default/files/resort_hotel_design_sample_-11.jpg"
        }
      ],
      "Restaurant": [
        {
          "Heading": "Restaurant1",
          "Image": "",
          "Text": "",
          "Timeslot": ""
        }
      ],
      "Team": [],
      "Nearby": [
        {
          "Image": "https://media-cdn.tripadvisor.com/media/photo-s/0f/6d/c1/00/mayfair-darjeeling.jpg",
          "Place": "",
          "Description": ""
        },
        {
          "Image": "https://media-cdn.tripadvisor.com/media/photo-s/04/2d/01/30/mayfair-darjeeling.jpg",
          "Place": "",
          "Description": ""
        },
        {
          "Image": "https://www.journeyera.com/wp-content/uploads/2020/05/best-hotels-in-agra-near-taj-mahal-with-view-47406152.jpg",
          "Place": "",
          "Description": ""
        },
        {
          "Image": "https://i0.wp.com/bangalorerealestates.in/wp-content/uploads/2015/06/d1.jpg?fit=1024%2C400&ssl=1",
          "Place": "",
          "Description": ""
        },
        {
          "Image": "https://images.squarespace-cdn.com/content/v1/52da9677e4b03d314575985a/1425872191027-NAJO6DITOGJ9VCFOFB0C/Ramada+Downtown+Dubai+Hotel+near+Burj+Khalifa.jpg",
          "Place": "",
          "Description": ""
        }
      ],
      "Blogs": [],
      "Advertisnment": [
        {
          "Heading": "Head",
          "Text": "text",
          "Image": "Imagelink",
          "Required": true
        }
      ],
      "PromotionalPopups": {
        "Heading": "head",
        "Text": "text",
        "Image": "image",
        "Required": true
      },
      "SeoOptimisation": [
        {
          "PageName": "Home",
          "Data": {
            "Title": "Home Page",
            "Description": "Home  description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "About",
          "Data": {
            "Title": "About Page",
            "Description": "About description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Contact",
          "Data": {
            "Title": "Contact Page",
            "Description": "Contact description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Nearby Attraction",
          "Data": {
            "Title": "Nearby Page",
            "Description": "Nearby description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Facilities",
          "Data": {
            "Title": "Facilities Page",
            "Description": "Facilities description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Gallery",
          "Data": {
            "Title": "Gallery Page",
            "Description": "Gallery description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Rooms",
          "Data": {
            "Title": "Rooms Page",
            "Description": "Rooms description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Reservations",
          "Data": {
            "Title": "Reservations",
            "Description": "Reservations",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Terms and condition",
          "Data": {
            "Title": "Terms Page",
            "Description": "Terms description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Services",
          "Data": {
            "Title": "Services Page",
            "Description": "Services description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Restaurants",
          "Data": {
            "Title": "Restaurants Page",
            "Description": "Restaurants description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Testimonials",
          "Data": {
            "Title": "Testimonials Page",
            "Description": "Testimonials description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Teams",
          "Data": {
            "Title": "Teams Page",
            "Description": "Teams description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Blogs",
          "Data": {
            "Title": "Blogs",
            "Description": "Blogs description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Faq",
          "Data": {
            "Title": "Faq page",
            "Description": "Blogs description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Cancellation",
          "Data": {
            "Title": "Terms and Condition",
            "Description": "Blogs description",
            "keyword": "Keyword"
          }
        },
        {
          "PageName": "Privacy",
          "Data": {
            "Title": "Privacy Policy",
            "Description": "Privacy policy description",
            "keyword": "Keyword"
          }
        }
      ],
      "Location": "{{mapsEmbedUrl}}",
      "NewsletterData": [],
      "Reviews": {
        "Write": "",
        "Google": "",
        "Tripadvisors": "",
        "Instagram": "",
        "Facebook": "",
        "Clarity": "",
        "TagManager": "",
        "Console": "",
        "Pixel": "",
        "Analytics": "",
        "Pagespeed": ""
      },
      "Contacts": [],
      "SectionsVisible": {
        "Home": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "About": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Rooms": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Blogs": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Gallery": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Facility": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Contact": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Reservation": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Booking": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Nearby": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Restaurant": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Spa": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Faq": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Services": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Teams": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "TermsConditions": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        },
        "Testimonial": {
          "Banner": true,
          "Rooms": true,
          "Facilities": true,
          "Nearby": true,
          "HotelAd": true,
          "YoutubeVideo": true,
          "Insta": true,
          "Testimonials": true,
          "AboutUs": true,
          "Images": true,
          "Map": true,
          "Whatsapp": true,
          "Teams": true,
          "Blogs": true
        }
      },
      "DataToarrange": [
        {
          "Heading": "Things To Do",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1668353750392-fa92b3dbb6de?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1570560258879-af7f8e1447ac?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1698389213387-999b528dde86?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1570560258879-af7f8e1447ac?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1701567428465-4fe0848022ed?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "The Restaurant",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1668353750392-fa92b3dbb6de?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1627750673161-02af15c7c722?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1597106525363-7916ebf5b083?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1462539405390-d0bdb635c7d1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "The Dining",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1698389213387-999b528dde86?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1629349931327-b9880d7f5bc9?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1629349931327-b9880d7f5bc9?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1627750673161-02af15c7c722?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "How To find Hotel",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1619676907714-0b9d46a0e764?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1627750673161-02af15c7c722?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1698389213387-999b528dde86?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "Contact Query",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1627750673161-02af15c7c722?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1701567428465-4fe0848022ed?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1671663707612-c60dd5d7501b?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1662982693758-f69fcb81e7d2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1479044769763-c28e05b5baa5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "Arranged Data",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1668353750392-fa92b3dbb6de?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1662982693758-f69fcb81e7d2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1701567428465-4fe0848022ed?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1462539405390-d0bdb635c7d1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "Arrange",
          "Text": "Right Here Data",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1479044769763-c28e05b5baa5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1701567428465-4fe0848022ed?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1597106525363-7916ebf5b083?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1698254855636-c14c68945a17?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        },
        {
          "Heading": "Scheme_code",
          "Text": "<script></script>",
          "Images": [
            {
              "Image": "https://images.unsplash.com/photo-1462539405390-d0bdb635c7d1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1629349931327-b9880d7f5bc9?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            },
            {
              "Image": "https://images.unsplash.com/photo-1505275350441-83dcda8eeef5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
              "Heading": "",
              "Text": ""
            }
          ]
        }
      ],
      "Chefs": [
        {
          "Name": "Tim",
          "Image": "https://images.unsplash.com/photo-1657456322310-8dd2ac05e6ba?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Text": "text"
        }
      ],
      "Events": [],
      "SectionTitles": {
        "About": {
          "Title": "About",
          "Description": "Descrpition"
        },
        "Rooms": {
          "Title": "ROOMS ACCOMMODATION",
          "Description": "Utmost Luxury at Mandrem Retreat Beach Resort"
        },
        "Nearby": {
          "Title": "NEARBY PLACES",
          "Description": "Explore Wonders of food, fashion, and forts, just steps away from your accommodation in Mandrem."
        },
        "Gallery": {
          "Title": "GALLERY",
          "Description": "Explore our world captured through lenses"
        },
        "Facilities": {
          "Title": "RESORT FACILITIES",
          "Description": "Relax in comfort and style at your mandrem retreat with our facilities by the pool."
        },
        "OurRooms": {
          "Title": "OUR ROOMS",
          "Description": "Comfortable Retreats for Every Traveller at SPARV resort in Mandrem."
        },
        "Services": {
          "Title": "Sevices",
          "Description": "Service Description"
        },
        "Bookings": {
          "Title": "Booking",
          "Description": "Booking Description"
        },
        "Testimonial": {
          "Title": "Testimonials",
          "Description": "Testimonials Description"
        },
        "Insta": {
          "Title": "Insta",
          "Description": "Insta Description"
        },
        "1": {
          "Title": "Checkin",
          "Description": "01:00 PM"
        },
        "2": {
          "Title": "Checkout",
          "Description": "10:00 AM"
        },
        "3": {
          "Title": "Rules",
          "Description": ""
        },
        "4": {
          "Title": "",
          "Description": ""
        },
        "5": {
          "Title": "",
          "Description": ""
        },
        "6": {
          "Title": "",
          "Description": ""
        },
        "7": {
          "Title": "",
          "Description": ""
        },
        "8": {
          "Title": "",
          "Description": ""
        }
      },
      "PagesTitles": {
        "About": {
          "Title": "THE HOTEL",
          "Description": "OUR PLACE, OUR SERVICES & OUR TEAM",
          "Image": "https://images.unsplash.com/photo-1701566352550-98f803b3c675?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Rooms": {
          "Title": "ROOMS & SUITES",
          "Description": "WHERE COMFORT MEETS CONVENIENCE",
          "Image": "https://images.unsplash.com/photo-1627750673161-02af15c7c722?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Nearby": {
          "Title": "NEARBY PLACES",
          "Description": "Explore Wonders of food, fashion, and forts, just steps away from your accommodation in Mandrem.",
          "Image": "https://images.unsplash.com/photo-1570560258879-af7f8e1447ac?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Gallery": {
          "Title": "GALLERY",
          "Description": "WHERE OPEN SKIES BECOME YOUR HORIZON",
          "Image": "https://images.unsplash.com/photo-1462539405390-d0bdb635c7d1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Facilities": {
          "Title": "FACILITIES",
          "Description": "ELEVATING YOUR EXPERIENCE",
          "Image": "https://images.unsplash.com/photo-1662982693758-f69fcb81e7d2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Our Rooms": {
          "Title": "OUR ROOMS",
          "Description": "Comfortable Retreats for Every Traveller at SPARV resort in Mandrem.",
          "Image": "https://images.unsplash.com/photo-1698254855636-c14c68945a17?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Contact": {
          "Title": "CONTACT",
          "Description": "OUR PLACE, OUR SERVICES & OUR TEAMS",
          "Image": "https://images.unsplash.com/photo-1505275350441-83dcda8eeef5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Services": {
          "Title": "Services",
          "Description": "Service Description",
          "Image": "https://images.unsplash.com/photo-1698389213387-999b528dde86?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Bookings": {
          "Title": "Booking Here",
          "Description": "Booking Description",
          "Image": "https://images.unsplash.com/photo-1658387574197-74efe5041d4c?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Terms": {
          "Title": "TERMS & CONDITIONS",
          "Description": "THE PLACE, OUR SERVICES & OUR TEAM",
          "Image": "https://images.unsplash.com/photo-1479044769763-c28e05b5baa5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Privacy": {
          "Title": "PRIVACY POLICY",
          "Description": "THE PLACE, OUR SERVICES & OUR TEAM",
          "Image": "https://images.unsplash.com/photo-1695094411862-0e047fbddcb1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Cancellation": {
          "Title": "CANCELLATION POLICY",
          "Description": "THE PLACE, OUR SERVICES & OUR TEAM",
          "Image": "https://images.unsplash.com/photo-1657456322310-8dd2ac05e6ba?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Restaurant": {
          "Title": "Restaurant",
          "Description": "Restaurant Description",
          "Image": "https://images.unsplash.com/photo-1619676907714-0b9d46a0e764?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Teams": {
          "Title": "Teams",
          "Description": "Teams Description",
          "Image": "https://images.unsplash.com/photo-1668353750392-fa92b3dbb6de?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Testimonial": {
          "Title": "Testimonials",
          "Description": "Testimonial Description",
          "Image": "https://images.unsplash.com/photo-1554774853-5fb9f93ff5e7?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Blogs": {
          "Title": "Blogs",
          "Description": "Blogs Description",
          "Image": "https://images.unsplash.com/photo-1533540499377-cf2dec26c3d7?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        },
        "Faq": {
          "Title": "Faq",
          "Description": "Faq description",
          "Image": "https://images.unsplash.com/photo-1701566688193-138f26394b07?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080",
          "Video": ""
        }
      },
      "Slugs": {
        "About": {
          "Slug": "About",
          "PageName": "about.html",
          "SeoData": 1,
          "sectionVisible": "About",
          "PageTitle": "About"
        },
        "Contact": {
          "Slug": "Contact",
          "PageName": "contact.html",
          "SeoData": 2,
          "sectionVisible": "Contact",
          "PageTitle": "Contact"
        },
        "Nearby_Attraction": {
          "Slug": "Nearby-Attraction",
          "PageName": "404.html",
          "SeoData": 3,
          "sectionVisible": "Nearby",
          "PageTitle": "Nearby"
        },
        "Facilities": {
          "Slug": "Facilities",
          "PageName": "facility.html",
          "SeoData": 4,
          "sectionVisible": "Facility",
          "PageTitle": "Facilities"
        },
        "Gallery": {
          "Slug": "Gallery",
          "PageName": "gallery1.html",
          "SeoData": 5,
          "sectionVisible": "Gallery",
          "PageTitle": "Gallery"
        },
        "Rooms": {
          "Slug": "Rooms",
          "PageName": "rooms-category.html",
          "SeoData": 6,
          "sectionVisible": "Rooms",
          "PageTitle": "Rooms"
        },
        "Reservations": {
          "Slug": "Reservations",
          "PageName": "404.html",
          "SeoData": 7,
          "sectionVisible": "Reservation",
          "PageTitle": "Gallery"
        },
        "Services": {
          "Slug": "Services",
          "PageName": "404.html",
          "SeoData": 9,
          "sectionVisible": "Services",
          "PageTitle": "Services"
        },
        "Restaurants": {
          "Slug": "Restaurants",
          "PageName": "404.html",
          "SeoData": 10,
          "sectionVisible": "Restaurant",
          "PageTitle": "Restaurant"
        },
        "Testimonials": {
          "Slug": "Testimonials",
          "PageName": "404.html",
          "SeoData": 11,
          "sectionVisible": "Testimonial",
          "PageTitle": "Testimonial"
        },
        "Teams": {
          "Slug": "Teams",
          "PageName": "404.html",
          "SeoData": 12,
          "sectionVisible": "Teams",
          "PageTitle": "Teams"
        },
        "Blogs": {
          "Slug": "Blogs",
          "PageName": "404.html",
          "SeoData": 13,
          "sectionVisible": "Blogs",
          "PageTitle": "Blogs"
        },
        "Faq": {
          "Slug": "Faq",
          "PageName": "404.html",
          "SeoData": 14,
          "sectionVisible": "Faq",
          "PageTitle": "Faq"
        },
        "Privacy": {
          "Slug": "Privacy-Policy",
          "PageName": "privacy.html",
          "SeoData": 8,
          "sectionVisible": "About",
          "PageTitle": "Privacy"
        },
        "Terms_and_condition": {
          "Slug": "Terms-And-Conditions",
          "PageName": "terms.html",
          "SeoData": 8,
          "sectionVisible": "About",
          "PageTitle": "Terms"
        },
        "Cancellation": {
          "Slug": "Cancellation-Policy",
          "PageName": "cancellation.html",
          "SeoData": 15,
          "sectionVisible": "About",
          "PageTitle": "Cancellation"
        }
      },
      "Colors": {
        "backgroundColor": "{{backgroundColor}}",
        "buttonColor": "{{buttonColor}}",
        "fontColor": "{{fontColor}}",
        "boardColor": "{{boardColor}}",
        "fontfamily": "Times New Roman"
      },
      "Details": {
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
        "Images": [
          {
            "Image": "https://images.unsplash.com/photo-1701566352550-98f803b3c675?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1627750673161-02af15c7c722?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1570560258879-af7f8e1447ac?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1462539405390-d0bdb635c7d1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1662982693758-f69fcb81e7d2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1698254855636-c14c68945a17?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1505275350441-83dcda8eeef5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1698389213387-999b528dde86?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1658387574197-74efe5041d4c?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1479044769763-c28e05b5baa5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1695094411862-0e047fbddcb1?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1657456322310-8dd2ac05e6ba?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1619676907714-0b9d46a0e764?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1668353750392-fa92b3dbb6de?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1554774853-5fb9f93ff5e7?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1533540499377-cf2dec26c3d7?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1701566688193-138f26394b07?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1701567428465-4fe0848022ed?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1525610553991-2bede1a236e2?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1706438229836-98f3720dbfc6?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1629349931327-b9880d7f5bc9?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1651376589993-e0b37872f3e7?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1559329007-40df8a9345d8?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1615136611527-83067f351b23?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1662982692905-c1309625fa49?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1597106525363-7916ebf5b083?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1671663707612-c60dd5d7501b?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1632766557709-696303805973?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          },
          {
            "Image": "https://images.unsplash.com/photo-1700588084990-8913403426c5?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&ixid=M3w1NjA3MDl8MHwxfHJhbmRvbXx8fHx8fHx8fDE3MDkyODk0NzR8&ixlib=rb-4.0.3&q=80&w=1080"
          }
        ]
      }
    }
  }
} as const;
