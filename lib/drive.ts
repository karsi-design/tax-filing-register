import { google } from "googleapis";
import type { drive_v3 } from "googleapis";

// --- Doc type keys used throughout the app. Add/remove here if your
// columns change, and the UI will follow automatically (see app/page.tsx). ---
export const DOC_TYPES = [
  { key: "itr", label: "ITR" },
  { key: "computation", label: "Computation" },
  { key: "balanceSheet", label: "Balance Sheet" },
  { key: "taxAudit", label: "Tax Audit Report" },
] as const;

export type DocKey = (typeof DOC_TYPES)[number]["key"];

export type FilingRecord = {
  folderId: string;
  ay: string;
  fy: string;
  docs: Partial<Record<DocKey, { fileId: string; name: string; mimeType: string; modifiedTime: string }>>;
};

function getAuth() {
  // OAuth as a real Google account, not a service account: service accounts have
  // zero storage quota of their own and Drive refuses to let them create files
  // in a regular (non-Shared-Drive) folder, even with Editor access. Authenticating
  // as yourself writes against your own quota instead, with no such restriction.
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Missing GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET / GOOGLE_OAUTH_REFRESH_TOKEN env vars. " +
        "Run `node scripts/get-refresh-token.js <CLIENT_ID> <CLIENT_SECRET>` once to generate them — see README.md."
    );
  }
  const oAuth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oAuth2Client.setCredentials({ refresh_token: refreshToken });
  return oAuth2Client;
}

export function getDrive(): drive_v3.Drive {
  return google.drive({ version: "v3", auth: getAuth() });
}

function rootFolderId() {
  const id = process.env.DRIVE_ROOT_FOLDER_ID;
  if (!id) throw new Error("Missing DRIVE_ROOT_FOLDER_ID env var. See .env.local.example.");
  return id;
}

// A year folder is named "AY <ay>" and carries the financial year in its
// Drive "description" field (kept as "FY <fy>") — no extra metadata file needed.
const AY_FOLDER_RE = /^AY (.+)$/;
const FY_DESC_RE = /^FY (.+)$/;

function docKeyForFileName(name: string): DocKey | null {
  const prefix = name.split(".")[0];
  const match = DOC_TYPES.find((d) => d.key === prefix);
  return match ? match.key : null;
}

export type EntityType = "person" | "company";
export type Person = { id: string; name: string; type: EntityType };

/** Lists every family member AND every company — one subfolder per entity, directly under the
 *  root, distinguished by a "entityType" custom property (defaults to "person" for folders
 *  created before companies existed). */
export async function listPeople(): Promise<Person[]> {
  const drive = getDrive();
  const root = rootFolderId();

  const res = await drive.files.list({
    q: `'${root}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: "files(id, name, properties)",
    pageSize: 200,
  });

  return (res.data.files ?? [])
    .filter((f) => f.id && f.name)
    .map((f) => ({
      id: f.id!,
      name: f.name!,
      type: (f.properties?.entityType as EntityType) ?? "person",
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Finds a family member's or company's folder by name, creating it (tagged with its type)
 *  under the root if missing. */
export async function ensurePerson(name: string, type: EntityType = "person"): Promise<Person> {
  const drive = getDrive();
  const root = rootFolderId();
  const safeName = name.replace(/'/g, "\\'");

  const existing = await drive.files.list({
    q: `'${root}' in parents and name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: "files(id, name, properties)",
  });
  if (existing.data.files && existing.data.files.length > 0) {
    const f = existing.data.files[0];
    return { id: f.id!, name: f.name!, type: (f.properties?.entityType as EntityType) ?? "person" };
  }

  const created = await drive.files.create({
    requestBody: {
      name,
      mimeType: "application/vnd.google-apps.folder",
      parents: [root],
      properties: { entityType: type },
    },
    fields: "id, name, properties",
  });
  return { id: created.data.id!, name: created.data.name!, type };
}

/** Moves a family member's or company's entire folder to Google Drive's trash — recoverable
 *  from Drive if this was a mistake, but immediately disappears from the app. */
export async function trashEntity(id: string): Promise<void> {
  const drive = getDrive();
  await drive.files.update({ fileId: id, requestBody: { trashed: true } });
}

