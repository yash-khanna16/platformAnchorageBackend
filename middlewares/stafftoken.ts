import jwt from "jsonwebtoken";

export type Staff = { email: string; role: string };

// Who a staff login belongs to. Returns null if the login is missing, wrong or expired,
// or if it is a guest's: guest logins never carry a role.
export function staffFromToken(token: unknown): Staff | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET_KEY as string) as Partial<Staff>;
    return decoded.role ? { email: decoded.email ?? "", role: decoded.role } : null;
  } catch {
    return null;
  }
}
