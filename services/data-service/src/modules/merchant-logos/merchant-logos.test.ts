import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { withChatDb } from "../chat/test-harness";
import { saveImage } from "../images/image-store";
import type { Guess, GuessInput } from "./domain-guess";
import type { LogoResult } from "./logo-sources";
import { clearMerchantLogo, runMerchantLogos, setMerchantLogo } from "./merchant-logos.service";

const logo = (colour: string) =>
  sharp({ create: { width: 128, height: 128, channels: 4, background: colour } })
    .composite([{ input: { create: { width: 128, height: 40, channels: 4, background: "#ffffff" } }, top: 44, left: 0 }])
    .png()
    .toBuffer();

test("merchant logos: backfill, cache, manual images and corrections", () =>
  withChatDb(async (db) => {
    const storage = await mkdtemp(path.join(os.tmpdir(), "fortuna-logos-"));
    process.env.IMAGE_STORAGE_DIR = storage;
    try {
      const user = await db.user.create({ data: { username: "logos" } });
      const userId = user.id;
      const dining = await db.category.create({ data: { userId, name: "Dining" } });
      const internal = await db.category.create({ data: { userId, name: "Internal" } });
      const add = (description: string, extra: Record<string, unknown> = {}) =>
        db.transaction.create({
          data: { userId, date: new Date("2026-12-01"), description, amountOut: 10, categoryId: dining.id, ...extra },
        });
      const handPicked = await saveImage(db, userId, await logo("#123456"));
      const rides = [await add("Grab* A-A6L35J7GWDWKAV"), await add("Grab* 9f56895362826699 Singapore")];
      const person = await add("SEND MONEY TO 98319955", { label: "Food" });
      const hawker = await add("EDMOND CHICKEN RICE", { label: "Edmond Chicken Rice" });
      const sushi = await add("SUSHIRO SINGAPORE");
      const journey = await add("SimplyGo: Lakeside - Blk 1");
      const transfer = await add("Grab* A-TRANSFER", { categoryId: internal.id });
      const manual = await add("Grab* A-MANUAL", { imageId: handPicked.id, imageSource: "manual" });
      const cleared = await add("NETFLIX.COM SINGAPORE", { imageSource: "manual" });

      const asked: GuessInput[][] = [];
      const looked: string[] = [];
      const guess = async (_: string, merchants: GuessInput[]): Promise<Guess[]> => {
        asked.push(merchants);
        return merchants.map((m) => ({
          key: m.key,
          domain: m.key === "sushiro" ? "sushiro.com.sg" : null,
          confidence: m.key === "sushiro" ? 0.95 : 0.2,
        }));
      };
      const logos: Record<string, Buffer> = {
        "grab.com": await logo("#00b14f"),
        "sushiro.com.sg": await logo("#c8102e"),
        "grab.sg": await logo("#00a040"),
      };
      const find = async (domain: string): Promise<LogoResult> => {
        looked.push(domain);
        return logos[domain]
          ? { found: true, png: logos[domain], source: "site", sourceUrl: `https://${domain}/icon.png` }
          : { found: false, reason: "not_found" };
      };
      const options = { guess, find, delayMs: 0 };
      const imageOf = async (id: string) =>
        db.transaction.findUniqueOrThrow({ where: { id }, select: { imageId: true, imageSource: true } });

      const first = await runMerchantLogos(db, userId, options);
      assert.equal(first.attached, 3);
      const [ride1, ride2] = [await imageOf(rides[0].id), await imageOf(rides[1].id)];
      assert.equal(ride1.imageSource, "auto");
      assert.ok(ride1.imageId);
      assert.equal(ride2.imageId, ride1.imageId, "one stored logo for every ride");
      assert.equal((await imageOf(sushi.id)).imageSource, "auto");
      for (const id of [person.id, hawker.id, journey.id, transfer.id])
        assert.deepEqual(await imageOf(id), { imageId: null, imageSource: null });
      assert.deepEqual(await imageOf(manual.id), { imageId: handPicked.id, imageSource: "manual" });
      assert.deepEqual(await imageOf(cleared.id), { imageId: null, imageSource: "manual" });
      assert.deepEqual(looked.sort(), ["grab.com", "sushiro.com.sg"]);
      // Only merchants no rule knew are asked about, and never the person or the journey.
      assert.deepEqual(asked.flat().map((m) => m.key).sort(), ["edmond chicken rice", "sushiro"]);
      assert.equal(
        (await db.merchantLogo.findUniqueOrThrow({ where: { userId_merchantKey: { userId, merchantKey: "edmond chicken rice" } } })).status,
        "no_logo",
      );

      // Running again does nothing new.
      asked.length = looked.length = 0;
      assert.deepEqual(await runMerchantLogos(db, userId, options), { filed: 0, guessed: 0, looked: 0, found: 0, attached: 0 });
      assert.equal(asked.length + looked.length, 0);

      // A new ride gets the cached logo without another lookup.
      const later = await add("Grab* A-LATER SINGAPORE SG");
      const third = await runMerchantLogos(db, userId, options);
      assert.equal(third.attached, 1);
      assert.equal(looked.length, 0);
      assert.equal((await imageOf(later.id)).imageId, ride1.imageId);

      // Correcting the merchant's logo moves its automatic logos, not the hand-picked one.
      const corrected = await setMerchantLogo(db, userId, rides[0].id, { domain: "https://www.grab.sg/" }, { find });
      assert.equal(corrected.transactions, 3);
      for (const id of [rides[0].id, rides[1].id, later.id]) assert.equal((await imageOf(id)).imageId, corrected.imageId);
      assert.deepEqual(await imageOf(manual.id), { imageId: handPicked.id, imageSource: "manual" });
      assert.equal(await db.storedImage.count({ where: { id: ride1.imageId! } }), 0, "the replaced logo is deleted");
      const grab = await db.merchantLogo.findUniqueOrThrow({ where: { userId_merchantKey: { userId, merchantKey: "grab.com" } } });
      assert.equal(grab.domain, "grab.sg");
      assert.equal(grab.domainSource, "user");

      // "No logo for this merchant" clears it and the job doesn't bring it back.
      await clearMerchantLogo(db, userId, sushi.id);
      assert.deepEqual(await imageOf(sushi.id), { imageId: null, imageSource: null });
      await runMerchantLogos(db, userId, options);
      assert.deepEqual(await imageOf(sushi.id), { imageId: null, imageSource: null });

      // Rows that aren't from a merchant can't get a merchant logo.
      await assert.rejects(setMerchantLogo(db, userId, person.id, { domain: "grab.com" }, { find }), /isn't from a merchant/);
    } finally {
      await rm(storage, { recursive: true, force: true });
    }
  }));

test("merchant logos: without a chat model, unknown merchants wait and are asked later", () =>
  withChatDb(async (db) => {
    const storage = await mkdtemp(path.join(os.tmpdir(), "fortuna-logos-"));
    process.env.IMAGE_STORAGE_DIR = storage;
    try {
      const user = await db.user.create({ data: { username: "logos-no-model" } });
      await db.transaction.create({
        data: { userId: user.id, date: new Date("2026-12-01"), description: "SUSHIRO SINGAPORE", amountOut: 10 },
      });
      let calls = 0;
      const unavailable = async () => {
        calls++;
        return null;
      };
      const find = async (): Promise<LogoResult> => ({ found: false, reason: "not_found" });
      const now = new Date("2026-12-14T00:00:00Z");
      await runMerchantLogos(db, user.id, { guess: unavailable, find, now });
      const waiting = await db.merchantLogo.findFirstOrThrow({ where: { userId: user.id } });
      assert.equal(waiting.status, "pending");
      assert.equal(waiting.note, "no_chat_model");
      assert.ok(waiting.nextAttemptAt! > now);
      await runMerchantLogos(db, user.id, { guess: unavailable, find, now: new Date(now.getTime() + 60000) });
      assert.equal(calls, 1, "not asked again before its retry time");
    } finally {
      await rm(storage, { recursive: true, force: true });
    }
  }));

test("merchant logos: a site-only miss is tried at logo.dev once a key is set", () =>
  withChatDb(async (db) => {
    const storage = await mkdtemp(path.join(os.tmpdir(), "fortuna-logos-"));
    process.env.IMAGE_STORAGE_DIR = storage;
    try {
      const user = await db.user.create({ data: { username: "logos-key-later" } });
      const ride = await db.transaction.create({
        data: { userId: user.id, date: new Date("2026-12-01"), description: "MCDONALDS 930193 SINGAPORE", amountOut: 10 },
      });
      const looked: string[] = [];
      const guess = async () => [];
      const siteOnly = async (domain: string): Promise<LogoResult> => {
        looked.push(`site:${domain}`);
        return { found: false, reason: "no_icon", askedLogoDev: false };
      };
      await runMerchantLogos(db, user.id, { guess, find: siteOnly, delayMs: 0, hasLogoDevKey: false });
      await runMerchantLogos(db, user.id, { guess, find: siteOnly, delayMs: 0, hasLogoDevKey: false });
      assert.deepEqual(looked, ["site:mcdonalds.com.sg"]);

      const withKey = async (domain: string): Promise<LogoResult> => {
        looked.push(`logo.dev:${domain}`);
        return { found: true, png: await logo("#da291c"), source: "logo.dev", sourceUrl: `logo.dev:${domain}`, askedLogoDev: true };
      };
      const stats = await runMerchantLogos(db, user.id, { guess, find: withKey, delayMs: 0, hasLogoDevKey: true });
      assert.equal(stats.attached, 1);
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: ride.id } })).imageSource, "auto");
      // Asked once: the next pass leaves it.
      await runMerchantLogos(db, user.id, { guess, find: withKey, delayMs: 0, hasLogoDevKey: true });
      assert.deepEqual(looked, ["site:mcdonalds.com.sg", "logo.dev:mcdonalds.com.sg"]);
    } finally {
      await rm(storage, { recursive: true, force: true });
    }
  }));
