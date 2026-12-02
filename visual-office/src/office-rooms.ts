/** `watchKey` is the project key in /__izu/watch. A room without one has no project assigned and never reads activity. */
export type RoomConfig = { id: string; name: string; watchKey: string | null };

/** The rooms, in reading order (same keys as session-watch's watchRoots). The board lists the ones with a watchKey. */
export const rooms: readonly RoomConfig[] = [
  { id: "hoc", name: "Hốc List", watchKey: "hoc" },
  { id: "cotk", name: "COTK", watchKey: "cotk" },
  { id: "davinci", name: "Davinci-Edit", watchKey: "davinci" },
  { id: "auto", name: "Auto Bot", watchKey: "auto" },
  { id: "ocr", name: "OCR", watchKey: "ocr" },
  { id: "izu", name: "Izu Office", watchKey: "izu" },
  { id: "unassigned", name: "Xưởng thử nghiệm", watchKey: null },
];

/** Watch keys the snapshot must contain, one per assigned room. */
export const watchKeys: readonly string[] = rooms.flatMap((room) => room.watchKey ? [room.watchKey] : []);

/**
 * The fixed rooms, then one room per project the watcher discovered from the Shared Brain index (snapshot `catalog`, already
 * validated), in index order and before the unassigned workshop. The six core rooms keep their positions.
 */
export function roomsFor(snapshot: { catalog?: readonly { id: string; name: string }[] } | null | undefined): readonly RoomConfig[] {
  const extra = (snapshot?.catalog ?? []).filter((entry) => !rooms.some((room) => room.id === entry.id));
  if (!extra.length) return rooms;
  const assigned = rooms.filter((room) => room.watchKey);
  return [...assigned, ...extra.map((entry) => ({ id: entry.id, name: entry.name, watchKey: entry.id })), ...rooms.filter((room) => !room.watchKey)];
}
