export const DEFAULT_HORA_ABRE = 10;
export const DEFAULT_HORA_FECHA = 24;
export const POLLING_TIMEZONE = "America/Fortaleza";

export function parseOperatingHour(
  raw: string | undefined,
  fallback: number,
  allow24 = false
): number {
  if (!raw || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  const max = allow24 ? 24 : 23;
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) {
    return fallback;
  }
  return parsed;
}

export const HORA_ABRE = parseOperatingHour(
  process.env.NEXT_PUBLIC_HORA_ABRE,
  DEFAULT_HORA_ABRE,
  false
);
export const HORA_FECHA = parseOperatingHour(
  process.env.NEXT_PUBLIC_HORA_FECHA,
  DEFAULT_HORA_FECHA,
  true
);

export const INTERVALO_ATIVO_MS = 10_000;
export const INTERVALO_OCIOSO_MS = 30_000;
export const INTERVALO_LONGO_MS = 60_000;
export const JANELA_MUDANCA_RECENTE_MS = 10 * 60_000;
export const JANELA_OCIOSIDADE_LONGA_MS = 30 * 60_000;
export const MAX_BACKOFF_MS = 60_000;

export const LEADER_LEASE_TTL_MS = 12_000;
export const LEADER_HEARTBEAT_MS = 4_000;

export const POLLING_OVERRIDE_STORAGE_KEY = "ahb_polling_override_until";
export const POLLING_OVERRIDE_DURATION_MS = 2 * 60 * 60 * 1000;

export const PAUSED_OUTSIDE_HOURS_MESSAGE = "Painel pausado fora do horário";

export function formatOperatingHoursLabel(
  horaAbre: number = HORA_ABRE,
  horaFecha: number = HORA_FECHA
): string {
  return `${horaAbre}h às ${horaFecha}h`;
}

/**
 * Verifica se a hora atual no fuso America/Fortaleza está dentro do expediente.
 * Suporta tanto janelas no mesmo dia (ex.: 10h–24h) quanto virando a meia-noite
 * (ex.: abre 17h, fecha 3h -> aberto 17h–23h59 e 00h–02h59).
 */
export function isWithinOperatingHours(
  date: Date = new Date(),
  horaAbre: number = HORA_ABRE,
  horaFecha: number = HORA_FECHA
): boolean {
  const hourStr = new Intl.DateTimeFormat("en-US", {
    timeZone: POLLING_TIMEZONE,
    hour: "numeric",
    hour12: false,
  }).format(date);
  const parsed = Number.parseInt(hourStr, 10);
  const hour = Number.isFinite(parsed) ? parsed % 24 : 0;

  if (horaAbre === horaFecha) {
    return true;
  }
  if (horaAbre < horaFecha) {
    return hour >= horaAbre && hour < horaFecha;
  }
  // Virada de meia-noite (ex.: abre 17, fecha 3)
  return hour >= horaAbre || hour < horaFecha;
}

export function readPollingOverrideUntil(
  storage: PollingStorageLike | null,
  nowMs: number
): number | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(POLLING_OVERRIDE_STORAGE_KEY);
    if (!raw) return null;
    const until = Number.parseInt(raw, 10);
    if (!Number.isFinite(until) || until <= nowMs) {
      storage.removeItem(POLLING_OVERRIDE_STORAGE_KEY);
      return null;
    }
    return until;
  } catch {
    return null;
  }
}

export function writePollingOverrideUntil(
  storage: PollingStorageLike | null,
  untilMs: number
): void {
  if (!storage) return;
  try {
    storage.setItem(POLLING_OVERRIDE_STORAGE_KEY, String(untilMs));
  } catch {
    // Ignora erro de storage
  }
}

export interface AdaptiveIntervalInput {
  hasOpenOrders: boolean;
  lastChangeAtMs: number | null;
  nowMs: number;
  errorCount: number;
  isVisible: boolean;
  withinHours: boolean;
  overrideActive?: boolean;
}

export interface AdaptiveIntervalDecision {
  intervalMs: number | null;
  reason: string;
}

