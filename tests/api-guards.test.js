import test from "node:test";
import assert from "node:assert/strict";
import { boundedStringList, parseObjectBody } from "../api/_request.js";
import { createRateLimiter } from "../api/_rate-limit.js";
import suggestMeals from "../api/suggest-meals.js";
import instacart from "../api/instacart.js";

function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("request bodies must be JSON objects", () => {
  assert.deepEqual(parseObjectBody('{"ok":true}'), { ok: true });
  assert.equal(parseObjectBody("{"), null);
  assert.equal(parseObjectBody("[]"), null);
  assert.equal(parseObjectBody(null), null);
});

test("string lists enforce item count, type, and length", () => {
  assert.deepEqual(boundedStringList([" pasta ", ""], 2, 10), ["pasta"]);
  assert.equal(boundedStringList(["a", "b", "c"], 2, 10), null);
  assert.equal(boundedStringList(["12345678901"], 2, 10), null);
  assert.equal(boundedStringList([1], 2, 10), null);

  const maxMealList = Array.from({ length: 50 }, () => "x".repeat(100));
  assert.equal(boundedStringList(maxMealList, 50, 100).length, 50);
  assert.equal(boundedStringList([...maxMealList, "x"], 50, 100), null);
  assert.equal(boundedStringList(["x".repeat(101)], 50, 100), null);

  const maxGroceryList = Array.from({ length: 150 }, () => "x".repeat(100));
  assert.equal(boundedStringList(maxGroceryList, 150, 100).length, 150);
  assert.equal(boundedStringList([...maxGroceryList, "x"], 150, 100), null);
});

test("rate limiter enforces a sliding per-key window", () => {
  const check = createRateLimiter();
  assert.deepEqual(check("kelly", 2, 1_000, 0), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(check("kelly", 2, 1_000, 100), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(check("kelly", 2, 1_000, 200), { allowed: false, retryAfterSeconds: 1 });
  assert.deepEqual(check("kevin", 2, 1_000, 200), { allowed: true, retryAfterSeconds: 0 });
  assert.deepEqual(check("kelly", 2, 1_000, 1_000), { allowed: true, retryAfterSeconds: 0 });
});

test("meal suggestions and Instacart reject unauthenticated requests", async () => {
  for (const handler of [suggestMeals, instacart]) {
    const res = createResponse();
    await handler({ method: "POST", headers: {}, body: {} }, res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers["Cache-Control"], "private, no-store");
    assert.equal(res.headers.Vary, "Authorization");
  }
});
