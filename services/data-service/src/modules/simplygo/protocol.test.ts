import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  API_URL,
  apiSettings,
  appHeaders,
  APP_STORE_LOOKUP,
  compareVersions,
  forgetLearnedVersion,
  historyKeyOf,
  latestAppVersion,
  last4Of,
  mobileOtpBody,
  mobileSent,
  nextPageOf,
  parseCards,
  parseTopUps,
  parseTrips,
  parseWhen,
  readAnswer,
  SimplyGoApi,
  SimplyGoError,
  type CardInfo,
  type SimplyGoConfig,
} from "./protocol";
import { maskMobile, normaliseMobile, signInByOf } from "./account";
import { daysOf } from "./schedule";

/**
 * Ported from twee's server/test/simplygo-history.test.ts (fortu-ef11).
 * Everything is made up: no real SimplyGo data or account, and no request
 * leaves the test (fetch is a fake). The requests and answers are written from
 * the SimplyGo 9.32.0 app's own code (decompiled in twee-e3f6:
 * RefreshTokenInterceptor, UserApi, OtpApi and CardApi, TfaAuthorizeRequest,
 * UserEntity, CardEntity, AbtTransactionRequestV5, TransactionTripV5).
 */

const SGT = 8 * 3_600_000;
/** December 2026 at hh:mm(:ss), Singapore. */
const dec = (day: number, hhmm: string, ss = 0) => Date.UTC(2026, 11, day, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3)), ss) - SGT;

const CONFIG: SimplyGoConfig = { account: "rider@example.test", password: "correct horse", apiUrl: API_URL, appVersion: "9.32.0" };

/** A fetch that keeps what it was sent and answers from a list. */
function recorder(answers: { status: number; json: unknown }[]) {
  const sent: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    sent.push({
      url: String(url),
      method: init!.method!,
      headers: init!.headers as Record<string, string>,
      body: init!.body === undefined ? undefined : JSON.parse(String(init!.body)),
    });
    const a = answers.shift()!;
    return new Response(JSON.stringify(a.json), { status: a.status });
  }) as typeof fetch;
  return { sent, fetchFn };
}

