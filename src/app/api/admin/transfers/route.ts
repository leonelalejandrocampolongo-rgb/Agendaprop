import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { mutateDb } from "@/lib/db";
import { badRequest, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { createTransfer, normalizePhone, paidCentsFor, PaymentError } from "@/lib/payments";
import { packPaidCents } from "@/lib/packs";

const targetTypeSchema = z.enum(["APPOINTMENT", "PACK", "CREDIT"]);

const bodySchema = z.object({
  fromType: targetTypeSchema,
  fromId: z.string().min(1),
  toType: targetTypeSchema,
  toId: z.string().min(1),
  amountCents: z.coerce.number().int().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(1000).optional(),
});

/**
 * Traslada saldo ya recibido entre un turno, un pack o el saldo a favor de
 * una clienta. No es un ingreso nuevo: queda un registro permanente de
 * origen y destino, y no se puede trasladar más de lo disponible en el
 * origen (así una misma seña nunca se usa dos veces).
 */
export async function POST(request: NextRequest) {
  if (!(await requireAdminSession())) return unauthorized();

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return badRequest("Datos inválidos", parsed.error.flatten());
  const data = parsed.data;

  const fromId = data.fromType === "CREDIT" ? normalizePhone(data.fromId) : data.fromId;
  const toId = data.toType === "CREDIT" ? normalizePhone(data.toId) : data.toId;

  try {
    const transfer = await mutateDb((db) => {
      const available =
        data.fromType === "PACK" ? packPaidCents(db, fromId) : paidCentsFor(db, data.fromType, fromId);

      return createTransfer(
        db,
        {
          fromType: data.fromType,
          fromId,
          toType: data.toType,
          toId,
          amountCents: data.amountCents,
          date: data.date,
          notes: data.notes,
        },
        available,
      );
    });

    return NextResponse.json({ transfer }, { status: 201 });
  } catch (err) {
    if (err instanceof PaymentError) return badRequest(err.message);
    throw err;
  }
}