export function computeAdaptiveInterval(
  input: AdaptiveIntervalInput
): AdaptiveIntervalDecision {
  if (!input.withinHours && !input.overrideActive) {
    return {
      intervalMs: null,
      reason: `fora do horário de funcionamento (${formatOperatingHoursLabel()})`,
    };
  }
  if (!input.isVisible) {
    return {
      intervalMs: null,
      reason: "aba oculta",
    };
  }

  let baseMs: number;
  let reason: string;

  if (input.hasOpenOrders) {
    baseMs = INTERVALO_ATIVO_MS;
    reason = "há pedido aberto (RECEBIDO/PREPARANDO/PRONTO)";
  } else if (
    input.lastChangeAtMs !== null &&
    input.nowMs - input.lastChangeAtMs < JANELA_MUDANCA_RECENTE_MS
  ) {
    baseMs = INTERVALO_ATIVO_MS;
    reason = "mudança recente nos últimos 10 min";
  } else if (
    input.lastChangeAtMs !== null &&
    input.nowMs - input.lastChangeAtMs >= JANELA_OCIOSIDADE_LONGA_MS
  ) {
    baseMs = INTERVALO_LONGO_MS;
    reason = "30+ min sem nenhuma mudança";
  } else {
    baseMs = INTERVALO_OCIOSO_MS;
    reason = "tudo parado dentro do horário";
  }

  if (input.overrideActive && !input.withinHours) {
    reason = `${reason} (ligado manualmente por 2h)`;
  }

  if (input.errorCount > 0) {
    const backedOff = Math.min(
      baseMs * Math.pow(2, input.errorCount),
      MAX_BACKOFF_MS
    );
    return {
      intervalMs: backedOff,
      reason: `${reason} (backoff por erro #${input.errorCount})`,
    };
  }

  return { intervalMs: baseMs, reason };
}

export interface PollingStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type PollingBroadcastMessage<T> =
  | {
      type: "DATA";
      senderId: string;
      data: T;
      cursor: string | null;
      hasOpenOrders: boolean;
      lastChangeAtMs: number | null;
      fetchedAt: number;
    }
  | {
      type: "NO_CHANGE";
      senderId: string;
      fetchedAt: number;
      hasOpenOrders?: boolean;
    }
  | {
      type: "REQUEST_REFRESH";
      senderId: string;
      reason: string;
    };

export interface PollingChannelLike<T> {
  postMessage(msg: PollingBroadcastMessage<T>): void;
  subscribe(handler: (msg: PollingBroadcastMessage<T>) => void): () => void;
  close(): void;
}

export type AdaptivePollResult<T> =
  | {
      status: "changed";
      data: T;
      cursor: string | null;
      hasOpenOrders: boolean;
      lastChangeAtMs?: number | null;
    }
  | {
      status: "unchanged";
      hasOpenOrders?: boolean;
    }
  | {
      status: "error";
    };

interface LeaderLease {
  tabId: string;
  expiresAt: number;
}

export class LeaderElector {
  private readonly leaseKey: string;
  readonly tabId: string;
  private readonly storage: PollingStorageLike | null;
  private isCurrentlyLeader = false;

  constructor(
    channelName: string,
    tabId: string,
    storage: PollingStorageLike | null
  ) {
    this.leaseKey = `ahb_polling_leader:${channelName}`;
    this.tabId = tabId;
    this.storage = storage;
  }

  private readLease(): LeaderLease | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(this.leaseKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<LeaderLease>;
      if (
        typeof parsed.tabId === "string" &&
        typeof parsed.expiresAt === "number"
      ) {
        return { tabId: parsed.tabId, expiresAt: parsed.expiresAt };
      }
      return null;
    } catch {
      return null;
    }
  }

  tryAcquireOrRenew(nowMs: number, canLead: boolean): boolean {
    if (!canLead) {
      this.release();
      return false;
    }
    if (!this.storage) {
      this.isCurrentlyLeader = true;
      return true;
    }

    const current = this.readLease();
    if (!current || current.expiresAt <= nowMs || current.tabId === this.tabId) {
      try {
        this.storage.setItem(
          this.leaseKey,
          JSON.stringify({
            tabId: this.tabId,
            expiresAt: nowMs + LEADER_LEASE_TTL_MS,
          })
        );
        const confirmed = this.readLease();
        this.isCurrentlyLeader = confirmed?.tabId === this.tabId;
        return this.isCurrentlyLeader;
      } catch {
        this.isCurrentlyLeader = true;
        return true;
      }
    }

    this.isCurrentlyLeader = false;
    return false;
  }

  release(): void {
    if (!this.storage) {
      this.isCurrentlyLeader = false;
      return;
    }
    const current = this.readLease();
    if (current && current.tabId === this.tabId) {
      try {
        this.storage.removeItem(this.leaseKey);
      } catch {
        // Ignora erro de storage
      }
    }
    this.isCurrentlyLeader = false;
  }

  isLeader(): boolean {
    return this.isCurrentlyLeader;
  }
}

