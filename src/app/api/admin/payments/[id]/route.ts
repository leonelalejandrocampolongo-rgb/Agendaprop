import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, mutateDb } from "@/lib/db";
import { badRequest, notFound, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { appointmentPaymentSummary, editPayment, paidCentsFor, PaymentError, paymentsFor } from "@/lib/payments";

const updateSchema = z.object({
  amountCents: z.coerce.number().int().min(1).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  method: z.enum(["CASH", "TRANSFER", "MERCADOPAGO", "OTHER"]).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

/** Corrige un pago de turno suelto o de saldo a favor ya cargado. Nunca se borra la fila. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdminSession())) return unauthorized();
  const { id } = await params;

  const json = await request.json().catch(() => null);
  const parsed = updateSchema.safeParse(json);
  if (!parsed.success) return badRequest("Datos inválidos", parsed.error.flatten());

  try {
    const target = await mutateDb((db) => {
      const edited = editPayment(db, id, parsed.data);
      if (!edited) throw new Error("NOT_FOUND");
      return { targetType: edited.targetType, targetId: edited.targetId };
    });

    const db = await getDb();
    const payments = paymentsFor(db, target.targetType, target.targetId);
    const paidCents = paidCentsFor(db, target.targetType, target.targetId);
    let balanceCents: number | null = null;
    if (target.targetType === "APPOINTMENT") {
      const appointment = db.appointments.find((a) => a.id === target.targetId);
      if (appointment) balanceCents = appointmentPaymentSummary(db, appointment).balanceCents;
    }
    return NextResponse.json({ payments, paidCents, balanceCents });
  } catch (err) {
    if (err instanceof Error && err.message === "NOT_FOUND") return notFound("Pago no encontrado");
    if (err instanceof PaymentError) return badRequest(err.message);
    throw err;
  }
}
