import { redirect } from "next/navigation";
import { getTrip } from "@/app/actions/trips";
import { getTripSharedOverview } from "@/app/actions/tripSharing";
import { TripSharedOverviewClient } from "@/components/trips/TripSharedOverviewClient";
import { tripSharingOf } from "@/lib/tripSharingMutations";

interface TripSharedPageProps {
  params: Promise<{ tripId: string }>;
}

export default async function TripSharedPage({ params }: TripSharedPageProps) {
  const { tripId } = await params;
  const trip = await getTrip(tripId);
  // Only shared trips have this page; an old link to it lands on the overview.
  if (!tripSharingOf(trip)) redirect(`/trips/${tripId}`);
  const overview = await getTripSharedOverview(tripId);

  return (
    <TripSharedOverviewClient
      trip={trip}
      overview={overview.ok ? overview.data : null}
      error={overview.ok ? null : overview.error}
    />
  );
}
