import { getTrip } from "@/app/actions/trips";
import { getTripMembers } from "@/app/actions/tripSharing";
import { TripDetailsClient } from "@/components/trips/TripDetailsClient";
import { TripMembersPanel } from "@/components/trips/TripMembersPanel";
import { tripSharingOf } from "@/lib/tripSharingMutations";

interface TripDetailsPageProps {
  params: Promise<{ tripId: string }>;
}

export default async function TripDetailsPage({ params }: TripDetailsPageProps) {
  const { tripId } = await params;
  const trip = await getTrip(tripId);
  const sharing = tripSharingOf(trip);
  const members = sharing ? await getTripMembers(tripId) : null;

  return (
    <div className="space-y-4">
      <TripDetailsClient trip={trip} />
      <div className="max-w-3xl">
        <TripMembersPanel
          tripId={trip.id}
          sharing={sharing}
          initialMembers={members?.ok ? members.data : []}
        />
      </div>
    </div>
  );
}
