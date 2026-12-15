import {
  getFundingCandidates,
  getTrip,
  getTripAnalytics,
  getTripEntries,
  getTripFundings,
  getWallets,
  getTripWalletSummaries,
} from "@/app/actions/trips";
import { getCategories } from "@/app/actions/categories";
import { TripInputsCard } from "@/components/trips/TripInputsCard";
import { TripManageFundingClient } from "@/components/trips/TripManageFundingClient";
import { getParserOptions } from "@/lib/parsers";

interface TripManageFundingPageProps {
  params: Promise<{ tripId: string }>;
}

export default async function TripManageFundingPage({
  params,
}: TripManageFundingPageProps) {
  const { tripId } = await params;
  const [
    trip,
    fundings,
    wallets,
    walletSummaries,
    entries,
    categories,
    fundingCandidates,
    tripParsers,
    analytics,
  ] = await Promise.all([
    getTrip(tripId),
    getTripFundings(tripId),
    getWallets(tripId),
    getTripWalletSummaries(tripId),
    getTripEntries(tripId, { limit: 20, offset: 0 }),
    getCategories({ scope: "trips" }),
    getFundingCandidates(tripId, { limit: 20, offset: 0 }),
    getParserOptions("trip"),
    getTripAnalytics(tripId),
  ]);

  return (
    <>
      <TripInputsCard
        totals={analytics.totals}
        baseCurrency={trip.baseCurrency}
      />
      <TripManageFundingClient
        trip={trip}
        fundings={fundings}
        wallets={wallets}
        walletSummaries={walletSummaries}
        categories={categories}
        initialEntries={entries.items}
        initialEntriesTotal={entries.total}
        initialFundingCandidates={fundingCandidates}
        tripParserOptions={tripParsers}
        viewMode="funding"
      />
    </>
  );
}
