import { getTrip } from "@/app/actions/trips";
import { TripHeader } from "@/components/trips/TripHeader";

interface TripLayoutProps {
  children: React.ReactNode;
  params: Promise<{ tripId: string }>;
}

export default async function TripLayout({ children, params }: TripLayoutProps) {
  const { tripId } = await params;
  const trip = await getTrip(tripId);

  return (
    <div className="flex min-h-full flex-col gap-5">
      <TripHeader trip={trip} />
      {children}
    </div>
  );
}
