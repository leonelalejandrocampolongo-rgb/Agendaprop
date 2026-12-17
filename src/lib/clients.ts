import type { Appointment, DbShape } from "@/lib/db-types";
import { todayDateString } from "@/lib/availability";
import { packWithProgress, rawPackPaidCents, type PackWithProgress } from "@/lib/packs";
import {
  appointmentPaymentSummary,
  clientCreditCents,
  normalizePhone,
  rawPaidCentsFor,
  resolveAppointmentPriceCents,
} from "@/lib/payments";

export type AppointmentWithMoney = Appointment & {
  service: { id: string; name: string; priceCents: number } | null;
  paidCents: number;
  balanceCents: number;
};

export type ClientSummary = {
  /** Teléfono normalizado (solo dígitos): identidad de la clienta. */
  phone: string;
  /** Teléfono tal como se cargó la última vez (para mostrar/WhatsApp). */
  displayPhone: string;
  name: string;
  email: string | null;
  upcomingCount: number;
  /** Saldo pendiente sumado de todos sus turnos y packs activos. */
  totalBalanceCents: number;
  creditCents: number;
};

export type ClientAccountStatement = {
  /** Total histórico recibido (turnos sueltos + pagos de pack), sin contar devoluciones. */
  totalReceivedCents: number;
  /** Seña/saldo ya aplicado a turnos y packs que todavía no se completaron. */
  appliedToUpcomingCents: number;
  /** Saldo a favor libre, sin asignar a ningún tratamiento. */
  freeCreditCents: number;
  /** Suma de saldos pendientes de todos los tratamientos activos. */
  totalPendingCents: number;
  fullyPaidCount: number;
  pendingCount: number;
};

export type ClientProfile = {
  phone: string;
  displayPhone: string;
  name: string;
  email: string | null;
  appointments: AppointmentWithMoney[];
  packs: PackWithProgress[];
  creditCents: number;
  statement: ClientAccountStatement;
};

function joinService(db: DbShape, appointment: Appointment): AppointmentWithMoney {
  const service = db.services.find((s) => s.id === appointment.serviceId) ?? null;
  const { paidCents, balanceCents } = appointmentPaymentSummary(db, appointment);
  return { ...appointment, service, paidCents, balanceCents };
}

