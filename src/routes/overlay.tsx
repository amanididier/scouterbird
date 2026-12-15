import { createFileRoute } from "@tanstack/react-router";
import { Composer } from "@/components/composer/Composer";

export const Route = createFileRoute("/overlay")({
  component: () => <Composer />,
});
