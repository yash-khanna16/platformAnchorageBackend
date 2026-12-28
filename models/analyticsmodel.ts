import pool from "../db";
import { chartBookings, chartDays } from "./staysSql";
import { AverageBreakfastBoughtPerDay, AverageBreakfastBoughtPerQuarter, AverageBreakfastBoughtPerYear, AverageMealsBoughtPerDay, AverageMealsBoughtPerQuarter, AverageMealsBoughtPerYear, fetchTotalProfitPerDayQuery,fetchTotalProfitPerDayQueryForQuarter,fetchTotalProfitPerDayQueryForYear} from "./analyticsqueries";

// Both cover `months` months from `firstMonth` on, up to today.
export async function getChartDays(year: number, firstMonth: number, months: 1 | 3 | 12) {
  return pool.query(chartDays, [year, firstMonth, months]);
}

export async function getChartBookings(year: number, firstMonth: number, months: 1 | 3 | 12) {
  return pool.query(chartBookings, [year, firstMonth, months]);
}

// Spellings that belong to a company but do not look like it.
export async function getCompanyNames() {
  return pool.query("SELECT typed, company FROM company_names");
}

export async function getAverageMealsBoughtPerDay(year:number, month:number) {
  try {
    const result = await pool.query(AverageMealsBoughtPerDay,[year, month]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function getAverageBreakfastBoughtPerDay(year:number, month:number) {
  try {
    const result = await pool.query(AverageBreakfastBoughtPerDay,[year, month]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function getAverageMealsBoughtPerDayQuarter(year:string, quarter:string) {
  try {
    const result = await pool.query(AverageMealsBoughtPerQuarter,[year, quarter]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function getAverageBreakfastBoughtPerDayQuarter(year:string, quarter:string) {
  try {
    const result = await pool.query(AverageBreakfastBoughtPerQuarter,[year, quarter]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function getAverageMealsBoughtPerDayYear(year:string) {
    try {
      const result = await pool.query(AverageMealsBoughtPerYear,[year]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function getAverageBreakfastBoughtPerDayYear(year:string) {
  try {
    const result = await pool.query(AverageBreakfastBoughtPerYear,[year]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function fetchTotalProfitPerDayModel(year:number, month:number) {
  try {
    const result = await pool.query(fetchTotalProfitPerDayQuery,[year, month]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function fetchTotalProfitPerQuarterModel(year:number, quarter:number) {
  try {
    const result = await pool.query(fetchTotalProfitPerDayQueryForQuarter,[year, quarter]);
    return result;
  } catch (error) {
    throw error;
  }
}
export async function fetchTotalProfitPerYearModel(year:number) {
  try {
    const result = await pool.query(fetchTotalProfitPerDayQueryForYear,[year]);
    return result;
  } catch (error) {
    throw error;
  }
}