/** Agrupa turnos y packs por teléfono normalizado: no hay una entidad "Cliente" separada en la base. */
export function listClientSummaries(db: DbShape): ClientSummary[] {
  const today = todayDateString();
  const byPhone = new Map<string, ClientSummary>();

  function touch(phone: string, name: string, email: string | null) {
    const key = normalizePhone(phone);
    if (!key) return;
    const existing = byPhone.get(key);
    if (existing) {
      existing.displayPhone = phone;
      existing.name = name;
      if (email) existing.email = email;
    } else {
      byPhone.set(key, {
        phone: key,
        displayPhone: phone,
        name,
        email,
        upcomingCount: 0,
        totalBalanceCents: 0,
        creditCents: 0,
      });
    }
  }

  for (const a of db.appointments) {
    if (a.archivedAt) continue;
    touch(a.clientPhone, a.clientName, a.clientEmail);
  }
  for (const p of db.packs) {
    touch(p.clientPhone, p.clientName, p.clientEmail);
  }

  for (const a of db.appointments) {
    if (a.archivedAt || a.status === "CANCELLED") continue;
    const key = normalizePhone(a.clientPhone);
    const summary = byPhone.get(key);
    if (!summary) continue;
    const { balanceCents } = appointmentPaymentSummary(db, a);
    summary.totalBalanceCents += balanceCents;
    if (a.date >= today && a.status !== "COMPLETED") summary.upcomingCount += 1;
  }
  for (const p of db.packs) {
    if (p.status === "CANCELLED") continue;
    const key = normalizePhone(p.clientPhone);
    const summary = byPhone.get(key);
    if (!summary) continue;
    summary.totalBalanceCents += packWithProgress(db, p).balanceCents;
  }

  for (const summary of byPhone.values()) {
    summary.creditCents = clientCreditCents(db, summary.phone);
  }

  return Array.from(byPhone.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function searchClientSummaries(db: DbShape, query: string): ClientSummary[] {
  const summaries = listClientSummaries(db);
  const q = query.trim().toLowerCase();
  if (!q) return summaries;
  const digits = normalizePhone(query);
  return summaries.filter(
    (s) => s.name.toLowerCase().includes(q) || (digits && s.phone.includes(digits)),
  );
}

/** Ficha completa de una clienta (todo lo que tiene reservado/pagado), o null si ese teléfono no existe. */
export function getClientProfile(db: DbShape, phone: string): ClientProfile | null {
  const key = normalizePhone(phone);
  if (!key) return null;

  const rawAppointments = db.appointments.filter((a) => normalizePhone(a.clientPhone) === key);
  const rawPacks = db.packs.filter((p) => normalizePhone(p.clientPhone) === key);
  if (rawAppointments.length === 0 && rawPacks.length === 0) return null;

  let name = "";
  let displayPhone = phone;
  let email: string | null = null;
  const allByCreatedAt = [
    ...rawAppointments.map((a) => ({ createdAt: a.createdAt, name: a.clientName, phone: a.clientPhone, email: a.clientEmail })),
    ...rawPacks.map((p) => ({ createdAt: p.createdAt, name: p.clientName, phone: p.clientPhone, email: p.clientEmail })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const entry of allByCreatedAt) {
    name = entry.name;
    displayPhone = entry.phone;
    if (entry.email) email = entry.email;
  }

  const appointments = rawAppointments
    .filter((a) => !a.archivedAt)
    .map((a) => joinService(db, a))
    .sort((a, b) => (a.date === b.date ? a.startTime.localeCompare(b.startTime) : a.date.localeCompare(b.date)));

  const packs = rawPacks.map((p) => packWithProgress(db, p));

  const today = todayDateString();
  const activeAppointments = appointments.filter((a) => a.status !== "CANCELLED");
  const activePacks = packs.filter((p) => p.status !== "CANCELLED");

  const totalPendingCents =
    activeAppointments.reduce((sum, a) => sum + a.balanceCents, 0) +
    activePacks.reduce((sum, p) => sum + p.balanceCents, 0);

  const appliedToUpcomingCents =
    activeAppointments
      .filter((a) => a.date >= today && a.status !== "COMPLETED")
      .reduce((sum, a) => sum + a.paidCents, 0) +
    activePacks.filter((p) => p.status !== "COMPLETED").reduce((sum, p) => sum + p.paidCents, 0);

  // Bruto histórico: suma de pagos reales (sin traslados), incluidos los de
  // turnos/packs cancelados que todavía no se trasladaron a otro lado. A
  // diferencia de paidCents/balanceCents, este número no cambia solo por
  // mover saldo de una cuenta a otra — es la plata que la clienta entregó.
  const totalReceivedCents =
    appointments.reduce((sum, a) => sum + rawPaidCentsFor(db, "APPOINTMENT", a.id), 0) +
    packs.reduce((sum, p) => sum + rawPackPaidCents(db, p.id), 0) +
    rawPaidCentsFor(db, "CREDIT", key);

  const fullyPaidCount =
    activeAppointments.filter((a) => a.balanceCents === 0 && resolveAppointmentPriceCents(db, a) > 0).length +
    activePacks.filter((p) => p.balanceCents === 0 && p.totalPriceCents > 0).length;
  const pendingCount =
    activeAppointments.filter((a) => a.balanceCents > 0).length +
    activePacks.filter((p) => p.balanceCents > 0).length;

  const creditCents = clientCreditCents(db, key);

  return {
    phone: key,
    displayPhone,
    name,
    email,
    appointments,
    packs,
    creditCents,
    statement: {
      totalReceivedCents,
      appliedToUpcomingCents,
      freeCreditCents: creditCents,
      totalPendingCents,
      fullyPaidCount,
      pendingCount,
    },
  };
}
