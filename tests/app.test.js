import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateItem, itemSubtotal, listTotal } from "../src/app/features/shopping-lists/models/list-rules.ts";
import { legacyRoute, makeShareLink, readShareToken, readShareTokenFromUrl } from "../src/app/features/shopping-lists/models/links.ts";
import { callApi, ApiError } from "../src/app/features/shopping-lists/services/list-api.ts";

test("maps old entry URLs to Angular routes without moving tokens out of the fragment", () => {
  const token = "a".repeat(64);
  assert.equal(legacyRoute("#token=" + token), "/listas/compartilhada/" + token + "?convite=1");
  assert.equal(legacyRoute("#local=" + token), "/listas/local/" + token);
  assert.equal(legacyRoute("#balanco"), "/balanco");
  assert.equal(legacyRoute("#token=invalido"), "/listas?aviso=convite");
  assert.equal(legacyRoute("/listas"), null);
});
test("validates item name, quantity, price and notes", () => {
  assert.deepEqual(validateItem({ name: " Arroz ", quantity: 2, unitPrice: 8.5, notes: "integral" }), {});
  assert.ok(validateItem({ name: " ", quantity: 0, unitPrice: -1 }).name);
  assert.ok(validateItem({ name: "Feijão", quantity: "x", unitPrice: "x" }).quantity);
});
test("computes subtotal and total without mixing unit and total price", () => {
  assert.equal(itemSubtotal(2, 3.25), 6.5);
  assert.equal(itemSubtotal(2, ""), null);
  assert.equal(listTotal([{ quantity: 2, estimated_price: 3.25, unitPrice: 3.25 }, { quantity: 1, unitPrice: 10 }]), 16.5);
});
test("totals prices from the shared-list API, including purchased items and absent prices", () => {
  assert.equal(listTotal([
    { quantity: 2, estimated_price: 8.5 },
    { quantity: 1, estimated_price: "7.25" },
    { quantity: 1, estimated_price: 18.9, purchased: true },
    { quantity: 12, estimated_price: null, unitPrice: 4 },
    { quantity: 1 },
  ]), 43.15);
});
test("puts 64-character backend token in URL fragment and reads it back", () => {
  const token = "a".repeat(64);
  const link = makeShareLink("https://lindomarso.github.io/lista-compras-compartilhada/", token);
  assert.equal(new URL(link).search, "");
  assert.equal(readShareToken(new URL(link)), token);
  assert.equal(readShareToken({ hash: "#token=not-a-real-token" }), null);
  assert.throws(() => makeShareLink("https://example.com/", "weak"), TypeError);
});
test("accepts Android share links only for the configured HTTPS page", () => {
  const token = "b".repeat(64);
  const base = "https://lindomarso.github.io/lista-compras-compartilhada/";
  assert.equal(readShareTokenFromUrl(makeShareLink(base, token), base), token);
  assert.equal(readShareTokenFromUrl(`http://lindomarso.github.io/lista-compras-compartilhada/#token=${token}`, base), null);
  assert.equal(readShareTokenFromUrl(`https://example.com/lista-compras-compartilhada/#token=${token}`, base), null);
  assert.equal(readShareTokenFromUrl(`${base}outro/#token=${token}`, base), null);
  assert.equal(readShareTokenFromUrl(`${base}#token=fraco`, base), null);
});
test("generates invites for the custom domain declared for Android App Links", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const manifest = readFileSync(new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url), "utf8");
  const base = index.match(/name="share-base-url"\s+content="([^"]+)"/)?.[1];
  const token = "f4d39a6c" + "a".repeat(56);
  const link = makeShareLink(base, token);
  assert.equal(link, `https://compras.ldssolucoes.com.br/#token=${token}`);
  assert.match(manifest, /android:host="compras\.ldssolucoes\.com\.br"\s+android:path="\/"/);
  assert.equal(readShareTokenFromUrl(link, base), token);
  assert.equal(legacyRoute(new URL(link).hash), `/listas/compartilhada/${token}?convite=1`);
});
test("calls the actual API contract with POST JSON and optional public key headers", async () => {
  let call;
  const result = await callApi({ action: "get_list", token: "a".repeat(64) }, { anonKey: "public-demo-key", fetchImpl: async (...args) => { call = args; return { ok: true, status: 200, json: async () => ({ list: {}, items: [] }) }; } });
  assert.deepEqual(result, { list: {}, items: [] });
  assert.equal(call[1].method, "POST");
  assert.equal(call[1].headers.apikey, "public-demo-key");
  assert.equal(call[1].headers.Authorization, "Bearer public-demo-key");
  assert.deepEqual(JSON.parse(call[1].body), { action: "get_list", token: "a".repeat(64) });
});
test("normalizes network, HTTP and invalid JSON errors", async () => {
  await assert.rejects(callApi({ action: "get_list" }, { fetchImpl: async () => { throw Error("internal detail"); } }), e => e instanceof ApiError && e.code === "NETWORK_ERROR" && !e.message.includes("internal detail"));
  await assert.rejects(callApi({ action: "get_list" }, { fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: "Link inválido ou ausente." }) }) }), e => e.code === "HTTP_ERROR" && e.message === "Link inválido ou ausente.");
  await assert.rejects(callApi({ action: "get_list" }, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw Error(); } }) }), e => e.code === "INVALID_RESPONSE");
  await assert.rejects(callApi({ action: "get_list" }, { fetchImpl: async () => new Response(null, { status: 504 }) }), e => e.code === "NETWORK_ERROR");
});
