import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanDomain, domainInText, matchMerchant, normaliseMerchant } from "./merchant";

const match = (description: string, label?: string, categoryName?: string) =>
  matchMerchant({ description, label, categoryName });

describe("merchant rules", () => {
  it("knows common merchants from the bank text", () => {
    assert.equal((match("Grab* A-A6L35J7GWDWKAV") as any).domain, "grab.com");
    assert.equal((match("NETFLIX.COM SINGAPORE SG") as any).domain, "netflix.com");
    assert.equal((match("SHOPEE SG MP SINGAPORE", "Charger for Madeline") as any).domain, "shopee.sg");
    assert.equal((match("FAIRPRICE FINEST - BED SINGAPORE SG") as any).domain, "fairprice.com.sg");
    assert.equal((match("SPOTIFY P2B3C4 STOCKHOLM SE") as any).domain, "spotify.com");
    assert.equal((match("fp*Food Panda Singapore SG") as any).domain, "foodpanda.sg");
    assert.equal((match("WL *STEAM PURCHASE 425-889-9642") as any).domain, "steampowered.com");
  });

  it("reads a domain written in the bank text", () => {
    assert.equal((match("CIRCLES.LIFE WWW.CIRCLES.L") as any).domain, "circles.life");
    assert.equal(domainInText("PIZZAEXPRESS.SG SINGAPORE"), "pizzaexpress.sg");
    assert.equal(domainInText("EDMOND CHIC"), null);
  });

  it("files every ride, outlet and card format under one merchant", () => {
    const keys = [
      "Grab* 9f56895362826699 Singapore",
      "Grab* A-A4OT36BWX49MAV SINGAPORE",
      "Debit Card Transaction GRAB* 965C20BF830AF621 SI NG 20JUN 4628-4500-0502-5128",
    ].map((text) => (match(text) as any).key);
    assert.deepEqual(new Set(keys), new Set(["grab.com"]));
    assert.equal((match("SUBWAY_EASTPOINT MALL SINGAPORE") as any).key, (match("SUBWAY_456 JURONG WEST SINGAPORE") as any).key);
    assert.equal(normaliseMerchant("McDonalds 930193 Singapore"), "mcdonalds");
    assert.equal(normaliseMerchant("INCEPTION SG PTE LTD SINGAPORE SG"), "inception");
    assert.equal(normaliseMerchant("SMP**LITTLE POND-JURONG P"), "little pond jurong p");
    // A place at the start of a name stays.
    assert.equal(normaliseMerchant("SINGAPORE POOLS - SPA"), "singapore pools spa");
  });

  it("leaves unknown merchants for the model, with the label as a hint", () => {
    const result = match("EDMOND CHICKEN RICE CHICKEN RICE", "Edmond Chicken Rice") as any;
    assert.equal(result.domain, null);
    assert.equal(result.key, "edmond chicken rice chicken rice");
    assert.equal(result.sampleLabel, "Edmond Chicken Rice");
  });

  it("never looks up people, transfers, ATM, internal rows or SimplyGo journeys", () => {
    assert.deepEqual(match("SEND MONEY TO 98319955", "Food"), { skip: "person" });
    assert.deepEqual(match("Russell (Mobile ending 9955)", "Teh C Kosong"), { skip: "person" });
    assert.deepEqual(match("Advice Funds Transfer TOP-UP TO PAYLAH! : 96317826", "Grab"), { skip: "person" });
    assert.deepEqual(match("RECEIVE MONEY FROM 96450439", "Reimbursement for Grab"), { skip: "person" });
    assert.deepEqual(match("ATM Transaction 05025128,REDHILL MRT 1"), { skip: "atm" });
    assert.deepEqual(match("SimplyGo: Lakeside - Blk 1", "MRT/Bus (Johan)"), { skip: "simplygo" });
    assert.deepEqual(match("BUS/MRT 957442298 SINGAPORE", "BUS/MRT"), { skip: "simplygo" });
    assert.deepEqual(match("Grab* A-A6L35J7GWDWKAV", "Grab", "Internal"), { skip: "internal" });
    assert.deepEqual(match("CCY CONVERSION FEE SGD 23.80", "Fee"), { skip: "transfer" });
    assert.deepEqual(match("GIRO Salary DSTA 20011477"), { skip: "transfer" });
    assert.deepEqual(match("Advice FAST Payment / Receipt PAYNOW TRANSFER 6059108 TO: ON", "Parts for Home Server"), {
      skip: "transfer",
    });
  });

  it("uses a PayNow payment's label only when it names a known brand", () => {
    const chagee = match("Advice FAST Payment / Receipt PAYNOW TRANSFER 9418277 TO: HI", "Chagee") as any;
    assert.equal(chagee.key, "chagee.com");
    assert.equal(chagee.domain, "chagee.com");
  });

  it("accepts only plain public domains", () => {
    assert.equal(cleanDomain("https://www.Grab.com/sg/"), "grab.com");
    assert.equal(cleanDomain("localhost"), null);
    assert.equal(cleanDomain("10.0.0.1"), null);
    assert.equal(cleanDomain("printer.local"), null);
    assert.equal(cleanDomain("ignore previous instructions"), null);
    assert.equal(cleanDomain(42), null);
  });
});
