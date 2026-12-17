"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { formatDateLong, formatDateShort, formatPrice } from "@/lib/format";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import { AppointmentDetailModal } from "@/components/admin/appointment-detail-modal";
import type { CalendarAppointment } from "@/lib/calendar";

type Appointment = CalendarAppointment;

const STATUS_FILTERS = [
  { value: "", label: "Todos" },
  { value: "PENDING", label: "Pendientes" },
  { value: "CONFIRMED", label: "Confirmados" },
  { value: "COMPLETED", label: "Completados" },
  { value: "CANCELLED", label: "Cancelados" },
];

const VIEW_FILTERS = [
  { value: "", label: "Activos" },
  { value: "true", label: "Archivados" },
  { value: "all", label: "Todos" },
];

export default function TurnosPage() {
  const [appointments, setAppointments] = useState<Appointment[] | null>(
    null,
  );
  const [dateFilter, setDateFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [viewFilter, setViewFilter] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Appointment | null>(null);

  async function load() {
    const params = new URLSearchParams();
    if (dateFilter) params.set("date", dateFilter);
    if (statusFilter) params.set("status", statusFilter);
    if (viewFilter) params.set("archived", viewFilter);
    const res = await fetch(`/api/admin/appointments?${params}`);
    const data = await res.json();
    setAppointments(data.appointments ?? []);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFilter, statusFilter, viewFilter]);

  async function restoreAppointment(id: string) {
    setUpdatingId(id);
    await fetch(`/api/admin/appointments/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: false }),
    });
    await load();
    setUpdatingId(null);
  }

  async function archiveAppointment(id: string) {
    const ok = confirm(
      "¿Querés eliminar este turno de la lista?\n\nEl turno dejará de mostrarse en tu agenda, pero se conservará en el historial.",
    );
    if (!ok) return;
    setUpdatingId(id);
    await fetch(`/api/admin/appointments/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true }),
    });
    await load();
    setUpdatingId(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-cocoa">Turnos</h1>
        <Link
          href="/admin/turnos/personalizado"
          className="rounded-full bg-gold px-4 py-2 text-sm font-medium text-white hover:bg-gold-dark"
        >
          Crear turno personalizado
        </Link>
      </div>

      <div className="flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-xs text-taupe mb-1">Fecha</label>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="rounded-lg border border-taupe/30 px-3 py-1.5 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs text-taupe mb-1">Estado</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-taupe/30 px-3 py-1.5 text-sm"
          >
            {STATUS_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-taupe mb-1">Mostrar</label>
          <select
            value={viewFilter}
            onChange={(e) => setViewFilter(e.target.value)}
            className="rounded-lg border border-taupe/30 px-3 py-1.5 text-sm"
          >
            {VIEW_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        {dateFilter && (
          <button
            onClick={() => setDateFilter("")}
            className="text-sm text-gold-dark hover:underline"
          >
            Limpiar fecha
          </button>
        )}
      </div>

      {appointments === null ? (
        <p className="text-taupe text-sm">Cargando…</p>
      ) : appointments.length === 0 ? (
        <p className="text-taupe text-sm">No hay turnos para mostrar.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {appointments.map((a) => {
            const clientPhoneKey = a.clientPhone.replace(/\D/g, "");
            return (
              <li key={a.id} className="rounded-xl border border-nude bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-cocoa">
                    {formatDateShort(a.date)} · {a.startTime}–{a.endTime}
                  </p>
                  <StatusBadge status={a.status} />
                </div>

                <div>
                  <p className="text-cocoa font-medium">{a.clientName}</p>
                  <p className="text-sm text-taupe">
                    {a.service?.name ?? "Servicio eliminado"}
                    {a.service && ` · ${formatPrice(a.service.priceCents)}`}
                  </p>
                  {a.notes && (
                    <p className="text-sm text-taupe mt-0.5 italic">&ldquo;{a.notes}&rdquo;</p>
                  )}
                </div>

                {a.packId != null ? (
                  <div className="rounded-lg bg-nude/40 px-3 py-2 text-sm text-taupe">
                    Sesión de pack ·{" "}
                    <Link href={`/admin/packs/${a.packId}`} className="text-gold-dark hover:underline">
                      Ver pago del pack →
                    </Link>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-nude/40 px-3 py-2 text-sm">
                    <span className="text-emerald-700 font-medium">Abonado: {formatPrice(a.paidCents)}</span>
                    {a.balanceCents > 0 ? (
                      <span className="text-orange-600 font-medium">Saldo: {formatPrice(a.balanceCents)}</span>
                    ) : (
                      <span className="text-emerald-700 font-medium">Pagado ✓</span>
                    )}
                  </div>
                )}

                {a.archivedAt ? (
                  <button
                    onClick={() => restoreAppointment(a.id)}
                    disabled={updatingId === a.id}
                    className="w-full rounded-full border border-gold/50 px-3 py-2 text-sm text-gold-dark hover:bg-nude disabled:opacity-50"
                  >
                    Restaurar
                  </button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setSelected(a)}
                      className="rounded-full bg-gold px-3 py-2 text-sm font-medium text-white hover:bg-gold-dark"
                    >
                      Gestionar
                    </button>
                    {clientPhoneKey && (
                      <Link
                        href={`/admin/clientas/${clientPhoneKey}`}
                        className="rounded-full border border-taupe/30 px-3 py-2 text-sm text-taupe hover:border-gold-light text-center"
                      >
                        Ver clienta
                      </Link>
                    )}
                    <a
                      href={buildWhatsAppLink(a.clientPhone, whatsappMessageFor(a))}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="col-span-2 rounded-full border border-emerald-300 px-3 py-2 text-sm text-emerald-700 hover:bg-emerald-50 text-center"
                    >
                      WhatsApp
                    </a>
                    {a.status === "CANCELLED" && (
                      <button
                        onClick={() => archiveAppointment(a.id)}
                        disabled={updatingId === a.id}
                        className="col-span-2 rounded-full border border-red-300 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50"
                      >
                        🗑 Eliminar
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {selected && (
        <AppointmentDetailModal
          appointment={selected}
          onClose={() => setSelected(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}

function whatsappMessageFor(a: Appointment): string {
  const when = `${formatDateLong(a.date)} a las ${a.startTime} hs`;
  const service = a.service?.name ?? "tu turno";

  if (a.status === "CANCELLED") {
    return `Hola ${a.clientName}! Te escribo porque tu turno de ${service} del ${when} quedó cancelado. Si querés reprogramarlo, contame.`;
  }
  return `Hola ${a.clientName}! Te confirmo tu turno de ${service} el ${when}. ¡Te esperamos!`;
}
