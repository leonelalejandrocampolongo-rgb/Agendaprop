import type {
  Appointment,
  DbShape,
  Payment,
  PackPayment,
  PackPaymentMethod,
  PaymentKind,
  PaymentTargetType,
  PaymentTransfer,
  TransferTargetType,
} from "@/lib/db-types";

/** Identidad de "clienta": solo dígitos del teléfono, sin agregar una entidad nueva. */
export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, "");
}

/**
 * Precio a usar para un turno suelto: el precio congelado al reservar si
 * existe, o si no (turnos viejos sin ese campo) el precio actual del
 * servicio. Misma resolución que usa `src/lib/revenue.ts` para Contabilidad,
 * pero independiente: este módulo no la importa ni la modifica.
 */
export function resolveAppointmentPriceCents(db: DbShape, appointment: Appointment): number {
  if (appointment.priceCentsAtBooking != null) return appointment.priceCentsAtBooking;
  const service = db.services.find((s) => s.id === appointment.serviceId);
  return service?.priceCents ?? 0;
}

/** Traslados entrantes − salientes para cualquier "cuenta" (turno, pack o saldo a favor). */
export function transfersNetCents(db: DbShape, type: TransferTargetType, id: string): number {
  let net = 0;
  for (const t of db.paymentTransfers) {
    if (t.toType === type && t.toId === id) net += t.amountCents;
    if (t.fromType === type && t.fromId === id) net -= t.amountCents;
  }
  return net;
}

/**
 * Suma bruta de pagos (pagos − devoluciones) para un turno suelto o el
 * saldo a favor de una clienta, SIN sumar traslados. A diferencia de
 * `paidCentsFor`, este número nunca cambia por mover saldo de un lado a
 * otro: representa la plata que realmente entregó la clienta, para un
 * total histórico estable (ver `getClientProfile`).
 */
export function rawPaidCentsFor(db: DbShape, targetType: PaymentTargetType, targetId: string): number {
  return rawTargetPaidCents(db, targetType, targetId);
}

function rawTargetPaidCents(db: DbShape, targetType: PaymentTargetType, targetId: string): number {
  const rows = db.payments.filter((p) => p.targetType === targetType && p.targetId === targetId);
  if (rows.length === 0 && targetType === "APPOINTMENT") {
    // Turno viejo que todavía no tiene filas en el ledger: cae al valor
    // legado de depositPaidCents para no perder lo ya cargado.
    const appointment = db.appointments.find((a) => a.id === targetId);
    return appointment?.depositPaidCents ?? 0;
  }
  return rows.reduce((sum, p) => sum + (p.kind === "REFUND" ? -p.amountCents : p.amountCents), 0);
}

/** Saldo abonado neto (pagos − devoluciones + traslados) de un turno suelto o del saldo a favor de una clienta. */
export function paidCentsFor(db: DbShape, targetType: PaymentTargetType, targetId: string): number {
  return rawTargetPaidCents(db, targetType, targetId) + transfersNetCents(db, targetType, targetId);
}

export function appointmentPaidCents(db: DbShape, appointment: Appointment): number {
  return paidCentsFor(db, "APPOINTMENT", appointment.id);
}

export function appointmentBalanceCents(db: DbShape, appointment: Appointment): number {
  return Math.max(0, resolveAppointmentPriceCents(db, appointment) - appointmentPaidCents(db, appointment));
}

/**
 * Resumen abonado/saldo de un turno suelto, listo para mandar al
 * cliente/UI. Una sesión de pack (packId != null) no tiene saldo propio:
 * su dinero se maneja enteramente a nivel del pack (packPayments), nunca
 * acá — devolver 0/0 evita mostrar el precio del pack completo como si
 * fuera el saldo pendiente de una sola sesión.
 */
export function appointmentPaymentSummary(
  db: DbShape,
  appointment: Appointment,
): { paidCents: number; balanceCents: number } {
  if (appointment.packId != null) return { paidCents: 0, balanceCents: 0 };
  const paidCents = appointmentPaidCents(db, appointment);
  return {
    paidCents,
    balanceCents: Math.max(0, resolveAppointmentPriceCents(db, appointment) - paidCents),
  };
}

/** Dinero disponible a favor de una clienta (teléfono normalizado), todavía sin aplicar a un tratamiento. */
export function clientCreditCents(db: DbShape, phone: string): number {
  return paidCentsFor(db, "CREDIT", normalizePhone(phone));
}

