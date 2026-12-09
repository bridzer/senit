import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const items = await prisma.testimonial.findMany({ where: { isPublished: true }, orderBy: { displayOrder: "asc" } });
  return NextResponse.json({ testimonials: items });
}
