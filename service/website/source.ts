// Where somebody found us, as the website saw it on the first page of their visit: from the tags of a
// link (utm_source and the like), or from the website they came from.
export type Source = { source: string; medium?: string; campaign?: string; content?: string; landing?: string };

// What doesn't look right is left out. It never keeps anybody from booking.
export function sourceOf(value: any): Source | null {
  const word = (text: unknown) => (typeof text === "string" && /^[a-z0-9._-]{1,60}$/.test(text) ? text : undefined);
  const source = word(value?.source);
  if (!source) return null;
  const landing = typeof value.landing === "string" && /^\/[a-z-]{0,60}$/.test(value.landing) ? value.landing : undefined;
  return { source, medium: word(value.medium), campaign: word(value.campaign), content: word(value.content), landing };
}

// The names our own links carry, and the big search engines.
const NAMES = new Map(
  Object.entries({
    google: "Google",
    bing: "Bing",
    yahoo: "Yahoo",
    duckduckgo: "DuckDuckGo",
    company_email: "Company email",
    whatsapp: "WhatsApp",
    guest_email: "Guest email",
    guest_app: "Guest app",
    booking_email: "Booking email",
    cancellation_email: "Booking email",
    video: "Launch video",
    direct: "Typed our address",
  })
);

// For staff. null: from before we asked.
export function foundText(source: Source | null): string | null {
  if (!source) return null;
  if (source.source === "google" && source.campaign === "business_profile") return "Google Maps";
  return NAMES.get(source.source) ?? source.source;
}
