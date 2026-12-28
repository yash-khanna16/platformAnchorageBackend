// The steps an order can take.
//
// Several staff screens show the same order at once, so each step is only allowed from
// the right starting point. The database checks this in the same statement that makes
// the change: when two people press at the same moment, the first one counts and the
// second one is told what already happened.
export const ORDER_STEPS: Record<string, string[]> = {
  Accepted: ["Placed"],
  Delivered: ["Placed", "Accepted"],
};

export const WAITING = ["Placed"];

// A step that was refused. `code` is the HTTP status, `status` is where the order is now.
export class OrderRefused extends Error {
  constructor(message: string, public code: number, public status: string | null) {
    super(message);
  }
}

export const orderIsGone = () =>
  new OrderRefused("This order is not there any more. Someone may have rejected it.", 404, null);