export interface PollingCoordinatorOptions<T> {
  channelName: string;
  tabId: string;
  now?: () => number;
  isVisible: () => boolean;
  isWithinHours?: (date: Date) => boolean;
  storage: PollingStorageLike | null;
  channel: PollingChannelLike<T> | null;
  fetcher: (cursor: string | null) => Promise<AdaptivePollResult<T>>;
  onData: (data: T, meta: { fetchedAt: number; fromBroadcast: boolean }) => void;
  onNoChange?: (meta: { fetchedAt: number; fromBroadcast: boolean }) => void;
  onDecisionChange?: (
    decision: AdaptiveIntervalDecision,
    meta: {
      isLeader: boolean;
      isWithinHours: boolean;
      overrideUntilMs: number | null;
    }
  ) => void;
}

/**
 * Coordenador puro (testável sem DOM) de polling adaptativo + eleição de aba líder
 * + override temporário de 2h fora do horário.
 */
export class TabPollingCoordinator<T> {
  private readonly opts: PollingCoordinatorOptions<T>;
  private readonly elector: LeaderElector;
  private readonly now: () => number;
  private readonly checkWithinHours: (date: Date) => boolean;

  private cursor: string | null = null;
  private hasOpenOrders = false;
  private lastChangeAtMs: number | null = null;
  private errorCount = 0;
  private inFlight = false;
  private lastDecisionKey = "";
  private unsubscribeChannel: (() => void) | null = null;

  constructor(opts: PollingCoordinatorOptions<T>) {
    this.opts = opts;
    this.now = opts.now ?? (() => Date.now());
    this.checkWithinHours = opts.isWithinHours ?? isWithinOperatingHours;
    this.elector = new LeaderElector(opts.channelName, opts.tabId, opts.storage);

    if (opts.channel) {
      this.unsubscribeChannel = opts.channel.subscribe((msg) => {
        if (msg.senderId === opts.tabId) return;

        if (msg.type === "DATA") {
          this.cursor = msg.cursor;
          this.hasOpenOrders = msg.hasOpenOrders;
          if (msg.lastChangeAtMs !== null) {
            this.lastChangeAtMs = msg.lastChangeAtMs;
          }
          this.errorCount = 0;
          this.opts.onData(msg.data, {
            fetchedAt: msg.fetchedAt,
            fromBroadcast: true,
          });
          this.evaluateDecision();
        } else if (msg.type === "NO_CHANGE") {
          if (typeof msg.hasOpenOrders === "boolean") {
            this.hasOpenOrders = msg.hasOpenOrders;
          }
          this.errorCount = 0;
          this.opts.onNoChange?.({
            fetchedAt: msg.fetchedAt,
            fromBroadcast: true,
          });
          this.evaluateDecision();
        } else if (msg.type === "REQUEST_REFRESH") {
          if (this.elector.isLeader()) {
            this.markActivity(this.now());
            void this.pollTick({ force: true, allowOutsideHoursOnce: true });
          }
        }
      });
    }
  }

  getCursor(): string | null {
    return this.cursor;
  }

  isLeader(): boolean {
    return this.elector.isLeader();
  }

  getOverrideUntilMs(): number | null {
    return readPollingOverrideUntil(this.opts.storage, this.now());
  }

  enableOverrideFor(durationMs: number = POLLING_OVERRIDE_DURATION_MS): number {
    const untilMs = this.now() + durationMs;
    writePollingOverrideUntil(this.opts.storage, untilMs);
    this.lastChangeAtMs = this.now();
    this.errorCount = 0;
    this.evaluateDecision();
    return untilMs;
  }

  markActivity(atMs: number = this.now()): void {
    this.lastChangeAtMs = atMs;
    this.errorCount = 0;
    this.evaluateDecision();
  }

