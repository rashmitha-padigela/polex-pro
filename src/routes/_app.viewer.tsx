import { createFileRoute, redirect } from "@tanstack/react-router";

/** Legacy URL redirect: 3D Network Viewer is integrated directly inside Design View. */
export const Route = createFileRoute("/_app/viewer")({
  ssr: false,
  beforeLoad: () => {
    throw redirect({ to: "/pole-designer", replace: true });
  },
  component: () => null,
});