/** Lists every filing-year folder under one person's folder, each with its uploaded documents. */
export async function listRecords(personId: string): Promise<FilingRecord[]> {
  const drive = getDrive();

  const foldersRes = await drive.files.list({
    q: `'${personId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: "files(id, name, description)",
    pageSize: 200,
  });
  const folders = foldersRes.data.files ?? [];

  const records: FilingRecord[] = [];
  for (const folder of folders) {
    const ayMatch = AY_FOLDER_RE.exec(folder.name ?? "");
    if (!ayMatch || !folder.id) continue;
    const fyMatch = FY_DESC_RE.exec(folder.description ?? "");

    const filesRes = await drive.files.list({
      q: `'${folder.id}' in parents and trashed = false`,
      fields: "files(id, name, mimeType, modifiedTime)",
      pageSize: 20,
    });
    const docs: FilingRecord["docs"] = {};
    for (const f of filesRes.data.files ?? []) {
      const key = docKeyForFileName(f.name ?? "");
      if (key && f.id) {
        docs[key] = {
          fileId: f.id,
          name: f.name!,
          mimeType: f.mimeType ?? "application/octet-stream",
          modifiedTime: f.modifiedTime ?? "",
        };
      }
    }

    records.push({
      folderId: folder.id,
      ay: ayMatch[1],
      fy: fyMatch ? fyMatch[1] : "—",
      docs,
    });
  }

  // Newest assessment year first.
  records.sort((a, b) => b.ay.localeCompare(a.ay));
  return records;
}

/** Finds an AY folder by year inside a person's folder, creating it (with its FY description) if missing. */
export async function ensureYearFolder(personId: string, ay: string, fy: string): Promise<string> {
  const drive = getDrive();
  const folderName = `AY ${ay}`;

  const existing = await drive.files.list({
    q: `'${personId}' in parents and name = '${folderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
    fields: "files(id)",
  });
  if (existing.data.files && existing.data.files.length > 0) {
    return existing.data.files[0].id!;
  }

  const created = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [personId],
      description: `FY ${fy}`,
    },
    fields: "id",
  });
  return created.data.id!;
}

/** Renames a year folder and updates its FY description in place (used when editing an existing year). */
export async function renameYearFolder(folderId: string, ay: string, fy: string): Promise<void> {
  const drive = getDrive();
  await drive.files.update({
    fileId: folderId,
    requestBody: { name: `AY ${ay}`, description: `FY ${fy}` },
  });
}

/** Uploads a document into a year's folder, replacing any existing file of the same docType. */
export async function uploadDoc(
  folderId: string,
  docType: DocKey,
  fileName: string,
  mimeType: string,
  buffer: Buffer
): Promise<{ fileId: string; name: string }> {
  const drive = getDrive();

  // Remove any previous file for this doc type (the chip shows one file per type).
  const existing = await drive.files.list({
    q: `'${folderId}' in parents and trashed = false`,
    fields: "files(id, name)",
  });
  for (const f of existing.data.files ?? []) {
    if (docKeyForFileName(f.name ?? "") === docType && f.id) {
      await drive.files.delete({ fileId: f.id });
    }
  }

  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")) : "";
  const storedName = `${docType}${ext}`;

  const { Readable } = await import("stream");
  const created = await drive.files.create({
    requestBody: { name: storedName, parents: [folderId] },
    media: { mimeType, body: Readable.from(buffer) },
    fields: "id, name",
  });

  return { fileId: created.data.id!, name: created.data.name! };
}

/** Deletes a single uploaded document. */
export async function deleteDoc(fileId: string): Promise<void> {
  const drive = getDrive();
  await drive.files.delete({ fileId });
}

/** Streams a file's bytes + metadata straight from Drive, for preview or download. */
export async function getFileStream(fileId: string) {
  const drive = getDrive();
  const meta = await drive.files.get({ fileId, fields: "name, mimeType" });
  const content = await drive.files.get(
    { fileId, alt: "media" },
    { responseType: "stream" }
  );
  return {
    name: meta.data.name ?? "file",
    mimeType: meta.data.mimeType ?? "application/octet-stream",
    stream: content.data as NodeJS.ReadableStream,
  };
}

