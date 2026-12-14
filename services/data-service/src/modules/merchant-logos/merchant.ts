/**
 * Which merchant a transaction is from, for its logo: the normalised merchant
 * (the cache key), a website domain when a simple rule knows it, or why the row
 * gets no logo at all (people, transfers, ATM, SimplyGo journeys, fees…).
 */

export type MerchantInput = {
  description: string;
  label?: string | null;
  categoryName?: string | null;
};

export type MerchantMatch =
  | { skip: SkipReason }
  | {
      skip?: undefined;
      /** The normalised merchant: one lookup per key per user. */
      key: string;
      /** From a rule; otherwise the model is asked. */
      domain: string | null;
      /** The bank text and label, as hints for the model. */
      sampleText: string;
      sampleLabel: string | null;
    };

export type SkipReason = "internal" | "simplygo" | "atm" | "transfer" | "person" | "no_merchant";

/** Known brands, matched against the normalised bank text, then the label. */
const BRANDS: Array<[RegExp, string]> = [
  [/^grab\b|\bgrab ?(food|pay|car|taxi|mart)\b|^grab$/, "grab.com"],
  [/\bgojek\b/, "gojek.com"],
  [/\btada\b(?! ?ride)|\btada ?ride\b/, "tada.global"],
  [/\bryde\b/, "rydesharing.com"],
  [/\bcomfort ?delgro|\bcdg ?(taxi|zig)\b|\bzig\b/, "cdgtaxi.com.sg"],
  [/\bnetflix\b/, "netflix.com"],
  [/\bspotify\b/, "spotify.com"],
  [/\bdisney ?(plus|\+)\b/, "disneyplus.com"],
  [/\byoutube\b/, "youtube.com"],
  [/\bshopee\b/, "shopee.sg"],
  [/\blazada\b/, "lazada.sg"],
  [/\btaobao\b/, "taobao.com"],
  [/\bpinduoduo\b/, "pinduoduo.com"],
  [/\btemu\b/, "temu.com"],
  [/\btiktok\b/, "tiktok.com"],
  [/\bamazon\b|\bamzn\b/, "amazon.sg"],
  [/\bfairprice\b|\bntuc\b|^finest\b/, "fairprice.com.sg"],
  [/\bsheng ?siong\b/, "shengsiong.com.sg"],
  [/\bcold storage\b/, "coldstorage.com.sg"],
  [/\bgiant\b(?= |$)/, "giant.sg"],
  [/\bdon ?don ?donki\b|\bdonki\b|\bdon ?quijote\b|\bmegadonquijote\b/, "donki.com"],
  [/\bdaiso\b/, "daiso.com.sg"],
  [/\buniqlo\b/, "uniqlo.com"],
  [/\bikea\b/, "ikea.com"],
  [/\bguardian\b/, "guardian.com.sg"],
  [/\bwatsons\b/, "watsons.com.sg"],
  [/\b7 ?-? ?eleven\b/, "7-eleven.com.sg"],
  [/\bfamilymart\b|\bfamily mart\b/, "family.co.jp"],
  [/\blawson\b/, "lawson.co.jp"],
  [/\bfood ?panda\b|^fp\b/, "foodpanda.sg"],
  [/\bdeliveroo\b/, "deliveroo.com.sg"],
  [/\bmc ?donald'?s?\b/, "mcdonalds.com.sg"],
  [/\bstarbucks\b/, "starbucks.com.sg"],
  [/\bluckin ?coffee\b|\bluckincoffee\b/, "luckincoffee.com"],
  [/\bkfc\b/, "kfc.com.sg"],
  [/\bsubway\b/, "subway.com"],
  [/\bburger king\b/, "burgerking.com.sg"],
  [/\bjollibee\b/, "jollibee.com.sg"],
  [/\bpopeyes\b/, "popeyes.com"],
  [/\btexas chicken\b/, "texaschickensg.com"],
  [/\bshake shack\b/, "shakeshack.com"],
  [/\bchagee\b/, "chagee.com"],
  [/\bkoi (the|th[eé])\b|^koi$/, "koithe.com"],
  [/\bgong ?cha\b/, "gong-cha.com"],
  [/\bliho\b/, "liho.com.sg"],
  [/\bya kun\b/, "yakun.com"],
  [/\btoast box\b/, "toastbox.com.sg"],
  [/\bsaizeriya\b/, "saizeriya.com.sg"],
  [/\byakiniku like\b/, "yakiniku-like.com"],
  [/\bgolden village\b|^gv\b/, "gv.com.sg"],
  [/\bshaw ?theatres?\b/, "shaw.sg"],
  [/\bsingapore pools\b/, "singaporepools.com.sg"],
  [/\bairbnb\b/, "airbnb.com"],
  [/\bagoda\b/, "agoda.com"],
  [/\bbooking\.com\b/, "booking.com"],
  [/\bklook\b/, "klook.com"],
  [/\btrip\.? ?com\b/, "trip.com"],
  [/\bsingapore airlines\b|^sia\b/, "singaporeair.com"],
  [/\bscoot\b/, "flyscoot.com"],
  [/\bsteam ?(games|purchase|powered)?\b|\bsteamgames\b/, "steampowered.com"],
  [/\bepic games\b/, "epicgames.com"],
  [/\bnintendo\b/, "nintendo.com"],
  [/\bplaystation\b|\bsony ?network\b/, "playstation.com"],
  [/\bopenai\b|\bchatgpt\b/, "openai.com"],
  [/\banthropic\b|\bclaude\.ai\b/, "anthropic.com"],
  [/\bgithub\b/, "github.com"],
  [/\bgoogle\b/, "google.com"],
  [/\bapple\.com\b|\bitunes\b/, "apple.com"],
  [/\bmicrosoft\b|\bmsft\b|\bxbox\b/, "microsoft.com"],
  [/\bcircles\.?life\b/, "circles.life"],
  [/\bsingtel\b/, "singtel.com"],
  [/\bstarhub\b/, "starhub.com"],
  [/^m1\b/, "m1.com.sg"],
  [/\bsimba\b/, "simba.sg"],
  [/\baxs\b/, "axs.com.sg"],
];

/** Card processors and wallets in front of the real merchant (SMP*LITTLE POND). */
const PROCESSOR_PREFIX = /^(?:smp|debia|jms|wl|epc|sq|sumup|zettle|paypal|ezi|ipay88|stripe|net|2c2p?|bt|dri|snp|grb|getzpay|favepay|ts|get)\b\s*/;

/** Words a bank puts before the merchant. */
const BANK_PREFIX =
  /^(?:debit card transaction|advice point-of-sale transaction(?: or proceeds)?|point-of-sale transaction|pos purchase|pos|purchase|refund|reversal)\b[\s:-]*/;

/** Places and company suffixes at the end of a card descriptor. */
const TRAILING_NOISE = new Set([
  "singapore", "sg", "sgp", "sin", "us", "usa", "gb", "uk", "ch", "jp", "my", "hk",
  "luzern", "bellevue", "london", "dublin", "amsterdam", "san", "francisco", "ca",
  "pte", "ltd", "private", "limited", "co", "inc", "llc", "corp", "bv", "sa", "mp",
  "applepay", "gpay", "com", "nets", "si", "ng", "gbr", "nld", "irl", "aus", "jpn", "chn",
]);

const SIMPLYGO = /\bsimplygo\b|\bbus\/mrt\b|\btransitlink\b|\bez-?link\b|^transit\b/;
const ATM = /\batm\b|cash withdrawal|cash advance/;
/** Money to or from a person: never a logo, whatever the label says. */
const PERSON =
  /send money to|receive money from|receive payment from|\bmobile ending\b|\(mobile|\buen ending\b|paylah|paynow to\b|incoming paynow|\bfr:|\bfrom:/;
/** Bank transfers and other rows with no merchant behind them. */
const TRANSFER =
  /\bpaynow\b|fast payment|funds transfer|\bgiro\b|bill payment|\btop.?up\b|\btransfer\b|repayment|salary|interest|rebate|cashback|conversion fee|\bccy\b|\bfee\b|\bnets qr\b|wallet|card ending|a\/c ending|cheque|service charge|deposit\b(?! for)/;

const INTERNAL_CATEGORIES = new Set(["internal", "transfer", "transfers"]);

function withoutPrefixes(text: string) {
  for (let pass = 0; pass < 4; pass++) {
    const before = text;
    text = text
      .replace(BANK_PREFIX, "")
      .replace(PROCESSOR_PREFIX, "")
      .replace(/^\d+,/, "")
      .replace(/^[\s*_.:-]+/, "");
    if (text === before) break;
  }
  return text;
}

/** Lowercase, without reference numbers, processors and trailing places. */
export function normaliseMerchant(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let text = withoutPrefixes(raw.toLowerCase().replace(/&amp;/g, "&"));
  // DBS: "<merchant> SI NG 20JUN 4628-…": the card date ends the merchant.
  text = text.replace(/\s\d{1,2}(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b.*$/, "");
  const words = text
    .replace(/(^|\s)www\./g, "$1")
    .replace(/[*_/\\|()[\]{},:;"!?#@+=~^<>]+/g, " ")
    .replace(/(^|\s)[-.']+|[-.']+(?=\s|$)/g, " ")
    .split(/\s+/)
    .filter((word) => word && !/\d/.test(word));
  while (words.length > 1 && TRAILING_NOISE.has(words[words.length - 1])) words.pop();
  const key = words.join(" ").replace(/-+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim();
  return key.length >= 2 && /[a-z]/.test(key) ? key : null;
}

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** A plain public hostname (no IPs, ports, paths or local names), or null. */
export function cleanDomain(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (!DOMAIN.test(host)) return null;
  if (/\.(local|internal|lan|home|localhost|invalid|test|example|arpa)$/.test(host)) return null;
  return host;
}

const TLDS = "com|net|org|io|ai|co|sg|life|app|tv|me|gg|shop|store|com\\.sg|co\\.uk|co\\.jp";
const DOMAIN_IN_TEXT = new RegExp(`\\b((?:[a-z0-9-]+\\.)+(?:${TLDS}))\\b`);

/** A domain written in the bank text (NETFLIX.COM, OPENAI *CHATGPT OPENAI.COM). */
export function domainInText(raw: string): string | null {
  const match = raw.toLowerCase().match(DOMAIN_IN_TEXT);
  return match ? cleanDomain(match[1]) : null;
}

export function brandDomain(text: string | null): string | null {
  if (!text) return null;
  for (const [pattern, domain] of BRANDS) if (pattern.test(text)) return domain;
  return null;
}

/** The merchant behind a transaction, or why it gets no logo. */
export function matchMerchant(input: MerchantInput): MerchantMatch {
  const description = (input.description || "").trim();
  const label = input.label?.trim() || null;
  const raw = `${description} ${label ?? ""}`.toLowerCase();
  const bankText = withoutPrefixes(description.toLowerCase());
  if (input.categoryName && INTERNAL_CATEGORIES.has(input.categoryName.trim().toLowerCase()))
    return { skip: "internal" };
  if (SIMPLYGO.test(bankText) || /^simplygo\b/i.test(label ?? "")) return { skip: "simplygo" };
  if (ATM.test(raw)) return { skip: "atm" };
  if (PERSON.test(bankText)) return { skip: "person" };

  const labelKey = normaliseMerchant(label);
  if (TRANSFER.test(bankText)) {
    // A PayNow or NETS payment to a business: only a brand the label names for sure.
    const domain = brandDomain(labelKey);
    if (!domain || !labelKey) return { skip: "transfer" };
    return { key: domain, domain, sampleText: description.slice(0, 200), sampleLabel: label };
  }

  const key = normaliseMerchant(description) ?? labelKey;
  if (!key) return { skip: "no_merchant" };
  // A known brand in the bank text: every outlet and ride is one merchant, keyed by its website.
  const brand = brandDomain(key) ?? brandDomain(bankText);
  if (brand) return { key: brand, domain: brand, sampleText: description.slice(0, 200), sampleLabel: label?.slice(0, 120) ?? null };
  const domain = domainInText(description) ?? brandDomain(labelKey);
  return { key, domain, sampleText: description.slice(0, 200), sampleLabel: label?.slice(0, 120) ?? null };
}
