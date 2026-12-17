import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, mutateDb } from "@/lib/db";
import { badRequest, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { clientCreditCents, normalizePhone, PaymentError, registerPayment } from "@/lib/payments";

const bodySchema = z.object({
  amountCents: z.coerce.number().int().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(["CASH", "TRANSFER", "MERCADOPAGO", "OTHER"]),
  notes: z.string().trim().max(1000).optional(),
});

/** Alta directa de saldo a favor (ej. un excedente que la clienta pagó sin un tratamiento específico todavía). */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ phone: string }> },
) {
  if (!(await requireAdminSession())) return unauthorized();
  const { phone } = await params;

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return badRequest("Datos inválidos", parsed.error.flatten());
  const data = parsed.data;
  const targetId = normalizePhone(phone);

  try {
    await mutateDb((db) =>
      registerPayment(db, "CREDIT", targetId, {
        amountCents: data.amountCents,
        date: data.date,
        method: data.method,
        notes: data.notes,
      }),
    );

    const db = await getDb();
    return NextResponse.json({ creditCents: clientCreditCents(db, targetId) }, { status: 201 });
  } catch (err) {
    if (err instanceof PaymentError) return badRequest(err.message);
    throw err;
  }
}
