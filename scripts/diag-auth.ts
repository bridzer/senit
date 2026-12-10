import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "fs";

function loadEnv(path: string) {
  try {
    const txt = fs.readFileSync(path, "utf8");
    for (const line of txt.split("\n")) {
      const m = line.match(/^\s*([^#=\s]+)\s*=\s*"?([^"\n]*)"?/);
      if (m) {
        const k = m[1].trim();
        let v = m[2].trim();
        // remove trailing quote if present
        if (v.endsWith('"')) v = v.slice(0, -1);
        if (!process.env[k]) process.env[k] = v;
      }
    }
  } catch {}
}
loadEnv("D:/apps/scoredash/.env");
loadEnv("./.env");

const prisma = new PrismaClient();

async function main() {
  const adminEmail = process.env.ADMIN_EMAIL || "";
  const adminPassword = process.env.ADMIN_PASSWORD || "";
  console.log("=== AUTH DIAG (no secrets logged) ===");
  console.log("ADMIN_EMAIL present:", !!adminEmail);
  console.log("ADMIN_EMAIL length:", adminEmail.length);
  console.log("ADMIN_EMAIL lower:", adminEmail.toLowerCase());
  console.log("ADMIN_PASSWORD present:", !!adminPassword, "len:", adminPassword.length);
  console.log("SESSION_SECRET len:", (process.env.SESSION_SECRET||"").length);
  console.log("DATABASE_URL host snippet:", (process.env.DATABASE_URL||"").slice(0, 32));

  try {
    await prisma.$connect();
    console.log("DB connect: OK");
  } catch (e:any) {
    console.log("DB connect: FAIL", e.message.slice(0,200));
    return;
  }

  const emailLower = adminEmail.toLowerCase().trim();
  const byEmail = await prisma.user.findUnique({ where: { email: emailLower } });
  console.log("findUnique by lower email:", byEmail ? `found id=${byEmail.id.slice(0,8)} role=${byEmail.role} isActive=${byEmail.isActive} phone=${byEmail.phoneNumber} hashLen=${byEmail.passwordHash.length} hashPrefix=${byEmail.passwordHash.slice(0,7)}` : "NOT_FOUND");

  // also try raw
  if (adminEmail !== emailLower) {
    const byRaw = await prisma.user.findUnique({ where: { email: adminEmail } }).catch(()=>null);
    console.log("findUnique by raw email:", byRaw ? "found":"NOT_FOUND");
  }
  // findFirst with case-insensitive? not needed
  const allAdmins = await prisma.user.findMany({ where: { role: "ADMIN" }, select: { id:true, email:true, phoneNumber:true, role:true, isActive:true, createdAt:true } });
  console.log("ADMIN users count:", allAdmins.length, allAdmins.map(u=>`${u.email}(${u.role},active=${u.isActive})`).join(" | "));

  const userCount = await prisma.user.count();
  console.log("total users:", userCount);

  if (byEmail && adminPassword) {
    const ok = await bcrypt.compare(adminPassword, byEmail.passwordHash);
    console.log("bcrypt.compare with ADMIN_PASSWORD:", ok ? "MATCH" : "MISMATCH");
    // also test trimmed
    if (!ok) {
      const okTrim = await bcrypt.compare(adminPassword.trim(), byEmail.passwordHash);
      console.log("bcrypt.compare trimmed:", okTrim ? "MATCH":"MISMATCH");
    }
    // check if hash is bcrypt $2a$ or $2b$
    console.log("hash format valid:", byEmail.passwordHash.startsWith("$2a$")||byEmail.passwordHash.startsWith("$2b$") ? "yes":"no");
  }

  // duplicate checks
  const dupEmail = await prisma.user.findMany({ select:{email:true}});
  const emails = dupEmail.map(u=>u.email.toLowerCase());
  const uniq = new Set(emails);
  console.log("duplicate emails (case-insensitive):", emails.length - uniq.size);

  const phones = await prisma.user.findMany({ select:{phoneNumber:true}});
  const phoneSet = new Set(phones.map(p=>p.phoneNumber));
  console.log("duplicate phones:", phones.length - phoneSet.size);

  // test registration duplicate logic: findFirst OR
  if (byEmail) {
    const existing = await prisma.user.findFirst({ where: { OR: [{ email: emailLower }, { phoneNumber: byEmail.phoneNumber }] } });
    console.log("findFirst OR check for admin email/phone:", existing ? "would block duplicate":"would allow");
  }

  await prisma.$disconnect();
}
main().catch(e=>{ console.error(e); process.exit(1); });
