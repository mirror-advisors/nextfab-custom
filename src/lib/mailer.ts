// Outgoing email. No provider is connected yet (handover: "No email is sent today").
//
// On a developer's machine, emails are printed to the server console so flows like
// portal sign-in can be tested end to end. In production nothing is printed (Vercel logs
// would then hold sign-in codes); mailConfigured() is false and callers must fail closed.
// To go live, implement sendEmail() for the chosen provider and set its env vars.
import "server-only";

const PROD = process.env.NODE_ENV === "production";

export type Email = { to: string; subject: string; text: string };

/** True when an email can actually reach the recipient (or the dev console). */
export function mailConfigured() {
  return !PROD;
}

export async function sendEmail(msg: Email): Promise<void> {
  if (!mailConfigured()) throw new Error("Email is not configured.");
  console.log(`\n[mail:dev] To: ${msg.to}\n[mail:dev] Subject: ${msg.subject}\n${msg.text.replace(/^/gm, "[mail:dev] ")}\n`);
}
