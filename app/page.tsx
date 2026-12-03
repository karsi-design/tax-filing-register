"use client";

import { useEffect, useState } from "react";

const DOC_TYPES = [
  { key: "itr", label: "ITR" },
  { key: "computation", label: "Computation" },
  { key: "balanceSheet", label: "Balance Sheet" },
  { key: "taxAudit", label: "Tax Audit Report" },
] as const;
type DocKey = (typeof DOC_TYPES)[number]["key"];

type Doc = { fileId: string; name: string; mimeType: string; modifiedTime: string };
type Record_ = { folderId: string; ay: string; fy: string; docs: Partial<Record<DocKey, Doc>> };
type EntityType = "person" | "company";
type Person = { id: string; name: string; type: EntityType };

// ---- Profile details (Aadhaar, PAN, bank accounts, depository accounts) ----
// These live at the person level, not per filing year, so they're separate
// from the AY/FY register above.
type ProfileFile = { fileId: string; name: string; mimeType: string } | null;
type BankAccount = {
  id: string;
  bankName: string;
  accountNumber: string;
  ifsc: string;
  accountType: string;
  file: ProfileFile;
};
type DepositoryDetail = {
  id: string;
  dpName: string;
  dpId: string;
  clientId: string;
  file: ProfileFile;
};
type Profile = {
  aadhaarNumber: string;
  aadhaarFile: ProfileFile;
  panNumber: string;
  panFile: ProfileFile;
  // Company-only fields. CIN, Registration Number, Date of Incorporation and ROC all come
  // from the same MCA master data document, so they stay together as one section in the UI.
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

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

/** Shared by DocModal and ProfileFileSlot — fetches the file and triggers a real browser
 *  download, so callers can show a spinner for the whole transfer instead of a plain link. */
async function downloadFileToDisk(fileId: string, name: string) {
  const res = await fetch(`/api/file/${fileId}?download=1`);
  if (!res.ok) throw new Error("Download failed");
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = blobUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
}

function Spinner({ size = 15 }: { size?: number }) {
  return (
    <svg className="spinner" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-label="Loading">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** Given a "YYYY-YY" year string, returns the adjacent year in the given direction
 *  (+1 for AY from FY, -1 for FY from AY). Returns "" if the input isn't a full,
 *  valid "YYYY-YY" string yet (e.g. still being typed). */
function deriveYear(value: string, direction: 1 | -1): string {
  const m = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!m) return "";
  const start = parseInt(m[1], 10) + direction;
  const end = (start + 1) % 100;
  return `${start}-${String(end).padStart(2, "0")}`;
}

export default function Page() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [records, setRecords] = useState<Record_[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<
    | { kind: "doc"; record: Record_; docType: DocKey }
    | { kind: "addYear" }
    | { kind: "editYear"; record: Record_ }
    | { kind: "addPerson"; entityType: EntityType }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [activeTab, setActiveTab] = useState<"register" | "profile">("register");
  const [entityCategory, setEntityCategory] = useState<EntityType>("person");

  async function loadPeople(selectId?: string) {
    try {
      const res = await fetch("/api/people");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load family members and companies");
      setPeople(data.people);
      setError(null);
      if (selectId) {
        setSelectedPersonId(selectId);
      } else if (!selectedPersonId && data.people.length > 0) {
        setSelectedPersonId(data.people[0].id);
      }
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function loadRecords(personId: string) {
    try {
      const res = await fetch(`/api/records?personId=${encodeURIComponent(personId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load");
      setRecords(data.records);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }

  useEffect(() => {
    loadPeople();
  }, []);

  useEffect(() => {
    if (selectedPersonId) {
      setRecords(null);
      loadRecords(selectedPersonId);
    } else {
      setRecords(null);
    }
  }, [selectedPersonId]);

  async function handleAddPerson(name: string, entityType: EntityType) {
    setBusy(true);
    try {
      const res = await fetch("/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, type: entityType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? `Could not add ${entityType === "company" ? "company" : "family member"}`);
      await loadPeople(data.person.id);
      // Jump straight to the Profile tab for a new family member so Aadhaar/PAN/bank
      // details can be added right away; companies just land on the register as usual.
      setActiveTab("profile");
      setModal(null);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(record: Record_, docType: DocKey, file: File) {
    if (!selectedPersonId) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("folderId", record.folderId);
      form.append("docType", docType);
      form.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      await loadRecords(selectedPersonId);
      setModal(null);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(doc: Doc) {
    if (!selectedPersonId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/upload", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId: doc.fileId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Delete failed");
      await loadRecords(selectedPersonId);
      setModal(null);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddYear(ay: string, fy: string) {
    if (!selectedPersonId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/years", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId: selectedPersonId, ay, fy }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not add year");
      await loadRecords(selectedPersonId);
      setModal(null);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleEditYear(record: Record_, ay: string, fy: string) {
    if (!selectedPersonId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/years", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderId: record.folderId, ay, fy }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not update year");
      await loadRecords(selectedPersonId);
      setModal(null);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  const selectedPerson = people?.find((p) => p.id === selectedPersonId) ?? null;
  const familyMembers = people?.filter((p) => p.type === "person") ?? [];
  const companies = people?.filter((p) => p.type === "company") ?? [];
  const currentList = entityCategory === "person" ? familyMembers : companies;
  const showTabs = !!selectedPerson;
  const showRegister = !showTabs || activeTab === "register";
  const showProfile = showTabs && activeTab === "profile";

  function selectPerson(id: string | null) {
    setSelectedPersonId(id);
    setActiveTab("register");
  }

  function switchCategory(cat: EntityType) {
    setEntityCategory(cat);
    selectPerson(null);
  }

  async function handleRemoveSelected() {
    if (!selectedPersonId || !selectedPerson) return;
    const ok = confirm(
      `Remove ${selectedPerson.name}? This moves all their filing years, documents and profile details to Google Drive's trash — you can restore them from Drive if this was a mistake, but they'll disappear from this app.`
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/people?id=${encodeURIComponent(selectedPersonId)}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not remove");
      selectPerson(null);
      await loadPeople();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wrap">
      <header>
        <div className="brand">
          <div className="mark">FR</div>
          <div>
            <h1>Filing Register</h1>
            <div className="sub">Every year&rsquo;s return, computation, balance sheet and audit report, stored in Drive.</div>
          </div>
        </div>
        {selectedPersonId && showRegister && (
          <div className="headerActions">
            <button className="addbtn" onClick={() => setModal({ kind: "addYear" })}>
              + Add filing year
            </button>
            <button
              className={"addbtn ghost" + (editMode ? " active" : "")}
              onClick={() => setEditMode((v) => !v)}
            >
              {editMode ? "Done editing" : "Edit"}
            </button>
          </div>
        )}
      </header>

      <div className="tabbar categoryTabs">
        <button
          className={"tabbtn" + (entityCategory === "person" ? " active" : "")}
          onClick={() => switchCategory("person")}
        >
          Individuals
        </button>
        <button
          className={"tabbtn" + (entityCategory === "company" ? " active" : "")}
          onClick={() => switchCategory("company")}
        >
          Companies
        </button>
      </div>

      <div className="personbar">
        <div className="entityGroup">
          <label htmlFor="entitySelect">{entityCategory === "person" ? "Family member" : "Company"}</label>
          <div className="entityControls">
            <select
              id="entitySelect"
              value={selectedPersonId ?? ""}
              onChange={(e) => selectPerson(e.target.value || null)}
              disabled={!currentList.length}
            >
              <option value="">
                {currentList.length ? "Choose\u2026" : entityCategory === "person" ? "No family members yet" : "No companies yet"}
              </option>
              {currentList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button className="addbtn ghost" onClick={() => setModal({ kind: "addPerson", entityType: entityCategory })}>
              + Add {entityCategory === "person" ? "family member" : "company"}
            </button>
            <button className="addbtn ghost danger" disabled={!selectedPersonId} onClick={handleRemoveSelected}>
              Remove
            </button>
          </div>
        </div>
      </div>

      {error && <p style={{ color: "var(--missing)" }}>{error}</p>}

      {showTabs && (
        <div className="tabbar">
          <button
            className={"tabbtn" + (activeTab === "register" ? " active" : "")}
            onClick={() => setActiveTab("register")}
          >
            Filing Register
          </button>
          <button
            className={"tabbtn" + (activeTab === "profile" ? " active" : "")}
            onClick={() => setActiveTab("profile")}
          >
            Profile Details
          </button>
        </div>
      )}

      {showRegister && (
        <div className="register">
          {!selectedPersonId ? (
            <div className="empty">
              Add {entityCategory === "person" ? "a family member" : "a company"} to start their filing register.
              <br />
              <button
                className="addbtn"
                style={{ marginTop: 14 }}
                onClick={() => setModal({ kind: "addPerson", entityType: entityCategory })}
              >
                + Add {entityCategory === "person" ? "family member" : "company"}
              </button>
            </div>
          ) : records === null ? (
            <div className="empty">Loading…</div>
          ) : records.length === 0 ? (
            <div className="empty">
              No filing years yet.
              <br />
              <button className="addbtn" style={{ marginTop: 14 }} onClick={() => setModal({ kind: "addYear" })}>
                + Add filing year
              </button>
            </div>
          ) : (
            <>
              <div className="row head">
                <div>Year</div>
                {DOC_TYPES.map((d) => (
                  <div key={d.key}>{d.label}</div>
                ))}
              </div>
              {records.map((rec) => (
                <div className="row" key={rec.folderId}>
                  <div
                    className={"yearcell" + (editMode ? " editable" : "")}
                    onClick={() => editMode && setModal({ kind: "editYear", record: rec })}
                  >
                    <div className="fy">FY {rec.fy}</div>
                    <div className="ay">AY {rec.ay}</div>
                  </div>
                  {DOC_TYPES.map((dt) => {
                    const doc = rec.docs[dt.key];
                    return (
                      <div className="doccell" data-label={dt.label} key={dt.key}>
                        <button
                          className={"chip" + (doc ? " filled" : "")}
                          onClick={() => setModal({ kind: "doc", record: rec, docType: dt.key })}
                        >
                          <span className="dot" />
                          <span className="fname">{doc ? doc.name : "Not uploaded"}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {showProfile && selectedPersonId && selectedPerson && (
        <ProfileTab personId={selectedPersonId} entityType={selectedPerson.type} />
      )}

      <footer>
        {selectedPerson
          ? `Documents for ${selectedPerson.name} are stored in Google Drive, in a folder per assessment year.`
          : "Documents are stored in Google Drive, one folder per family member or company, one subfolder per assessment year."}
      </footer>

      {modal?.kind === "doc" && (
        <DocModal
          record={modal.record}
          docType={modal.docType}
          busy={busy}
          onClose={() => setModal(null)}
          onUpload={(file) => handleUpload(modal.record, modal.docType, file)}
          onRemove={handleRemove}
        />
      )}
      {modal?.kind === "addYear" && (
        <AddYearModal busy={busy} onClose={() => setModal(null)} onSave={handleAddYear} />
      )}
      {modal?.kind === "editYear" && (
        <EditYearModal
          record={modal.record}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={(ay, fy) => handleEditYear(modal.record, ay, fy)}
        />
      )}
      {modal?.kind === "addPerson" && (
        <AddPersonModal
          entityType={modal.entityType}
          busy={busy}
          onClose={() => setModal(null)}
          onSave={(name) => handleAddPerson(name, modal.entityType)}
        />
      )}
    </div>
  );
}

function AddPersonModal({
  entityType,
  busy,
  onClose,
  onSave,
}: {
  entityType: EntityType;
  busy: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const isCompany = entityType === "company";

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2>{isCompany ? "Add company" : "Add family member"}</h2>
        <div className="body">
          <div className="newform" style={{ gridTemplateColumns: "1fr" }}>
            <div>
              <label>Name</label>
              <input
                placeholder={isCompany ? "e.g. Mittal Portfolios Pvt Ltd" : "e.g. Poonam Mittal"}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>
          <div className="actions">
            <button
              className="primary"
              style={{ flex: "none" }}
              disabled={busy || !name.trim()}
              onClick={() => onSave(name.trim())}
            >
              Add
            </button>
          </div>
        </div>
        <div className="closebar">
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function DocModal({
  record,
  docType,
  busy,
  onClose,
  onUpload,
  onRemove,
}: {
  record: Record_;
  docType: DocKey;
  busy: boolean;
  onClose: () => void;
  onUpload: (file: File) => void;
  onRemove: (doc: Doc) => void;
}) {
  const label = DOC_TYPES.find((d) => d.key === docType)!.label;
  const doc = record.docs[docType];
  const [downloading, setDownloading] = useState(false);

  async function handleDownload() {
    if (!doc) return;
    setDownloading(true);
    try {
      await downloadFileToDisk(doc.fileId, doc.name);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={"modal" + (doc ? " preview" : "")}>
        <h2>{label}</h2>
        <div className="mmeta">
          AY {record.ay} &nbsp;&middot;&nbsp; FY {record.fy}
        </div>
        <div className="body">
          {doc ? (
            doc.mimeType === "application/pdf" ? (
              <div className="preview-box" style={{ padding: 0 }}>
                <iframe src={`/api/file/${doc.fileId}`} style={{ width: "100%", height: "100%", border: "none" }} />
              </div>
            ) : doc.mimeType.startsWith("image/") ? (
              <div className="preview-box">
                <img src={`/api/file/${doc.fileId}`} alt={doc.name} style={{ maxWidth: "100%", maxHeight: "100%" }} />
              </div>
            ) : (
              <div className="preview-box">
                {doc.name}
                <br />
                <span style={{ fontSize: 11 }}>Preview not available for this file type &mdash; use download.</span>
              </div>
            )
          ) : (
            <div className="preview-box">Nothing uploaded yet for this document.</div>
          )}

          <div className="actions">
            {doc && (
              <button className="primary" disabled={downloading || busy} onClick={handleDownload}>
                {downloading ? <Spinner /> : "Download"}
              </button>
            )}
            <label className={busy ? "loading" : undefined}>
              {busy ? <Spinner /> : doc ? "Replace" : "Upload"}
              <input
                type="file"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUpload(file);
                }}
              />
            </label>
            {doc && (
              <button className="danger" disabled={busy} onClick={() => onRemove(doc)}>
                Remove
              </button>
            )}
          </div>
        </div>
        <div className="closebar">
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

function AddYearModal({
  busy,
  onClose,
  onSave,
}: {
  busy: boolean;
  onClose: () => void;
  onSave: (ay: string, fy: string) => void;
}) {
  const [ay, setAy] = useState("");
  const [fy, setFy] = useState("");

  function handleAyChange(v: string) {
    setAy(v);
    const derivedFy = deriveYear(v, -1);
    if (derivedFy) setFy(derivedFy);
  }
  function handleFyChange(v: string) {
    setFy(v);
    const derivedAy = deriveYear(v, 1);
    if (derivedAy) setAy(derivedAy);
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2>Add filing year</h2>
        <div className="body">
          <div className="newform">
            <div>
              <label>Assessment Year</label>
              <input placeholder="2025-26" value={ay} onChange={(e) => handleAyChange(e.target.value)} />
            </div>
            <div>
              <label>Financial Year</label>
              <input placeholder="2024-25" value={fy} onChange={(e) => handleFyChange(e.target.value)} />
            </div>
          </div>
          <div className="actions">
            <button
              className="primary"
              style={{ flex: "none" }}
              disabled={busy || !ay.trim() || !fy.trim()}
              onClick={() => onSave(ay.trim(), fy.trim())}
            >
              Add year
            </button>
          </div>
        </div>
        <div className="closebar">
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function EditYearModal({
  record,
  busy,
  onClose,
  onSave,
}: {
  record: Record_;
  busy: boolean;
  onClose: () => void;
  onSave: (ay: string, fy: string) => void;
}) {
  const [ay, setAy] = useState(record.ay);
  const [fy, setFy] = useState(record.fy);

  function handleAyChange(v: string) {
    setAy(v);
    const derivedFy = deriveYear(v, -1);
    if (derivedFy) setFy(derivedFy);
  }
  function handleFyChange(v: string) {
    setFy(v);
    const derivedAy = deriveYear(v, 1);
    if (derivedAy) setAy(derivedAy);
  }

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2>Edit filing year</h2>
        <div className="body">
          <div className="newform">
            <div>
              <label>Assessment Year</label>
              <input placeholder="2025-26" value={ay} onChange={(e) => handleAyChange(e.target.value)} />
            </div>
            <div>
              <label>Financial Year</label>
              <input placeholder="2024-25" value={fy} onChange={(e) => handleFyChange(e.target.value)} />
            </div>
          </div>
          <div className="actions">
            <button
              className="primary"
              style={{ flex: "none" }}
              disabled={busy || !ay.trim() || !fy.trim()}
              onClick={() => onSave(ay.trim(), fy.trim())}
            >
              Save changes
            </button>
          </div>
        </div>
        <div className="closebar">
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function ProfileTab({ personId, entityType }: { personId: string; entityType: EntityType }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function load() {
    try {
      const res = await fetch(`/api/profile?personId=${encodeURIComponent(personId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load profile");
      setProfile({ ...EMPTY_PROFILE, ...data.profile });
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e.message);
    }
  }

  useEffect(() => {
    setProfile(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personId]);

  async function uploadProfileFile(key: string, file: File): Promise<ProfileFile> {
    setUploadingKey(key);
    try {
      const form = new FormData();
      form.append("personId", personId);
      form.append("key", key);
      form.append("file", file);
      const res = await fetch("/api/profile/upload", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      return { fileId: data.fileId, name: data.name, mimeType: data.mimeType };
    } finally {
      setUploadingKey(null);
    }
  }

  async function handleSave() {
    if (!profile) return;
    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId, profile }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save profile");
    } catch (e: any) {
      alert(e.message);
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <p style={{ color: "var(--missing)" }}>{loadError}</p>;
  if (!profile) return <div className="profile empty">Loading…</div>;

  function set<K extends keyof Profile>(key: K, value: Profile[K]) {
    setProfile((p) => (p ? { ...p, [key]: value } : p));
  }

  function addBankAccount() {
    set("bankAccounts", [
      ...profile!.bankAccounts,
      { id: newId(), bankName: "", accountNumber: "", ifsc: "", accountType: "", file: null },
    ]);
  }
  function updateBankAccount(id: string, patch: Partial<BankAccount>) {
    set(
      "bankAccounts",
      profile!.bankAccounts.map((b) => (b.id === id ? { ...b, ...patch } : b))
    );
  }
  function removeBankAccount(id: string) {
    set("bankAccounts", profile!.bankAccounts.filter((b) => b.id !== id));
  }

  function addDepository() {
    set("depositoryDetails", [
      ...profile!.depositoryDetails,
      { id: newId(), dpName: "", dpId: "", clientId: "", file: null },
    ]);
  }
  function updateDepository(id: string, patch: Partial<DepositoryDetail>) {
    set(
      "depositoryDetails",
      profile!.depositoryDetails.map((d) => (d.id === id ? { ...d, ...patch } : d))
    );
  }
  function removeDepository(id: string) {
    set("depositoryDetails", profile!.depositoryDetails.filter((d) => d.id !== id));
  }

  return (
    <div className="profile">
      {entityType === "person" ? (
        <div className="profileSection">
          <div className="profileSectionHead">
            <h3>Aadhaar</h3>
          </div>
          <div className="profileCard">
            <div className="profileCardGrid" style={{ gridTemplateColumns: "1fr" }}>
              <input
                placeholder="1234 5678 9012"
                value={profile.aadhaarNumber}
                onChange={(e) => set("aadhaarNumber", e.target.value)}
              />
            </div>
            <ProfileFileSlot
              file={profile.aadhaarFile}
              uploading={uploadingKey === "aadhaar"}
              onUpload={async (f) => set("aadhaarFile", await uploadProfileFile("aadhaar", f))}
            />
          </div>
        </div>
      ) : (
        <>
          <div className="profileSection">
            <div className="profileSectionHead">
              <h3>Company Details</h3>
            </div>
            <div className="profileCard">
              <div className="profileCardGrid">
                <input placeholder="CIN" value={profile.cin} onChange={(e) => set("cin", e.target.value)} />
                <input
                  placeholder="Registration Number"
                  value={profile.registrationNumber}
                  onChange={(e) => set("registrationNumber", e.target.value)}
                />
                <input
                  placeholder="Date of Incorporation"
                  value={profile.dateOfIncorporation}
                  onChange={(e) => set("dateOfIncorporation", e.target.value)}
                />
                <input placeholder="ROC" value={profile.roc} onChange={(e) => set("roc", e.target.value)} />
              </div>
              <ProfileFileSlot
                file={profile.mcaFile}
                uploading={uploadingKey === "mca"}
                onUpload={async (f) => set("mcaFile", await uploadProfileFile("mca", f))}
              />
            </div>
          </div>

          <div className="profileSection">
            <div className="profileSectionHead">
              <h3>GST</h3>
            </div>
            <div className="profileCard">
              <div className="profileCardGrid">
                <input
                  placeholder="GSTIN (e.g. 22AAAAA0000A1Z5)"
                  value={profile.gstNumber}
                  onChange={(e) => set("gstNumber", e.target.value)}
                />
                <input
                  placeholder="GST Registration Date"
                  value={profile.gstRegistrationDate}
                  onChange={(e) => set("gstRegistrationDate", e.target.value)}
                />
                <input
                  placeholder="Registered Address"
                  value={profile.registeredAddress}
                  onChange={(e) => set("registeredAddress", e.target.value)}
                />
              </div>
              <ProfileFileSlot
                file={profile.gstFile}
                uploading={uploadingKey === "gst"}
                onUpload={async (f) => set("gstFile", await uploadProfileFile("gst", f))}
              />
            </div>
          </div>
        </>
      )}

      <div className="profileSection">
        <div className="profileSectionHead">
          <h3>PAN</h3>
        </div>
        <div className="profileCard">
          <div className="profileCardGrid" style={{ gridTemplateColumns: "1fr" }}>
            <input
              placeholder="ABCDE1234F"
              value={profile.panNumber}
              onChange={(e) => set("panNumber", e.target.value)}
            />
          </div>
          <ProfileFileSlot
            file={profile.panFile}
            uploading={uploadingKey === "pan"}
            onUpload={async (f) => set("panFile", await uploadProfileFile("pan", f))}
          />
        </div>
      </div>

      <div className="profileSection">
        <div className="profileSectionHead">
          <h3>Bank Accounts</h3>
          <button className="addbtn ghost" onClick={addBankAccount}>
            + Add bank account
          </button>
        </div>
        {profile.bankAccounts.length === 0 && <div className="profileEmpty">No bank accounts added yet.</div>}
        {profile.bankAccounts.map((b) => (
          <div className="profileCard" key={b.id}>
            <div className="profileCardGrid">
              <input
                placeholder="Bank name"
                value={b.bankName}
                onChange={(e) => updateBankAccount(b.id, { bankName: e.target.value })}
              />
              <input
                placeholder="Account number"
                value={b.accountNumber}
                onChange={(e) => updateBankAccount(b.id, { accountNumber: e.target.value })}
              />
              <input placeholder="IFSC" value={b.ifsc} onChange={(e) => updateBankAccount(b.id, { ifsc: e.target.value })} />
              <input
                placeholder="Account type (Savings / Current)"
                value={b.accountType}
                onChange={(e) => updateBankAccount(b.id, { accountType: e.target.value })}
              />
            </div>
            <ProfileFileSlot
              file={b.file}
              uploading={uploadingKey === `bank-${b.id}`}
              onUpload={async (f) => updateBankAccount(b.id, { file: await uploadProfileFile(`bank-${b.id}`, f) })}
            />
            <button className="profileRemoveBtn" onClick={() => removeBankAccount(b.id)}>
              Remove
            </button>
          </div>
        ))}
      </div>

      <div className="profileSection">
        <div className="profileSectionHead">
          <h3>Depository Details</h3>
          <button className="addbtn ghost" onClick={addDepository}>
            + Add depository account
          </button>
        </div>
        {profile.depositoryDetails.length === 0 && (
          <div className="profileEmpty">No depository accounts added yet.</div>
        )}
        {profile.depositoryDetails.map((d) => (
          <div className="profileCard" key={d.id}>
            <div className="profileCardGrid">
              <input placeholder="DP name" value={d.dpName} onChange={(e) => updateDepository(d.id, { dpName: e.target.value })} />
              <input placeholder="DP ID" value={d.dpId} onChange={(e) => updateDepository(d.id, { dpId: e.target.value })} />
              <input
                placeholder="Client / BO ID"
                value={d.clientId}
                onChange={(e) => updateDepository(d.id, { clientId: e.target.value })}
              />
            </div>
            <ProfileFileSlot
              file={d.file}
              uploading={uploadingKey === `depository-${d.id}`}
              onUpload={async (f) => updateDepository(d.id, { file: await uploadProfileFile(`depository-${d.id}`, f) })}
            />
            <button className="profileRemoveBtn" onClick={() => removeDepository(d.id)}>
              Remove
            </button>
          </div>
        ))}
      </div>

      <div className="profileSaveBar">
        <button className="primary" style={{ flex: "none" }} disabled={saving} onClick={handleSave}>
          {saving ? <Spinner /> : "Save changes"}
        </button>
      </div>
    </div>
  );
}

function ProfileFileSlot({
  file,
  uploading,
  onUpload,
}: {
  file: ProfileFile;
  uploading: boolean;
  onUpload: (file: File) => void;
}) {
  const [downloading, setDownloading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  async function handleDownload() {
    if (!file) return;
    setDownloading(true);
    try {
      await downloadFileToDisk(file.fileId, file.name);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <div className="profileFileSlot">
        <span className={"chip" + (file ? " filled" : "")}>
          <span className="dot" />
          <span className="fname">{file ? file.name : "No file uploaded"}</span>
        </span>
        {file && (
          <button className="addbtn ghost" onClick={() => setPreviewOpen(true)}>
            Preview
          </button>
        )}
        {file && (
          <button className="addbtn ghost" disabled={downloading} onClick={handleDownload}>
            {downloading ? <Spinner /> : "Download"}
          </button>
        )}
        <label className="addbtn ghost">
          {uploading ? <Spinner /> : file ? "Replace" : "Upload"}
          <input
            type="file"
            disabled={uploading}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUpload(f);
            }}
          />
        </label>
      </div>

      {previewOpen && file && (
        <div className="overlay" onClick={(e) => e.target === e.currentTarget && setPreviewOpen(false)}>
          <div className="modal preview">
            <h2>{file.name}</h2>
            <div className="body">
              {file.mimeType === "application/pdf" ? (
                <div className="preview-box" style={{ padding: 0 }}>
                  <iframe src={`/api/file/${file.fileId}`} style={{ width: "100%", height: "100%", border: "none" }} />
                </div>
              ) : file.mimeType.startsWith("image/") ? (
                <div className="preview-box">
                  <img src={`/api/file/${file.fileId}`} alt={file.name} style={{ maxWidth: "100%", maxHeight: "100%" }} />
                </div>
              ) : (
                <div className="preview-box">Preview not available for this file type &mdash; use download.</div>
              )}
              <div className="actions">
                <button className="primary" disabled={downloading} onClick={handleDownload}>
                  {downloading ? <Spinner /> : "Download"}
                </button>
              </div>
            </div>
            <div className="closebar">
              <button onClick={() => setPreviewOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}