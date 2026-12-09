import { NextRequest, NextResponse } from "next/server";
import { verifyKoraWebhookSignature, koraVerifyCharge, isKoraMock } from "@/lib/kora";
import { handleSuccessfulPayment } from "@/lib/payment-helpers";
import { prisma } from "@/lib/prisma";

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const sig = req.headers.get("x-kora-signature") || req.headers.get("x-korapay-signature") || req.headers.get("x-signature");

  const okSig = verifyKoraWebhookSignature(raw, sig);
  if (!okSig && !isKoraMock()) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let body: any;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }

  // Kora payload variations: { data: { reference, status } } or flat
  const data = body.data || body;
  const reference: string | undefined = data.reference || data.payment_reference || body.reference;
  const statusRaw: string | undefined = (data.status || data.payment_status || body.status) as string;
  const amount = data.amount != null ? String(data.amount) : null;
  const currency: string = data.currency || body.currency || "KES";

  if (!reference) return NextResponse.json({ error: "Missing reference" }, { status: 400 });

  const payment = await prisma.payment.findUnique({ where: { reference } });
  if (!payment) return NextResponse.json({ error: "Payment not found" }, { status: 404 });

  // Idempotency
  if (payment.status === "SUCCESSFUL") return NextResponse.json({ ok: true, already: true });

  const isSuccess = statusRaw ? /success/i.test(statusRaw) : true; // mock sends success implicitly
  const isFailed = statusRaw ? /fail|cancel|error/i.test(statusRaw) : false;

  if (isFailed) {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED", providerResponse: body as any } });
    return NextResponse.json({ ok: true, status: "FAILED" });
  }

  if (!isSuccess) {
    // pending etc — acknowledge
    return NextResponse.json({ ok: true, status: statusRaw || "pending" });
  }

  // Before activating, server-side verify with Kora (unless mock)
  if (!isKoraMock()) {
    const verify = await koraVerifyCharge(payment.providerReference || reference);
    if (!verify.ok) {
      await prisma.payment.update({ where: { id: payment.id }, data: { providerResponse: body as any } });
      return NextResponse.json({ error: "Verification failed" }, { status: 502 });
    }
  }

  try {
    await handleSuccessfulPayment(reference, data.provider_reference || payment.providerReference, currency, amount, body);
  } catch (e: any) {
    // Amount mismatch etc — mark failed but don't activate
    if (e.message?.includes("Amount mismatch") || e.message?.includes("Currency mismatch")) {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: "FAILED", providerResponse: body as any } });
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    throw e;
  }

  return NextResponse.json({ ok: true, status: "SUCCESSFUL" });
}
