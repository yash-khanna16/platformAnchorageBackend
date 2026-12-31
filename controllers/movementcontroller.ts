import { Request, Response } from "express";
import { addCarService, addDriverService, addMovementService, deleteCarService,fetchEachPassengerService, deleteDriverService, deleteMovementService, deletePassengerFromMovementService, editMovementService, fetchAllCarsService, fetchAllDriversService, fetchAvailableCarsService, fetchAvailableDriversService, fetchMovementService, fetchMovementByBookingIdService } from "../service/movementservice";
import { choicesFor, chooseDriver as choose, placesUsedMost, saveDriverPhone as savePhone } from "../service/tripchoices";
import { editMovementDetailsType, movementDetailsType } from "../types/movement";
import { answer, text } from "./orderingcontroller";

const typed = (value: unknown, max = 40) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// Who and what is free at the time of a trip, and the choice.
export const fetchChoices = answer((req) => choicesFor(text(req.query.movement_id, "The trip")));
export const chooseDriver = answer((req) => {
  const { movement_id, driver, car, phone } = req.body ?? {};
  return choose(text(movement_id, "The trip"), text(driver, "The driver"), typed(car) || null, typed(phone) || null);
});
export const saveDriverPhone = answer(async (req) => {
  await savePhone(text(req.body?.name, "The driver"), typed(req.body?.phone));
  return { ok: true };
});
export const fetchPlaces = answer(() => placesUsedMost());

export const fetchMovevment=async(req: Request, res: Response) => {
    try {        
        fetchMovementService().then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const fetchEachPassenger=async(req: Request, res: Response) => {
    try {        
        fetchEachPassengerService().then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const addMovement=async(req: Request, res: Response) => {
    const details:movementDetailsType = req.body;
    try {        
        addMovementService(details).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
    
}
export const editMovement=async(req: Request, res: Response) => {
    const details:editMovementDetailsType = req.body;
    
    try {        
        editMovementService(details).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}
export const fetchavailableCars=async(req: Request, res: Response) => {
    const pickup_time = req.headers.pickuptime as string;
    const return_time = req.headers.returntime as string;
    
    try {        
        fetchAvailableCarsService(pickup_time, return_time).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}
export const fetchavailableDrivers=async(req: Request, res: Response) => {
    const pickup_time = req.headers.pickuptime as string;
    const return_time = req.headers.returntime as string;
    
    try {        
        fetchAvailableDriversService(pickup_time, return_time).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const addCar=async(req: Request, res: Response) => {
    const name = req.body.name as string;
    const number = req.body.number as string;
    try {        
        addCarService(name, number).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}
const seenTrips = (req: Request) => req.headers.trips === undefined ? undefined : Number(req.headers.trips);

export const deleteCar=async(req: Request, res: Response) => {
    const number = req.headers.number as string;
    try {        
        deleteCarService(number, seenTrips(req)).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}
export const addDriver=async(req: Request, res: Response) => {
    const name = req.body.name as string;
    const phone = req.body.phone as string;
    try {        
        addDriverService(name, phone).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}
export const deleteDriver=async(req: Request, res: Response) => {
    const name = req.headers.name as string;
    
    try {        
        deleteDriverService(name, seenTrips(req)).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}
export const deletePassengerFromMovement=async(req: Request, res: Response) => {
    const movement_id = req.headers.movementid as string;
    const passenger_id = req.headers.passengerid as string;
    try {        
        deletePassengerFromMovementService(movement_id, passenger_id).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const fetchAllCars=async(req: Request, res: Response) => {
    try {        
        fetchAllCarsService().then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const fetchAllDrivers=async(req: Request, res: Response) => {
    try {        
        fetchAllDriversService().then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const deleteMovementFromMovementId=async(req: Request, res: Response) => {
    const movementId = req.headers.movementid as string;

    try {        
        deleteMovementService(movementId).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}

export const fetchMovementByBookingId=async(req: Request, res: Response) => {
    const bookingId = req.headers.bookingid as string;
    try {        
        fetchMovementByBookingIdService(bookingId).then(result=>{
            res.status(200).send(result);
        }).catch(error=>{
            res.status(500).send({message: "Internal Server Error"});
        })
    } catch(error) {
        res.status(500).send({message: "Something went wrong, Please try again!"})  
    }
}


