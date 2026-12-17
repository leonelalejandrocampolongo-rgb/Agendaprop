"use client";

import { useEffect, useMemo, useState, use as usePromise } from "react";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { formatDateLong, formatPrice } from "@/lib/format";
import { buildWhatsAppLink } from "@/lib/whatsapp";

type AppointmentStatus = "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED";

type AppointmentItem = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  status: AppointmentStatus;
  notes: string | null;
  archivedAt: string | null;
  service: { id: string; name: string; priceCents: number } | null;
  paidCents: number;
  balanceCents: number;
  /** Si no es null, esta sesión pertenece a un pack: su pago se maneja desde el pack. */
  packId: string | null;
};

type PackItem = {
  id: string;
  name: string;
  status: "PENDING" | "ACTIVE" | "COMPLETED" | "CANCELLED";
  sessionsCount: number;
  completedSessions: number;
  totalPriceCents: number;
  paidCents: number;
  balanceCents: number;
};

type ClientProfile = {
  phone: string;
  displayPhone: string;
  name: string;
  email: string | null;
  appointments: AppointmentItem[];
  packs: PackItem[];
  creditCents: number;
  statement: {
    totalReceivedCents: number;
    appliedToUpcomingCents: number;
    freeCreditCents: number;
    totalPendingCents: number;
    fullyPaidCount: number;
    pendingCount: number;
  };
};

type AccountOption = {
  type: "APPOINTMENT" | "PACK" | "CREDIT";
  id: string;
  label: string;
  available: number;
};

