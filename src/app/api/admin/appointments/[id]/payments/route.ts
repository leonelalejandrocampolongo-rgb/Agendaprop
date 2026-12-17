import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, mutateDb } from "@/lib/db";
import { badRequest, notFound, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { appointmentPaymentSummary, PaymentError, paymentsFor, registerPayment } from "@/lib/payments";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdminSession())) return unauthorized();
  const { id } = await params;
  const db = await getDb();
  return NextResponse.json({ payments: paymentsFor(db, "APPOINTMENT", id) });
}

const bodySchema = z.object({
  amountCents: z.coerce.number().int().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(["CASH", "TRANSFER", "MERCADOPAGO", "OTHER"]),
  notes: z.string().trim().max(1000).optional(),
});

/** Registra un pago nuevo de un turno suelto (se suma a los anteriores, nunca los pisa). */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdminSession())) return unauthorized();
  const { id } = await params;

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return badRequest("Datos inválidos", parsed.error.flatten());
  const data = parsed.data;

  try {
    const appointment = await mutateDb((db) => {
      const existing = db.appointments.find((a) => a.id === id);
      if (!existing) throw new Error("NOT_FOUND");
      registerPayment(db, "APPOINTMENT", id, {
        amountCents: data.amountCents,
        date: data.date,
        method: data.method,
        notes: data.notes,
      });
      return existing;
    });

    const db = await getDb();
    return NextResponse.json(
      { payments: paymentsFor(db, "APPOINTMENT", id), ...appointmentPaymentSummary(db, appointment) },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof Error && err.message === "NOT_FOUND") return notFound("Turno no encontrado");
    if (err instanceof PaymentError) return badRequest(err.message);
    throw err;
  }
}
