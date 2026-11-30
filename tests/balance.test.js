import test from "node:test";
import assert from "node:assert/strict";
import { monthlyBalance, purchaseMonth } from "../src/app/features/monthly-balance/models/monthly-balance.ts";
import { localResult, suggestCategory } from "../src/app/features/shopping-lists/models/list-rules.ts";
import { currencySharedPrefix, sharedPrefix } from "../src/app/features/shopping-lists/models/links.ts";
import { priceCandidates } from "../src/app/features/label-reader/models/price-candidates.ts";
import { callApi, parseSnapshot } from "../src/app/features/shopping-lists/services/list-api.ts";

test("recognizes decimal prices and leaves competing prices for user review", () => {
  assert.deepEqual(priceCandidates("R$ 1.234, 56\n R$ 0,00\n 1.234,56"), [1234.56, 0]);
  assert.deepEqual(priceCandidates("12.99\n10,99"), [12.99, 10.99]);
  assert.deepEqual(priceCandidates("$1,234.56\n€ 1.234,56"), [1234.56]);
  assert.deepEqual(priceCandidates("7891000000123\n500 g\n-2,99"), []);
});

test("prefers an explicit unit price over the package total", () => {
  assert.deepEqual(priceCandidates("TOTAL R$\nPeso: 0,858kg\nR$/kg: 54,99 47,18"), [54.99]);
  assert.deepEqual(priceCandidates("R$ / KG: 54,99\nR$/kg: 51,99\nTOTAL R$ 47,18"), [54.99, 51.99]);
  assert.deepEqual(priceCandidates("R$/kg: ilegível\nTOTAL R$ 47,18\n54,99"), [47.18, 54.99]);
});

test("suggests categories from accented product names and handles overlapping terms", () => {
  assert.equal(suggestCategory("Maçã Gala"), "produce");
  assert.equal(suggestCategory("Água sanitária"), "cleaning");
  assert.equal(suggestCategory("Papel higiênico"), "hygiene");
  assert.equal(suggestCategory("Produto desconhecido"), "other");
});

test("uses the São Paulo month across the UTC month boundary", () => {
  assert.equal(purchaseMonth("2026-12-01T02:59:59Z"), "2026-11");
  assert.equal(purchaseMonth("2026-12-01T03:00:00Z"), "2026-12");
});

test("updates corrected purchase amounts without changing the date and excludes undated legacy items", () => {
  const fields = { name: "Maçã", quantity: 2, unit: "kg", estimated_price: 6.25, category: "dairy", notes: "" };
  const item = localResult({ items: [] }, { action: "add_item", fields });
  const change = (item, fields) => localResult({ items: [item] }, { action: "update_item", id: item.id, fields });
  const bought = change(item, { purchased: true });
  const quantityEdited = change(bought, { ...fields, quantity: 5, unit: "un" });
  const edited = change(quantityEdited, { ...fields, quantity: 5, unit: "un", estimated_price: 9.99, category: "produce" });
  const unpriced = change(edited, { ...fields, quantity: 5, unit: "un", estimated_price: null });
  const legacy = change({ ...item, purchased: true }, { ...fields, quantity: 3 });
  const month = purchaseMonth(bought.purchased_at);
  const summary = items => monthlyBalance([{ list: { name: "Feira" }, items }], month);
  assert.equal(summary([bought]).totals[0].cents, 1250);
  assert.equal(summary([quantityEdited]).totals[0].cents, 3125);
  assert.equal(summary([edited, legacy, unpriced]).totals[0].cents, 4995);
  assert.equal(summary([edited, legacy, unpriced]).totals[0].missing, 1);
  assert.deepEqual(summary([edited]).totals[0].groups, [{ category: "produce", count: 1, cents: 4995 }]);
  assert.equal(summary([edited]).items[0].purchased_unit, "un");
  assert.equal(edited.purchased_at, bought.purchased_at);
  assert.equal(unpriced.purchased_at, bought.purchased_at);
  assert.equal(summary([legacy]).items.length, 0);
  assert.equal(summary([change(edited, { purchased: false })]).items.length, 0);
  assert.equal(summary([]).items.length, 0);
});

test("routes publish and new invites to v2 while retaining the legacy endpoint", async () => {
  const paths = [];
  const fetchImpl = async url => {
    paths.push(new URL(url).pathname);
    return new Response("{}");
  };
  await callApi({ action: "publish_list" }, { fetchImpl });
  await callApi({ action: "get_list", token: sharedPrefix.padEnd(64, "a") }, { fetchImpl });
  await callApi({ action: "get_list", token: "a".repeat(64) }, { fetchImpl });
  assert.deepEqual(paths, ["/functions/v1/list-api-v2", "/functions/v1/list-api-v2", "/functions/v1/list-api"]);
});

test("keeps totals and categories separate for BRL, USD, EUR and MXN, including a currency with only unpriced items", () => {
  const item = { id: "1", name: "Arroz", purchased: true, purchased_at: "2026-11-09T12:00:00Z",
    purchased_quantity: 2, purchased_price: 9.99, category: "pantry" };
  const rows = [
    { list: { name: "Feira" }, items: [item] },
    { list: { name: "Market", currency: "USD" }, items: [item, { ...item, purchased_price: 0 }] },
    { list: { name: "Mercado", currency: "EUR" }, items: [item] },
    { list: { name: "Despensa", currency: "MXN" }, items: [{ ...item, purchased_price: null }] },
  ];
  const summary = monthlyBalance(rows, "2026-11");
  assert.deepEqual(summary.totals.map(({ currency, cents, count, missing }) => [currency, cents, count, missing]), [
    ["BRL", 1998, 1, 0], ["EUR", 1998, 1, 0], ["MXN", 0, 1, 1], ["USD", 1998, 2, 0],
  ]);
  assert.equal(summary.totals[3].groups[0].count, 2);
  assert.equal(summary.items.find(entry => entry.listName === "Despensa").subtotal, null);
  assert.equal(summary.items.find(entry => entry.listName === "Market").currency, "USD");
});

test("routes non-BRL lists to v3 and requires the currency in v3 snapshots", async () => {
  const paths = [];
  const fetchImpl = async url => {
    paths.push(new URL(url).pathname);
    return Response.json({});
  };
  const token = currencySharedPrefix.padEnd(64, "a");
  const v2Token = sharedPrefix.padEnd(64, "b");
  await callApi({ action: "publish_list", list: { currency: "USD" } }, { fetchImpl });
  await callApi({ action: "get_list", token }, { fetchImpl });
  await callApi({ action: "publish_list", list: { currency: "BRL" } }, { fetchImpl });
  assert.deepEqual(paths, ["/functions/v1/list-api-v3", "/functions/v1/list-api-v3", "/functions/v1/list-api-v2"]);
  assert.equal(parseSnapshot({ list: { name: "Legacy" }, items: [] }, v2Token).list.currency, "BRL");
  assert.equal(parseSnapshot({ list: { name: "New", currency: "EUR" }, items: [] }, token).list.currency, "EUR");
  for (const currency of [undefined, "BRL", "GBP"]) {
    assert.throws(() => parseSnapshot({ list: { name: "Unusable", currency }, items: [] }, token));
  }
});
