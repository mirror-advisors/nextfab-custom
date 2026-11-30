// Set (or reset) a staff member's console password, e.g. the first manager after going live,
// when nobody can sign in yet to use the Staff page. The password is typed in, never stored in a file.
//   node --env-file=.env.local scripts/set-staff-password.mjs manager@nextfab.com
// Add --create "Full Name" manager   to create the staff account first.
import crypto from "node:crypto";
import readline from "node:readline";
import { createClient } from "@supabase/supabase-js";

const [email, flag, name, role] = process.argv.slice(2);
if (!email) throw new Error("Usage: node --env-file=.env.local scripts/set-staff-password.mjs <email> [--create \"Full Name\" <role>]");
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const ask = (q) => new Promise((res) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.stdoutMuted = true;
  rl._writeToOutput = (s) => rl.output.write(rl.stdoutMuted && !s.startsWith(q) ? "" : s);
  rl.question(q, (a) => { rl.close(); process.stdout.write("\n"); res(a); });
});

const addr = email.trim().toLowerCase();
let { data: staff } = await sb.from("staff").select("id,name,role").eq("email", addr).maybeSingle();
if (!staff && flag === "--create") {
  const ROLES = ["front_desk", "member_services", "manager", "it", "read_only"];
  if (!name || !ROLES.includes(role)) throw new Error(`--create needs a name and a role (${ROLES.join(", ")})`);
  ({ data: staff } = await sb.from("staff").insert({ email: addr, name, role, refund_limit: role === "manager" ? 100000 : 0 }).select("id,name,role").single());
}
if (!staff) throw new Error(`No staff account for ${addr}. Add --create "Full Name" <role> to make one.`);

const pw = await ask(`New password for ${staff.name} (${staff.role}), 12+ characters: `);
if (pw.length < 12) throw new Error("Password must be at least 12 characters.");
if ((await ask("Type it again: ")) !== pw) throw new Error("Passwords don't match.");
const salt = crypto.randomBytes(16);
const hash = `scrypt$${salt.toString("base64")}$${crypto.scryptSync(pw, salt, 64).toString("base64")}`;
const { error } = await sb.from("staff").update({ password_hash: hash, active: true }).eq("id", staff.id);
if (error) throw error;
console.log(`Password set for ${staff.name}. They can sign in at /admin/login.`);
