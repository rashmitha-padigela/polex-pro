import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, Card } from "@/components/ui-kit";
import { LogOut, User as UserIcon, Mail, Briefcase } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/profile")({
  head: () => ({
    meta: [
      { title: "Profile — POLE X PRO" },
      { name: "description", content: "Manage your engineering profile, company, and role assignments." },
      { property: "og:title", content: "Profile — POLE X PRO" },
      { property: "og:description", content: "Manage your engineering profile, company, and role assignments." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Profile,
});

function Profile() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState<string>("");

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUserId(data.user?.id ?? null);
      setEmail(data.user?.email ?? "");
    });
  }, []);

  const { data: profile } = useQuery({
    queryKey: ["profile", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("full_name, title, phone, avatar_url, company_id")
        .eq("id", userId ?? "")
        .maybeSingle();
      return data;
    },
  });

  const { data: roles } = useQuery({
    queryKey: ["roles", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await supabase.from("user_roles").select("role").eq("user_id", userId ?? "");
      return data?.map((r) => r.role) ?? [];
    },
  });

  async function handleSignOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    toast.success("Signed out");
    navigate({ to: "/auth", replace: true });
  }

  return (
    <div>
      <PageHeader eyebrow="Account" title="Profile" description="Your engineering account and role assignments." />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <div className="flex items-center gap-4">
            <div className="grid place-items-center w-16 h-16 rounded-full bg-primary/10 text-primary text-lg font-semibold">
              {(profile?.full_name ?? email).slice(0, 1).toUpperCase()}
            </div>
            <div>
              <div className="text-lg font-semibold">{profile?.full_name || "Engineer"}</div>
              <div className="text-sm text-muted-foreground">{profile?.title || "—"}</div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <Field icon={Mail} label="Email" value={email} />
            <Field icon={UserIcon} label="Full name" value={profile?.full_name ?? "—"} />
            <Field icon={Briefcase} label="Title" value={profile?.title ?? "—"} />
            <Field icon={UserIcon} label="Phone" value={profile?.phone ?? "—"} />
          </div>
        </Card>

        <Card>
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Roles</div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {roles && roles.length > 0 ? (
              roles.map((r) => (
                <span key={r} className="inline-flex items-center rounded-full bg-primary/10 text-primary px-2.5 py-1 text-xs font-medium">
                  {r.replace("_", " ")}
                </span>
              ))
            ) : (
              <span className="text-sm text-muted-foreground">No roles assigned</span>
            )}
          </div>
          <button
            onClick={handleSignOut}
            className="mt-6 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm font-medium hover:bg-accent"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </Card>
      </div>
    </div>
  );
}

function Field({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
        <Icon className="w-3 h-3" /> {label}
      </div>
      <div className="mt-0.5 text-sm font-medium">{value}</div>
    </div>
  );
}
