import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appointmentPaymentSummary,
  clientCreditCents,
  createTransfer,
  editPackPayment,
  editPayment,
  PaymentError,
  paidCentsFor,
  registerPayment,
  registerRefund,
} from "@/lib/payments";
import { createManualPack, packBalanceCents, packPaidCents, registerPackPayment } from "@/lib/packs";
import type { Appointment } from "@/lib/db-types";
import { futureDate, makeDb, makePackService, makeService } from "./helpers";

function makeAppointment(overrides: Partial<Appointment> = {}): Appointment {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    serviceId: "service-1",
    date: futureDate(5),
    startTime: "10:00",
    endTime: "11:00",
    clientName: "Clienta Test",
    clientPhone: "1155551234",
    clientEmail: null,
    notes: null,
    status: "CONFIRMED",
    packId: null,
    packSessionNumber: null,
    archivedAt: null,
    depositPaidCents: null,
    priceCentsAtBooking: 4500000, // $45.000
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("sesiones de pack no tienen saldo propio", () => {
  it("appointmentPaymentSummary devuelve 0/0 aunque priceCentsAtBooking tenga el precio del pack completo", () => {
    // schedulePackSession congela priceCentsAtBooking = precio del SERVICIO
    // del pack (ej. $135.000 el pack completo), nunca el de una sesión
    // individual. Esto no debe mostrarse como saldo pendiente de la sesión.
    const db = makeDb([]);
    const session = makeAppointment({ packId: "pack-1", packSessionNumber: 1, priceCentsAtBooking: 13500000 });
    db.appointments.push(session);

    const summary = appointmentPaymentSummary(db, session);
    assert.equal(summary.paidCents, 0);
    assert.equal(summary.balanceCents, 0);
  });

  it("rechaza registrar un pago directo sobre una sesión de pack", () => {
    const db = makeDb([]);
    const session = makeAppointment({ packId: "pack-1", packSessionNumber: 1, priceCentsAtBooking: 13500000 });
    db.appointments.push(session);

    assert.throws(
      () => registerPayment(db, "APPOINTMENT", session.id, { amountCents: 100000, date: futureDate(0), method: "CASH" }),
      PaymentError,
    );
  });
});

describe("registerPayment (turno suelto)", () => {
  it("acumula pagos sucesivos en vez de pisarlos", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const appointment = makeAppointment({ serviceId: service.id });
    db.appointments.push(appointment);

    registerPayment(db, "APPOINTMENT", appointment.id, {
      amountCents: 2250000,
      date: futureDate(0),
      method: "TRANSFER",
      notes: "Seña",
    });
    let summary = appointmentPaymentSummary(db, appointment);
    assert.equal(summary.paidCents, 2250000);
    assert.equal(summary.balanceCents, 2250000);

    registerPayment(db, "APPOINTMENT", appointment.id, {
      amountCents: 2250000,
      date: futureDate(1),
      method: "CASH",
      notes: "Saldo",
    });
    summary = appointmentPaymentSummary(db, appointment);
    assert.equal(summary.paidCents, 4500000);
    assert.equal(summary.balanceCents, 0);

    const rows = db.payments.filter((p) => p.targetId === appointment.id);
    assert.equal(rows.length, 2, "cada pago queda como una fila separada, nunca se pisan");
  });

  it("rechaza un pago que supera el saldo pendiente", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const appointment = makeAppointment({ serviceId: service.id });
    db.appointments.push(appointment);

    assert.throws(
      () =>
        registerPayment(db, "APPOINTMENT", appointment.id, {
          amountCents: 5000000,
          date: futureDate(0),
          method: "TRANSFER",
        }),
      PaymentError,
    );
  });

  it("reprogramar (cambiar fecha/horario del mismo turno) conserva el pago sin ningún código nuevo", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const appointment = makeAppointment({ serviceId: service.id, date: futureDate(3), startTime: "09:00" });
    db.appointments.push(appointment);

    registerPayment(db, "APPOINTMENT", appointment.id, {
      amountCents: 2250000,
      date: futureDate(0),
      method: "TRANSFER",
    });

    // Reprogramar = mutar la misma fila de appointment (lo que ya hace el PATCH existente).
    appointment.date = futureDate(10);
    appointment.startTime = "15:00";

    const summary = appointmentPaymentSummary(db, appointment);
    assert.equal(summary.paidCents, 2250000, "la seña sigue asociada al mismo turno tras reprogramarlo");
  });

  it("dos tratamientos distintos de la misma clienta nunca mezclan sus pagos", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const a1 = makeAppointment({ serviceId: service.id, clientPhone: "1155551234" });
    const a2 = makeAppointment({ serviceId: service.id, clientPhone: "1155551234", priceCentsAtBooking: 1200000 });
    db.appointments.push(a1, a2);

    registerPayment(db, "APPOINTMENT", a1.id, { amountCents: 2250000, date: futureDate(0), method: "TRANSFER" });
    registerPayment(db, "APPOINTMENT", a2.id, { amountCents: 600000, date: futureDate(0), method: "CASH" });

    assert.equal(appointmentPaymentSummary(db, a1).paidCents, 2250000);
    assert.equal(appointmentPaymentSummary(db, a2).paidCents, 600000);
  });
});

