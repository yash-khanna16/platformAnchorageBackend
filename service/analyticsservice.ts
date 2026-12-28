import { QueryResult } from "pg";
import { CompanyStays, mergeCompanies } from "./companynames";
import { daysOf, joinStays } from "./stays";
import {
  getAverageBreakfastBoughtPerDay,
  getAverageBreakfastBoughtPerDayQuarter,
  getAverageBreakfastBoughtPerDayYear,
  getChartBookings,
  getChartDays,
  getCompanyNames,
  getAverageMealsBoughtPerDay,
  getAverageMealsBoughtPerDayQuarter,
  getAverageMealsBoughtPerDayYear,
  fetchTotalProfitPerDayModel,
  fetchTotalProfitPerQuarterModel,
  fetchTotalProfitPerYearModel
} from "../models/analyticsmodel";

// Every guest once, and the days of the chart: `months` months from `firstMonth` on, up to today.
async function fetchStays(year: number, firstMonth: number, months: 1 | 3 | 12) {
  const [days, bookings] = await Promise.all([
    getChartDays(year, firstMonth, months),
    getChartBookings(year, firstMonth, months),
  ]);
  return { days: days.rows as { day: string }[], stays: joinStays(bookings.rows) };
}

// Guests staying on each day.
async function fetchBookings(year: number, firstMonth: number, months: 1 | 3 | 12) {
  try {
    const { days, stays } = await fetchStays(year, firstMonth, months);
    const guests = days.map(() => 0);
    for (const stay of stays) for (const { day, counts } of daysOf(stay, days.length)) guests[day] += counts;
    return days.map(({ day }, index) => ({ booking_date: day, rooms_booked: guests[index] }));
  } catch (error) {
    console.log(error);
    throw error;
  }
}

// Bookings and nights per company, on the same days.
async function fetchCompanies(year: number, firstMonth: number, months: 1 | 3 | 12) {
  try {
    const [{ days, stays }, names] = await Promise.all([fetchStays(year, firstMonth, months), getCompanyNames()]);
    const companies = new Map<string | null, CompanyStays>();
    for (const { company, ...stay } of stays) {
      const nights = daysOf(stay, days.length).reduce((total, { counts }) => total + counts, 0);
      if (!nights) continue;
      const row = companies.get(company) ?? { company, bookings: 0, nights: 0 };
      companies.set(company, { company, bookings: row.bookings + 1, nights: row.nights + nights });
    }
    return mergeCompanies([...companies.values()], names.rows);
  } catch (error) {
    console.log(error);
    throw error;
  }
}

export async function fetchRoomsBookedPerDay(year: number, month: number) {
  return fetchBookings(year, month, 1);
}

export async function fetchAverageCompanyBookingForMonthandYear(year: number, month: number) {
  return fetchCompanies(year, month, 1);
}

export async function fetchAverageMealsBoughtPerDay(year: number, month: number) {
  return new Promise((resolve, reject) => {
    getAverageMealsBoughtPerDay(year, month)
      .then((results) => {
        results.rows.map((row: { average_meals_per_day: string | null; booking_date: string }) => {
          row.average_meals_per_day = row.average_meals_per_day ? row.average_meals_per_day : "0";
          row.booking_date = toLocalISOString(new Date(row.booking_date));
        });
        
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("Internal Server Error");
      });
  });
}
export async function fetchAverageBreakfastBoughtPerDay(year: number, month: number) {
  return new Promise((resolve, reject) => {
    getAverageBreakfastBoughtPerDay(year, month)
    .then((results) => {
        results.rows.map((row: { average_breakfasts_per_day: string | null; booking_date: string }) => {
          row.average_breakfasts_per_day = row.average_breakfasts_per_day ? row.average_breakfasts_per_day : "0";
          row.booking_date = toLocalISOString(new Date(row.booking_date));
        });
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("Internal Server Error");
      });
    });
}
export async function fetchRoomsBookedPerDayQuarter(year: string, quarter: string) {
  return fetchBookings(Number(year), (Number(quarter) - 1) * 3 + 1, 3);
}

export async function fetchAverageCompanyBookingForQuarterandYear(year: string, quarter: string) {
  return fetchCompanies(Number(year), (Number(quarter) - 1) * 3 + 1, 3);
}

