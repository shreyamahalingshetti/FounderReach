// Shared anonymous session lookup for AppUser via the httpOnly sid cookie
import { cookies } from "next/headers";
import { db } from "./db";

export const SESSION_COOKIE_NAME = "sid";

export async function getSessionUser() {
  const cookieStore = await cookies();
  const sid = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!sid) return null;

  return db.appUser.findUnique({
    where: { sessionId: sid },
    select: {
      id: true,
      sessionId: true,
      name: true,
      email: true,
      city: true,
      education: true,
      pastCompanies: true,
      skills: true,
      interests: true,
      testSendCount: true,
      testSendDate: true,
    },
  });
}
