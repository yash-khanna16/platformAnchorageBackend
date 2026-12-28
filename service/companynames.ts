export type CompanyStays = { company: string | null; bookings: number; nights: number };
export type OtherName = { typed: string; company: string };

// Staff type the company on every booking, so one company comes back in several spellings.
// Capitals, spaces, dots, dashes and a "Pvt Ltd" at the end make no difference here:
// "Blue Wave Pvt. Ltd." is "BLUEWAVE".
export function letters(name: string): string {
  return name
    .toUpperCase()
    .replace(/(\bP(VT|RIVATE)\b\W*)?\b(LTD|LIMITED)\b\W*$/, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

// One row per company, most nights first. Spellings that `letters` cannot match, such as a
// slip of the keyboard, are listed in the company_names table (otherNames).
// `typed` keeps every spelling that was counted. A booking without a company has "".
export function mergeCompanies(rows: CompanyStays[], otherNames: OtherName[]) {
  const nameOf = new Map(otherNames.map(({ typed, company }) => [letters(typed), company]));
  const companies = new Map<string, { company: string; bookings: number; nights: number; typed: string[] }>();

  // The spelling staff use most comes first, so that is the one the company is shown under.
  for (const row of [...rows].sort((a, b) => b.bookings - a.bookings)) {
    const typed = (row.company ?? "").trim().replace(/\s+/g, " ");
    const company = nameOf.get(letters(typed)) ?? typed;
    const key = letters(company);
    const known = companies.get(key);
    if (!known) {
      companies.set(key, { company: key && company, bookings: row.bookings, nights: row.nights, typed: [typed] });
      continue;
    }
    known.bookings += row.bookings;
    known.nights += row.nights;
    if (!known.typed.includes(typed)) known.typed.push(typed);
  }
  return [...companies.values()].sort(
    (a, b) => b.nights - a.nights || b.bookings - a.bookings || a.company.localeCompare(b.company)
  );
}
