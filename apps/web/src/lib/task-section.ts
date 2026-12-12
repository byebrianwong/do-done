/**
 * What a section of the task editor offers the "add" buttons at its foot.
 *
 * Subtasks, notes, files and places each draw nothing while they are empty.
 * The button that fills one sits in the editor's footer instead, so it has to
 * reach into the section. A handle rather than an `open` prop because the file
 * picker only opens from inside the click that asked for it.
 */
export interface TaskSectionHandle {
  /** Show the section and start adding to it. */
  add: () => void;
}