describe("requests, as the 9.32.0 app sends them", () => {
  test("every request: the session's token and client id, then the app's type, version and device (RefreshTokenInterceptor)", () => {
    assert.deepEqual(appHeaders({ appVersion: "9.32.0" }), {
      "content-type": "application/json",
      accept: "application/json,image/*",
      "x-auth-token": "",
      "x-client-id": "",
      "x-app-type": "ANDROID",
      "x-app-version": "9.32.0",
      "x-device-model": "Fortuna server",
      "x-os-version": "Android 14 ( API 34)",
    });
    const h = appHeaders({ appVersion: "9.32.0", token: "tok", clientId: "cid", userAgent: "okhttp/4.10.0" });
    assert.equal(h["x-auth-token"], "tok");
    assert.equal(h["x-client-id"], "cid");
    assert.equal(h["user-agent"], "okhttp/4.10.0");
    // No app signature: the 2021 amx header is what the gateway refused.
    assert.ok(!Object.keys(h).some((k) => k === "authorization"));
  });

  test("the sign-in: v2/users/login with TfaAuthorizeRequest; E412 sends the code by email under the account's client id", async () => {
    const { sent, fetchFn } = recorder([
      { status: 400, json: { code: "E412", message: "Two-factor authentication required", data: "client-42", error: [] } },
      { status: 200, json: { code: "", message: "", data: null } },
    ]);
    const api = new SimplyGoApi(CONFIG, fetchFn);
    await assert.rejects(api.signIn("1234567890"), (e: SimplyGoError) => e.kind === "otp" && e.clientId === "client-42");
    assert.equal(sent[0].url, "https://simplygobff.ezlink.com.sg/v2/users/login");
    assert.equal(sent[0].method, "POST");
    assert.deepEqual(sent[0].body, { mobile_or_email: CONFIG.account, password: CONFIG.password, device_id: "1234567890", device_name: "Fortuna server" });
    assert.equal(sent[0].headers["x-client-id"], "");
    assert.equal(sent[1].url, "https://simplygobff.ezlink.com.sg/v1/email-otp");
    assert.deepEqual(sent[1].body, { check_availability: false, email: CONFIG.account });
    assert.equal(sent[1].headers["x-client-id"], "client-42");
    assert.equal(api.count, 2);
  });

  test("the code: v1/users/authentication with pin_code → the session from UserEntity", async () => {
    const { sent, fetchFn } = recorder([{ status: 200, json: { code: "", message: "", data: { access_token: "tok", refresh_token: "ref", client_id: "client-42", email: "x" } } }]);
    const s = await new SimplyGoApi(CONFIG, fetchFn).verify("1234567890", "123456", "client-42");
    assert.deepEqual(s, { token: "tok", refresh: "ref", clientId: "client-42" });
    assert.equal(sent[0].url, "https://simplygobff.ezlink.com.sg/v1/users/authentication");
    assert.deepEqual(sent[0].body, { mobile_or_email: CONFIG.account, password: CONFIG.password, device_id: "1234567890", device_name: "Fortuna server", pin_code: "123456" });
    assert.equal(sent[0].headers["x-client-id"], "client-42");
  });

  test("cards and a card's journeys: v2/cards, then v5/{abt|emv}/{can}/transactions with yyyyMMdd days", async () => {
    const session = { token: "tok", refresh: "ref", clientId: "client-42" };
    const { sent, fetchFn } = recorder([
      {
        status: 200,
        json: {
          code: "",
          message: "",
          data: {
            success: [],
            failed: [],
            allCards: [
              { can: "1000200030004000", type: "ABT", masked_pan: null, created_at: "20250101", last_txn_at: "20261214", tokenized_date: "01022025" },
              { can: "lta-tok-1", type: "EMV", masked_pan: "5500 XXXX XXXX 4591" },
              { can: "8000", type: "CBT" },
            ],
          },
        },
      },
      { status: 200, json: { code: "", message: "", data: { transactions_by_date: [] } } },
      { status: 200, json: { code: "", message: "", data: { transactions_by_date: [] } } },
    ]);
    const api = new SimplyGoApi(CONFIG, fetchFn);
    const cards = await api.cards(session);
    assert.equal(sent[0].method, "GET");
    assert.equal(sent[0].url, "https://simplygobff.ezlink.com.sg/v2/cards");
    assert.equal(sent[0].body, undefined);
    assert.equal(sent[0].headers["x-auth-token"], "tok");
    assert.equal(sent[0].headers["x-client-id"], "client-42");
    assert.deepEqual(cards, [
      { id: "1000200030004000", kind: "abt", created: "20250101", lastTxn: "20261214", tokenized: "20250201", card: { can: "1000200030004000", maskedPan: null } },
      { id: "lta-tok-1", kind: "emv", card: { can: null, maskedPan: "5500 XXXX XXXX 4591" } },
    ]);
    const { from, to } = daysOf(dec(15, "07:15"));
    await api.trips(session, cards[0], SimplyGoApi.tripsBody(cards[0], from, to), from);
    await api.trips(session, cards[1], SimplyGoApi.tripsBody(cards[1], from, to), from);
    assert.equal(sent[1].url, "https://simplygobff.ezlink.com.sg/v5/abt/1000200030004000/transactions");
    assert.deepEqual(sent[1].body, { card_created_date: "20250101", end_date: "20261215", fetch_all: true, last_txn_date: "20261214", start_date: "20261214", tokenized_date: "20250201" });
    assert.equal(sent[2].url, "https://simplygobff.ezlink.com.sg/v5/emv/lta-tok-1/transactions");
    assert.deepEqual(sent[2].body, { end_date: "20261215", start_date: "20261214" });
  });

  test("an expired token is refreshed as the app does: v1/user/refresh_token", async () => {
    const { sent, fetchFn } = recorder([{ status: 200, json: { code: "", message: "", data: { access_token: "tok-2" } } }]);
    const s = await new SimplyGoApi(CONFIG, fetchFn).refresh({ token: "tok", refresh: "ref", clientId: "client-42" });
    assert.deepEqual(s, { token: "tok-2", refresh: "ref", clientId: "client-42" });
    assert.equal(sent[0].url, "https://simplygobff.ezlink.com.sg/v1/user/refresh_token");
    assert.deepEqual(sent[0].body, { access_token: "tok", client_id: "client-42", refresh_token: "ref" });
    assert.equal(sent[0].headers["x-auth-token"], "tok");
  });

  test("the API's address from the environment: https only; the app version by default", () => {
    assert.equal(apiSettings({}).apiUrl, "https://simplygobff.ezlink.com.sg/");
    assert.equal(apiSettings({}).appVersion, "9.34.0");
    assert.equal(apiSettings({ SIMPLYGO_APP_VERSION: " 9.35.1 " }).appVersion, "9.35.1");
    assert.equal(apiSettings({ SIMPLYGO_API_URL: "https://fake.test" }).apiUrl, "https://fake.test/");
    assert.throws(() => apiSettings({ SIMPLYGO_API_URL: "http://x/" }), /https/);
  });

  test("unreachable, busy and gateway refusals read as network and session; non-JSON as changed", async () => {
    const failing = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await assert.rejects(new SimplyGoApi(CONFIG, failing).cards({ token: "t", refresh: "", clientId: "c" }), (e: SimplyGoError) => e.kind === "network");
    const busy = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    await assert.rejects(new SimplyGoApi(CONFIG, busy).cards({ token: "t", refresh: "", clientId: "c" }), (e: SimplyGoError) => e.kind === "network");
    const gateway = (async () => new Response("<html>401</html>", { status: 401 })) as unknown as typeof fetch;
    await assert.rejects(new SimplyGoApi(CONFIG, gateway).cards({ token: "t", refresh: "", clientId: "c" }), (e: SimplyGoError) => e.kind === "session");
    const html = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    await assert.rejects(new SimplyGoApi(CONFIG, html).cards({ token: "t", refresh: "", clientId: "c" }), (e: SimplyGoError) => e.kind === "changed");
    // At the code step the gateway's refusal is the pending sign-in gone, not the password.
    await assert.rejects(new SimplyGoApi(CONFIG, gateway).verify("1234567890", "123456", "client-42"), (e: SimplyGoError) => e.kind === "otpExpired");
  });

  test("22 Dec 2026: a code whose sign-in SimplyGo dropped gets 401 'session has expired', read as otpExpired, not a refused sign-in", async () => {
    const said = "Your session has expired, please log in again.";
    const expired = (async () => new Response(JSON.stringify({ code: "", message: said, data: null }), { status: 401 })) as unknown as typeof fetch;
    await assert.rejects(
      new SimplyGoApi(CONFIG, expired).verify("1234567890", "123456", "client-42"),
      (e: SimplyGoError) => e.kind === "otpExpired" && e.said === said && !e.message.includes("123456"),
    );
  });
});

