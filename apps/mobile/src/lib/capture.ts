import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as Location from "expo-location";
import { File } from "expo-file-system";
import { UPLOAD_MIME, maxBytes, mimeOf } from "@site/shared";
import { keepLocal, type LocalFile } from "./outbox";

/** Where the phone is now (to tag photos and attendance). Null when location is off or denied; never blocks for long. */
export async function here(): Promise<{ lat: number; lng: number } | null> {
  try {
    if (!(await Location.requestForegroundPermissionsAsync()).granted) return null;
    const p = (await Location.getLastKnownPositionAsync({ maxAge: 120_000 })) ?? (await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), new Promise<null>((r) => setTimeout(() => r(null), 8000))]));
    return p ? { lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) } : null;
  } catch { return null; }
}

const ext = (mime: string) => ({ "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "video/mp4": "mp4", "video/quicktime": "mov", "application/pdf": "pdf" } as Record<string, string>)[mime] ?? "bin";

function toLocal(uri: string, type: string, name: string | null | undefined, folder: string, extra: Partial<LocalFile>): LocalFile {
  const mime = mimeOf(name ?? "", type);
  if (/\.dwg$/i.test(name ?? "")) throw new Error("DWG can't be read. Ask the architect for DXF or PDF.");
  if (!UPLOAD_MIME.includes(mime)) throw new Error("Only photos, videos, PDFs, Excel sheets and DXF or IFC drawings can be added.");
  const fileName = name || `${Date.now()}.${ext(mime)}`;
  const local = keepLocal(uri, fileName);
  const size = new File(local).size ?? 0;
  if (size > maxBytes(mime)) throw new Error(`Too big: the limit is ${maxBytes(mime) / 1048576} MB.`);
  return { uri: local, name: fileName, mime, size, folder, ...extra };
}

/** Camera (photo or video) or gallery. Photos and videos are geotagged with where the phone is when taken. */
export async function pick(source: "camera" | "video" | "gallery", folder: string): Promise<LocalFile[]> {
  if (source !== "gallery" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) throw new Error("Allow camera access in phone settings.");
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: source === "video" ? ["videos"] : source === "camera" ? ["images"] : ["images", "videos"], quality: 0.7, exif: false,
    videoMaxDuration: 180, videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium, allowsMultipleSelection: source === "gallery", selectionLimit: 12 };
  const r = source === "gallery" ? await ImagePicker.launchImageLibraryAsync(opts) : await ImagePicker.launchCameraAsync(opts);
  if (r.canceled) return [];
  const pos = source === "gallery" ? null : await here();
  const takenAt = new Date().toISOString();
  return r.assets.map((a) => {
    const mime = a.mimeType === "image/jpg" ? "image/jpeg" : a.mimeType ?? (a.type === "video" ? "video/mp4" : "image/jpeg");
    return toLocal(a.uri, mime, a.fileName, folder, { lat: pos?.lat, lng: pos?.lng, takenAt: source === "gallery" ? null : takenAt, durationS: a.duration ? Math.round(a.duration / 1000) : null });
  });
}

/** PDFs and Excel sheets from the phone's files. With `cad`, any file can be picked, as phones have no type for drawings; toLocal checks it. */
export async function pickDocument(folder: string, cad = false): Promise<LocalFile[]> {
  const r = await DocumentPicker.getDocumentAsync({ type: cad ? "*/*" : ["application/pdf", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "image/*"], copyToCacheDirectory: true, multiple: true });
  if (r.canceled) return [];
  return r.assets.map((a) => toLocal(a.uri, a.mimeType ?? "application/octet-stream", a.name, folder, {}));
}
