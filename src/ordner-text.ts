// What the board says about a folder tree (server/ordner-baum.ts#folderTree): one place for the count and the
// reservations, so the Files tab, its card and the explorer window cannot disagree about whether the walk saw everything.
// A walk is incomplete when a bound stopped it (`partial`) OR when folders did not answer (`unread`): either way the
// files below them are missing, not absent, and the count is a lower bound.
export interface FolderTreeFacts { files: string[]; total: number; capped: boolean;
  partial?: false | "time" | "dirs"; unread?: number }

export const folderIncomplete = (t: FolderTreeFacts): boolean => !!t.partial || (t.unread ?? 0) > 0;

export function folderCount(t: FolderTreeFacts): string {
  return `${folderIncomplete(t) ? "at least " : ""}${t.total} ${t.total === 1 ? "file" : "files"}`;
}

// the reservations, each only when it applies
export function folderLimits(t: FolderTreeFacts): string[] {
  const out: string[] = [];
  const unread = t.unread ?? 0;
  if (unread) out.push(`${unread} folder${unread === 1 ? "" : "s"} could not be read`);
  if (t.capped) out.push(`${t.files.length} of ${folderIncomplete(t) ? "at least " : ""}${t.total} shown`);
  if (t.partial) out.push(`the walk stopped at its ${t.partial === "time" ? "time" : "folder"} limit — deeper folders may hold more`);
  return out;
}

// the card's sentence: what a folder tree always leaves out, then the reservations
export function folderNote(t: FolderTreeFacts): string {
  return ["Hidden entries and generated folders like node_modules are left out", ...folderLimits(t)].join(" · ");
}
