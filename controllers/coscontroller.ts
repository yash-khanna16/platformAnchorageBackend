import { BadInput } from "../service/ordering/errors";
import { checkService } from "../service/ordering/services";
import { Request, Response } from "express";
import {
  addOrderService,
  deleteItemService,
  deleteOrderService,
  fetchAllItemsService,
  fetchAllOrdersService,
  putItemService,
  updateItemService,
  updateOrderStatusService,
  updateDelayService,
  fetchFeedBackCOSService,
  insertFeedBackCOSService,
  updateCategoryService,
  fetchAllCouponsAdminService,
  addCouponAdminService,
  deleteCouponAdminService,
  updateCouponAdminService,
  fetchCheckinByRoomService,
  updateCheckinGuestService,
  fetchBookingDataForRoomService
} from "../service/cosservice";
import { isService } from "../constants";
import { OrderRefused } from "../service/orderflow";
import { checkInView } from "../service/guestview";
import { adminCoupon, Coupon, FreeItem, itemDetailsType, OrderDetails, orderType } from "../types/cos";

export const fetchAllItems = async (req: Request, res: Response) => {
  try {

    const bookingId = req.headers.bookingid as string;
    const result = await fetchAllItemsService(bookingId);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const putItem = async (req: Request, res: Response) => {
  try {
    const itemDetails: itemDetailsType = req.body.itemDetails;
    itemDetails.service = isService(itemDetails) && itemDetails.service ? checkService(itemDetails.service) : null;
    console.log(itemDetails)
    const result = await putItemService(itemDetails);
    res.status(200).send(result);
  } catch (error) {
    if (error instanceof BadInput) return res.status(400).send({ message: error.message });
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const addOrder = async (req: Request, res: Response) => {
  try {
    const orderDetails: orderType = req.body.orderDetails;
    const validItems =
      Array.isArray(orderDetails?.items) &&
      orderDetails.items.length > 0 &&
      orderDetails.items.every((item) => Number.isInteger(item.qty) && item.qty > 0);
    if (!validItems) {
      res.status(400).send({ message: "Please check the quantities and try again." });
      return;
    }
    const result = await addOrderService(orderDetails);

    res.status(200).send(result);
  } catch (error: any) {
    console.log("error placing order: ", error)
    if (error?.notAvailable || error?.mealsRedeemed || error?.message) {
      res.status(401).send(error);
    } else if (error?.booking_expired) {
      res.status(415).send(error)
    } else {
      res.status(500).send({ message: "Something went wrong!" });
    }
  }
};

export const deleteOrder = async (req: Request, res: Response) => {
  try {

    const orderid: string = req.headers.orderid as string;
    // The guest reads it, so only where the page said so to whoever wrote it.
    const reason: string = req.headers.reasonforguest === "true" ? decodeURIComponent(req.headers.reason as string).trim() : "";
    const reject: boolean = req.headers.reject === "true";
    const onlyIfWaiting: boolean = req.headers.onlyifwaiting === "true";
    const result = await deleteOrderService(orderid, reason, reject, onlyIfWaiting);

    res.status(200).send(result);
  } catch (error) {
    if (error instanceof OrderRefused) return res.status(error.code).send({ message: error.message, status: error.status });
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const fetchAllOrders = async (req: Request, res: Response) => {
  try {
    const result = await fetchAllOrdersService();
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const updateOrderStatus = async (req: Request, res: Response) => {
  try {
    const orderid = req.headers.orderid as string;
    const status = req.headers.status as string;
    const result = await updateOrderStatusService(orderid, status);
    res.status(200).send(result);
  } catch (error) {
    if (error instanceof OrderRefused) return res.status(error.code).send({ message: error.message, status: error.status });
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const updateItem = async (req: Request, res: Response) => {
  try {
    const itemdetails: itemDetailsType = req.body.itemDetails as itemDetailsType;
    console.log(itemdetails)
    const result = await updateItemService(itemdetails);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const deleteItem = async (req: Request, res: Response) => {
  try {
    const itemid = req.headers.itemid as string;
    const result = await deleteItemService(itemid);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};
export const updateDelay = async (req: Request, res: Response) => {
  try {
    const delay = req.headers.delay as string;
    const order_id = req.headers.orderid as string

    const result = await updateDelayService(delay, order_id);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};
export const fetchFeedbackCOS = async (req: Request, res: Response) => {
  try {
    const booking_id = req.headers.bookingid as string;

    const result = await fetchFeedBackCOSService(booking_id);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};
export const insertFeedbackCOS = async (req: Request, res: Response) => {
  try {
    const booking_id = req.body.bookingid as string;
    const type = req.body.type as string;
    const rating = Number(req.body.rating as string);
    const comment = req.body.comment as string
    // The old guest app sent 0 stars by mistake.
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).send({ message: "Choose 1 to 5 stars." });

    const result = await insertFeedBackCOSService(type, booking_id, rating, comment);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};
export const updateCategory = async (req: Request, res: Response) => {
  try {
    const originalCategory = req.body.originalCategory as string;
    const newCategory = req.body.newCategory as string;
    const categories = req.body.categories;
    // By its name the category of the services is told apart from food.
    if (isService({ category: originalCategory }) !== isService({ category: newCategory })) {
      return res.status(400).send({ message: "The services can't get another name." });
    }
    const result = await updateCategoryService(originalCategory, newCategory, categories);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const fetchAllCouponsAdmin = async (req: Request, res: Response) => {
  try {
    const result = await fetchAllCouponsAdminService();
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};


export const updateCheckinGuest = async (req: Request, res: Response) => {
  try {
    const booking_id = req.body.booking_id as string;
    const email = req.body.email as string;
    const document_url = req.body.document_url as string;
    const document_url_back = req.body.document_url_back as string | null;
    const room = req.body.room as string;
    const name = req.body.name as string;

    const result = await updateCheckinGuestService(booking_id, document_url, email, room, name, document_url_back);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};

export const addCoupon = async (req: Request, res: Response) => {
  try {
    const couponData: adminCoupon = req.body.couponData;
    const result = await addCouponAdminService(couponData);
    res.status(200).send(result);
  } catch (error) {
    if (error instanceof BadInput) return res.status(400).send({ message: error.message });
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};



export const fetchCheckinByRoom = async (req: Request, res: Response) => {
  try {
    const room = req.headers.room as string;
    console.log(room);
    const result = await fetchCheckinByRoomService(room);
    res.status(200).send(checkInView(result as any[]));
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};



export const deleteCoupon = async (req: Request, res: Response) => {
  try {
    const coupon_id: string = req.body.coupon_id;
    const result = await deleteCouponAdminService(coupon_id);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};
export const updateCoupon = async (req: Request, res: Response) => {
  try {
    const couponData: adminCoupon = req.body.couponData;
    const result = await updateCouponAdminService(couponData);
    res.status(200).send(result);
  } catch (error) {
    if (error instanceof BadInput) return res.status(400).send({ message: error.message });
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};
export const fetchBookingDataForRoom = async (req: Request, res: Response) => {
  try {
    const room = req.headers.room as string;
    const result = await fetchBookingDataForRoomService(room);
    res.status(200).send(result);
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, please try again!" });
  }
};



