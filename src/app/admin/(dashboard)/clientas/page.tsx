"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatPrice } from "@/lib/format";

type ClientSummary = {
  phone: string;
  displayPhone: string;
  name: string;
  email: string | null;
  upcomingCount: number;
  totalBalanceCents: number;
  creditCents: number;
};

export default function ClientasPage() {
  const [query, setQuery] = useState("");
  const [clients, setClients] = useState<ClientSummary[] | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    fetch(`/api/admin/clients?${params}`)
      .then((r) => r.json())
      .then((data) => setClients(data.clients ?? []));
  }, [query]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-cocoa">Clientas</h1>
        <p className="mt-1 text-sm text-taupe">
          Buscá a una clienta para ver en una sola pantalla sus turnos, packs
          y cuánto tiene abonado o pendiente.
        </p>
      </div>

      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Buscar por nombre o teléfono…"
        className="w-full rounded-lg border border-taupe/30 px-4 py-2.5 text-sm"
      />

      {clients === null ? (
        <p className="text-taupe text-sm">Cargando…</p>
      ) : clients.length === 0 ? (
        <p className="text-taupe text-sm">No se encontraron clientas.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {clients.map((c) => (
            <li key={c.phone}>
              <Link
                href={`/admin/clientas/${c.phone}`}
                className="block rounded-xl border border-nude bg-white p-4 hover:border-gold-light"
              >
                <p className="font-medium text-cocoa">{c.name}</p>
                <p className="text-sm text-taupe">{c.displayPhone}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  {c.upcomingCount > 0 && (
                    <span className="rounded-full bg-nude text-cocoa px-2.5 py-0.5 text-xs">
                      {c.upcomingCount} próximo{c.upcomingCount === 1 ? "" : "s"}
                    </span>
                  )}
                  {c.totalBalanceCents > 0 && (
                    <span className="text-orange-600 font-medium">
                      Saldo: {formatPrice(c.totalBalanceCents)}
                    </span>
                  )}
                  {c.creditCents > 0 && (
                    <span className="text-emerald-700 font-medium">
                      A favor: {formatPrice(c.creditCents)}
                    </span>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