/** Pagos de un turno suelto o del saldo a favor de una clienta, más recientes primero. */
export function paymentsFor(db: DbShape, targetType: PaymentTargetType, targetId: string): Payment[] {
  return db.payments
    .filter((p) => p.targetType === targetType && p.targetId === targetId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export class PaymentError extends Error {}

export type RegisterPaymentInput = {
  amountCents: number;
  date: string;
  method: PackPaymentMethod;
  notes?: string | null;
};

/**
 * Registra un pago nuevo (nunca pisa uno anterior). Si el destino es un
 * turno suelto, rechaza montos que superen el saldo pendiente (mismo
 * criterio que los packs, por consistencia). El saldo a favor (CREDIT) no
 * tiene tope: es plata que la clienta ya entregó sin un tratamiento
 * específico todavía.
 */
export function registerPayment(
  db: DbShape,
  targetType: PaymentTargetType,
  targetId: string,
  input: RegisterPaymentInput,
): Payment {
  if (input.amountCents <= 0) {
    throw new PaymentError("El monto debe ser mayor a cero.");
  }

  if (targetType === "APPOINTMENT") {
    const appointment = db.appointments.find((a) => a.id === targetId);
    if (!appointment) throw new PaymentError("Turno no encontrado.");
    if (appointment.packId != null) {
      throw new PaymentError("Esta sesión pertenece a un pack: registrá el pago desde la página del pack.");
    }
    const { balanceCents } = appointmentPaymentSummary(db, appointment);
    if (input.amountCents > balanceCents) {
      throw new PaymentError("El monto supera el saldo pendiente del turno.");
    }
  }

  const payment: Payment = {
    id: crypto.randomUUID(),
    targetType,
    targetId,
    amountCents: input.amountCents,
    kind: "PAYMENT",
    date: input.date,
    method: input.method,
    notes: input.notes || null,
    createdAt: new Date().toISOString(),
    editedAt: null,
  };
  db.payments.push(payment);

  if (targetType === "APPOINTMENT") {
    const appointment = db.appointments.find((a) => a.id === targetId);
    if (appointment) appointment.updatedAt = new Date().toISOString();
  }

  return payment;
}

/** Registra una devolución (nunca borra el pago original). No puede dejar el neto abonado en negativo. */
export function registerRefund(
  db: DbShape,
  targetType: PaymentTargetType,
  targetId: string,
  input: RegisterPaymentInput,
): Payment {
  if (input.amountCents <= 0) {
    throw new PaymentError("El monto debe ser mayor a cero.");
  }
  const currentlyPaid = paidCentsFor(db, targetType, targetId);
  if (input.amountCents > currentlyPaid) {
    throw new PaymentError("La devolución supera lo abonado para este destino.");
  }

  const payment: Payment = {
    id: crypto.randomUUID(),
    targetType,
    targetId,
    amountCents: input.amountCents,
    kind: "REFUND",
    date: input.date,
    method: input.method,
    notes: input.notes || null,
    createdAt: new Date().toISOString(),
    editedAt: null,
  };
  db.payments.push(payment);
  return payment;
}

export type EditPaymentPatch = Partial<{
  amountCents: number;
  date: string;
  method: PackPaymentMethod;
  notes: string | null;
}>;

/** Corrige un pago ya cargado (monto/fecha/método/nota). Nunca se borra una fila: queda marcada como editada. */
export function editPayment(db: DbShape, paymentId: string, patch: EditPaymentPatch): Payment | null {
  const payment = db.payments.find((p) => p.id === paymentId);
  if (!payment) return null;
  if (patch.amountCents !== undefined) {
    if (patch.amountCents <= 0) throw new PaymentError("El monto debe ser mayor a cero.");
    payment.amountCents = patch.amountCents;
  }
  if (patch.date !== undefined) payment.date = patch.date;
  if (patch.method !== undefined) payment.method = patch.method;
  if (patch.notes !== undefined) payment.notes = patch.notes;
  payment.editedAt = new Date().toISOString();
  return payment;
}

/** Igual que `editPayment`, para una fila de `packPayments`. */
export function editPackPayment(
  db: DbShape,
  paymentId: string,
  patch: Partial<{ amountCents: number; paymentDate: string; method: PackPaymentMethod; notes: string | null }>,
): PackPayment | null {
  const payment = db.packPayments.find((p) => p.id === paymentId);
  if (!payment) return null;
  if (patch.amountCents !== undefined) {
    if (patch.amountCents <= 0) throw new PaymentError("El monto debe ser mayor a cero.");
    payment.amountCents = patch.amountCents;
  }
  if (patch.paymentDate !== undefined) payment.paymentDate = patch.paymentDate;
  if (patch.method !== undefined) payment.method = patch.method;
  if (patch.notes !== undefined) payment.notes = patch.notes;
  payment.editedAt = new Date().toISOString();
  return payment;
}

export type CreateTransferInput = {
  fromType: TransferTargetType;
  fromId: string;
  toType: TransferTargetType;
  toId: string;
  amountCents: number;
  date: string;
  notes?: string | null;
};

/**
 * Traslada saldo ya recibido entre dos "cuentas" (turno, pack o saldo a
 * favor). Rechaza si el monto supera lo disponible en el origen
 * (`availableAtSource`, que calcula quien llama esta función según el tipo
 * de origen) — así una misma seña nunca se puede usar dos veces: en cuanto
 * se traslada, el saldo disponible del origen baja al instante.
 */
export function createTransfer(
  db: DbShape,
  input: CreateTransferInput,
  availableAtSource: number,
): PaymentTransfer {
  if (input.amountCents <= 0) {
    throw new PaymentError("El monto debe ser mayor a cero.");
  }
  if (input.amountCents > availableAtSource) {
    throw new PaymentError("Ese monto supera el saldo disponible en el origen.");
  }

  const transfer: PaymentTransfer = {
    id: crypto.randomUUID(),
    fromType: input.fromType,
    fromId: input.fromId,
    toType: input.toType,
    toId: input.toId,
    amountCents: input.amountCents,
    date: input.date,
    notes: input.notes || null,
    createdAt: new Date().toISOString(),
  };
  db.paymentTransfers.push(transfer);
  return transfer;
}

export type { PaymentKind };
