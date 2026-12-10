import { z } from "zod";

export const registerSchema = z.object({
  firstName: z.string().trim().min(2).max(50),
  lastName: z.string().trim().min(2).max(50),
  email: z.string().trim().email().max(255).transform((v) => v.toLowerCase().trim()),
  phoneNumber: z.string().trim().min(7).max(20),
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email().optional(),
  phoneNumber: z.string().trim().optional(),
  identifier: z.string().trim().optional(), // email or phone
  password: z.string().min(1),
}).refine((d) => d.email || d.phoneNumber || d.identifier, { message: "Email or phone required", path: ["identifier"] });

export const matchSchema = z.object({
  homeTeam: z.string().trim().min(2).max(100),
  awayTeam: z.string().trim().min(2).max(100),
  leagueName: z.string().trim().max(100).optional().nullable(),
  matchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
  kickoffTime: z.string().regex(/^\d{2}:\d{2}$/, "HH:mm").optional().nullable(),
  prediction: z.string().trim().min(1).max(200),
  odds: z.string().regex(/^\d+(\.\d{1,2})?$/, "Decimal odds").or(z.number()).transform(String),
  matchType: z.enum(["FREE", "PAID"]),
  resultStatus: z.enum(["PENDING", "WON", "LOST", "VOID"]).default("PENDING"),
  homeTeamScore: z.number().int().min(0).nullable().optional(),
  awayTeamScore: z.number().int().min(0).nullable().optional(),
  actualResult: z.string().trim().max(200).optional().nullable(),
  isPublished: z.boolean().default(false),
});

export const planUpdateSchema = z.object({
  price: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  durationHours: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
  description: z.string().max(500).optional().nullable(),
});

export const testimonialSchema = z.object({
  userName: z.string().trim().min(2).max(100),
  testimonial: z.string().trim().min(10).max(2000),
  rating: z.number().int().min(1).max(5).default(5),
  isPublished: z.boolean().default(false),
  displayOrder: z.number().int().min(0).default(0),
});

export const initializePaymentSchema = z.object({
  planId: z.string().uuid(),
  phoneNumber: z.string().trim().min(7).max(20),
});
