/** Reading position, stored locally (instant restore/offline) and in Supabase (cross-device sync). */
export interface ReaderLocation {
  section: number;
  /** Index of the first visible block in text mode. */
  block: number;
  /** Fraction (0..1) of the section read up to the marked word (or of the page, in layout mode). */
  offset: number;
  /** Character offset of the marked word inside `block` (text mode). Absent for page-level marks. */
  char?: number;
}

export interface StoredPosition {
  location: ReaderLocation;
  progress: number;
  mode: "text" | "layout";
  updatedAt: string;
}

const key = (bookId: string) => `ej:pos:${bookId}`;

export function readLocalPosition(bookId: string): StoredPosition | null {
  try {
    const raw = localStorage.getItem(key(bookId));
    return raw ? (JSON.parse(raw) as StoredPosition) : null;
  } catch {
    return null;
  }
}

export function writeLocalPosition(bookId: string, position: StoredPosition) {
  try {
    localStorage.setItem(key(bookId), JSON.stringify(position));
  } catch {
    // Storage full or unavailable.
  }
}

export function parseLocation(value: unknown): ReaderLocation | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const section = Number(v.section);
  if (!Number.isFinite(section) || section < 0) return null;
  const location: ReaderLocation = {
    section: Math.floor(section),
    block: Number.isFinite(Number(v.block)) ? Math.max(0, Math.floor(Number(v.block))) : 0,
    offset: Number.isFinite(Number(v.offset)) ? Math.min(1, Math.max(0, Number(v.offset))) : 0,
  };
  if (v.char !== undefined && Number.isFinite(Number(v.char)) && Number(v.char) >= 0) location.char = Math.floor(Number(v.char));
  return location;
}

/** Picks the most recently updated position between this device and the server. */
export function pickLatestPosition(local: StoredPosition | null, remote: StoredPosition | null): StoredPosition | null {
  if (!local) return remote;
  if (!remote) return local;
  return new Date(remote.updatedAt).getTime() > new Date(local.updatedAt).getTime() ? remote : local;
}

/** Device id used to label which device last saved a position. */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem("ej:device");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("ej:device", id);
    }
    return id;
  } catch {
    return "unknown";
  }
}
