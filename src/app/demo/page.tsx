import type { Metadata } from "next";
import { AssignmentDemo } from "./assignment-demo";

export const metadata: Metadata = {
  title: "AI_thena | Assignment support",
  description:
    "AI-supported assignment coaching and skills-focused formative assessment.",
};

export default function DemoPage() {
  return <AssignmentDemo />;
}