describe("signing in with a mobile number", () => {
  const MOBILE: SimplyGoConfig = { ...CONFIG, account: "+6591234567" };
  const codeAsked = { status: 400, json: { code: "E412", message: "Two-factor authentication required", data: "client-42" } };

  test("numbers as people type them become +65XXXXXXXX; anything else isn't a Singapore mobile number", () => {
    for (const typed of ["91234567", "9123 4567", " +65 9123 4567 ", "+6591234567", "6591234567", "65 9123-4567", "(+65) 91234567"])
      assert.equal(normaliseMobile(typed), "+6591234567", typed);
    assert.equal(normaliseMobile("81234567"), "+6581234567");
    // A landline, too short or long, another country, an email, an 8-digit number that only starts with 65.
    for (const typed of ["61234567", "9123456", "912345678", "+60 12 345 6789", "65912345", "rider@example.test", "91234567@example.test", ""])
      assert.equal(normaliseMobile(typed), null, typed);
    assert.equal(signInByOf("+6591234567"), "mobile");
    assert.equal(signInByOf("rider@example.test"), "email");
    assert.equal(maskMobile("+6591234567"), "+65 •••• 4567");
  });

  test("the code is asked for at v1/mobile-otp under E412's client id, and checked with the same mobile_or_email as the sign-in", async () => {
    const { sent, fetchFn } = recorder([
      codeAsked,
      { status: 200, json: { code: "", message: "", data: null } },
      { status: 200, json: { code: "", message: "", data: { access_token: "tok", refresh_token: "ref", client_id: "client-42" } } },
    ]);
    const api = new SimplyGoApi(MOBILE, fetchFn);
    await assert.rejects(api.signIn("1234567890"), (e: SimplyGoError) => e.kind === "otp" && e.clientId === "client-42");
    await api.verify("1234567890", "123456", "client-42");
    assert.deepEqual(sent.map((s) => s.url.replace(API_URL, "")), ["v2/users/login", "v1/mobile-otp", "v1/users/authentication"]);
    const credentials = { mobile_or_email: mobileSent(MOBILE.account), password: CONFIG.password, device_id: "1234567890", device_name: "Fortuna server" };
    assert.deepEqual(sent[0].body, credentials);
    assert.deepEqual(sent[1].body, mobileOtpBody(MOBILE.account));
    assert.equal(sent[1].headers["x-client-id"], "client-42");
    assert.deepEqual(sent[2].body, { ...credentials, pin_code: "123456" });
    assert.equal(sent[2].headers["x-client-id"], "client-42");
    assert.match(api.trace.join(" | "), /^v2\/users\/login 400 .* \| v1\/mobile-otp 200 .* \| v1\/users\/authentication 200 /);
    assert.ok(!api.trace.join().includes("91234567"));
  });

  test("E451 asks for a code only when the sign-in is by email, as in the app", () => {
    const e451 = { code: "E451", message: "x", data: "client-42" };
    assert.throws(() => readAnswer(400, e451, "signIn"), (e: SimplyGoError) => e.kind === "otp");
    assert.throws(() => readAnswer(400, e451, "signIn", true), (e: SimplyGoError) => e.kind === "login");
  });

  test("neither the trace nor what SimplyGo said keeps a number or an address", async () => {
    const { fetchFn } = recorder([{ status: 400, json: { code: "E1", message: "No account for +65 9123 4567.", data: { "6591234567": 1, "rider@example.test": 1 } } }]);
    const api = new SimplyGoApi(MOBILE, fetchFn);
    await assert.rejects(api.signIn("1234567890"), (e: SimplyGoError) => e.kind === "login" && e.said === "No account for •••.");
    assert.match(api.trace[0], /data:\{#:number,#:number\}/);
  });
});

describe("the code step's guessed v2 address, tried once after the generic 401", () => {
  const generic = { status: 401, json: { code: null, data: null, message: "Your session has expired, please log in again." } };
  const signedIn = { status: 200, json: { code: "", message: "", data: { access_token: "tok", refresh_token: "ref", client_id: "client-42" } } };
  const paths = (sent: { url: string }[]) => sent.map((s) => s.url.replace(API_URL, ""));

  for (const account of [CONFIG.account, "+6591234567"]) {
    test(`taken there, it's signed in (${signInByOf(account)})`, async () => {
      const { sent, fetchFn } = recorder([generic, signedIn]);
      const api = new SimplyGoApi({ ...CONFIG, account }, fetchFn);
      assert.deepEqual(await api.verify("1234567890", "123456", "client-42"), { token: "tok", refresh: "ref", clientId: "client-42" });
      assert.deepEqual(paths(sent), ["v1/users/authentication", "v2/users/authentication"]);
      assert.deepEqual(sent[1].body, sent[0].body);
      assert.deepEqual(sent[1].headers, sent[0].headers);
    });
  }

  test("refused there in any way, the first failure stands, it isn't asked again, and the trace has both", async () => {
    const refusals = [
      { status: 404, json: { code: "", message: "Not found", data: null } },
      generic,
      { status: 400, json: { code: "E403", message: "Invalid OTP.", data: null } },
      { status: 400, json: { code: null, message: "A newer version of the app is available.", data: null } },
      { status: 503, json: {} },
      { status: 200, json: { code: "", message: "", data: {} } },
    ];
    for (const refusal of refusals) {
      const { sent, fetchFn } = recorder([generic, refusal]);
      const api = new SimplyGoApi(CONFIG, fetchFn);
      await assert.rejects(api.verify("1234567890", "123456", "client-42"), (e: SimplyGoError) => e.kind === "otpExpired" && e.said === generic.json.message);
      assert.deepEqual(paths(sent), ["v1/users/authentication", "v2/users/authentication"]);
      assert.equal(api.trace.length, 2);
      assert.ok(api.trace[1].startsWith(`v2/users/authentication ${refusal.status} `));
    }
  });

  test("not tried for a wrong code, a 401 with a code of its own, or a gateway's refusal", async () => {
    const answers = [
      { status: 400, json: { code: "E403", message: "Invalid OTP.", data: null } },
      { status: 401, json: { code: null, message: "Invalid OTP.", data: null } },
      { status: 401, json: { code: "E499", message: "Your session has expired, please log in again.", data: null } },
    ];
    for (const answer of answers) {
      const { sent, fetchFn } = recorder([answer]);
      await assert.rejects(new SimplyGoApi(CONFIG, fetchFn).verify("1234567890", "123456", "client-42"), SimplyGoError);
      assert.deepEqual(paths(sent), ["v1/users/authentication"]);
    }
    let asked = 0;
    const gateway = (async () => (asked++, new Response("<html>", { status: 401 }))) as unknown as typeof fetch;
    await assert.rejects(new SimplyGoApi(CONFIG, gateway).verify("1234567890", "123456", "client-42"), SimplyGoError);
    assert.equal(asked, 1);
  });
});

describe("reading answers", () => {
  test("EZ-Link's envelope: data on a 2xx, and refusals told apart by who's asking", () => {
    assert.deepEqual(readAnswer(200, { code: "", message: "", data: [1] }, "call"), [1]);
    const kind = (status: number, json: unknown, during: "signIn" | "otp" | "call") => {
      try {
        readAnswer(status, json, during);
        return "none";
      } catch (e) {
        return (e as SimplyGoError).kind;
      }
    };
    assert.equal(kind(400, { code: "E412", message: "TFA", data: "client-42" }, "signIn"), "otp");
    assert.equal(kind(400, { code: "E451", message: "TFA", data: "client-42" }, "signIn"), "otp");
    assert.equal(kind(400, { code: "E412", message: "TFA", data: null }, "signIn"), "changed");
    assert.equal(kind(400, { code: "E401", message: "Invalid email or password." }, "signIn"), "login");
    assert.equal(kind(400, { code: "E403", message: "Invalid OTP." }, "otp"), "badCode");
    // A 401 at the code step: a bad code only when it plainly says so; otherwise the pending sign-in is gone.
    assert.equal(kind(401, { code: "", message: "Your session has expired, please log in again." }, "otp"), "otpExpired");
    assert.equal(kind(401, { code: "", message: "Unauthorized" }, "otp"), "otpExpired");
    assert.equal(kind(401, { code: "E403", message: "Invalid OTP." }, "otp"), "badCode");
    assert.equal(kind(401, { code: "", message: "The code you entered is incorrect." }, "otp"), "badCode");
    assert.equal(kind(401, { code: "", message: "Unauthorized" }, "call"), "session");
    assert.equal(kind(404, { code: "", message: "Not found" }, "call"), "changed");
    // What the live BFF answered twee-e3f6's one test request (an empty sign-in): the wrong shape was sent.
    assert.equal(
      kind(400, { code: "", data: null, message: "Api Request Error: fields device.deviceId , password , device.deviceName require not empty", error: [] }, "signIn"),
      "changed",
    );
    assert.equal(kind(200, { result: "ok" }, "call"), "changed");
    assert.equal(kind(200, "<html>", "call"), "changed");
  });

  test("dates and times in the forms the API may use", () => {
    assert.deepEqual(parseWhen("14-12-2026 18:11:40"), { date: [2026, 12, 14], time: [18, 11, 40] });
    assert.deepEqual(parseWhen("14/12/2026 06:11 PM"), { date: [2026, 12, 14], time: [18, 11, 0] });
    assert.deepEqual(parseWhen("14 Dec 2026, 18:11"), { date: [2026, 12, 14], time: [18, 11, 0] });
    assert.deepEqual(parseWhen("2026-12-14T18:11:40"), { date: [2026, 12, 14], time: [18, 11, 40] });
    assert.deepEqual(parseWhen("2026-12-14T10:11:40Z"), { ms: dec(14, "18:11", 40) });
    assert.deepEqual(parseWhen(`/Date(${dec(14, "18:11")})/`), { ms: dec(14, "18:11") });
    assert.deepEqual(parseWhen("14-12-2026"), { date: [2026, 12, 14] });
    assert.deepEqual(parseWhen("6:11 pm"), { time: [18, 11, 0] });
    assert.equal(parseWhen("tomorrow"), null);
    assert.equal(parseWhen("31-13-2026"), null);
  });

  test("cards: only those v5 serves (ABT, EMV), each with the can its history is asked by, and its last 4", () => {
    assert.deepEqual(parseCards([{ can: "1000200030004000", type: "ABT" }]), [{ id: "1000200030004000", kind: "abt", card: { can: "1000200030004000", maskedPan: null } }]);
    assert.deepEqual(parseCards({ success: [{ can: "x", type: "CBT" }] }), []);
    assert.throws(() => parseCards({ status: "ok" }), (e: SimplyGoError) => e.kind === "changed" && e.shape === "{status:string}");
    assert.throws(() => parseCards([{ type: "EMV", card_name: "no can" }]), (e: SimplyGoError) => e.kind === "changed");
    assert.equal(last4Of({ kind: "emv", maskedPan: "5500 XXXX XXXX 4591", ref: "lta-tok-1" }), "4591");
    assert.equal(last4Of({ kind: "abt", maskedPan: null, can: "1000200030004000", ref: "1000200030004000" }), "4000");
    assert.equal(last4Of({ kind: "emv", maskedPan: null, ref: "lta-tok-1" }), null);
  });

  const CARD: CardInfo = { id: "lta-tok-1", kind: "emv", card: { can: null, maskedPan: "5500 XXXX XXXX 4591" } };

  const V5 = {
    next_query_detail: { start_date: "20261214", end_date: "20261215", fetch_all: true },
    transactions_by_date: [
      {
        date: "14 Dec 2026",
        transactions: [
          {
            type: "Journey",
            can: "lta-tok-1",
            fare: "1.77",
            entry_location_name: "Opp Blk 1",
            exit_location_name: "Outram Park",
            entry_transaction_date: "14/12/2026 05:31 PM",
            exit_transaction_date: "14/12/2026 05:58 PM",
            trips: [
              { transaction_type: "Bus", bus_service_no: "145", entry_location_name: "Opp Blk 1", exit_location_name: "Redhill Stn", entry_transaction_date: "14/12/2026 05:31 PM", exit_transaction_date: "14/12/2026 05:40 PM", fare: "1.28", status: "Completed" },
              { transaction_type: "Rail", bus_service_no: null, entry_location_name: "Redhill", exit_location_name: "Outram Park", entry_transaction_date: "14/12/2026 05:45 PM", exit_transaction_date: "14/12/2026 05:58 PM", fare: "0.49" },
            ],
          },
          // A top-up or a purchase isn't a ride.
          { type: "Top Up", fare: null, amount: "20.00", entry_location_name: null, merchant_name: "SimplyGo", txn_display_time: "14/12/2026 09:00 AM", trips: [] },
        ],
      },
    ],
  };

  test("v5's journeys with their legs (TransactionTripV5): stops or stations, service, mode, fare, times and the card", () => {
    const legs = parseTrips(V5, CARD);
    assert.deepEqual(
      legs.map(({ key: _k, ...l }) => l),
      [
        { start: dec(14, "17:31"), end: dec(14, "17:40"), mode: "bus", line: "145", from: "Opp Blk 1", to: "Redhill Stn", fareCents: 128, card: CARD.card },
        { start: dec(14, "17:45"), end: dec(14, "17:58"), mode: "train", line: null, from: "Redhill", to: "Outram Park", fareCents: 49, card: CARD.card },
      ],
    );
    assert.equal(legs[0].key.length, 20);
    // A ride alone, with no legs of its own, is its own leg.
    const one = parseTrips(
      { transactions_by_date: [{ date: "14 Dec 2026", transactions: [{ transaction_type: "Rail", entry_location_name: "Outram Park", exit_location_name: "HarbourFront", entry_transaction_date: "14/12/2026 06:02 PM", exit_transaction_date: "14/12/2026 06:11 PM", fare: "0.20", trips: [] }] }] },
      CARD,
    );
    assert.deepEqual(one.map((l) => [l.mode, l.from, l.to, l.fareCents, l.end]), [["train", "Outram Park", "HarbourFront", 20, dec(14, "18:11")]]);
  });

  test("a leg's key is twee's, so the journeys twee wrote are found under the same id", () => {
    // twee's historyKeyOf, for the same leg: sha256 of [card, start, end, mode, line, from, to, fareCents], 20 hex.
    const leg = { start: dec(14, "17:31"), end: dec(14, "17:40"), mode: "bus" as const, line: "145", from: "Opp Blk 1", to: "Redhill Stn", fareCents: 128, card: CARD.card };
    const { createHash } = require("node:crypto") as typeof import("node:crypto");
    const twee = createHash("sha256").update(JSON.stringify(["5500 XXXX XXXX 4591", leg.start, leg.end, "bus", "145", "Opp Blk 1", "Redhill Stn", 128])).digest("hex").slice(0, 20);
    assert.equal(historyKeyOf(leg, CARD.id), twee);
    assert.equal(parseTrips(V5, CARD)[0].key, twee);
  });

  test("an EZ-Link card's top-ups beside its journeys; one whose amount can't be read is counted, not fatal", () => {
    const ezlink: CardInfo = { id: "1000200030004000", kind: "abt", card: { can: "1000200030004000", maskedPan: null } };
    const { topUps, unreadable } = parseTopUps(V5, ezlink);
    assert.equal(unreadable, 0);
    assert.deepEqual(topUps.map(({ key: _k, ...t }) => t), [{ at: dec(14, "09:00"), amountCents: 2000, label: "Top Up", card: ezlink.card }]);
    const odd = parseTopUps({ transactions_by_date: [{ date: "14 Dec 2026", transactions: [{ type: "Auto Top-up", txn_display_time: "14/12/2026 09:00 AM" }] }] }, ezlink);
    assert.deepEqual([odd.topUps.length, odd.unreadable], [0, 1]);
  });

  test("the next page: next_query_detail when it asks for something else in the days read; never the same page again", () => {
    const asked = { end_date: "20261215", start_date: "20261214" };
    assert.equal(nextPageOf(V5, { ...asked, fetch_all: true }, "20261214"), null);
    assert.deepEqual(nextPageOf({ next_query_detail: { start_date: "20261214", end_date: "20261214", page: 2 } }, asked, "20261214"), {
      end_date: "20261214",
      start_date: "20261214",
      page: 2,
    });
    // Older than the days read: not asked.
    assert.equal(nextPageOf({ next_query_detail: { start_date: "20261201", end_date: "20261213" } }, asked, "20261214"), null);
    assert.equal(nextPageOf({ transactions_by_date: [] }, asked, "20261214"), null);
  });

  test("flat legs with a journey's date and times of their own (the older names too); an empty history", () => {
    const legs = parseTrips(
      { data: [{ TripDate: "14-12-2026", Legs: [{ StartTime: "18:05", EndTime: "18:11", BoardingTrainStnName: "Outram Park", AlightingTrainStnName: "HarbourFront", TravelAmount: "0.20" }] }] },
      CARD,
    );
    assert.equal(legs[0].end, dec(14, "18:11"));
    assert.equal(legs[0].mode, "train");
    assert.deepEqual(parseTrips({ transactions_by_date: [] }, CARD), []);
    assert.deepEqual(parseTrips(null, CARD), []);
  });

  test("a leg whose fare or time can't be read means the API changed: its shape, never its values", () => {
    assert.throws(
      () => parseTrips([{ bus_service_no: "98", entry_location_name: "A", fare: "free", exit_transaction_date: "14-12-2026 18:23" }], CARD),
      (e: SimplyGoError) => e.kind === "changed" && /fare/.test(e.message) && !e.shape!.includes("98"),
    );
    assert.throws(
      () => parseTrips([{ bus_service_no: "98", entry_location_name: "A", fare: "0.10", When: "soon" }], CARD),
      (e: SimplyGoError) => e.kind === "changed" && /time/.test(e.message),
    );
    assert.throws(() => parseTrips("nope", CARD), (e: SimplyGoError) => e.kind === "changed");
  });
});

describe("SimplyGo's forced update (19 Dec 2026: 9.32.0 turned away)", () => {
  const FORCED = {
    status: 400,
    json: { code: null, data: null, message: "A newer version of the app is available. To continue using this service, please update to the latest version and try again." },
  };
  const store = (version: unknown) => ({ status: 200, json: { resultCount: 1, results: [{ trackId: 667933103, version }] } });
  const cards = { status: 200, json: { code: "", message: "", data: { allCards: [] } } };
  const session = { token: "tok", refresh: "ref", clientId: "client-42" };

  test("the answer reads as outdated, whoever asks, with what SimplyGo said", () => {
    for (const during of ["signIn", "otp", "call"] as const)
      assert.throws(
        () => readAnswer(400, FORCED.json, during),
        (e: SimplyGoError) => e.kind === "outdated" && /newer app version/.test(e.message) && /update to the latest version/.test(e.said!),
      );
  });

  test("versions compare part by part", () => {
    assert.equal(compareVersions("9.34.0", "9.33.1"), 1);
    assert.equal(compareVersions("9.32.0", "9.34.0"), -1);
    assert.equal(compareVersions("9.34", "9.34.0"), 0);
    assert.equal(compareVersions("10.0.0", "9.99.9"), 1);
  });

  test("the App Store's version: results[0].version, or null when it can't be had", async () => {
    const { sent, fetchFn } = recorder([store("9.35.0")]);
    assert.equal(await latestAppVersion(fetchFn), "9.35.0");
    assert.equal(sent[0].url, APP_STORE_LOOKUP);
    assert.equal(APP_STORE_LOOKUP, "https://itunes.apple.com/lookup?id=667933103&country=sg");
    assert.equal(await latestAppVersion(recorder([{ status: 503, json: {} }]).fetchFn), null);
    assert.equal(await latestAppVersion(recorder([{ status: 200, json: { resultCount: 0, results: [] } }]).fetchFn), null);
    assert.equal(await latestAppVersion(recorder([store("<script>")]).fetchFn), null);
    const failing = (async () => {
      throw new Error("ENOTFOUND");
    }) as unknown as typeof fetch;
    assert.equal(await latestAppVersion(failing), null);
  });

  test("turned away: the App Store's newer version is looked up, the request sent once more with it, and kept for later requests", async () => {
    forgetLearnedVersion();
    try {
      const { sent, fetchFn } = recorder([FORCED, store("9.35.0"), cards, cards]);
      const api = new SimplyGoApi(CONFIG, fetchFn);
      assert.deepEqual(await api.cards(session), []);
      assert.deepEqual(
        sent.map((s) => [s.url.replace(API_URL, ""), s.headers["x-app-version"] ?? null]),
        [["v2/cards", "9.32.0"], [APP_STORE_LOOKUP, null], ["v2/cards", "9.35.0"]],
      );
      // Only SimplyGo's requests count toward the run's cap.
      assert.equal(api.count, 2);
      // A later client in this process sends it from the start.
      await new SimplyGoApi(CONFIG, fetchFn).cards(session);
      assert.equal(sent[3].headers["x-app-version"], "9.35.0");
      // Never below the configured version: a newer SIMPLYGO_APP_VERSION wins over what was learned.
      const newer = recorder([cards]);
      await new SimplyGoApi({ ...CONFIG, appVersion: "9.36.0" }, newer.fetchFn).cards(session);
      assert.equal(newer.sent[0].headers["x-app-version"], "9.36.0");
    } finally {
      forgetLearnedVersion();
    }
  });

  test("the lookup fails, gives nothing newer, or the retry is turned away too: outdated stands, naming the version sent", async () => {
    forgetLearnedVersion();
    try {
      for (const lookup of [{ status: 500, json: {} }, store("9.32.0"), store("9.31.5")]) {
        const { sent, fetchFn } = recorder([FORCED, lookup]);
        const api = new SimplyGoApi(CONFIG, fetchFn);
        await assert.rejects(api.cards(session), (e: SimplyGoError) => e.kind === "outdated" && /newer app version than 9\.32\.0; Fortuna will retry/.test(e.message));
        assert.equal(sent.length, 2);
        assert.equal(api.count, 1);
      }
      const { sent, fetchFn } = recorder([FORCED, store("9.35.0"), FORCED]);
      await assert.rejects(
        new SimplyGoApi(CONFIG, fetchFn).cards(session),
        (e: SimplyGoError) => e.kind === "outdated" && /than 9\.35\.0/.test(e.message) && /update to the latest version/.test(e.said!),
      );
      assert.equal(sent.length, 3);
    } finally {
      forgetLearnedVersion();
    }
  });
});
