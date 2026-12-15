import { WalletCards } from "lucide-react";
import type { Account } from "@/lib/accountTypes";

/** An account's image, or its colour with a wallet icon. */
export function AccountAvatar({ account, size = 36 }: { account: Pick<Account, "color" | "imageUrl">; size?: number }) {
  if (account.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={account.imageUrl}
        alt=""
        className="shrink-0 rounded-full border border-stroke object-cover dark:border-dark-3"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{
        width: size,
        height: size,
        color: account.color,
        backgroundColor: `color-mix(in srgb, ${account.color} 14%, transparent)`,
      }}
    >
      <WalletCards style={{ width: size * 0.5, height: size * 0.5 }} />
    </span>
  );
}
