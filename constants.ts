// Single source of truth for what a guest pays. `price` in the items table is before
// GST. GST is rounded to whole rupees on each unit, so the menu, the cart, the saved
// order and the emails always add up to the same total.
const GST_PERCENT = 5;
export const gstOn = (amount: number): number => Math.round((amount * GST_PERCENT) / 100);
export const finalPrice = (price: number): number => Number(price) + gstOn(price); // pg can hand prices over as text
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

export function isMealOrder(items: { item_id: string; qty: number }[]): boolean {
  const mealIds = getMealItemIds();
  return items.some((item) => mealIds.includes(item.item_id));
}