export async function fetchAverageMealsBoughtPerDayQuarter(year: string, quarter: string) {
  return new Promise((resolve, reject) => {
    getAverageMealsBoughtPerDayQuarter(year, quarter)
    .then((results) => {
      results.rows.map((row: { average_meals_per_day: string | null; booking_date: string }) => {
        row.average_meals_per_day = row.average_meals_per_day ? row.average_meals_per_day : "0";
        row.booking_date = toLocalISOString(new Date(row.booking_date));
      });
      resolve(results.rows);
    })
    .catch((error) => {
      console.log(error);
      reject("Internal Server Error");
    });
  });
}
export async function fetchAverageBreakfastBoughtPerDayQuarter(year: string, quarter: string) {
  return new Promise((resolve, reject) => {
    getAverageBreakfastBoughtPerDayQuarter(year, quarter)
    .then((results) => {
      results.rows.map((row: { average_breakfasts_per_day: string | null; booking_date: string }) => {
        row.average_breakfasts_per_day = row.average_breakfasts_per_day ? row.average_breakfasts_per_day : "0";
        row.booking_date = toLocalISOString(new Date(row.booking_date));
      });
      resolve(results.rows);
    })
    .catch((error) => {
      console.log(error);
      reject("Internal Server Error");
    });
  });
}
export async function fetchRoomsBookedPerDayYear(year: string) {
  return fetchBookings(Number(year), 1, 12);
}

export async function fetchAverageCompanyBookingForYear(year: string) {
  return fetchCompanies(Number(year), 1, 12);
}

export async function fetchAverageMealsBoughtPerDayYear(year: string) {
  return new Promise((resolve, reject) => {
    getAverageMealsBoughtPerDayYear(year)
    .then((results) => {
      results.rows.map((row: { average_meals_per_day: string | null; booking_date: string }) => {
        row.average_meals_per_day = row.average_meals_per_day ? row.average_meals_per_day : "0";
        row.booking_date = toLocalISOString(new Date(row.booking_date));
      });
      resolve(results.rows);
    })
    .catch((error) => {
      console.log(error);
      reject("Internal Server Error");
    });
  });
}
export async function fetchAverageBreakfastBoughtPerDayYear(year: string) {
  return new Promise((resolve, reject) => {
    getAverageBreakfastBoughtPerDayYear(year)
    .then((results) => {
      results.rows.map((row: { average_breakfasts_per_day: string | null; booking_date: string }) => {
        row.average_breakfasts_per_day = row.average_breakfasts_per_day ? row.average_breakfasts_per_day : "0";
        row.booking_date = toLocalISOString(new Date(row.booking_date));
      });
      resolve(results.rows);
    })
    .catch((error) => {
      console.log(error);
      reject("Internal Server Error");
    });
  });
}

function toLocalISOString(date: Date): string {
  const pad = (number: number): string => (number < 10 ? "0" : "") + number;
  
  const year: number = date.getFullYear();
  const month: string = pad(date.getMonth() + 1);
  const day: string = pad(date.getDate());
  const hours: string = pad(date.getHours());
  const minutes: string = pad(date.getMinutes());
  const seconds: string = pad(date.getSeconds());
  const milliseconds: string = (date.getMilliseconds() / 1000).toFixed(3).slice(2, 5);
  
  const timezoneOffset: number = -date.getTimezoneOffset();
  const sign: string = timezoneOffset >= 0 ? "+" : "-";
  const offsetHours: string = pad(Math.floor(Math.abs(timezoneOffset) / 60));
  const offsetMinutes: string = pad(Math.abs(timezoneOffset) % 60);
  
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}.${milliseconds}${sign}${offsetHours}:${offsetMinutes}`;
}

export async function fetchTotalProfitPerDay(year: number, month: number) {
  return new Promise((resolve, reject) => {
    fetchTotalProfitPerDayModel(year, month)
      .then((results) => {
        results.rows.map((row: { order_date: string,profit:string }) => {
          row.order_date = toLocalISOString(new Date(row.order_date));
        });
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("Internal Server Error");
      });
  });
}

export async function fetchTotalProfitPerQuarter(year: number, quarter: number) {
  return new Promise((resolve, reject) => {
    fetchTotalProfitPerQuarterModel(year, quarter)
      .then((results) => {
        results.rows.map((row: { order_date: string,profit:string }) => {
          row.order_date = toLocalISOString(new Date(row.order_date));
        });
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("Internal Server Error");
      });
  });
}
export async function fetchTotalProfitPerYear(year: number) {
  return new Promise((resolve, reject) => {
    fetchTotalProfitPerYearModel(year)
      .then((results) => {
        results.rows.map((row: { order_date: string,profit:string }) => {
          row.order_date = toLocalISOString(new Date(row.order_date));
        });
        resolve(results.rows);
      })
      .catch((error) => {
        console.log(error);
        reject("Internal Server Error");
      });
  });
}