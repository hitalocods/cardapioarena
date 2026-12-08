import {
  INTERVALO_ATIVO_MS,
  INTERVALO_LONGO_MS,
  INTERVALO_OCIOSO_MS,
  isWithinOperatingHours,
  LEADER_LEASE_TTL_MS,
  POLLING_OVERRIDE_DURATION_MS,
  TabPollingCoordinator,
  type PollingBroadcastMessage,
  type PollingChannelLike,
  type PollingStorageLike,
} from "../src/lib/polling-core";
import {
  buildPanelCursor,
  type PanelCursorProbe,
} from "../src/lib/polling-cursor";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`FALHA: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `FALHA: ${message} (esperava ${String(expected)}, obteve ${String(actual)})`
    );
  }
}

class MemoryStorage implements PollingStorageLike {
  private map = new Map<string, string>();
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

class MemoryBus<T> {
  private handlers = new Set<(msg: PollingBroadcastMessage<T>) => void>();
  createChannel(): PollingChannelLike<T> {
    const localHandlers = new Set<(msg: PollingBroadcastMessage<T>) => void>();
    return {
      postMessage: (msg) => {
        for (const h of this.handlers) {
          h(msg);
        }
      },
      subscribe: (handler) => {
        this.handlers.add(handler);
        localHandlers.add(handler);
        return () => {
          this.handlers.delete(handler);
          localHandlers.delete(handler);
        };
      },
      close: () => {
        for (const h of localHandlers) {
          this.handlers.delete(h);
        }
        localHandlers.clear();
      },
    };
  }
}

async function test3TabsOnlyOneFetches() {
  const storage = new MemoryStorage();
  const bus = new MemoryBus<{ pedidos: number }>();
  const fakeNow = new Date("2026-12-06T14:00:00-03:00").getTime();

  let fetchCount = 0;
  const receivedByTab: Record<string, Array<{ pedidos: number }>> = {
    tab1: [],
    tab2: [],
    tab3: [],
  };

  const makeTab = (tabId: string) =>
    new TabPollingCoordinator<{ pedidos: number }>({
      channelName: "admin-pedidos",
      tabId,
      now: () => fakeNow,
      isVisible: () => true,
      storage,
      channel: bus.createChannel(),
      fetcher: async () => {
        fetchCount += 1;
        return {
          status: "changed",
          data: { pedidos: 2 },
          cursor: "v1",
          hasOpenOrders: true,
          lastChangeAtMs: fakeNow,
        };
      },
      onData: (data) => {
        receivedByTab[tabId]!.push(data);
      },
    });

  const t1 = makeTab("tab1");
  const t2 = makeTab("tab2");
  const t3 = makeTab("tab3");

  await t1.pollTick();
  await t2.pollTick();
  await t3.pollTick();

  assert(
    fetchCount === 1,
    `Esperava exatamente 1 consulta HTTP com 3 abas abertas, obteve ${fetchCount}`
  );
  assert(
    t1.isLeader() && !t2.isLeader() && !t3.isLeader(),
    "Apenas tab1 deve ser líder"
  );
  assert(
    receivedByTab.tab1!.length === 1 &&
      receivedByTab.tab2!.length === 1 &&
      receivedByTab.tab3!.length === 1,
    "Todas as 3 abas devem receber os dados"
  );

  t1.destroy();
  t2.destroy();
  t3.destroy();
  console.log(
    "OK [1/7] 3 abas abertas: apenas 1 consulta HTTP, 3 abas atualizadas via BroadcastChannel."
  );
}

async function testHiddenLeaderHandsOffToVisibleTabWithin12s() {
  const storage = new MemoryStorage();
  const bus = new MemoryBus<{ seq: number }>();
  let currentNow = new Date("2026-12-06T18:00:00-03:00").getTime();
  let tab1Visible = true;
  let seq = 0;
  const counts = { tab1: 0, tab2: 0 };
  const tab2Received: number[] = [];

  const t1 = new TabPollingCoordinator<{ seq: number }>({
    channelName: "admin-handoff",
    tabId: "tab1",
    now: () => currentNow,
    isVisible: () => tab1Visible,
    storage,
    channel: bus.createChannel(),
    fetcher: async () => {
      counts.tab1 += 1;
      seq += 1;
      return {
        status: "changed",
        data: { seq },
        cursor: `c${seq}`,
        hasOpenOrders: true,
        lastChangeAtMs: currentNow,
      };
    },
    onData: () => {},
  });

  const t2 = new TabPollingCoordinator<{ seq: number }>({
    channelName: "admin-handoff",
    tabId: "tab2",
    now: () => currentNow,
    isVisible: () => true,
    storage,
    channel: bus.createChannel(),
    fetcher: async () => {
      counts.tab2 += 1;
      seq += 1;
      return {
        status: "changed",
        data: { seq },
        cursor: `c${seq}`,
        hasOpenOrders: true,
        lastChangeAtMs: currentNow,
      };
    },
    onData: (d) => {
      tab2Received.push(d.seq);
    },
  });

  // Inicialmente tab1 é líder e consulta; tab2 recebe por broadcast
  await t1.pollTick();
  await t2.pollTick();
  assert(t1.isLeader() && !t2.isLeader(), "tab1 deve começar como líder");
  assertEqual(counts.tab1, 1, "tab1 deve consultar 1 vez");
  assertEqual(counts.tab2, 0, "tab2 não deve consultar enquanto seguidora");

  // Aba líder (tab1) fica oculta -> libera a liderança
  tab1Visible = false;
  t1.releaseLeadership();
  assert(!t1.isLeader(), "tab1 oculta deve abrir mão da liderança");

  // Dentro de 4s (<= 12s), tab2 visível assume a liderança e continua atualizando
  currentNow += 4_000;
  await t2.pollTick();
  assert(t2.isLeader(), "tab2 visível deve assumir a liderança");
  assertEqual(
    counts.tab2,
    1,
    "tab2 deve passar a consultar após assumir liderança"
  );
  assert(tab2Received.includes(2), "tab2 deve continuar recebendo dados atualizados");

  // Mesmo sem release explícito (ex.: aba travada), após 12s de lease outra aba assume
  const storage2 = new MemoryStorage();
  const bus2 = new MemoryBus<{ seq: number }>();
  let now2 = new Date("2026-12-06T18:00:00-03:00").getTime();
  const a = new TabPollingCoordinator<{ seq: number }>({
    channelName: "admin-handoff-lease",
    tabId: "a",
    now: () => now2,
    isVisible: () => true,
    storage: storage2,
    channel: bus2.createChannel(),
    fetcher: async () => ({
      status: "changed",
      data: { seq: 1 },
      cursor: "a1",
      hasOpenOrders: false,
    }),
    onData: () => {},
  });
  const b = new TabPollingCoordinator<{ seq: number }>({
    channelName: "admin-handoff-lease",
    tabId: "b",
    now: () => now2,
    isVisible: () => true,
    storage: storage2,
    channel: bus2.createChannel(),
    fetcher: async () => ({
      status: "changed",
      data: { seq: 2 },
      cursor: "b2",
      hasOpenOrders: false,
    }),
    onData: () => {},
  });

  await a.pollTick();
  assert(a.isLeader(), "aba A deve assumir inicialmente");
  now2 += LEADER_LEASE_TTL_MS;
  await b.pollTick();
  assert(b.isLeader(), "aba B deve assumir em até 12s quando lease expira");

  t1.destroy();
  t2.destroy();
  a.destroy();
  b.destroy();
  console.log(
    "OK [2/7] 2 abas: líder oculta abre mão da liderança e aba visível assume em <= 12s."
  );
}

async function test40MinutesIdleAndNewOrderBackTo10s() {
  const storage = new MemoryStorage();
  const bus = new MemoryBus<{ openCount: number }>();
  let currentNow = new Date("2026-12-06T15:00:00-03:00").getTime();
  let mode: "initial" | "unchanged" | "new_order" = "initial";

  const tab = new TabPollingCoordinator<{ openCount: number }>({
    channelName: "admin-pedidos-idle",
    tabId: "tab1",
    now: () => currentNow,
    isVisible: () => true,
    storage,
    channel: bus.createChannel(),
    fetcher: async () => {
      if (mode === "initial") {
        return {
          status: "changed",
          data: { openCount: 0 },
          cursor: "c1",
          hasOpenOrders: false,
          lastChangeAtMs: currentNow,
        };
      }
      if (mode === "unchanged") {
        return { status: "unchanged", hasOpenOrders: false };
      }
      return {
        status: "changed",
        data: { openCount: 1 },
        cursor: "c2",
        hasOpenOrders: true,
        lastChangeAtMs: currentNow,
      };
    },
    onData: () => {},
  });

  const d0 = await tab.pollTick();
  assert(
    d0.intervalMs === INTERVALO_ATIVO_MS,
    `Esperava 10s após mudança recente, obteve ${d0.intervalMs}`
  );

  mode = "unchanged";
  currentNow += 15 * 60_000;
  const d15 = await tab.pollTick();
  assert(
    d15.intervalMs === INTERVALO_OCIOSO_MS,
    `Esperava 30s após 15 min sem mudança, obteve ${d15.intervalMs}`
  );

  currentNow += 25 * 60_000;
  const d40 = await tab.pollTick();
  assert(
    d40.intervalMs === INTERVALO_LONGO_MS,
    `Esperava 60s após 40 min sem mudança, obteve ${d40.intervalMs}`
  );
  console.log("OK [3/7] 40 min sem mudança: intervalo evoluiu 10s -> 30s -> 60s.");

  mode = "new_order";
  currentNow += 60_000;
  const dNew = await tab.pollTick();
  assert(
    dNew.intervalMs === INTERVALO_ATIVO_MS,
    `Esperava 10s quando chega pedido novo, obteve ${dNew.intervalMs}`
  );
  console.log("OK [4/7] Pedido novo: intervalo voltou imediatamente para 10s.");

  tab.destroy();
}

async function testOutsideOperatingHoursAndTwoHourOverride() {
  const storage = new MemoryStorage();
  const bus = new MemoryBus<{ pedidos: number }>();
  let currentNow = new Date("2026-12-06T03:30:00-03:00").getTime();
  const state = { fetchCount: 0 };

  const tab = new TabPollingCoordinator<{ pedidos: number }>({
    channelName: "admin-pedidos-night",
    tabId: "tab1",
    now: () => currentNow,
    isVisible: () => true,
    storage,
    channel: bus.createChannel(),
    fetcher: async () => {
      state.fetchCount += 1;
      return {
        status: "changed",
        data: { pedidos: 0 },
        cursor: `c${state.fetchCount}`,
        hasOpenOrders: false,
      };
    },
    onData: () => {},
  });

  // Fora do horário: 0 consultas
  const dPaused = await tab.pollTick();
  assertEqual(dPaused.intervalMs, null, "Esperava pausado fora do horário");
  assertEqual(state.fetchCount, 0, "Esperava 0 consultas fora do horário");

  // Clicou "Ligar por 2 horas" -> volta a consultar
  tab.enableOverrideFor(POLLING_OVERRIDE_DURATION_MS);
  const dOverride = await tab.pollTick();
  assertEqual(
    dOverride.intervalMs,
    INTERVALO_ATIVO_MS,
    "Deve ativar polling durante override de 2h"
  );
  assertEqual(state.fetchCount, 1, "Deve consultar durante override de 2h");

  // Após 2h + 1s -> volta a pausar sozinho
  currentNow += POLLING_OVERRIDE_DURATION_MS + 1_000;
  const dExpired = await tab.pollTick();
  assertEqual(
    dExpired.intervalMs,
    null,
    "Deve voltar a pausar após expirar as 2 horas"
  );
  assertEqual(state.fetchCount, 1, "Não deve consultar após expirar override");

  // Push fora do horário consulta 1x imediatamente
  await tab.pollTick({
    force: true,
    allowOutsideHoursOnce: true,
    ignoreCursor: true,
  });
  assertEqual(
    state.fetchCount,
    2,
    "Push fora do horário deve consultar imediatamente"
  );

  tab.destroy();
  console.log(
    "OK [5/7] Fora do horário: 0 consultas, 'Ligar por 2 horas' expira sozinho e push acorda na hora."
  );
}

function testOvernightOperatingHours() {
  // Abre 17h, fecha 3h (cruzando meia-noite em America/Fortaleza)
  assert(
    isWithinOperatingHours(new Date("2026-12-06T17:00:00-03:00"), 17, 3),
    "17:00 deve estar aberto (17h-3h)"
  );
  assert(
    isWithinOperatingHours(new Date("2026-12-06T23:45:00-03:00"), 17, 3),
    "23:45 deve estar aberto (17h-3h)"
  );
  assert(
    isWithinOperatingHours(new Date("2026-12-07T02:30:00-03:00"), 17, 3),
    "02:30 deve estar aberto (17h-3h)"
  );
  assert(
    !isWithinOperatingHours(new Date("2026-12-07T03:00:00-03:00"), 17, 3),
    "03:00 deve estar fechado (17h-3h)"
  );
  assert(
    !isWithinOperatingHours(new Date("2026-12-06T16:59:00-03:00"), 17, 3),
    "16:59 deve estar fechado (17h-3h)"
  );
  console.log(
    "OK [6/7] Virada de meia-noite (17h–3h em America/Fortaleza): horários validados."
  );
}

function testCursorChangesForEveryPanelMutation() {
  const base: PanelCursorProbe = {
    maxUpdatedAt: new Date("2026-12-06T20:00:00.000Z"),
    openOrders: 1,
    totalPedidos: 5,
    canceledPedidos: 0,
    itemCount: 10,
    itemQtySum: 15,
    itemSubtotalSum: 18000,
    itemPaidCount: 4,
    openComandas: 2,
    totalComandas: 4,
    pediuContaCount: 0,
    activePagamentosCount: 2,
    activePagamentosSum: 8000,
    estornadoPagamentosCount: 0,
  };

  const baseCursor = buildPanelCursor(base, "comandas:ABERTA:ALL");

  const mutations: Array<{ nome: string; next: PanelCursorProbe }> = [
    {
      nome: "novo pedido",
      next: {
        ...base,
        openOrders: base.openOrders + 1,
        totalPedidos: base.totalPedidos + 1,
        itemCount: base.itemCount + 1,
        itemQtySum: base.itemQtySum + 1,
        itemSubtotalSum: base.itemSubtotalSum + 1200,
      },
    },
    {
      nome: "mudança de status do pedido",
      next: {
        ...base,
        openOrders: base.openOrders - 1,
        maxUpdatedAt: new Date("2026-12-06T20:01:00.000Z"),
      },
    },
    {
      nome: "item adicionado",
      next: {
        ...base,
        itemCount: base.itemCount + 1,
        itemQtySum: base.itemQtySum + 2,
        itemSubtotalSum: base.itemSubtotalSum + 2400,
      },
    },
    {
      nome: "item removido (mesmo com updatedAt igual)",
      next: {
        ...base,
        itemCount: base.itemCount - 1,
        itemQtySum: base.itemQtySum - 1,
        itemSubtotalSum: base.itemSubtotalSum - 1200,
      },
    },
    {
      nome: "item editado (quantidade/preço)",
      next: {
        ...base,
        itemSubtotalSum: base.itemSubtotalSum - 500,
      },
    },
    {
      nome: "pagamento registrado",
      next: {
        ...base,
        itemPaidCount: base.itemPaidCount + 1,
        activePagamentosCount: base.activePagamentosCount + 1,
        activePagamentosSum: base.activePagamentosSum + 5000,
      },
    },
    {
      nome: "estorno de pagamento (mesmo com updatedAt igual)",
      next: {
        ...base,
        itemPaidCount: base.itemPaidCount - 1,
        activePagamentosCount: base.activePagamentosCount - 1,
        activePagamentosSum: base.activePagamentosSum - 3000,
        estornadoPagamentosCount: base.estornadoPagamentosCount + 1,
      },
    },
    {
      nome: "comanda fechada",
      next: {
        ...base,
        openComandas: base.openComandas - 1,
      },
    },
    {
      nome: "comanda reaberta",
      next: {
        ...base,
        openComandas: base.openComandas + 1,
      },
    },
    {
      nome: "pedir conta",
      next: {
        ...base,
        pediuContaCount: base.pediuContaCount + 1,
      },
    },
  ];

  for (const m of mutations) {
    const nextCursor = buildPanelCursor(m.next, "comandas:ABERTA:ALL");
    assert(
      nextCursor !== baseCursor,
      `Cursor não mudou para: ${m.nome}`
    );
  }

  // Sem mudança -> cursor idêntico (gera 204)
  assert(
    buildPanelCursor({ ...base }, "comandas:ABERTA:ALL") === baseCursor,
    "Sem mudança o cursor deve permanecer idêntico"
  );

  console.log(
    `OK [7/7] Cursor ?desde= validado para todas as ${mutations.length} mutações (incluindo remoção de item e estorno).`
  );
}

async function main() {
  await test3TabsOnlyOneFetches();
  await testHiddenLeaderHandsOffToVisibleTabWithin12s();
  await test40MinutesIdleAndNewOrderBackTo10s();
  await testOutsideOperatingHoursAndTwoHourOverride();
  testOvernightOperatingHours();
  testCursorChangesForEveryPanelMutation();
  console.log("Todos os 7 cenários de polling passaram com sucesso.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
