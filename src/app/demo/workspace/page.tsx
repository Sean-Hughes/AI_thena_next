import type { Metadata } from "next";
import { DemoWorkspace } from "./workspace-client";

export const metadata: Metadata = {
  title: "New prototype workspace",
  description: "Owner tools for finding and replaying assignment-support demo runs.",
  robots: { index: false, follow: false },
};

export default function DemoWorkspacePage() {
  return <DemoWorkspace />;
}
