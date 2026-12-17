import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AdminAppointmentError, createAdminAppointment } from "@/lib/admin-appointments";
import { appointmentPaidCents } from "@/lib/payments";
import { futureDate, makeDb, makeService } from "./helpers";

describe("createAdminAppointment — tratamiento del catálogo", () => {
  it("crea un turno usando precio/duración del servicio, sin tocarlo", () => {
    const service = makeService({ priceCents: 3800000, durationMinutes: 60 });
    const db = makeDb([service]);
    const date = futureDate(10);

    const appointment = createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta X",
      clientPhone: "1111111111",
      date,
      startTime: "11:00",
    });

    assert.equal(appointment.serviceId, service.id);
    assert.equal(appointment.endTime, "12:00");
    assert.equal(appointment.priceCentsAtBooking, 3800000);
    assert.equal(appointment.status, "CONFIRMED");
    assert.equal(db.services[0].priceCents, 3800000);
    assert.equal(db.services[0].durationMinutes, 60);
  });

  it("permite pisar precio/duración solo para este turno sin modificar el Service", () => {
    const service = makeService({ priceCents: 3800000, durationMinutes: 60 });
    const db = makeDb([service]);
    const date = futureDate(10);

    const appointment = createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta X",
      clientPhone: "1111111111",
      date,
      startTime: "11:00",
      priceCentsOverride: 5000000,
      durationMinutesOverride: 90,
    });

    assert.equal(appointment.priceCentsAtBooking, 5000000);
    assert.equal(appointment.endTime, "12:30");
    // el servicio del catálogo queda intacto
    assert.equal(db.services[0].priceCents, 3800000);
    assert.equal(db.services[0].durationMinutes, 60);
  });

  it("rechaza un horario que ya está ocupado por otro turno", () => {
    const service = makeService({ durationMinutes: 60 });
    const db = makeDb([service]);
    const date = futureDate(10);

    createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta X",
      clientPhone: "1111111111",
      date,
      startTime: "11:00",
    });

    assert.throws(
      () =>
        createAdminAppointment(db, {
          serviceId: service.id,
          clientName: "Clienta Y",
          clientPhone: "2222222222",
          date,
          startTime: "11:00",
        }),
      (err: unknown) => err instanceof AdminAppointmentError && err.reason === "SLOT_TAKEN",
    );
  });

  it("rechaza un horario que se superpone aunque la duración haya sido pisada", () => {
    const service = makeService({ durationMinutes: 60 });
    const db = makeDb([service]);
    const date = futureDate(10);

    // turno de 11:00 a 12:30 (duración pisada a 90')
    createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta X",
      clientPhone: "1111111111",
      date,
      startTime: "11:00",
      durationMinutesOverride: 90,
    });

    // 12:00 choca con el turno anterior (termina 12:30), aunque la duración
    // configurada del servicio (60') haría pensar que estaba libre a las 12:00
    assert.throws(
      () =>
        createAdminAppointment(db, {
          serviceId: service.id,
          clientName: "Clienta Y",
          clientPhone: "2222222222",
          date,
          startTime: "12:00",
        }),
      (err: unknown) => err instanceof AdminAppointmentError && err.reason === "SLOT_TAKEN",
    );
  });

  it("registra la seña inicial correctamente", () => {
    const service = makeService({ priceCents: 3800000, durationMinutes: 60 });
    const db = makeDb([service]);
    const date = futureDate(10);

    const appointment = createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta X",
      clientPhone: "1111111111",
      date,
      startTime: "11:00",
      depositPaidCents: 1500000,
      depositMethod: "CASH",
    });

    assert.equal(appointmentPaidCents(db, appointment), 1500000);
    assert.equal(db.payments.length, 1);
    assert.equal(db.payments[0].method, "CASH");
  });

  it("no registra ningún pago si no se pasa seña", () => {
    const service = makeService();
    const db = makeDb([service]);
    const appointment = createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta X",
      clientPhone: "1111111111",
      date: futureDate(10),
      startTime: "11:00",
    });

    assert.equal(appointmentPaidCents(db, appointment), 0);
    assert.equal(db.payments.length, 0);
  });

  it("funciona tanto para clienta nueva como para una ya existente (mismo teléfono)", () => {
    const service = makeService();
    const db = makeDb([service]);
    const date = futureDate(10);

    createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta Repetida",
      clientPhone: "11-2222-3333",
      date,
      startTime: "11:00",
    });
    createAdminAppointment(db, {
      serviceId: service.id,
      clientName: "Clienta Repetida",
      clientPhone: "1122223333",
      date,
      startTime: "13:00",
    });

    assert.equal(db.appointments.length, 2);
    assert.equal(db.appointments[0].clientPhone, "11-2222-3333");
    assert.equal(db.appointments[1].clientPhone, "1122223333");
  });

  it("rechaza un servicio inactivo", () => {
    const inactive = makeService({ active: false });
    const db = makeDb([inactive]);
    assert.throws(
      () =>
        createAdminAppointment(db, {
          serviceId: inactive.id,
          clientName: "Clienta X",
          clientPhone: "1111111111",
          date: futureDate(10),
          startTime: "11:00",
        }),
      (err: unknown) => err instanceof AdminAppointmentError && err.reason === "VALIDATION",
    );
  });

  it("rechaza un servicio oculto (tratamiento personalizado interno)", () => {
    const hidden = makeService({ hidden: true });
    const db = makeDb([hidden]);
    assert.throws(
      () =>
        createAdminAppointment(db, {
          serviceId: hidden.id,
          clientName: "Clienta X",
          clientPhone: "1111111111",
          date: futureDate(10),
          startTime: "11:00",
        }),
      (err: unknown) => err instanceof AdminAppointmentError && err.reason === "VALIDATION",
    );
  });
});
