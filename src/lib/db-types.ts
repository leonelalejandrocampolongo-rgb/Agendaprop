export type Service = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  priceCents: number;
  active: boolean;
  /** Si es true, este servicio se vende como pack de varias sesiones. */
  isPack: boolean;
  /** Cantidad de sesiones que incluye el pack. Solo aplica si isPack. */
  packSessionsCount: number | null;
  /** Si es true, no se muestra en el catálogo público ni se puede reservar desde la web (turno personalizado de un solo admin). */
  hidden: boolean;
  /** Margen entre turnos propio de este servicio (0/15/30). Si es null, usa el margen general de Settings. */
  bufferMinutes: number | null;
  createdAt: string;
  updatedAt: string;
};

export type WeeklyAvailability = {
  id: string;
  dayOfWeek: number; // 0 = domingo ... 6 = sábado
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
};

export type BlockedDate = {
  id: string;
  date: string; // "YYYY-MM-DD"
  startTime: string | null; // null = todo el día bloqueado
  endTime: string | null;
  reason: string | null;
};

export type AppointmentStatus =
  | "PENDING"
  | "CONFIRMED"
  | "CANCELLED"
  | "COMPLETED";

export type Appointment = {
  id: string;
  serviceId: string;
  date: string; // "YYYY-MM-DD"
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
  clientName: string;
  clientPhone: string;
  clientEmail: string | null;
  notes: string | null;
  status: AppointmentStatus;
  /** Si esta sesión pertenece a un pack, el id de ese pack. Si no, null. */
  packId: string | null;
  /** Número de sesión dentro del pack (1-based). Solo aplica si packId. */
  packSessionNumber: number | null;
  /** "Eliminado visual": sigue existiendo, pero no se muestra en la lista por defecto. */
  archivedAt: string | null;
  /** Monto ya abonado (opcional, informativo). En centavos. */
  depositPaidCents: number | null;
  /**
   * Precio del servicio congelado al momento de crear el turno, en
   * centavos. Se usa para reportes de ingresos, para que no cambien
   * retroactivamente si después se edita el precio del servicio. Nullable
   * porque los turnos creados antes de este campo no lo tienen.
   */
  priceCentsAtBooking: number | null;
  createdAt: string;
  updatedAt: string;
};

export type Admin = {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  createdAt: string;
};

export type PackStatus = "PENDING" | "ACTIVE" | "COMPLETED" | "CANCELLED";

export type Pack = {
  id: string;
  serviceId: string;
  name: string;
  clientName: string;
  clientPhone: string;
  clientEmail: string | null;
  sessionsCount: number;
  /** Precio total del pack, en centavos. */
  totalPriceCents: number;
  status: PackStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PackPaymentMethod = "CASH" | "TRANSFER" | "MERCADOPAGO" | "OTHER";

/** "REFUND" resta del total abonado (devolución), nunca se borra una fila. */
export type PaymentKind = "PAYMENT" | "REFUND";

export type PackPayment = {
  id: string;
  packId: string;
  amountCents: number;
  paymentDate: string; // "YYYY-MM-DD"
  method: PackPaymentMethod;
  kind: PaymentKind;
  notes: string | null;
  createdAt: string;
  /** Se completa cuando se corrige un pago ya cargado (nunca se borra). */
  editedAt: string | null;
};

/** "CREDIT" = saldo a favor de una clienta, todavía sin asignar a un tratamiento. */
export type PaymentTargetType = "APPOINTMENT" | "CREDIT";

/**
 * Pago de un turno suelto o alta de saldo a favor de una clienta. Reemplaza
 * `Appointment.depositPaidCents` como fuente de verdad: cada pago es una
 * fila nueva que se suma a las anteriores, nunca las pisa.
 */
export type Payment = {
  id: string;
  targetType: PaymentTargetType;
  /** appointmentId, o el teléfono normalizado (solo dígitos) si targetType es CREDIT. */
  targetId: string;
  amountCents: number;
  kind: PaymentKind;
  date: string; // "YYYY-MM-DD"
  method: PackPaymentMethod;
  /** Concepto + referencia de comprobante, en un solo campo de texto libre. */
  notes: string | null;
  createdAt: string;
  editedAt: string | null;
};

export type TransferTargetType = "APPOINTMENT" | "PACK" | "CREDIT";

/**
 * Traslado de dinero ya recibido entre dos "cuentas" (turno, pack o saldo
 * libre de una clienta). Nunca es un ingreso nuevo: solo mueve saldo de un
 * lado a otro, y queda un registro permanente de origen y destino. El saldo
 * disponible de cada cuenta se calcula siempre a partir de estos registros,
 * nunca se guarda aparte.
 */
export type PaymentTransfer = {
  id: string;
  fromType: TransferTargetType;
  fromId: string;
  toType: TransferTargetType;
  toId: string;
  amountCents: number;
  date: string; // "YYYY-MM-DD"
  notes: string | null;
  createdAt: string;
};

export type Settings = {
  /** Margen mínimo obligatorio (en minutos) entre el fin de un turno y el inicio del siguiente. */
  bufferMinutes: number;
  /** Nombre del negocio, mostrado en el hero de la home. */
  businessName: string;
  /** Alias de transferencia para la seña. */
  depositAlias: string;
  /** Titular de la cuenta para la seña. */
  depositAccountHolder: string;
  /** Número de WhatsApp (solo dígitos) donde las clientas mandan el comprobante de la seña. */
  depositWhatsappNumber: string;
  /** Dirección del local, mostrada en el email de turno confirmado. */
  businessAddress: string;
  /** Lema debajo del nombre del negocio, en el hero de la home. */
  heroTagline: string;
  /** Paleta de colores del sitio. */
  colorTheme: "dorado" | "barberia" | "neutro" | "spa";
};

export type DbShape = {
  admins: Admin[];
  services: Service[];
  weeklyAvailability: WeeklyAvailability[];
  blockedDates: BlockedDate[];
  appointments: Appointment[];
  packs: Pack[];
  packPayments: PackPayment[];
  payments: Payment[];
  paymentTransfers: PaymentTransfer[];
  settings: Settings;
};
