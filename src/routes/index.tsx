
import { createFileRoute } from "@tanstack/react-router";

function LandingPage() {
  return (
    <main className="min-h-screen w-full overflow-hidden bg-[#020b14]">
      <iframe
        title="PoleX Pro — Utility Engineering Platform"
        src="/polex-landing/index.html"
        className="block h-[100dvh] w-full border-0"
        allow="fullscreen"
      />
    </main>
  );
}

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "POLE X PRO — Utility Engineering Platform" },
      {
        name: "description",
        content:
          "Utility engineering platform for distribution, transmission, and communication projects.",
      },
    ],
  }),
  component: LandingPage,
});
