import type { Metadata } from "next";
import { CohortView } from "./view";

export const metadata: Metadata = {
  title: "Cohort progress | Demo workspace",
  robots: { index: false, follow: false },
};

export default function CohortPage() {
  return <CohortView />;
}
