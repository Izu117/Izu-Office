/** `watchKey` is the project key in /__izu/watch. A room without one has no project assigned and never reads activity. */
export type RoomConfig = { id: string; name: string; watchKey: string | null };

/** The rooms, in reading order. The board lists the ones with a watchKey. */
export const rooms: readonly RoomConfig[] = [
  { id: "lora", name: "LoRA", watchKey: "lora" },
  { id: "hoc", name: "Hốc List", watchKey: "hoc" },
  { id: "auto", name: "Auto", watchKey: "auto" },
  { id: "unassigned", name: "Xưởng thử nghiệm", watchKey: null },
];

/** Watch keys the snapshot must contain, one per assigned room. */
export const watchKeys: readonly string[] = rooms.flatMap((room) => room.watchKey ? [room.watchKey] : []);
