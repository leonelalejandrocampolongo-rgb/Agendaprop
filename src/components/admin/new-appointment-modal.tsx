"use client";

import { useEffect, useMemo, useState } from "react";
import { formatDateLong, formatPrice } from "@/lib/format";
import { minutesToTime, timeToMinutes } from "@/lib/availability";

type PaymentMethod = "CASH" | "TRANSFER" | "MERCADOPAGO" | "OTHER";
type Status = "PENDING" | "CONFIRMED";

type Service = {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
  active: boolean;
  hidden: boolean;
  isPack: boolean;
};

type ClientSummary = {
  phone: string;
  displayPhone: string;
  name: string;
  email: string | null;
};

type ClientPack = {
  id: string;
  name: string;
  serviceId: string;
  sessionsCount: number;
  activeSessions: number;
  status: "PENDING" | "ACTIVE" | "COMPLETED" | "CANCELLED";
};

const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "TRANSFER", label: "Transferencia" },
  { value: "CASH", label: "Efectivo" },
  { value: "MERCADOPAGO", label: "Mercado Pago" },
  { value: "OTHER", label: "Otro" },
];

type Mode = "catalogo" | "personalizado" | "pack";

type Props = {
  date: string;
  startTime: string;
  onClose: () => void;
  onCreated: () => void;
};

