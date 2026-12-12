import type { Project } from "@do-done/shared";

/** The project columns a client is given: what it needs to name and pick one. */
export function toProjectResult(project: Project) {
  return {
    id: project.id,
    name: project.name,
    color: project.color,
    icon: project.icon,
    sort_order: project.sort_order,
  };
}
