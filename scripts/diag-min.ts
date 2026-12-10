import { PrismaClient } from "@prisma/client";
import fs from "fs";
function loadEnv(p:string){
  try{
    const t=fs.readFileSync(p,"utf8");
    for(const line of t.split("\n")){
      const m=line.match(/^\s*([^#=\s]+)\s*=\s*"?([^"\n]*)"?/);
      if(m && !process.env[m[1]]) process.env[m[1]]=m[2].replace(/"$/,"");
    }
  }catch{}
}
loadEnv("D:/apps/scoredash/.env");
const prisma=new PrismaClient();
async function m(){
  console.log("connect test");
  await prisma.$connect();
  console.log("DB OK");
  const admins=await prisma.user.findMany({where:{role:"ADMIN"},select:{email:true,role:true,isActive:true,phoneNumber:true}});
  console.log("admins:",JSON.stringify(admins,null,2));
  const cnt=await prisma.user.count();
  console.log("total",cnt);
  await prisma.$disconnect();
}
m().catch(e=>{console.error(e.message.slice(0,500));process.exit(1)});
