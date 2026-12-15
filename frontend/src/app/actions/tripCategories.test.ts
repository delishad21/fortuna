import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { mobileSessionContext } from "@/lib/mobile/context";

const url = process.env.CHAT_TEST_DATABASE_URL;

test("trip categories seed once and move spending and leftover references together", { skip: !url }, async () => {
  const database = new URL(url!);
  assert.ok(["localhost", "127.0.0.1"].includes(database.hostname));
  assert.equal(database.pathname, "/fortuna_chat_test");
  process.env.DATABASE_URL = url;
  const { prisma } = await import("@/lib/db/client");
  const { getCategories, createCategory, updateCategory, deleteCategory } = await import("./categories");
  const user = await prisma.user.create({ data: { username: randomUUID() } });
  try {
    await mobileSessionContext.run({ user: { id: user.id, email: "test@example.invalid" }, expires: "2099-01-01" }, async () => {
      const regular = await createCategory("Dining", "#123456");
      const initial = await getCategories({ scope: "trips" });
      assert.equal(initial.length, 5);
      const flights = initial.find((item) => item.name === "Flights")!;
      assert.ok(flights.tripOnly);
      await updateCategory(flights.id, "Air travel", "#abcdef", "tag");
      const created = await createCategory("Hotels", "#000000", undefined, true);
      assert.deepEqual((await getCategories()).map((item) => item.id), [regular.id]);
      const tripId = randomUUID();
      const entryId = randomUUID();
      await prisma.$executeRaw`
        INSERT INTO trips (id, user_id, name, start_date, updated_at)
        VALUES (${tripId}, ${user.id}, 'Test', now(), now())`;
      await prisma.$executeRaw`
        INSERT INTO trip_entries (id, trip_id, type, transaction_date, description, local_currency,
          local_amount, fx_rate, base_amount, category_id, metadata)
        VALUES (${entryId}, ${tripId}, 'spending', now(), 'Test', 'SGD', 10, 1, 10, ${created.id},
          jsonb_build_object('linkage', jsonb_build_object('leftoverCategoryId', ${created.id}::text)))`;
      const management = await getCategories({ scope: "management" });
      assert.ok(management.find((item) => item.id === created.id)?.inUse);
      await assert.rejects(deleteCategory(created.id), /in use/);
      await assert.rejects(deleteCategory(created.id, created.id), /different category/);
      await deleteCategory(created.id, regular.id);
      const [moved] = await prisma.$queryRaw<{ category_id: string; leftover: string }[]>`
        SELECT category_id, metadata #>> '{linkage,leftoverCategoryId}' AS leftover
        FROM trip_entries WHERE id = ${entryId}`;
      assert.deepEqual(moved, { category_id: regular.id, leftover: regular.id });
      const updated = await getCategories({ scope: "trips" });
      assert.equal(updated.find((item) => item.id === flights.id)?.name, "Air travel");
      await deleteCategory(flights.id);
      assert.equal((await getCategories({ scope: "trips" })).length, 4);
    });
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});

test("count in spending, entry counts, and deleting a category moves its ledger entries", { skip: !url }, async () => {
  process.env.DATABASE_URL = url;
  const { prisma } = await import("@/lib/db/client");
  const { getCategories, createCategory, deleteCategory, setCategoryCountInSpending } = await import("./categories");
  const { getCurrentUser, updateAnalyticsExcludedCategories } = await import("./user");
  const user = await prisma.user.create({ data: { username: randomUUID() } });
  try {
    await mobileSessionContext.run({ user: { id: user.id, email: "test@example.invalid" }, expires: "2099-01-01" }, async () => {
      const shopping = await createCategory("Shopping", "#123456");
      const gifts = await createCategory("Gifts", "#654321");
      assert.equal(shopping.countInSpending, true);
      assert.equal((await setCategoryCountInSpending(shopping.id, false)).countInSpending, false);
      assert.deepEqual((await getCurrentUser())!.analyticsExcludedCategoryIds, [shopping.id]);
      await updateAnalyticsExcludedCategories([gifts.id]);
      const flags = await getCategories();
      assert.equal(flags.find((c) => c.id === shopping.id)?.countInSpending, true);
      assert.equal(flags.find((c) => c.id === gifts.id)?.countInSpending, false);

      const tx = await prisma.transaction.create({
        data: { userId: user.id, date: new Date(), description: "Shoes", amountOut: 40, categoryId: shopping.id },
      });
      await prisma.$executeRaw`
        INSERT INTO import_rules (id, user_id, name, match_type, match_value, set_category_name, updated_at)
        VALUES (${randomUUID()}, ${user.id}, 'Shoes', 'description_contains', 'SHOES', 'Shopping', now())`;
      const counted = (await getCategories({ scope: "management" })).find((c) => c.id === shopping.id)!;
      assert.equal(counted.transactionCount, 1);
      assert.equal(counted.tripEntryCount, 0);
      const tripOnly = await createCategory("Ferries", "#000000", undefined, true);
      await assert.rejects(deleteCategory(shopping.id, tripOnly.id), /Trip-only categories/);
      await deleteCategory(shopping.id, gifts.id);
      assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } })).categoryId, gifts.id);
      const [rule] = await prisma.$queryRaw<{ set_category_name: string }[]>`
        SELECT set_category_name FROM import_rules WHERE user_id = ${user.id}`;
      assert.equal(rule.set_category_name, "Gifts");
      await deleteCategory(gifts.id);
      assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } })).categoryId, null);
    });
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