export function NewAppointmentModal({ date: initialDate, startTime: initialStartTime, onClose, onCreated }: Props) {
  const [services, setServices] = useState<Service[] | null>(null);

  // Clienta
  const [clientQuery, setClientQuery] = useState("");
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [suggestions, setSuggestions] = useState<ClientSummary[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [clientPacks, setClientPacks] = useState<ClientPack[]>([]);

  // Tratamiento
  const [mode, setMode] = useState<Mode>("catalogo");
  const [serviceId, setServiceId] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [durationInput, setDurationInput] = useState("");
  const [customName, setCustomName] = useState("");
  const [packId, setPackId] = useState("");

  // Fecha y horario
  const [date, setDate] = useState(initialDate);
  const [startTime, setStartTime] = useState(initialStartTime);

  // Pagos
  const [depositInput, setDepositInput] = useState("");
  const [depositMethod, setDepositMethod] = useState<PaymentMethod>("TRANSFER");

  // Extra
  const [status, setStatus] = useState<Status>("CONFIRMED");
  const [notes, setNotes] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/services?includeHidden=true")
      .then((r) => r.json())
      .then((data) => {
        const list: Service[] = (data.services ?? []).filter((s: Service) => s.active && !s.hidden);
        setServices(list);
        if (list.length > 0) {
          setServiceId(list[0].id);
          setPriceInput(String(list[0].priceCents / 100));
          setDurationInput(String(list[0].durationMinutes));
        }
      });
  }, []);

  useEffect(() => {
    const q = clientQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    const handle = setTimeout(() => {
      fetch(`/api/admin/clients?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((data) => setSuggestions(data.clients ?? []));
    }, 250);
    return () => clearTimeout(handle);
  }, [clientQuery]);

  const selectedService = useMemo(() => services?.find((s) => s.id === serviceId) ?? null, [services, serviceId]);

  const availablePacks = clientPacks.filter(
    (p) => p.activeSessions < p.sessionsCount && p.status !== "CANCELLED" && p.status !== "COMPLETED",
  );
  const selectedPack = availablePacks.find((p) => p.id === packId) ?? null;

  function selectClient(c: ClientSummary) {
    setClientName(c.name);
    setClientPhone(c.displayPhone);
    setClientEmail(c.email ?? "");
    setClientQuery(c.name);
    setShowSuggestions(false);
    fetch(`/api/admin/clients/${c.phone}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const packs: ClientPack[] = data?.client?.packs ?? [];
        setClientPacks(packs);
        if (mode === "pack" && packs.filter((p) => p.activeSessions < p.sessionsCount).length === 0) {
          setMode("catalogo");
        }
      });
  }

  function onClientQueryChange(value: string) {
    setClientQuery(value);
    setClientName(value);
    setShowSuggestions(true);
    setClientPacks([]);
    if (mode === "pack") setMode("catalogo");
  }

  function selectMode(next: Mode) {
    setMode(next);
    setError(null);
    if (next === "catalogo" && selectedService) {
      setPriceInput(String(selectedService.priceCents / 100));
      setDurationInput(String(selectedService.durationMinutes));
    }
  }

  function onServiceChange(id: string) {
    setServiceId(id);
    const s = services?.find((svc) => svc.id === id);
    if (s) {
      setPriceInput(String(s.priceCents / 100));
      setDurationInput(String(s.durationMinutes));
    }
  }

  const durationMinutes = Number(durationInput.replace(",", ".")) || 0;
  const priceCents = Math.round((Number(priceInput.replace(",", ".")) || 0) * 100);
  const depositCents = Math.round((Number(depositInput.replace(",", ".")) || 0) * 100);
  const balanceCents = Math.max(0, priceCents - depositCents);

  const packServiceDuration =
    selectedPack != null ? services?.find((s) => s.id === selectedPack.serviceId)?.durationMinutes ?? null : null;

  const previewEndTime = useMemo(() => {
    const minutes =
      mode === "pack"
        ? packServiceDuration
        : mode === "catalogo" || mode === "personalizado"
          ? durationMinutes
          : null;
    if (!minutes || !startTime) return null;
    try {
      return minutesToTime(timeToMinutes(startTime) + minutes);
    } catch {
      return null;
    }
  }, [mode, packServiceDuration, durationMinutes, startTime]);

  function validateCommon(): string | null {
    if (!clientName.trim()) return "Falta el nombre de la clienta.";
    if (!clientPhone.trim()) return "Falta el teléfono de la clienta.";
    if (!date || !startTime) return "Elegí fecha y horario.";
    return null;
  }

  async function submit() {
    setError(null);
    const commonError = validateCommon();
    if (commonError) {
      setError(commonError);
      return;
    }

    setSaving(true);
    try {
      if (mode === "pack") {
        if (!selectedPack) {
          setError("Elegí un pack.");
          setSaving(false);
          return;
        }
        const res = await fetch(`/api/admin/packs/${selectedPack.id}/sessions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date, startTime, notes: notes.trim() || undefined }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setError(data?.error || "No se pudo agendar la sesión.");
          setSaving(false);
          return;
        }
      } else if (mode === "personalizado") {
        if (!customName.trim()) {
          setError("Ingresá el nombre del tratamiento.");
          setSaving(false);
          return;
        }
        if (durationMinutes < 5) {
          setError("La duración debe ser de al menos 5 minutos.");
          setSaving(false);
          return;
        }
        const res = await fetch("/api/admin/appointments/custom", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientName: clientName.trim(),
            clientPhone: clientPhone.trim(),
            clientEmail: clientEmail.trim() || undefined,
            treatmentName: customName.trim(),
            durationMinutes,
            isPack: false,
            priceCents,
            date,
            startTime,
            status,
            depositPaidCents: depositCents > 0 ? depositCents : undefined,
            notes: notes.trim() || undefined,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setError(data?.error || "No se pudo crear el turno.");
          setSaving(false);
          return;
        }
      } else {
        if (!serviceId) {
          setError("Elegí un tratamiento.");
          setSaving(false);
          return;
        }
        if (durationMinutes < 5) {
          setError("La duración debe ser de al menos 5 minutos.");
          setSaving(false);
          return;
        }
        const res = await fetch("/api/admin/appointments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serviceId,
            clientName: clientName.trim(),
            clientPhone: clientPhone.trim(),
            clientEmail: clientEmail.trim() || undefined,
            date,
            startTime,
            priceCentsOverride: priceCents,
            durationMinutesOverride: durationMinutes,
            status,
            notes: notes.trim() || undefined,
            depositPaidCents: depositCents > 0 ? depositCents : undefined,
            depositMethod,
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setError(data?.error || "No se pudo crear el turno.");
          setSaving(false);
          return;
        }
      }
      setSaving(false);
      onCreated();
    } catch {
      setSaving(false);
      setError("No se pudo guardar. Probá de nuevo.");
    }
  }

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
          <h2 className="font-semibold text-cocoa">Nuevo turno</h2>
          <p className="text-sm text-taupe text-right">
            {formatDateLong(date)}
            <br />
            {startTime}
            {previewEndTime && ` – ${previewEndTime}`}
          </p>
        </div>

        {/* Clienta */}
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-taupe">Clienta</p>
          <div className="relative">
            <input
              type="text"
              value={clientQuery}
              onChange={(e) => onClientQueryChange(e.target.value)}
              onFocus={() => setShowSuggestions(true)}
              placeholder="Nombre o teléfono"
              className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
            {showSuggestions && suggestions.length > 0 && (
              <ul className="absolute z-10 mt-1 w-full rounded-lg border border-nude bg-white shadow-lg max-h-40 overflow-y-auto">
                {suggestions.map((c) => (
                  <li key={c.phone}>
                    <button
                      type="button"
                      onClick={() => selectClient(c)}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-nude/50"
                    >
                      <span className="font-medium text-cocoa">{c.name}</span>{" "}
                      <span className="text-taupe">· {c.displayPhone}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="tel"
              value={clientPhone}
              onChange={(e) => setClientPhone(e.target.value)}
              placeholder="Teléfono"
              className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
            <input
              type="email"
              value={clientEmail}
              onChange={(e) => setClientEmail(e.target.value)}
              placeholder="Email (opcional)"
              className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Tratamiento */}
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-taupe">Tratamiento</p>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-nude/50 p-1 text-xs">
            <button
              type="button"
              onClick={() => selectMode("catalogo")}
              className={`rounded-md py-1.5 ${mode === "catalogo" ? "bg-white font-medium text-cocoa shadow-sm" : "text-taupe"}`}
            >
              Catálogo
            </button>
            <button
              type="button"
              onClick={() => selectMode("personalizado")}
              className={`rounded-md py-1.5 ${mode === "personalizado" ? "bg-white font-medium text-cocoa shadow-sm" : "text-taupe"}`}
            >
              Personalizado
            </button>
            <button
              type="button"
              disabled={availablePacks.length === 0}
              onClick={() => selectMode("pack")}
              className={`rounded-md py-1.5 disabled:opacity-40 ${mode === "pack" ? "bg-white font-medium text-cocoa shadow-sm" : "text-taupe"}`}
            >
              Sesión de pack
            </button>
          </div>

          {mode === "catalogo" && (
            <div className="space-y-2">
              <select
                value={serviceId}
                onChange={(e) => onServiceChange(e.target.value)}
                className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              >
                {(services ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-taupe mb-1">Precio ($)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-taupe mb-1">Duración (min)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={durationInput}
                    onChange={(e) => setDurationInput(e.target.value)}
                    className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <p className="text-xs text-taupe">Precio y duración son solo para este turno; no modifican el tratamiento del catálogo.</p>
            </div>
          )}

          {mode === "personalizado" && (
            <div className="space-y-2">
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Nombre del tratamiento"
                className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs text-taupe mb-1">Precio ($)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-taupe mb-1">Duración (min)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={durationInput}
                    onChange={(e) => setDurationInput(e.target.value)}
                    className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          {mode === "pack" && (
            <select
              value={packId}
              onChange={(e) => setPackId(e.target.value)}
              className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            >
              <option value="">Elegí un pack…</option>
              {availablePacks.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sessionsCount - p.activeSessions} sin agendar)
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Fecha y horario */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-xs text-taupe mb-1">Fecha</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-taupe mb-1">Horario</label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Pagos */}
        {mode === "pack" ? (
          <p className="rounded-lg bg-nude/50 p-3 text-xs text-taupe">
            El pago de esta sesión se maneja desde la página del pack.
          </p>
        ) : (
          <div className="space-y-2 rounded-lg bg-nude/50 p-3">
            <div className="flex items-center justify-between text-sm">
              <span className="text-taupe">Precio total</span>
              <span className="font-medium text-cocoa">{formatPrice(priceCents)}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                inputMode="decimal"
                value={depositInput}
                onChange={(e) => setDepositInput(e.target.value)}
                placeholder="Seña / abonado ($, opcional)"
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              />
              <select
                value={depositMethod}
                onChange={(e) => setDepositMethod(e.target.value as PaymentMethod)}
                className="rounded-lg border border-taupe/30 px-3 py-2 text-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-taupe">Saldo pendiente</span>
              <span className={`font-medium ${balanceCents > 0 ? "text-orange-600" : "text-emerald-700"}`}>
                {formatPrice(balanceCents)}
              </span>
            </div>
          </div>
        )}

        {/* Extra */}
        {mode !== "pack" && (
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as Status)}
            className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
          >
            <option value="CONFIRMED">Confirmado</option>
            <option value="PENDING">Pendiente de confirmación</option>
          </select>
        )}
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Notas internas (opcional)"
          rows={2}
          className="w-full rounded-lg border border-taupe/30 px-3 py-2 text-sm"
        />

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={submit}
            disabled={saving || services === null}
            className="rounded-full bg-gold px-4 py-2.5 text-sm font-medium text-white hover:bg-gold-dark disabled:opacity-60"
          >
            {saving ? "Guardando…" : "Guardar"}
          </button>
          <button
            onClick={onClose}
            disabled={saving}
            className="rounded-full border border-taupe/30 px-4 py-2.5 text-sm text-taupe disabled:opacity-60"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
