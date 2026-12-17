import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getClientProfile, listClientSummaries, searchClientSummaries } from "@/lib/clients";
import { createTransfer, paidCentsFor, registerPayment } from "@/lib/payments";
import { createManualPack } from "@/lib/packs";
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
    clientName: "Rocío Pérez",
    clientPhone: "11-5555-1234",
    clientEmail: null,
    notes: null,
    status: "CONFIRMED",
    packId: null,
    packSessionNumber: null,
    archivedAt: null,
    depositPaidCents: null,
    priceCentsAtBooking: 4500000,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("listClientSummaries", () => {
  it("agrupa por teléfono normalizado aunque el formato cargado sea distinto", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    db.appointments.push(
      makeAppointment({ serviceId: service.id, clientPhone: "(11) 5555-1234" }),
      makeAppointment({ serviceId: service.id, clientPhone: "1155551234" }),
    );

    const summaries = listClientSummaries(db);
    assert.equal(summaries.length, 1, "los dos turnos son de la misma clienta");
    assert.equal(summaries[0].phone, "1155551234");
  });

  it("suma el saldo pendiente de turnos y packs activos, ignora cancelados", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const paid = makeAppointment({ serviceId: service.id, status: "CONFIRMED" });
    const cancelled = makeAppointment({ serviceId: service.id, status: "CANCELLED", priceCentsAtBooking: 9000000 });
    db.appointments.push(paid, cancelled);
    registerPayment(db, "APPOINTMENT", paid.id, { amountCents: 1000000, date: futureDate(0), method: "CASH" });

    const [summary] = listClientSummaries(db);
    assert.equal(summary.totalBalanceCents, 3500000, "el turno cancelado no debe sumar saldo pendiente");
  });

  it("searchClientSummaries filtra por nombre o por teléfono", () => {
    const db = makeDb([]);
    db.appointments.push(
      makeAppointment({ clientName: "Rocío Pérez", clientPhone: "1155551234" }),
      makeAppointment({ clientName: "Andrea Vitorero", clientPhone: "1139138351" }),
    );

    assert.equal(searchClientSummaries(db, "rocío").length, 1);
    assert.equal(searchClientSummaries(db, "andrea").length, 1);
    assert.equal(searchClientSummaries(db, "5555").length, 1);
    assert.equal(searchClientSummaries(db, "").length, 2);
  });
});

describe("getClientProfile", () => {
  it("devuelve null si no hay ningún turno o pack con ese teléfono", () => {
    const db = makeDb([]);
    assert.equal(getClientProfile(db, "0000000000"), null);
  });

  it("ejemplo del pedido: turno $45.000, seña $22.500, reprogramar y pagar el resto -> PAGADO", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const appointment = makeAppointment({ serviceId: service.id, clientPhone: "1155551234" });
    db.appointments.push(appointment);

    registerPayment(db, "APPOINTMENT", appointment.id, { amountCents: 2250000, date: futureDate(0), method: "TRANSFER", notes: "Seña" });

    let profile = getClientProfile(db, "1155551234")!;
    assert.equal(profile.appointments[0].paidCents, 2250000);
    assert.equal(profile.appointments[0].balanceCents, 2250000);

    // Reprogramar: se muta la misma fila (como hace el PATCH real).
    appointment.date = futureDate(20);
    appointment.startTime = "16:00";

    registerPayment(db, "APPOINTMENT", appointment.id, { amountCents: 2250000, date: futureDate(1), method: "CASH", notes: "Saldo final" });

    profile = getClientProfile(db, "1155551234")!;
    assert.equal(profile.appointments[0].paidCents, 4500000);
    assert.equal(profile.appointments[0].balanceCents, 0);
    assert.equal(profile.statement.pendingCount, 0);
    assert.equal(profile.statement.fullyPaidCount, 1);
  });

  it("agrega turnos y packs de la misma clienta en una sola ficha, sin mezclar sus montos", () => {
    const loose = makeService({ priceCents: 1200000 });
    const packService = makePackService();
    const db = makeDb([loose, packService]);

    const appointment = makeAppointment({ serviceId: loose.id, clientPhone: "1155551234", priceCentsAtBooking: 1200000 });
    db.appointments.push(appointment);
    registerPayment(db, "APPOINTMENT", appointment.id, { amountCents: 600000, date: futureDate(0), method: "CASH" });

    createManualPack(db, packService, {
      serviceId: packService.id,
      clientName: "Rocío Pérez",
      clientPhone: "1155551234",
      sessionsCount: 4,
      totalPriceCents: 13500000,
      status: "ACTIVE",
      initialPayment: { amountCents: 6750000, paymentDate: futureDate(0), method: "TRANSFER" },
    });

    const profile = getClientProfile(db, "1155551234")!;
    assert.equal(profile.appointments.length, 1);
    assert.equal(profile.packs.length, 1);
    assert.equal(profile.appointments[0].balanceCents, 600000);
    assert.equal(profile.packs[0].balanceCents, 6750000);
    assert.equal(profile.statement.totalPendingCents, 600000 + 6750000);
  });

  it("el total abonado histórico no cambia al trasladar saldo entre turnos, cancelados o saldo a favor", () => {
    const service = makeService({ priceCents: 4500000 });
    const db = makeDb([service]);
    const a1 = makeAppointment({ serviceId: service.id, clientPhone: "1155551234", status: "CANCELLED", priceCentsAtBooking: 1200000 });
    const a2 = makeAppointment({ serviceId: service.id, clientPhone: "1155551234", priceCentsAtBooking: 1800000 });
    db.appointments.push(a1, a2);
    registerPayment(db, "APPOINTMENT", a1.id, { amountCents: 600000, date: futureDate(0), method: "CASH" });

    const before = getClientProfile(db, "1155551234")!.statement.totalReceivedCents;
    assert.equal(before, 600000);

    // Trasladar ese mismo dinero: turno cancelado -> saldo a favor -> otro turno.
    let available = paidCentsFor(db, "APPOINTMENT", a1.id);
    createTransfer(db, { fromType: "APPOINTMENT", fromId: a1.id, toType: "CREDIT", toId: "1155551234", amountCents: available, date: futureDate(0) }, available);
    const afterStep1 = getClientProfile(db, "1155551234")!.statement.totalReceivedCents;
    assert.equal(afterStep1, before, "pasar a saldo a favor no debe cambiar el total histórico");

    available = paidCentsFor(db, "CREDIT", "1155551234");
    createTransfer(db, { fromType: "CREDIT", fromId: "1155551234", toType: "APPOINTMENT", toId: a2.id, amountCents: available, date: futureDate(0) }, available);
    const afterStep2 = getClientProfile(db, "1155551234")!.statement.totalReceivedCents;
    assert.equal(afterStep2, before, "aplicarlo a otro turno tampoco debe cambiar el total histórico");
  });

  it("incluye el saldo a favor libre en el estado de cuenta", () => {
    const db = makeDb([]);
    db.appointments.push(makeAppointment({ clientPhone: "1155551234" }));
    registerPayment(db, "CREDIT", "1155551234", { amountCents: 500000, date: futureDate(0), method: "CASH" });

    const profile = getClientProfile(db, "1155551234")!;
    assert.equal(profile.creditCents, 500000);
    assert.equal(profile.statement.freeCreditCents, 500000);
  });
});
