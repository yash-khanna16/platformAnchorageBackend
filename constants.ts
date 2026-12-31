// Single source of truth for what a guest pays. `price` in the items table is before
// GST. GST is rounded to whole rupees on each unit, so the menu, the cart, the saved
// order and the emails always add up to the same total.
const GST_PERCENT = 5;
export const gstOn = (amount: number): number => Math.round((amount * GST_PERCENT) / 100);
export const finalPrice = (price: number): number => Number(price) + gstOn(price); // pg can hand prices over as text
// The lines of a bill as guests and staff read it: dishes as on the menu, before GST, then the
// GST, the offer with everything it saves, and the total. An order keeps its discount without GST,
// so the GST here is that of the dishes before the offer.
export function billOf(items: { price: number; qty: number }[], order: { discount?: unknown; gst?: unknown; platform_fee?: unknown; platform_fee_gst?: unknown }) {
  const beforeGst = items.reduce((sum, item) => sum + Number(item.price) * item.qty, 0);
  const withGst = items.reduce((sum, item) => sum + finalPrice(item.price) * item.qty, 0);
  const discount = Number(order.discount) || 0;
  const fee = (Number(order.platform_fee) || 0) + (Number(order.platform_fee_gst) || 0);
  const total = beforeGst - discount + (Number(order.gst) || 0) + fee;
  const saving = discount > 0 ? Math.max(0, withGst + fee - total) : 0;
  return { beforeGst, withGst, gst: total + saving - fee - beforeGst, saving, fee, total };
}
// The GST that is already inside an amount.
export const gstWithin = (amount: number): number => Math.round((amount * GST_PERCENT) / (100 + GST_PERCENT));

// The meals that are included in a stay.
export function getMealItemIds(): string[] {
  return [
    process.env.BREAKFAST_VEG_ID,
    process.env.BREAKFAST_NON_VEG_ID,
    process.env.LUNCH_VEG_ID,
    process.env.LUNCH_NON_VEG_ID,
    process.env.DINNER_VEG_ID,
    process.env.DINNER_NON_VEG_ID,
    process.env.TEA_ID,
  ].filter((id): id is string => Boolean(id));
}

// Services (towels, a cleaning, a car) are kept apart from food by their category. An order of services only
// is a request to the front desk.
export const isService = (item: { category?: string | null }): boolean => item.category?.trim().toLowerCase() === "essentials";
export const isRequest = (items: { category?: string | null }[]): boolean => items.length > 0 && items.every(isService);

export function isMealOrder(items: { item_id: string; qty: number }[]): boolean {
  const mealIds = getMealItemIds();
  return items.some((item) => mealIds.includes(item.item_id));
}
