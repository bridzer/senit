/**
 * Repair admin: ensures ADMIN_EMAIL/ADMIN_PASSWORD from .env is correctly in DB.
 * Idempotent, preserves other data. Run:  npx tsx scripts/repair-admin.ts
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import fs from "fs";
function loadEnv(p:string){
  try{
    const t=fs.readFileSync(p,"utf8");
    for(const l of t.split("\n")){
      const m=l.match(/^\s*([^#=\s]+)\s*=\s*"?([^"\n]*)"?/);
      if(m && !process.env[m[1]]) process.env[m[1]]=m[2].replace(/"$/,"");
    }
  }catch{}
}
loadEnv("./.env"); loadEnv("D:/apps/scoredash/.env");
const prisma=new PrismaClient();
async function main(){
  const raw=process.env.ADMIN_EMAIL; const pw=process.env.ADMIN_PASSWORD;
  if(!raw||!pw){ console.error("ADMIN_EMAIL/PASSWORD missing"); process.exit(1); }
  const email=raw.toLowerCase().trim();
  console.log("Repairing admin", email.slice(0,2)+"***");
  const hash=await bcrypt.hash(pw,12);
  const existing=await prisma.user.findUnique({ where:{ email }});
  if(existing){
    await prisma.user.update({ where:{ email }, data:{ passwordHash:hash, role:"ADMIN", isActive:true, email }});
    console.log("Updated existing admin hash/role/active");
  } else {
    // also check case-variant old admin that would block unique on create
    const all=await prisma.user.findMany({ where:{ email:{ contains: raw.split("@")[0], mode:"insensitive" as any }}});
    console.log("No exact match, checking case variants:", all.length);
    // try upsert
    try{
      await prisma.user.create({ data:{ firstName:"Admin", lastName:"ScoreDash", email, phoneNumber:"254700000000", passwordHash:hash, role:"ADMIN" }});
      console.log("Created new admin");
    }catch(e:any){
      if(e.code==="P2002"){
        // phone collision or email case collision — find by phone and update
        const byPhone=await prisma.user.findUnique({ where:{ phoneNumber:"254700000000" }});
        if(byPhone){ await prisma.user.update({ where:{ id:byPhone.id }, data:{ email, passwordHash:hash, role:"ADMIN", isActive:true }}); console.log("Fixed via phone collision"); }
        else console.error("Create failed P2002", e.meta);
      } else throw e;
    }
  }
  console.log("Done. Verify: npx tsx scripts/verify-admin.ts");
  await prisma.$disconnect();
}
main().catch(e=>{console.error(e);process.exit(1)});
