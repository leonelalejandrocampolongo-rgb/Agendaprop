import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, mutateDb } from "@/lib/db";
import { badRequest, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { appointmentPaymentSummary } from "@/lib/payments";
import { AdminAppointmentError, createAdminAppointment } from "@/lib/admin-appointments";

export async function GET(request: NextRequest) {
  if (!(await requireAdminSession())) return unauthorized();

  const date = request.nextUrl.searchParams.get("date");
  // Rango de fechas inclusivo (para vistas de calendario semana/mes). Se
  // ignora si se pasó `date` (filtro de fecha exacta tiene prioridad).
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  const status = request.nextUrl.searchParams.get("status");
  // "true" = solo archivados, "all" = todos, cualquier otro valor (o ausente) = solo no archivados.
  const archived = request.nextUrl.searchParams.get("archived");

  const db = await getDb();
  let appointments = db.appointments;
  if (date) {
    appointments = appointments.filter((a) => a.date === date);
  } else if (from && to) {
    appointments = appointments.filter((a) => a.date >= from && a.date <= to);
  }
  if (status) appointments = appointments.filter((a) => a.status === status);
  if (archived === "true") {
    appointments = appointments.filter((a) => a.archivedAt);
  } else if (archived !== "all") {
    appointments = appointments.filter((a) => !a.archivedAt);
  }

  const withService = appointments
    .map((a) => ({
      ...a,
      service: db.services.find((s) => s.id === a.serviceId) ?? null,
      ...appointmentPaymentSummary(db, a),
    }))
    .sort((a, b) =>
      a.date === b.date
        ? a.startTime.localeCompare(b.startTime)
        : a.date.localeCompare(b.date),
    );

  return NextResponse.json({ appointments: withService });
}

const createSchema = z.object({
  serviceId: z.string().min(1),
  clientName: z.string().trim().min(2),
  clientPhone: z.string().trim().min(6),
  clientEmail: z.union([z.literal(""), z.string().trim().email()]).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  priceCentsOverride: z.coerce.number().int().min(0).optional(),
  durationMinutesOverride: z.coerce.number().int().min(5).max(600).optional(),
  status: z.enum(["PENDING", "CONFIRMED", "CANCELLED", "COMPLETED"]).optional(),
  notes: z.string().trim().max(1000).optional(),
  depositPaidCents: z.coerce.number().int().min(0).optional(),
  depositMethod: z.enum(["CASH", "TRANSFER", "MERCADOPAGO", "OTHER"]).optional(),
});

export async function POST(request: NextRequest) {
  if (!(await requireAdminSession())) return unauthorized();

  const json = await request.json().catch(() => null);
  const parsed = createSchema.safeParse(json);
  if (!parsed.success) return badRequest("Datos inválidos", parsed.error.flatten());
  const data = parsed.data;

  try {
    const appointment = await mutateDb((db) =>
      createAdminAppointment(db, {
        serviceId: data.serviceId,
        clientName: data.clientName,
        clientPhone: data.clientPhone,
        clientEmail: data.clientEmail || null,
        date: data.date,
        startTime: data.startTime,
        priceCentsOverride: data.priceCentsOverride,
        durationMinutesOverride: data.durationMinutesOverride,
        status: data.status,
        notes: data.notes || null,
        depositPaidCents: data.depositPaidCents,
        depositMethod: data.depositMethod,
      }),
    );

    const db = await getDb();
    return NextResponse.json(
      {
        appointment: {
          ...appointment,
          service: db.services.find((s) => s.id === appointment.serviceId) ?? null,
          ...appointmentPaymentSummary(db, appointment),
        },
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof AdminAppointmentError) {
      const status = err.reason === "SLOT_TAKEN" ? 409 : 400;
      return NextResponse.json({ error: err.message }, { status });
    }
    throw err;
  }
}
