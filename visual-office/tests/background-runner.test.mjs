import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { backgroundRunner, classifySmoke } from "../background-runner.mjs";

test("smoke process completion alone does not prove a successful README read", () => {
  const state = { id: "2cad104a-e0f5-4e80-9a5a-7272181a4e47", state: "COMPLETED", result: "Could not open README" };
  assert.equal(classifySmoke(state).state, "FAILED");
  assert.equal(classifySmoke(state).processCompleted, true);
  assert.equal(classifySmoke({ ...state, readmeRead: true }).state, "COMPLETED");
});

function client() {
  let handler;
  backgroundRunner((project) => project === "hoc" ? process.cwd() : undefined, () => process.cwd())
    .configureServer({ middlewares: { use: (_, callback) => { handler = callback; } } });
  return async (action, body) => {
    const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      url: "/" + action, method: "POST", socket: { remoteAddress: "127.0.0.1" },
      headers: { host: "127.0.0.1:4173", origin: "http://127.0.0.1:4173", "x-izu-cli": "1" },
    });
    let code, response;
    await handler(request, {
      writeHead: (status) => { code = status; },
      end: (payload) => { response = JSON.parse(payload); },
    });
    return { code, response };
  };
}

test("background approvals are exact, revocable, and lost on server restart", async () => {
  const saved = process.env.IZU_PHASE4A_FIXTURE;
  const savedSmoke = process.env.IZU_PHASE4A_SMOKE;
  try {
    process.env.IZU_PHASE4A_SMOKE = "0";
    process.env.IZU_PHASE4A_FIXTURE = "1";
    const request = client();
    const draft = { id: randomUUID(), project: "hoc", prompt: "fixture contract", seconds: 60 };
    assert.equal((await request("approve", draft)).code, 409);
    assert.equal((await request("review", { ...draft, project: "outside" })).code, 409);
    const review = async () => (await request("review", draft)).response.token;
    const token = await review();
    assert.equal((await request("approve", { ...draft, id: randomUUID(), token })).code, 409);
    assert.equal((await request("approve", { ...draft, prompt: "modified", token })).code, 409);
    assert.equal((await request("approve", { ...draft, token })).code, 409);
    const revoked = await review();
    await request("reject", draft);
    assert.equal((await request("approve", { ...draft, token: revoked })).code, 409);
    const restart = await review();
    assert.equal((await client()("approve", { ...draft, token: restart })).code, 409);
    assert.equal((await request("status", draft)).response.state, "DRAFT");

    process.env.IZU_PHASE4A_FIXTURE = "0";
    const production = client();
    assert.deepEqual((await production("smoke", {})).response, {});
    const preview = (await production("review", draft)).response;
    assert.equal(preview.blocked, true);
    assert.equal((await production("approve", { ...draft, token: preview.token })).code, 409);
    assert.equal((await production("status", draft)).response.state, "DRAFT");
    process.env.IZU_PHASE4A_SMOKE = "1";
    const smoke = client();
    const fixed = (await smoke("smoke", {})).response;
    assert.equal(fixed.seconds, 60);
    assert.equal((await smoke("review", { ...fixed, prompt: "Different prompt" })).code, 409);
    assert.equal((await smoke("review", { ...fixed, id: randomUUID() })).code, 409);
    assert.equal((await smoke("approve", draft)).code, 409);
  } finally {
    if (saved === undefined) delete process.env.IZU_PHASE4A_FIXTURE;
    else process.env.IZU_PHASE4A_FIXTURE = saved;
    if (savedSmoke === undefined) delete process.env.IZU_PHASE4A_SMOKE;
    else process.env.IZU_PHASE4A_SMOKE = savedSmoke;
  }
});
