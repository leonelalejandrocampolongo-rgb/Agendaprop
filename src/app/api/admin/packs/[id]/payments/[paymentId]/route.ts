import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, mutateDb } from "@/lib/db";
import { badRequest, notFound, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { editPackPayment, PaymentError } from "@/lib/payments";
import { packWithProgress } from "@/lib/packs";

const updateSchema = z.object({
  amountCents: z.coerce.number().int().min(1).optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  method: z.enum(["CASH", "TRANSFER", "MERCADOPAGO", "OTHER"]).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

/** Corrige un pago de pack ya cargado. Nunca se borra la fila. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  if (!(await requireAdminSession())) return unauthorized();
  const { id, paymentId } = await params;

  const json = await request.json().catch(() => null);
  const parsed = updateSchema.safeParse(json);
  if (!parsed.success) return badRequest("Datos inválidos", parsed.error.flatten());

  try {
    await mutateDb((db) => {
      const edited = editPackPayment(db, paymentId, parsed.data);
      if (!edited) throw new Error("NOT_FOUND");
    });
  } catch (err) {
    if (err instanceof Error && err.message === "NOT_FOUND") return notFound("Pago no encontrado");
    if (err instanceof PaymentError) return badRequest(err.message);
    throw err;
  }

  const db = await getDb();
  const pack = db.packs.find((p) => p.id === id);
  if (!pack) return notFound("Pack no encontrado");
  const payments = db.packPayments
    .filter((p) => p.packId === id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return NextResponse.json({ pack: packWithProgress(db, pack), payments });
}
