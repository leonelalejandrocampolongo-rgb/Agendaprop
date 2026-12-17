"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { formatDateLong, formatPrice } from "@/lib/format";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import type { CalendarAppointment } from "@/lib/calendar";

type PaymentMethod = "CASH" | "TRANSFER" | "MERCADOPAGO" | "OTHER";

type PaymentRow = {
  id: string;
  amountCents: number;
  kind: "PAYMENT" | "REFUND";
  date: string;
  method: PaymentMethod;
  notes: string | null;
  editedAt: string | null;
};

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "TRANSFER", label: "Transferencia" },
  { value: "CASH", label: "Efectivo" },
  { value: "MERCADOPAGO", label: "Mercado Pago" },
  { value: "OTHER", label: "Otro" },
];

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

type Props = {
  appointment: CalendarAppointment;
  onClose: () => void;
  /** Se llama después de guardar cualquier cambio, para que la vista recargue los turnos (nunca cierra el modal). */
  onChanged: () => void;
};

export function AppointmentDetailModal({ appointment, onClose, onChanged }: Props) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [date, setDate] = useState(appointment.date);
  const [startTime, setStartTime] = useState(appointment.startTime);

  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [paidCents, setPaidCents] = useState(appointment.paidCents);
  const [balanceCents, setBalanceCents] = useState(appointment.balanceCents);

  const [registering, setRegistering] = useState(false);
  const [newAmount, setNewAmount] = useState("");
  const [newDate, setNewDate] = useState(todayStr());
  const [newMethod, setNewMethod] = useState<PaymentMethod>("TRANSFER");
  const [newNotes, setNewNotes] = useState("");
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editMethod, setEditMethod] = useState<PaymentMethod>("TRANSFER");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const isPackSession = appointment.packId != null;

  useEffect(() => {
    // Una sesión de pack no tiene pagos propios: se manejan desde el pack.
    if (isPackSession) return;
    fetch(`/api/admin/appointments/${appointment.id}/payments`)
      .then((r) => r.json())
      .then((data) => setPayments(data.payments ?? []));
  }, [appointment.id, isPackSession]);

  async function patch(body: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/admin/appointments/${appointment.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error || "No se pudo guardar el cambio.");
      return false;
    }
    onChanged();
    return true;
  }

  async function updateStatus(status: CalendarAppointment["status"]) {
    const ok = await patch({ status });
    if (ok) onClose();
  }

  async function saveReschedule() {
    const ok = await patch({ date, startTime });
    if (ok) onClose();
  }

  async function submitNewPayment() {
    const amount = Number(newAmount.replace(",", "."));
    if (!newAmount.trim() || !Number.isFinite(amount) || amount <= 0) {
      setPaymentError("Ingresá un monto válido.");
      return;
    }
    setPaymentError(null);
    setSaving(true);
    const res = await fetch(`/api/admin/appointments/${appointment.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountCents: Math.round(amount * 100),
        date: newDate,
        method: newMethod,
        notes: newNotes.trim() || undefined,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setPaymentError(data?.error || "No se pudo registrar el pago.");
      return;
    }
    const data = await res.json();
    setPayments(data.payments);
    setPaidCents(data.paidCents);
    setBalanceCents(data.balanceCents);
    setNewAmount("");
    setNewNotes("");
    setRegistering(false);
    onChanged();
  }

  function startEdit(p: PaymentRow) {
    setEditingId(p.id);
    setEditAmount(String(p.amountCents / 100));
    setEditDate(p.date);
    setEditMethod(p.method);
    setEditNotes(p.notes ?? "");
    setEditError(null);
  }

  async function saveEdit() {
    const amount = Number(editAmount.replace(",", "."));
    if (!editAmount.trim() || !Number.isFinite(amount) || amount <= 0) {
      setEditError("Ingresá un monto válido.");
      return;
    }
    setEditError(null);
    setSaving(true);
    const res = await fetch(`/api/admin/payments/${editingId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountCents: Math.round(amount * 100),
        date: editDate,
        method: editMethod,
        notes: editNotes.trim() || null,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setEditError(data?.error || "No se pudo guardar el cambio.");
      return;
    }
    const data = await res.json();
    setPayments(data.payments);
    setPaidCents(data.paidCents);
    if (data.balanceCents != null) setBalanceCents(data.balanceCents);
    setEditingId(null);
    onChanged();
  }

  function whatsappMessage(): string {
    const when = `${formatDateLong(appointment.date)} a las ${appointment.startTime} hs`;
    const service = appointment.service?.name ?? "tu turno";
    if (appointment.status === "CANCELLED") {
      return `Hola ${appointment.clientName}! Te escribo porque tu turno de ${service} del ${when} quedó cancelado. Si querés reprogramarlo, contame.`;
    }
    return `Hola ${appointment.clientName}! Te confirmo tu turno de ${service} el ${when}. ¡Te esperamos!`;
  }

  const clientPhoneKey = appointment.clientPhone.replace(/\D/g, "");

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-cocoa/40 px-0 sm:px-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-semibold text-cocoa">{appointment.clientName}</p>
            <p className="text-sm text-taupe">
              {formatDateLong(appointment.date)} · {appointment.startTime}–{appointment.endTime}
            </p>
          </div>
          <StatusBadge status={appointment.status} />
        </div>

        <div className="space-y-1 text-sm text-taupe">
          <p>{appointment.service?.name ?? "Servicio eliminado"}</p>
          {appointment.service && <p>{formatPrice(appointment.service.priceCents)}</p>}
          <p>
            {appointment.clientPhone}
            {appointment.clientEmail && ` · ${appointment.clientEmail}`}
          </p>
          {appointment.notes && <p className="italic">&ldquo;{appointment.notes}&rdquo;</p>}
          {clientPhoneKey && (
            <Link href={`/admin/clientas/${clientPhoneKey}`} className="inline-block text-gold-dark hover:underline">
              Ver clienta →
            </Link>
          )}
        </div>

        {isPackSession ? (
          <div className="rounded-xl bg-nude/50 p-3 text-sm text-taupe">
            Sesión de pack · el pago se maneja desde la página del pack.{" "}
            <Link href={`/admin/packs/${appointment.packId}`} className="text-gold-dark hover:underline">
              Ver pack →
            </Link>
          </div>
        ) : (
          <div className="rounded-xl bg-nude/50 p-3 flex items-center justify-between text-sm">
            <span className="text-emerald-700 font-medium">Abonado: {formatPrice(paidCents)}</span>
            {balanceCents > 0 ? (
              <span className="text-orange-600 font-medium">Saldo: {formatPrice(balanceCents)}</span>
            ) : (
              <span className="text-emerald-700 font-medium">Pagado ✓</span>
            )}
          </div>
        )}

        {!isPackSession && (payments === null ? (
          <p className="text-xs text-taupe">Cargando pagos…</p>
        ) : payments.length > 0 ? (
          <ul className="divide-y divide-nude text-sm rounded-lg border border-nude">
            {payments.map((p) =>
              editingId === p.id ? (
                <li key={p.id} className="p-3 space-y-2 bg-nude/30">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={editAmount}
                      onChange={(e) => setEditAmount(e.target.value)}
                      className="rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
                      placeholder="Monto ($)"
                    />
                    <input
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      className="rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
                    />
                  </div>
                  <select
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value as PaymentMethod)}
                    className="w-full rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Nota / comprobante (opcional)"
                    className="w-full rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={saveEdit}
                      disabled={saving}
                      className="rounded-full bg-gold px-4 py-1.5 text-xs font-medium text-white hover:bg-gold-dark disabled:opacity-60"
                    >
                      Guardar
                    </button>
                    <button
                      onClick={() => setEditingId(null)}
                      className="rounded-full border border-taupe/30 px-4 py-1.5 text-xs text-taupe"
                    >
                      Cancelar
                    </button>
                  </div>
                  {editError && <p className="text-xs text-red-600">{editError}</p>}
                </li>
              ) : (
                <li key={p.id} className="p-3 flex items-center justify-between gap-2">
                  <div>
                    <p className={p.kind === "REFUND" ? "text-red-600" : "text-cocoa"}>
                      {p.kind === "REFUND" ? "− " : ""}
                      {formatPrice(p.amountCents)}
                      {p.editedAt && <span className="text-taupe"> (editado)</span>}
                    </p>
                    <p className="text-xs text-taupe">
                      {formatDateLong(p.date)} · {PAYMENT_METHODS.find((m) => m.value === p.method)?.label}
                      {p.notes && ` · ${p.notes}`}
                    </p>
                  </div>
                  <button
                    onClick={() => startEdit(p)}
                    className="shrink-0 text-xs text-gold-dark hover:underline"
                  >
                    Editar
                  </button>
                </li>
              ),
            )}
          </ul>
        ) : (
          <p className="text-xs text-taupe">Todavía no se registró ningún pago.</p>
        ))}

        {registering ? (
          <div className="space-y-2 rounded-lg bg-nude/50 p-3">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                inputMode="decimal"
                autoFocus
                placeholder="Monto ($)"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                className="rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
              />
              <input
                type="date"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
              />
            </div>
            <select
              value={newMethod}
              onChange={(e) => setNewMethod(e.target.value as PaymentMethod)}
              className="w-full rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="Concepto / comprobante (opcional)"
              className="w-full rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
            />
            <div className="flex gap-2">
              <button
                onClick={submitNewPayment}
                disabled={saving}
                className="rounded-full bg-gold px-4 py-1.5 text-sm font-medium text-white hover:bg-gold-dark disabled:opacity-60"
              >
                Guardar pago
              </button>
              <button
                onClick={() => setRegistering(false)}
                className="rounded-full border border-taupe/30 px-4 py-1.5 text-sm text-taupe"
              >
                Cancelar
              </button>
            </div>
            {paymentError && <p className="text-sm text-red-600">{paymentError}</p>}
          </div>
        ) : rescheduling ? (
          <div className="space-y-2 rounded-lg bg-nude/50 p-3">
            <div className="flex flex-wrap gap-2">
              <div>
                <label className="block text-xs text-taupe mb-1">Nueva fecha</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-taupe mb-1">Nuevo horario</label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="rounded-lg border border-taupe/30 px-2 py-1.5 text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={saveReschedule}
                disabled={saving}
                className="rounded-full bg-gold px-4 py-1.5 text-sm font-medium text-white hover:bg-gold-dark disabled:opacity-60"
              >
                Guardar
              </button>
              <button
                onClick={() => setRescheduling(false)}
                className="rounded-full border border-taupe/30 px-4 py-1.5 text-sm text-taupe"
              >
                Cancelar
              </button>
            </div>
          </div>
        ) : (
          !appointment.archivedAt && (
            <div className="grid grid-cols-2 gap-2">
              <select
                value={appointment.status}
                disabled={saving}
                onChange={(e) => updateStatus(e.target.value as CalendarAppointment["status"])}
                className="col-span-2 rounded-lg border border-taupe/30 px-2 py-2 text-sm disabled:opacity-50"
              >
                <option value="PENDING">Pendiente</option>
                <option value="CONFIRMED">Confirmado</option>
                <option value="COMPLETED">Completado</option>
                <option value="CANCELLED">Cancelado</option>
              </select>
              {!isPackSession && (
                <button
                  onClick={() => setRegistering(true)}
                  disabled={saving}
                  className="rounded-full border border-taupe/30 px-3 py-2 text-sm text-taupe hover:border-gold-light disabled:opacity-50"
                >
                  Registrar pago
                </button>
              )}
              <button
                onClick={() => setRescheduling(true)}
                disabled={saving}
                className={`rounded-full border border-taupe/30 px-3 py-2 text-sm text-taupe hover:border-gold-light disabled:opacity-50 ${isPackSession ? "col-span-2" : ""}`}
              >
                Reprogramar
              </button>
              <a
                href={buildWhatsAppLink(appointment.clientPhone, whatsappMessage())}
                target="_blank"
                rel="noopener noreferrer"
                className="col-span-2 rounded-full border border-emerald-300 px-3 py-2 text-sm text-emerald-700 hover:bg-emerald-50 text-center"
              >
                WhatsApp
              </a>
            </div>
          )
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <button
          onClick={onClose}
          className="w-full rounded-full border border-taupe/30 px-4 py-2 text-sm text-taupe"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
}