const PAYMENT_METHODS = [
  { value: "TRANSFER", label: "Transferencia" },
  { value: "CASH", label: "Efectivo" },
  { value: "MERCADOPAGO", label: "Mercado Pago" },
  { value: "OTHER", label: "Otro" },
];

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function ClientFichaPage({
  params,
}: {
  params: Promise<{ phone: string }>;
}) {
  const { phone } = usePromise(params);

  const [client, setClient] = useState<ClientProfile | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showCreditForm, setShowCreditForm] = useState(false);
  const [creditAmount, setCreditAmount] = useState("");
  const [creditDate, setCreditDate] = useState(todayStr());
  const [creditMethod, setCreditMethod] = useState("CASH");
  const [creditNotes, setCreditNotes] = useState("");

  const [showTransferForm, setShowTransferForm] = useState(false);
  const [transferFrom, setTransferFrom] = useState("");
  const [transferTo, setTransferTo] = useState("");
  const [transferAmount, setTransferAmount] = useState("");
  const [transferDate, setTransferDate] = useState(todayStr());
  const [transferNotes, setTransferNotes] = useState("");

  async function load() {
    const res = await fetch(`/api/admin/clients/${phone}`);
    if (!res.ok) {
      setClient(null);
      return;
    }
    const data = await res.json();
    setClient(data.client);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phone]);

  const originOptions: AccountOption[] = useMemo(() => {
    if (!client) return [];
    const options: AccountOption[] = [];
    for (const a of client.appointments) {
      // Una sesión de pack no tiene saldo propio (se maneja desde el pack).
      // Un turno cancelado con plata abonada sigue siendo un origen válido:
      // es justamente el caso de uso principal de un traslado.
      if (a.packId != null || a.paidCents <= 0) continue;
      const cancelled = a.status === "CANCELLED" ? " (cancelado)" : "";
      options.push({
        type: "APPOINTMENT",
        id: a.id,
        label: `${a.service?.name ?? "Turno"} · ${formatDateLong(a.date)}${cancelled}`,
        available: a.paidCents,
      });
    }
    for (const p of client.packs) {
      if (p.paidCents <= 0) continue;
      const cancelled = p.status === "CANCELLED" ? " (cancelado)" : "";
      options.push({ type: "PACK", id: p.id, label: `${p.name} (pack)${cancelled}`, available: p.paidCents });
    }
    if (client.creditCents > 0) {
      options.push({ type: "CREDIT", id: client.phone, label: "Saldo a favor libre", available: client.creditCents });
    }
    return options;
  }, [client]);

  const destinationOptions: AccountOption[] = useMemo(() => {
    if (!client) return [];
    const options: AccountOption[] = [];
    for (const a of client.appointments) {
      if (a.status === "CANCELLED" || a.packId != null) continue;
      options.push({
        type: "APPOINTMENT",
        id: a.id,
        label: `${a.service?.name ?? "Turno"} · ${formatDateLong(a.date)}`,
        available: a.balanceCents,
      });
    }
    for (const p of client.packs) {
      if (p.status === "CANCELLED") continue;
      options.push({ type: "PACK", id: p.id, label: `${p.name} (pack)`, available: p.balanceCents });
    }
    options.push({ type: "CREDIT", id: client.phone, label: "Saldo a favor (sin asignar)", available: 0 });
    return options;
  }, [client]);

  async function submitCredit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const amount = Number(creditAmount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Ingresá un monto válido.");
      return;
    }
    setBusy(true);
    const res = await fetch(`/api/admin/clients/${phone}/credit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountCents: Math.round(amount * 100),
        date: creditDate,
        method: creditMethod,
        notes: creditNotes.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error || "No se pudo registrar el saldo a favor.");
      return;
    }
    setCreditAmount("");
    setCreditNotes("");
    setShowCreditForm(false);
    await load();
  }

  async function submitTransfer(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!transferFrom || !transferTo) {
      setError("Elegí origen y destino.");
      return;
    }
    if (transferFrom === transferTo) {
      setError("El origen y el destino no pueden ser el mismo.");
      return;
    }
    const amount = Number(transferAmount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Ingresá un monto válido.");
      return;
    }
    const [fromType, fromId] = transferFrom.split("|");
    const [toType, toId] = transferTo.split("|");

    setBusy(true);
    const res = await fetch("/api/admin/transfers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromType,
        fromId,
        toType,
        toId,
        amountCents: Math.round(amount * 100),
        date: transferDate,
        notes: transferNotes.trim() || undefined,
      }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      setError(data?.error || "No se pudo trasladar el saldo.");
      return;
    }
    setTransferFrom("");
    setTransferTo("");
    setTransferAmount("");
    setTransferNotes("");
    setShowTransferForm(false);
    await load();
  }

  function shareStatement() {
    if (!client) return;
    const s = client.statement;
    const lines = [
      `Hola ${client.name}! Te paso tu estado de cuenta:`,
      ``,
      `Total abonado: ${formatPrice(s.totalReceivedCents)}`,
      `Aplicado a próximos turnos/packs: ${formatPrice(s.appliedToUpcomingCents)}`,
    ];
    if (s.freeCreditCents > 0) lines.push(`Saldo a favor disponible: ${formatPrice(s.freeCreditCents)}`);
    lines.push(`Total pendiente de cobro: ${formatPrice(s.totalPendingCents)}`);
    lines.push(``);
    lines.push(
      `${s.fullyPaidCount} tratamiento${s.fullyPaidCount === 1 ? "" : "s"} pagado${s.fullyPaidCount === 1 ? "" : "s"} por completo, ${s.pendingCount} con saldo pendiente.`,
    );
    window.open(buildWhatsAppLink(client.displayPhone, lines.join("\n")), "_blank", "noopener,noreferrer");
  }

  if (client === undefined) {
    return <p className="text-taupe text-sm">Cargando…</p>;
  }
  if (client === null) {
    return (
      <div className="space-y-4">
        <Link href="/admin/clientas" className="text-sm text-gold-dark hover:underline">
          ← Volver a Clientas
        </Link>
        <p className="text-taupe text-sm">No se encontró esta clienta.</p>
      </div>
    );
  }

  const today = todayStr();
  const upcoming = client.appointments.filter((a) => a.date >= today && a.status !== "CANCELLED" && a.status !== "COMPLETED");
  const history = client.appointments.filter((a) => !upcoming.includes(a));

  return (
    <div className="space-y-8 max-w-2xl">
      <div>
        <Link href="/admin/clientas" className="text-sm text-gold-dark hover:underline">
          ← Volver a Clientas
        </Link>
        <h1 className="mt-2 text-xl font-semibold text-cocoa">{client.name}</h1>
        <p className="text-sm text-taupe">
          {client.displayPhone}
          {client.email && ` · ${client.email}`}
        </p>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {/* ESTADO DE CUENTA */}
      <section className="rounded-xl border border-nude bg-white p-5 space-y-4">
        <h2 className="font-medium text-cocoa">Estado de cuenta</h2>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-taupe">Total abonado</p>
            <p className="font-medium text-emerald-700">{formatPrice(client.statement.totalReceivedCents)}</p>
          </div>
          <div>
            <p className="text-xs text-taupe">Pendiente de cobro</p>
            <p className={`font-medium ${client.statement.totalPendingCents > 0 ? "text-orange-600" : "text-emerald-700"}`}>
              {client.statement.totalPendingCents > 0 ? formatPrice(client.statement.totalPendingCents) : "Al día"}
            </p>
          </div>
          <div>
            <p className="text-xs text-taupe">Aplicado a próximos turnos</p>
            <p className="font-medium text-cocoa">{formatPrice(client.statement.appliedToUpcomingCents)}</p>
          </div>
          <div>
            <p className="text-xs text-taupe">Saldo a favor libre</p>
            <p className={`font-medium ${client.statement.freeCreditCents > 0 ? "text-emerald-700" : "text-cocoa"}`}>
              {formatPrice(client.statement.freeCreditCents)}
            </p>
          </div>
        </div>
        <p className="text-xs text-taupe">
          {client.statement.fullyPaidCount} tratamiento{client.statement.fullyPaidCount === 1 ? "" : "s"} pagado{client.statement.fullyPaidCount === 1 ? "" : "s"} por completo ·{" "}
          {client.statement.pendingCount} con saldo pendiente
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            onClick={shareStatement}
            className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            Compartir por WhatsApp
          </button>
          <button
            onClick={() => setShowTransferForm((v) => !v)}
            className="rounded-full border border-taupe/30 px-4 py-2 text-sm text-taupe hover:border-gold-light"
          >
            Trasladar saldo
          </button>
          <button
            onClick={() => setShowCreditForm((v) => !v)}
            className="rounded-full border border-taupe/30 px-4 py-2 text-sm text-taupe hover:border-gold-light"
          >
            Registrar saldo a favor
          </button>
        </div>

        {showCreditForm && (
          <form onSubmit={submitCredit} className="space-y-2 pt-2 border-t border-nude">
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="Monto ($)"
                value={creditAmount}
                onChange={(e) => setCreditAmount(e.target.value)}
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              />
              <input
                type="date"
                value={creditDate}
                onChange={(e) => setCreditDate(e.target.value)}
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              />
              <select
                value={creditMethod}
                onChange={(e) => setCreditMethod(e.target.value)}
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={creditNotes}
              onChange={(e) => setCreditNotes(e.target.value)}
              placeholder="Motivo (opcional, ej: excedente de un pago)"
              className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-gold px-4 py-1.5 text-sm font-medium text-white hover:bg-gold-dark disabled:opacity-60"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setShowCreditForm(false)}
                className="rounded-full border border-taupe/30 px-4 py-1.5 text-sm text-taupe"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {showTransferForm && (
          <form onSubmit={submitTransfer} className="space-y-2 pt-2 border-t border-nude">
            <div>
              <label className="block text-xs text-taupe mb-1">Origen (de dónde sale la plata)</label>
              <select
                value={transferFrom}
                onChange={(e) => setTransferFrom(e.target.value)}
                className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              >
                <option value="">Elegí un origen…</option>
                {originOptions.map((o) => (
                  <option key={`${o.type}|${o.id}`} value={`${o.type}|${o.id}`}>
                    {o.label} — disponible {formatPrice(o.available)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-taupe mb-1">Destino (a qué tratamiento se aplica)</label>
              <select
                value={transferTo}
                onChange={(e) => setTransferTo(e.target.value)}
                className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              >
                <option value="">Elegí un destino…</option>
                {destinationOptions.map((o) => (
                  <option key={`${o.type}|${o.id}`} value={`${o.type}|${o.id}`}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                inputMode="decimal"
                required
                placeholder="Monto a trasladar ($)"
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              />
              <input
                type="date"
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              />
            </div>
            <input
              type="text"
              value={transferNotes}
              onChange={(e) => setTransferNotes(e.target.value)}
              placeholder="Motivo (opcional, ej: canceló y reservó otro tratamiento)"
              className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-gold px-4 py-1.5 text-sm font-medium text-white hover:bg-gold-dark disabled:opacity-60"
              >
                Trasladar
              </button>
              <button
                type="button"
                onClick={() => setShowTransferForm(false)}
                className="rounded-full border border-taupe/30 px-4 py-1.5 text-sm text-taupe"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}
      </section>

      {/* PRÓXIMOS TURNOS */}
      <section className="space-y-3">
        <h2 className="font-medium text-cocoa">Próximos turnos</h2>
        {upcoming.length === 0 ? (
          <p className="text-sm text-taupe">No tiene turnos próximos.</p>
        ) : (
          <ul className="space-y-2">
            {upcoming.map((a) => (
              <AppointmentRow key={a.id} appointment={a} />
            ))}
          </ul>
        )}
      </section>

      {/* PACKS */}
      {client.packs.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-medium text-cocoa">Packs</h2>
          <ul className="space-y-2">
            {client.packs.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/admin/packs/${p.id}`}
                  className="block rounded-xl border border-nude bg-white p-4 hover:border-gold-light"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-cocoa">{p.name}</p>
                    <StatusBadge status={p.status} />
                  </div>
                  <p className="text-sm text-taupe">
                    Progreso: {p.completedSessions}/{p.sessionsCount} sesiones
                  </p>
                  <div className="mt-2 flex items-center justify-between text-sm">
                    <span className="text-emerald-700 font-medium">Abonado: {formatPrice(p.paidCents)}</span>
                    {p.balanceCents > 0 ? (
                      <span className="text-orange-600 font-medium">Saldo: {formatPrice(p.balanceCents)}</span>
                    ) : (
                      <span className="text-emerald-700 font-medium">Pagado ✓</span>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* HISTORIAL */}
      <section className="space-y-3">
        <h2 className="font-medium text-cocoa">Historial de turnos</h2>
        {history.length === 0 ? (
          <p className="text-sm text-taupe">Todavía no tiene turnos realizados.</p>
        ) : (
          <ul className="space-y-2">
            {history.map((a) => (
              <AppointmentRow key={a.id} appointment={a} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function AppointmentRow({ appointment: a }: { appointment: AppointmentItem }) {
  return (
    <li className="rounded-xl border border-nude bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium text-cocoa">
          {formatDateLong(a.date)} · {a.startTime}–{a.endTime}
        </p>
        <StatusBadge status={a.status} />
      </div>
      <p className="text-sm text-taupe">{a.service?.name ?? "Servicio eliminado"}</p>
      {a.packId != null ? (
        <p className="mt-2 text-sm text-taupe">
          Sesión de pack ·{" "}
          <Link href={`/admin/packs/${a.packId}`} className="text-gold-dark hover:underline">
            Ver pago del pack →
          </Link>
        </p>
      ) : (
        <div className="mt-2 flex items-center justify-between text-sm">
          <span className="text-emerald-700 font-medium">Abonado: {formatPrice(a.paidCents)}</span>
          {a.balanceCents > 0 ? (
            <span className="text-orange-600 font-medium">Saldo: {formatPrice(a.balanceCents)}</span>
          ) : (
            <span className="text-emerald-700 font-medium">Pagado ✓</span>
          )}
        </div>
      )}
    </li>
  );
}
