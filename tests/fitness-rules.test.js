import test from "node:test";
import assert from "node:assert/strict";

const host = process.env.FIRESTORE_EMULATOR_HOST;
const project = "demo-sotu-rules";
const owner = "8FIUQTF9d7MQFa855oNpiTfwwCz1";
const people = {
  owner, partner: "J5wNTDQhHlNvXe7Y5HSUg2V44bd2",
  calendar: "Kxq3pJjydkestKZcNOP71JXk2eT2", stranger: "unapproved", signedOut: null,
};
const base = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
const encode = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
// Firestore's emulator accepts unsigned fixture tokens; production does not.
const token = (uid, verified) => uid === null ? null : `${encode({ alg: "none", typ: "JWT" })}.${encode({
  sub: uid, user_id: uid, email_verified: verified, aud: project,
  iss: `https://securetoken.google.com/${project}`, iat: 1, exp: 9999999999,
  firebase: { sign_in_provider: "custom" },
})}.`;
const body = { fields: { test: { booleanValue: true } } };
async function request(path, method, uid, verified = true, data = body) {
  const t = token(uid, verified);
  return fetch(`${base}/${path}`, { method, headers: {
    "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}),
  }, ...(method === "PATCH" ? { body: JSON.stringify(data) } : {}) });
}

test("Fitness rules enforce owner-only access at every depth", { skip: !host }, async (t) => {
  for (const suffix of ["", "/days/2030-01-01", "/days/2030-01-01/notes/test", "/ai/settings", "/aiUsage/2030-01-01"]) {
    const r = await fetch(`${base}/fitness/${owner}${suffix}`, { method: "PATCH",
      headers: { authorization: "Bearer owner", "content-type": "application/json" }, body: JSON.stringify(body) });
    assert.equal(r.status, 200, "admin fixture setup");
  }
  for (const [name, uid] of Object.entries(people)) {
    for (const [label, verified] of [["verified", true], ...(name === "owner" ? [["unverified", false]] : [])]) {
      for (const suffix of ["", "/days/2030-01-01", "/days/2030-01-01/notes/test", "/ai/settings", "/aiUsage/2030-01-01"]) {
        for (const method of ["GET", "PATCH"]) {
          await t.test(`${name} ${label} ${method} ${suffix || "profile"}`, async () => {
            const r = await request(`fitness/${owner}${suffix}`, method, uid, verified);
            assert.equal(r.status, name === "owner" && verified ? 200 : 403);
          });
        }
      }
    }
  }
  await t.test("owner can list own days", async () => {
    assert.equal((await request(`fitness/${owner}/days`, "GET", owner)).status, 200);
  });
  for (const name of ["partner", "calendar", "stranger", "signedOut"]) {
    await t.test(`${name} cannot list owner's days`, async () => {
      assert.equal((await request(`fitness/${owner}/days`, "GET", people[name])).status, 403);
    });
    await t.test(`${name} cannot delete owner profile`, async () => {
      assert.equal((await request(`fitness/${owner}`, "DELETE", people[name])).status, 403);
    });
    await t.test(`${name} cannot create own Fitness records`, async () => {
      assert.equal((await request(`fitness/${people[name] || "anonymous"}`, "PATCH", people[name])).status, 403);
    });
  }
  await t.test("owner cannot write someone else's Fitness records", async () => {
    assert.equal((await request(`fitness/${people.partner}`, "PATCH", owner)).status, 403);
  });
  await t.test("owner can create and delete own log", async () => {
    const path = `fitness/${owner}/days/2030-01-02`;
    assert.equal((await request(path, "PATCH", owner)).status, 200);
    assert.equal((await request(path, "DELETE", owner)).status, 200);
  });
});