describe("fallback a depositPaidCents legado", () => {
  it("si no hay filas en el ledger, usa el valor legado del turno", () => {
    const db = makeDb([]);
    const appointment = makeAppointment({ depositPaidCents: 1000000 });
    db.appointments.push(appointment);

    assert.equal(paidCentsFor(db, "APPOINTMENT", appointment.id), 1000000);
  });

  it("en cuanto hay una fila nueva en el ledger, deja de mirar el valor legado", () => {
    const db = makeDb([]);
    const appointment = makeAppointment({ depositPaidCents: 1000000, priceCentsAtBooking: 4500000 });
    db.appointments.push(appointment);

    registerPayment(db, "APPOINTMENT", appointment.id, { amountCents: 500000, date: futureDate(0), method: "CASH" });
    assert.equal(paidCentsFor(db, "APPOINTMENT", appointment.id), 500000);
  });
});

describe("registerRefund", () => {
  it("resta del total abonado sin borrar el pago original", () => {
    const db = makeDb([]);
    const appointment = makeAppointment({ priceCentsAtBooking: 4500000 });
    db.appointments.push(appointment);

    registerPayment(db, "APPOINTMENT", appointment.id, { amountCents: 2250000, date: futureDate(0), method: "TRANSFER" });
    registerRefund(db, "APPOINTMENT", appointment.id, { amountCents: 1000000, date: futureDate(1), method: "TRANSFER", notes: "Devolución parcial" });

    assert.equal(appointmentPaymentSummary(db, appointment).paidCents, 1250000);
    assert.equal(db.payments.length, 2, "ambos movimientos quedan en el historial");
  });

  it("no permite devolver más de lo abonado", () => {
    const db = makeDb([]);
    const appointment = makeAppointment({ priceCentsAtBooking: 4500000 });
    db.appointments.push(appointment);
    registerPayment(db, "APPOINTMENT", appointment.id, { amountCents: 500000, date: futureDate(0), method: "CASH" });

    assert.throws(
      () => registerRefund(db, "APPOINTMENT", appointment.id, { amountCents: 600000, date: futureDate(0), method: "CASH" }),
      PaymentError,
    );
  });
});

describe("editPayment / editPackPayment", () => {
  it("corrige un pago ya cargado y lo marca como editado, sin crear una fila nueva", () => {
    const db = makeDb([]);
    const appointment = makeAppointment({ priceCentsAtBooking: 4500000 });
    db.appointments.push(appointment);
    const payment = registerPayment(db, "APPOINTMENT", appointment.id, {
      amountCents: 2000000,
      date: futureDate(0),
      method: "CASH",
    });

    assert.equal(payment.editedAt, null);
    const edited = editPayment(db, payment.id, { amountCents: 2250000, notes: "Corregido" });
    assert.equal(edited?.amountCents, 2250000);
    assert.ok(edited?.editedAt);
    assert.equal(db.payments.length, 1);
    assert.equal(appointmentPaymentSummary(db, appointment).paidCents, 2250000);
  });

  it("editPackPayment corrige una fila de packPayments existente", () => {
    const service = makePackService();
    const db = makeDb([service]);
    const { pack } = createManualPack(db, service, {
      serviceId: service.id,
      clientName: "Clienta",
      clientPhone: "1111111111",
      sessionsCount: 4,
      totalPriceCents: 13500000,
      status: "ACTIVE",
      initialPayment: { amountCents: 6750000, paymentDate: futureDate(0), method: "TRANSFER" },
    });
    const [payment] = db.packPayments;

    const edited = editPackPayment(db, payment.id, { amountCents: 7000000 });
    assert.equal(edited?.amountCents, 7000000);
    assert.ok(edited?.editedAt);
    assert.equal(packPaidCents(db, pack.id), 7000000);
  });
});

