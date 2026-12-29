import { Request, Response } from "express";
import { staffFromToken } from "../middlewares/stafftoken";
import { countOpenLowRatings, markFollowedUp, ratedFrom } from "../service/ordering/lowratings";
import AWS from "aws-sdk";
import {
  getGuests,
  searchGuests,
  getAdmin,
  addGuests,
  getRoomResv,
  addBookingData,
  editBookingData,
  fetchAvailableRooms,
  getThisRoom,
  deleteThisBooking,
  findConflictEntries,
  getInstantRoom,
  addNewRoom,
  removeRoom,
  updateEmailTemplate,
  fetchEmailTemplate,
  updateMealsService,
  fetchMealsByDateService,
  fetchMealsByBookingIdService,
  fetchOccupancyByBookingService,
  fetchBookingLogsService,
  getAuditLogsService,
  fetchAllFeedbackService,
  fetchMigrationRooms,
  fetchAllRoomsService,
  BookingRefused,
} from "../service/guestservice";

export const getAllGuests = (req: Request, res: Response): void => {
  try {
    getGuests()
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send("internal server error");
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const searchAllGuests = (req: Request, res: Response): void => {
  try {
    searchGuests()
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        if (error === "No such guest present") {
          res.status(401).send({ message: "No such guest present" });
        } else {
          res.status(500).send({ message: "internal server error" });
        }
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const loginAdmin = (req: Request, res: Response): void => {
  const adminId = req.headers["email"] as string;
  const password = req.headers["password"] as string;
  try {
    getAdmin(adminId, password)
      .then((token) => {
        res.status(200).send({ token: token });
      })
      .catch((error) => {
        console.log(error);
        // The same words for both, so that nobody can find out who has a login.
        if (error === "Admin not found" || error === "Incorrect password") {
          res.status(401).send({ message: "Wrong email or password" });
        } else {
          res.status(500).send({ message: "internal server error" });
        }
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const addNewGuests = (req: Request, res: Response): void => {
  const { guestData } = req.body;
  try {
    addGuests(guestData)
      .then((results) => {
        res.status(200).send({ message: "Guest Added Successfully!" });
      })
      .catch((error) => {
        if (error === "Email already present") {
          res.status(401).send({ message: "This email is already present" });
        } else {
          res.status(500).send({ message: "internal server error" });
        }
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const getReserv = (req: Request, res: Response): void => {
  const roomNo = req.headers.roomno as string;
  try {
    getRoomResv(roomNo)
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send({ message: "internal server error" });
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const addBooking = (req: Request, res: Response): void => {

  const { bookingData } = req.body;
  try {
    addBookingData(bookingData)
      .then((results) => {
        res.status(200).send({ message: results });
      })
      .catch((error) => {
        if (error instanceof BookingRefused) {
          res.status(401).send({ message: error.message });
        } else {
          res.status(500).send({ message: "internal server error" });
        }
      });
  } catch (error) {
    res.status(400).send({ message: "Something Went Wrong, Please try again!" });
    console.log("error: ", error);
  }
};

export const editBooking = (req: Request, res: Response): void => {
  const { bookingData } = req.body;

  try {
    editBookingData(bookingData)
      .then((results) => {
        res.status(200).send({ message: "Edited Successfully!" });
      })
      .catch((error) => {
        if (error instanceof BookingRefused) {
          res.status(401).send({ message: error.message });
        } else {
          console.log(error);
          res.status(500).send({ message: "internal server error" });
        }
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const getAvailableRooms = (req: Request, res: Response): void => {

  const { checkData } = req.body;
  
  try {
    fetchAvailableRooms(checkData)
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send({ message: "internal server error" });
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const getThisRooms = (req: Request, res: Response): void => {
  const { checkData } = req.body;
  try {
    getThisRoom(checkData)
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send("internal server error");
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};
export const deleteBooking = (req: Request, res: Response): void => {
  const bookingId = req.headers.bookingid as string;
  try {
    deleteThisBooking(bookingId)
      .then((results) => {
        res.status(200).send({ message: "Booking deleted successfully!" });
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};
export const findConflict = (req: Request, res: Response): void => {
  const { bookingData } = req.body;
  try {
    findConflictEntries(bookingData)
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send("internal server error");
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const instantAvailableRooms = (req: Request, res: Response): void => {
  try {
    getInstantRoom()
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send("internal server error");
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const addRoom = (req: Request, res: Response): void => {
  const { room } = req.body;
  try {
    addNewRoom(room)
      .then((results) => {
        res.status(200).send({ message: "Room added successfully" });
      })
      .catch((error) => {
        if (error instanceof BookingRefused) {
          res.status(401).send({ message: error.message });
          return;
        }
        console.log(error);
        res.status(500).send({ message: "internal server error" });
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const deleteRoom = (req: Request, res: Response): void => {
  const { room } = req.body;
  try {
    removeRoom(room)
      .then((results) => {
        res.status(200).send({ message: results });
      })
      .catch((error) => {
        if (error === "no change") {
          res.status(401).send({ message: "Room has active bookings, can't delete" });
        } else {
          res.status(500).send("internal server error");
        }
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

export const editEmailTemplate = async (req: Request, res: Response) => {
  try {
    const template = req.body.template as string;
    const content = req.body.content as string;
    const subject = req.body.subject as string;
    updateEmailTemplate(template, content, subject)
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};
export const getEmailTemplate = async (req: Request, res: Response) => {
  try {
    const template_name = req.headers.template as string;
    fetchEmailTemplate(template_name)
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};
export const updateMeals = async (req: Request, res: Response) => {
  try {
    const mealDetails: MealDetails[] = req.body;

    updateMealsService(mealDetails)
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};
export const fetchMealsByDate = async (req: Request, res: Response) => {
  try {
    const date: string = req.headers.date as string;
    fetchMealsByDateService(date)
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};

export const fetchMealsByBookingId = async (req: Request, res: Response) => {
  try {
    const bookingId: string = req.headers.bookingid as string;
    fetchMealsByBookingIdService(bookingId)
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};

export const fetchOccupancyByBookingId = async (req: Request, res: Response) => {
  try {
    const bookingId: string = req.headers.bookingid as string;

    fetchOccupancyByBookingService(bookingId)
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};
export const getBookingLogs = async (req: Request, res: Response) => {
  try {
    fetchBookingLogsService()
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};

export const getAuditLogs = async (req: Request, res: Response) => {
  try {
    getAuditLogsService()
      .then((result) => {
        res.status(200).send(result);
      })
      .catch((error) => {
        res.status(500).send({ message: "Internal Server Error" });
      });
  } catch (error) {
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};

export const fetchAllFeedback = async (req: Request, res: Response) => {
  try {
    res.status(200).send(await fetchAllFeedbackService());
  } catch (error) {
    console.error("Error fetching feedback:", error);
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};
export const countLowRatings = async (req: Request, res: Response) => {
  try {
    res.status(200).send({ open: await countOpenLowRatings() });
  } catch (error) {
    console.error("Error counting low ratings:", error);
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};
export const followUpLowRating = async (req: Request, res: Response) => {
  const rated = ratedFrom(req.body?.rated);
  if (!rated || typeof req.body.done !== "boolean") return res.status(400).send({ message: "Something went wrong, Please try again!" });
  try {
    const found = await markFollowedUp(rated, req.body.done, staffFromToken(req.headers.token)?.email ?? "");
    res.status(found ? 200 : 404).send({ message: found ? "Saved" : "This rating is no longer there." });
  } catch (error) {
    console.error("Error marking a low rating:", error);
    res.status(500).send({ message: "Something went wrong, Please try again!" });
  }
};

export const getMigrationRooms = (req: Request, res: Response): void => {
  const formData  = req.body.formData;
  try {
    fetchMigrationRooms(formData)
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send({ message: "internal server error" });
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};
export const getAllRooms = (req: Request, res: Response): void => {
  try {
    fetchAllRoomsService()
      .then((results) => {
        res.status(200).send(results);
      })
      .catch((error) => {
        res.status(500).send({ message: "internal server error" });
      });
  } catch (error) {
    res.status(400).send({ message: "There is some error encountered!" });
    console.log("error: ", error);
  }
};

const s3 = new AWS.S3({
  region: process.env.AWS_REGION,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
});

export const getSignedDocumentUrl = (req: Request, res: Response): void => {
  const url = req.query.url as string;
  if (!url) {
    res.status(400).send({ message: "url query param is required" });
    return;
  }
  try {
    const key = url.replace("https://platformanchoragectp.s3.amazonaws.com/", "");
    const signedUrl = s3.getSignedUrl("getObject", {
      Bucket: process.env.AWS_BUCKET_NAME,
      Key: key,
      Expires: 300, // 5 minutes
    });
    res.status(200).send({ signedUrl });
  } catch (error) {
    console.error("Error generating signed document url:", error);
    res.status(500).send({ message: "internal server error" });
  }
};
