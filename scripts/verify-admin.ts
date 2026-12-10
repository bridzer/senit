/**
 * Verify admin login without starting the dev server.
 * Uses env vars ADMIN_EMAIL / ADMIN_PASSWORD via process.env only — never logs values.
 * Run:  npx tsx scripts/verify-admin.ts
 */
import { PrismaClient } from "@prisma/client";
import { verifyPassword } from "@/lib/auth";
import fs from "fs";

function loadEnv(p: string) {
  try {
    const txt = fs.readFileSync(p, "utf8");
    for (const line of txt.split("\n")) {
      const m = line.match(/^\s*([^#=\s]+)\s*=\s*"?([^"\n]*)"?/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/"$/, "");
    }
  } catch {}
}
loadEnv("./.env");
loadEnv("D:/apps/scoredash/.env");

const prisma = new PrismaClient();

async function main() {
  const emailRaw = process.env.ADMIN_EMAIL;
  const pw = process.env.ADMIN_PASSWORD;
  if (!emailRaw || !pw) {
    console.error("ADMIN_EMAIL/ADMIN_PASSWORD not set in .env");
    process.exit(1);
  }
  const email = emailRaw.toLowerCase().trim();
  console.log("Checking admin:", email.slice(0,2) + "***@" + email.split("@")[1]);
  const user = await prisma.user.findUnique({ where:{ email }});
  if (!user) {
    console.error("FAIL: admin not found — run: npx prisma db seed");
    process.exit(2);
  }
  console.log(`Found: role=${user.role} isActive=${user.isActive} phone=${user.phoneNumber}`);
  if (!user.isActive) { console.error("FAIL: admin isActive=false"); process.exit(3); }
  if (user.role !== "ADMIN") { console.error(`FAIL: role is ${user.role}, expected ADMIN`); process.exit(4); }
  const ok = await verifyPassword(pw, user.passwordHash);
  console.log("Password verify:", ok ? "MATCH ✓" : "MISMATCH ✗");
  if (!ok) {
    console.error("FAIL: password mismatch — ADMIN_PASSWORD in .env differs from DB hash.");
    console.error("FIX: npx prisma db seed  (now updates hash)  OR  npx tsx scripts/repair-admin.ts");
    process.exit(5);
  }
  console.log("OK: admin can log in. Next: curl http://localhost:3000/api/auth/login");
  await prisma.$disconnect();
}
main().catch(e=>{ console.error(e); process.exit(1); });