describe("saldo a favor (CREDIT) y traslados", () => {
  it("registrar saldo a favor no tiene tope de monto", () => {
    const db = makeDb([]);
    registerPayment(db, "CREDIT", "1155551234", { amountCents: 500000, date: futureDate(0), method: "CASH", notes: "Excedente" });
    assert.equal(clientCreditCents(db, "1155551234"), 500000);
  });

  it("traslada saldo de un turno a otro: resta del origen y suma en el destino", () => {
    const db = makeDb([]);
    const a1 = makeAppointment({ priceCentsAtBooking: 4500000 });
    const a2 = makeAppointment({ priceCentsAtBooking: 3000000 });
    db.appointments.push(a1, a2);
    registerPayment(db, "APPOINTMENT", a1.id, { amountCents: 2250000, date: futureDate(0), method: "TRANSFER" });

    const available = paidCentsFor(db, "APPOINTMENT", a1.id);
    createTransfer(
      db,
      { fromType: "APPOINTMENT", fromId: a1.id, toType: "APPOINTMENT", toId: a2.id, amountCents: 2250000, date: futureDate(0), notes: "Cliente canceló el turno 1" },
      available,
    );

    assert.equal(appointmentPaymentSummary(db, a1).paidCents, 0);
    assert.equal(appointmentPaymentSummary(db, a2).paidCents, 2250000);
  });

  it("no permite trasladar dos veces la misma seña", () => {
    const db = makeDb([]);
    const a1 = makeAppointment({ priceCentsAtBooking: 4500000 });
    const a2 = makeAppointment({ priceCentsAtBooking: 3000000 });
    const a3 = makeAppointment({ priceCentsAtBooking: 3000000 });
    db.appointments.push(a1, a2, a3);
    registerPayment(db, "APPOINTMENT", a1.id, { amountCents: 2250000, date: futureDate(0), method: "TRANSFER" });

    const available = paidCentsFor(db, "APPOINTMENT", a1.id);
    createTransfer(
      db,
      { fromType: "APPOINTMENT", fromId: a1.id, toType: "APPOINTMENT", toId: a2.id, amountCents: 2250000, date: futureDate(0) },
      available,
    );

    // El saldo disponible en a1 ya bajó a 0: un segundo traslado debe rechazarse.
    const availableAfter = paidCentsFor(db, "APPOINTMENT", a1.id);
    assert.equal(availableAfter, 0);
    assert.throws(
      () =>
        createTransfer(
          db,
          { fromType: "APPOINTMENT", fromId: a1.id, toType: "APPOINTMENT", toId: a3.id, amountCents: 2250000, date: futureDate(0) },
          availableAfter,
        ),
      PaymentError,
    );
  });

  it("un traslado hacia un pack se refleja en su saldo abonado", () => {
    const service = makePackService();
    const db = makeDb([service]);
    const a1 = makeAppointment({ priceCentsAtBooking: 2250000 });
    db.appointments.push(a1);
    registerPayment(db, "APPOINTMENT", a1.id, { amountCents: 2250000, date: futureDate(0), method: "TRANSFER" });

    const { pack } = createManualPack(db, service, {
      serviceId: service.id,
      clientName: "Clienta",
      clientPhone: "1111111111",
      sessionsCount: 4,
      totalPriceCents: 13500000,
      status: "ACTIVE",
    });

    const available = paidCentsFor(db, "APPOINTMENT", a1.id);
    createTransfer(
      db,
      { fromType: "APPOINTMENT", fromId: a1.id, toType: "PACK", toId: pack.id, amountCents: 2250000, date: futureDate(0) },
      available,
    );

    assert.equal(packPaidCents(db, pack.id), 2250000);
    assert.equal(packBalanceCents(pack, packPaidCents(db, pack.id)), 11250000);

    // El saldo ya trasladado no puede volver a usarse para pagar el pack de más.
    assert.throws(
      () =>
        registerPackPayment(db, pack, {
          amountCents: 13500000,
          paymentDate: futureDate(0),
          method: "TRANSFER",
        }),
      /supera/,
    );
  });

  it("trasladar saldo a favor hacia un turno lo aplica igual que un traslado entre turnos", () => {
    const db = makeDb([]);
    const appointment = makeAppointment({ priceCentsAtBooking: 3000000 });
    db.appointments.push(appointment);
    registerPayment(db, "CREDIT", "1155551234", { amountCents: 1000000, date: futureDate(0), method: "CASH" });

    const available = clientCreditCents(db, "1155551234");
    createTransfer(
      db,
      { fromType: "CREDIT", fromId: "1155551234", toType: "APPOINTMENT", toId: appointment.id, amountCents: 1000000, date: futureDate(0) },
      available,
    );

    assert.equal(clientCreditCents(db, "1155551234"), 0);
    assert.equal(appointmentPaymentSummary(db, appointment).paidCents, 1000000);
  });
});
