import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDigest, type DigestLot } from "./digest.ts";
import { runExpiryAlerts, type AlertDeps, type Mail, type Recipient } from "./run.ts";

const lot = (patch: Partial<DigestLot> = {}): DigestLot => ({
  productName: "Leche entera 1 L",
  lotCode: "L-261122-AB12",
  quantity: 5,
  unit: "litro",
  expirationDate: "2026-12-03",
  daysToExpiry: 2,
  status: "por_vencer",
  ...patch,
});

test("el correo separa vencidos y por vencer, e incluye lote, cantidad y fecha", () => {
  const digest = buildDigest({
    storeName: "Super Azul",
    alertDays: 7,
    appUrl: "https://taduka.example/",
    lots: [lot({ status: "vencido", daysToExpiry: -2, productName: "Yogur fresa" }), lot()],
  });
  assert.equal(digest.subject, "TADUKA · Super Azul: 2 lotes por revisar");
  assert.match(digest.text, /VENCIDOS CON EXISTENCIA \(1\)/);
  assert.match(digest.text, /POR VENCER EN 7 DÍAS O MENOS \(1\)/);
  assert.match(digest.text, /Yogur fresa · lote L-261122-AB12 · 5 L · venció hace 2 días/);
  assert.match(digest.text, /Leche entera 1 L .* caduca en 2 días/);
  assert.match(digest.text, /https:\/\/taduka\.example\/lots/);
  assert.ok(digest.text.indexOf("VENCIDOS") < digest.text.indexOf("POR VENCER"));
});

test("usa singular con un solo lote y 'día' con un día de aviso", () => {
  const digest = buildDigest({ storeName: "Tienda", alertDays: 1, lots: [lot()] });
  assert.equal(digest.subject, "TADUKA · Tienda: 1 lote por revisar");
  assert.match(digest.text, /POR VENCER EN 1 DÍA O MENOS/);
});

test("escapa HTML en nombres de producto y de tienda", () => {
  const digest = buildDigest({
    storeName: 'Tienda <b>"X"</b>',
    alertDays: 7,
    lots: [lot({ productName: '<script>alert("x")</script> & más' })],
  });
  assert.ok(!digest.html.includes("<script>"));
  assert.ok(!digest.html.includes("<b>"));
  assert.match(digest.html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; más/);
});

test("limita los renglones y resume el resto", () => {
  const many = Array.from({ length: 45 }, (_, i) => lot({ productName: `Producto ${i}` }));
  const digest = buildDigest({ storeName: "Tienda", alertDays: 7, lots: many });
  assert.equal(digest.lotsCount, 45);
  assert.match(digest.text, /- y 5 más/);
  assert.ok(!digest.text.includes("Producto 44"));
});

// --- Envío -------------------------------------------------------------------------------------

const owner = (patch: Partial<Recipient> = {}): Recipient => ({
  storeId: "s1",
  storeName: "Super Azul",
  alertDays: 7,
  userId: "u1",
  email: "duena@example.com",
  ...patch,
});

function makeDeps(overrides: Partial<AlertDeps> & { recipients?: Recipient[]; lots?: Record<string, DigestLot[]> } = {}) {
  const log = {
    sent: [] as Mail[],
    claims: [] as string[],
    finished: [] as { userId: string; status: string; error?: string }[],
    lotQueries: [] as string[],
  };
  const deps: AlertDeps = {
    today: () => "2026-12-01",
    listRecipients: async () => overrides.recipients ?? [owner()],
    listLots: async (storeId) => {
      log.lotQueries.push(storeId);
      return overrides.lots?.[storeId] ?? [lot()];
    },
    claim: async (r, date) => {
      log.claims.push(`${r.userId}@${date}`);
      return true;
    },
    finish: async (r, _date, result) => {
      log.finished.push({ userId: r.userId, status: result.status, error: result.error });
    },
    send: async (mail) => {
      log.sent.push(mail);
    },
    ...overrides,
  };
  return { deps, log };
}

test("envía un correo al propietario con lotes por revisar y lo registra", async () => {
  const { deps, log } = makeDeps();
  const summary = await runExpiryAlerts(deps);
  assert.deepEqual(summary, { recipients: 1, sent: 1, failed: 0, withoutLots: 0, alreadyHandled: 0 });
  assert.equal(log.sent.length, 1);
  assert.equal(log.sent[0].to, "duena@example.com");
  assert.deepEqual(log.claims, ["u1@2026-12-01"]);
  assert.deepEqual(log.finished, [{ userId: "u1", status: "sent", error: undefined }]);
});

test("no envía nada si la tienda no tiene lotes por vencer", async () => {
  const { deps, log } = makeDeps({ lots: { s1: [] } });
  const summary = await runExpiryAlerts(deps);
  assert.equal(summary.withoutLots, 1);
  assert.equal(log.sent.length, 0);
  assert.equal(log.claims.length, 0);
});

test("no repite el envío del día si ya estaba reservado", async () => {
  const { deps, log } = makeDeps({ claim: async () => false });
  const summary = await runExpiryAlerts(deps);
  assert.equal(summary.alreadyHandled, 1);
  assert.equal(log.sent.length, 0);
});

test("un fallo se registra sin exponer secretos y no detiene a los demás", async () => {
  let calls = 0;
  const { deps, log } = makeDeps({
    recipients: [owner({ userId: "u1", email: "a@example.com" }), owner({ userId: "u2", storeId: "s2", email: "b@example.com" })],
    secrets: ["clave-secreta"],
    send: async (mail) => {
      calls += 1;
      if (calls === 1) throw new Error("Invalid login clave-secreta rechazada");
      log.sent.push(mail);
    },
  });
  const summary = await runExpiryAlerts(deps);
  assert.equal(summary.failed, 1);
  assert.equal(summary.sent, 1);
  assert.equal(log.finished[0].status, "failed");
  assert.ok(!log.finished[0].error?.includes("clave-secreta"));
  assert.match(log.finished[0].error ?? "", /Invalid login \*\*\* rechazada/);
  assert.equal(log.sent[0].to, "b@example.com");
});

test("consulta los lotes una sola vez por tienda aunque haya varios propietarios", async () => {
  const { deps, log } = makeDeps({
    recipients: [owner({ userId: "u1", email: "a@example.com" }), owner({ userId: "u2", email: "b@example.com" })],
  });
  const summary = await runExpiryAlerts(deps);
  assert.equal(summary.sent, 2);
  assert.deepEqual(log.lotQueries, ["s1"]);
});
