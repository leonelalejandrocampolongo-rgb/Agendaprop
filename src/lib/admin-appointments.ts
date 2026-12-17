import type { Appointment, AppointmentStatus, DbShape, PackPaymentMethod } from "@/lib/db-types";
import { isTimeRangeAvailable, minutesToTime, timeToMinutes } from "@/lib/availability";
import { registerPayment } from "@/lib/payments";

export class AdminAppointmentError extends Error {
  reason: "VALIDATION" | "SLOT_TAKEN";
  constructor(reason: "VALIDATION" | "SLOT_TAKEN", message: string) {
    super(message);
    this.reason = reason;
  }
}

export type CreateAdminAppointmentInput = {
  serviceId: string;
  clientName: string;
  clientPhone: string;
  clientEmail?: string | null;
  date: string;
  startTime: string;
  /** Precio/duración solo para este turno puntual; el Service del catálogo no se toca. */
  priceCentsOverride?: number | null;
  durationMinutesOverride?: number | null;
  status?: AppointmentStatus;
  notes?: string | null;
  depositPaidCents?: number | null;
  depositMethod?: PackPaymentMethod;
};

/**
 * Crea un turno suelto para un tratamiento YA EXISTENTE del catálogo, desde
 * el panel de admin (p. ej. al tocar un horario libre en el Calendario).
 * Permite pisar precio/duración "solo para este turno" sin modificar el
 * Service (misma idea que `priceCentsAtBooking`, ya usado para que los
 * reportes no cambien retroactivamente si después se edita el precio).
 * No usa `isSlotStillAvailable` porque esa función arma su grilla de slots a
 * partir de `service.durationMinutes`: si la duración se pisa para este
 * turno, esa grilla ya no coincide con el horario de fin real que se quiere
 * validar. En su lugar usa `isTimeRangeAvailable`, que valida el rango
 * exacto sin depender de la duración configurada del servicio.
 */
export function createAdminAppointment(db: DbShape, input: CreateAdminAppointmentInput): Appointment {
  const service = db.services.find((s) => s.id === input.serviceId);
  if (!service || !service.active || service.hidden) {
    throw new AdminAppointmentError("VALIDATION", "Tratamiento no encontrado.");
  }
  if (!input.clientName.trim()) {
    throw new AdminAppointmentError("VALIDATION", "Falta el nombre de la clienta.");
  }
  if (!input.clientPhone.trim()) {
    throw new AdminAppointmentError("VALIDATION", "Falta el teléfono de la clienta.");
  }
  if (!input.date || !input.startTime) {
    throw new AdminAppointmentError("VALIDATION", "Elegí fecha y horario.");
  }

  const durationMinutes = input.durationMinutesOverride ?? service.durationMinutes;
  if (durationMinutes <= 0) {
    throw new AdminAppointmentError("VALIDATION", "La duración debe ser mayor a cero.");
  }
  const priceCents = input.priceCentsOverride ?? service.priceCents;
  if (priceCents < 0) {
    throw new AdminAppointmentError("VALIDATION", "El precio no puede ser negativo.");
  }

  const endTime = minutesToTime(timeToMinutes(input.startTime) + durationMinutes);
  if (
    !isTimeRangeAvailable({
      db,
      date: input.date,
      startTime: input.startTime,
      endTime,
      bufferMinutes: service.bufferMinutes,
    })
  ) {
    throw new AdminAppointmentError("SLOT_TAKEN", "Ese horario ya no está disponible, elegí otro.");
  }

  const now = new Date().toISOString();
  const appointment: Appointment = {
    id: crypto.randomUUID(),
    serviceId: service.id,
    date: input.date,
    startTime: input.startTime,
    endTime,
    clientName: input.clientName.trim(),
    clientPhone: input.clientPhone.trim(),
    clientEmail: input.clientEmail?.trim() || null,
    notes: input.notes?.trim() || null,
    status: input.status ?? "CONFIRMED",
    packId: null,
    packSessionNumber: null,
    archivedAt: null,
    depositPaidCents: null,
    priceCentsAtBooking: priceCents,
    createdAt: now,
    updatedAt: now,
  };
  db.appointments.push(appointment);

  if (input.depositPaidCents && input.depositPaidCents > 0) {
    registerPayment(db, "APPOINTMENT", appointment.id, {
      amountCents: input.depositPaidCents,
      date: input.date,
      method: input.depositMethod ?? "TRANSFER",
    });
  }

  return appointment;
}
