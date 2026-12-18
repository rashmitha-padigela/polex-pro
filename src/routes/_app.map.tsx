import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader, Card } from "@/components/ui-kit";
import { Map as MapIcon, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { GoogleMapPanel, type MapPole } from "@/components/pole-designer/GoogleMapPanel";

export const Route = createFileRoute("/_app/map")({
  head: () => ({
    meta: [
      { title: "GIS Map — POLE X PRO" },
      { name: "description", content: "Live geospatial view of every pole in the project, powered by Google Maps." },
      { property: "og:title", content: "GIS Map — POLE X PRO" },
      { property: "og:description", content: "Live geospatial view of every pole in the project, powered by Google Maps." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MapPage,
});

interface PoleRow {
  id: string;
  pole_number: string;
  latitude: number | null;
  longitude: number | null;
  pole_type: string | null;
  height_ft: number | null;
  material: string | null;
  condition: string | null;
  project_id: string;
}

function MapPage() {
  const [activePoleId, setActivePoleId] = useState<string>("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["map-poles"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("poles")
        .select("id, pole_number, latitude, longitude, pole_type, height_ft, material, condition, project_id")
        .not("latitude", "is", null)
        .not("longitude", "is", null)
        .limit(5000);
      if (error) throw error;
      return (data ?? []) as PoleRow[];
    },
  });

  const mapPoles: MapPole[] = (data ?? []).map((p) => ({
    id: p.id,
    label: p.pole_number || p.id.slice(0, 6),
    poleNumber: p.pole_number,
    lat: p.latitude ?? undefined,
    lng: p.longitude ?? undefined,
    type: p.pole_type ?? p.material ?? undefined,
    height_ft: p.height_ft ?? undefined,
    status: p.condition ?? undefined,
  }));

  const withGps = mapPoles.filter((p) => p.lat != null && p.lng != null).length;

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)]">
      <PageHeader
        eyebrow="Geospatial"
        title="GIS map"
        description={`${withGps} of ${mapPoles.length} pole(s) with GPS · click any marker to inspect.`}
      />
      <Card className="flex-1 min-h-0 p-3 flex flex-col">
        {isLoading ? (
          <div className="flex-1 grid place-items-center text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading poles…</span>
          </div>
        ) : error ? (
          <div className="flex-1 grid place-items-center text-sm text-destructive p-4 text-center">
            <div>
              <MapIcon className="w-8 h-8 mx-auto mb-2 opacity-50" />
              Failed to load poles: {(error as Error).message}
            </div>
          </div>
        ) : (
          <GoogleMapPanel
            className="flex-1 flex flex-col"
            fullHeight
            poles={mapPoles}
            activePoleId={activePoleId || mapPoles[0]?.id || ""}
            onPickCoords={(id) => setActivePoleId(id)}
          />
        )}
      </Card>
    </div>
  );
}
