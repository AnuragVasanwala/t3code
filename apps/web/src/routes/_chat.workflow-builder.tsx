import { createFileRoute } from "@tanstack/react-router";

import {
  WorkflowBuilderPage,
  type WorkflowBuilderSearch,
} from "../components/workflowBuilder/WorkflowBuilderPage";

const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.slice(0, 200) : undefined;

export const Route = createFileRoute("/_chat/workflow-builder")({
  validateSearch: (raw: Record<string, unknown>): WorkflowBuilderSearch => ({
    env: text(raw.env),
    file: text(raw.file),
  }),
  component: WorkflowBuilderPage,
});