  evaluateDecision(): AdaptiveIntervalDecision {
    const nowMs = this.now();
    const withinHours = this.checkWithinHours(new Date(nowMs));
    const overrideUntilMs = readPollingOverrideUntil(this.opts.storage, nowMs);
    const overrideActive = overrideUntilMs !== null;
    const effectiveOpen = withinHours || overrideActive;
    const visible = this.opts.isVisible();
    const isLeader = this.elector.tryAcquireOrRenew(
      nowMs,
      visible && effectiveOpen
    );

    const decision = computeAdaptiveInterval({
      hasOpenOrders: this.hasOpenOrders,
      lastChangeAtMs: this.lastChangeAtMs,
      nowMs,
      errorCount: this.errorCount,
      isVisible: visible,
      withinHours,
      overrideActive,
    });

    const key = `${decision.intervalMs ?? "paused"}|${decision.reason}|${isLeader}|${effectiveOpen}|${overrideUntilMs ?? 0}`;
    if (key !== this.lastDecisionKey) {
      this.lastDecisionKey = key;
      this.opts.onDecisionChange?.(decision, {
        isLeader,
        isWithinHours: effectiveOpen,
        overrideUntilMs,
      });
    }

    return decision;
  }

  async pollTick(params?: {
    force?: boolean;
    allowOutsideHoursOnce?: boolean;
    ignoreCursor?: boolean;
  }): Promise<AdaptiveIntervalDecision> {
    const force = params?.force ?? false;
    const allowOutsideHoursOnce = params?.allowOutsideHoursOnce ?? false;
    const ignoreCursor = params?.ignoreCursor ?? false;

    const nowMs = this.now();
    const withinHours = this.checkWithinHours(new Date(nowMs));
    const overrideUntilMs = readPollingOverrideUntil(this.opts.storage, nowMs);
    const effectiveOpen = withinHours || overrideUntilMs !== null;
    const visible = this.opts.isVisible();

    if (force) {
      this.lastChangeAtMs = nowMs;
      this.errorCount = 0;
    }

    if (!allowOutsideHoursOnce && (!effectiveOpen || !visible)) {
      this.elector.release();
      return this.evaluateDecision();
    }

    const canLead = visible && (effectiveOpen || allowOutsideHoursOnce);
    const isLeader = this.elector.tryAcquireOrRenew(nowMs, canLead);

    if (!isLeader) {
      if (force && this.opts.channel) {
        this.opts.channel.postMessage({
          type: "REQUEST_REFRESH",
          senderId: this.opts.tabId,
          reason: "manual_or_focus",
        });
      }
      return this.evaluateDecision();
    }

    if (this.inFlight) {
      return this.evaluateDecision();
    }

    this.inFlight = true;
    try {
      const result = await this.opts.fetcher(ignoreCursor ? null : this.cursor);
      const fetchedAt = this.now();

      if (result.status === "changed") {
        this.cursor = result.cursor;
        this.hasOpenOrders = result.hasOpenOrders;
        this.lastChangeAtMs =
          typeof result.lastChangeAtMs === "number"
            ? result.lastChangeAtMs
            : fetchedAt;
        this.errorCount = 0;

        this.opts.onData(result.data, { fetchedAt, fromBroadcast: false });
        this.opts.channel?.postMessage({
          type: "DATA",
          senderId: this.opts.tabId,
          data: result.data,
          cursor: this.cursor,
          hasOpenOrders: this.hasOpenOrders,
          lastChangeAtMs: this.lastChangeAtMs,
          fetchedAt,
        });
      } else if (result.status === "unchanged") {
        if (typeof result.hasOpenOrders === "boolean") {
          this.hasOpenOrders = result.hasOpenOrders;
        }
        if (this.lastChangeAtMs === null) {
          this.lastChangeAtMs = fetchedAt;
        }
        this.errorCount = 0;

        this.opts.onNoChange?.({ fetchedAt, fromBroadcast: false });
        this.opts.channel?.postMessage({
          type: "NO_CHANGE",
          senderId: this.opts.tabId,
          fetchedAt,
          hasOpenOrders: this.hasOpenOrders,
        });
      } else {
        this.errorCount += 1;
      }
    } catch {
      this.errorCount += 1;
    } finally {
      this.inFlight = false;
    }

    return this.evaluateDecision();
  }

  releaseLeadership(): void {
    this.elector.release();
    this.evaluateDecision();
  }

  destroy(): void {
    this.elector.release();
    this.unsubscribeChannel?.();
    this.unsubscribeChannel = null;
    this.opts.channel?.close();
  }
}