// ---- Profile details (Aadhaar, PAN, bank accounts, depository accounts) ----
// Stored as a single "profile.json" file sitting directly in the person's own
// folder (a sibling of their "AY ..." year folders) — these are person-level
// facts, not tied to any one filing year.

export type ProfileFile = { fileId: string; name: string; mimeType: string } | null;
export type BankAccount = {
  id: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  accountType: string;
  file: ProfileFile;
};
export type DepositoryDetail = {
  id: string;
  dpName: string;
  dpId: string;
  clientId: string;
  file: ProfileFile;
};
export type Profile = {
  aadhaarNumber: string;
  aadhaarFile: ProfileFile;
  panNumber: string;
  panFile: ProfileFile;
  cin: string;
  registrationNumber: string;
  dateOfIncorporation: string;
  roc: string;
  mcaFile: ProfileFile;
  gstNumber: string;
  gstRegistrationDate: string;
  registeredAddress: string;
  gstFile: ProfileFile;
  bankAccounts: BankAccount[];
  depositoryDetails: DepositoryDetail[];
};
const EMPTY_PROFILE: Profile = {
  aadhaarNumber: "",
  aadhaarFile: null,
  panNumber: "",
  panFile: null,
  cin: "",
  registrationNumber: "",
  dateOfIncorporation: "",
  roc: "",
  mcaFile: null,
  gstNumber: "",
  gstRegistrationDate: "",
  registeredAddress: "",
  gstFile: null,
  bankAccounts: [],
  depositoryDetails: [],
};

async function findProfileFile(drive: drive_v3.Drive, personId: string) {
  const res = await drive.files.list({
    q: `'${personId}' in parents and name = 'profile.json' and trashed = false`,
    fields: "files(id)",
  });
  return res.data.files?.[0] ?? null;
}

/** Reads a person's profile.json, or an empty profile if they don't have one yet. */
export async function getProfile(personId: string): Promise<Profile> {
  const drive = getDrive();
  const existing = await findProfileFile(drive, personId);
  if (!existing?.id) return EMPTY_PROFILE;
  const res = await drive.files.get({ fileId: existing.id, alt: "media" }, { responseType: "text" });
  try {
    return { ...EMPTY_PROFILE, ...JSON.parse(res.data as unknown as string) };
  } catch {
    return EMPTY_PROFILE;
  }
}

/** Overwrites a person's profile.json with the given profile (creating it if missing). */
export async function saveProfile(personId: string, profile: Profile): Promise<void> {
  const drive = getDrive();
  const existing = await findProfileFile(drive, personId);
  const { Readable } = await import("stream");
  const body = JSON.stringify(profile);
  if (existing?.id) {
    await drive.files.update({ fileId: existing.id, media: { mimeType: "application/json", body: Readable.from(body) } });
  } else {
    await drive.files.create({
      requestBody: { name: "profile.json", parents: [personId] },
      media: { mimeType: "application/json", body: Readable.from(body) },
      fields: "id",
    });
  }
}

/** Uploads a profile-level document (Aadhaar/PAN/bank passbook/depository statement),
 *  keyed by a stable string (e.g. "aadhaar", "pan", "bank-<id>", "depository-<id>") so a
 *  re-upload for the same key replaces the previous file instead of leaving duplicates. */
export async function uploadProfileDoc(
  personId: string,
  key: string,
  fileName: string,
  mimeType: string,
  buffer: Buffer
): Promise<{ fileId: string; name: string; mimeType: string }> {
  const drive = getDrive();
  const prefix = `profile-${key}.`;

  const existing = await drive.files.list({
    q: `'${personId}' in parents and trashed = false`,
    fields: "files(id, name)",
  });
  for (const f of existing.data.files ?? []) {
    if (f.name?.startsWith(prefix) && f.id) await drive.files.delete({ fileId: f.id });
  }

  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")) : "";
  const storedName = `${prefix.slice(0, -1)}${ext}`;
  const { Readable } = await import("stream");
  const created = await drive.files.create({
    requestBody: { name: storedName, parents: [personId] },
    media: { mimeType, body: Readable.from(buffer) },
    fields: "id, name, mimeType",
  });
  return { fileId: created.data.id!, name: created.data.name!, mimeType: created.data.mimeType ?? mimeType };
}