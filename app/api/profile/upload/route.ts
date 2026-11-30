import { NextResponse } from "next/server";
import { uploadProfileDoc } from "@/lib/drive";

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const personId = form.get("personId");
    const key = form.get("key");
    const file = form.get("file") as File | null;

    if (!personId || typeof personId !== "string") {
      return NextResponse.json({ error: "personId is required" }, { status: 400 });
    }
    if (!key || typeof key !== "string") {
      return NextResponse.json({ error: "key is required" }, { status: 400 });
    }
    if (!file) {
      return NextResponse.json({ error: "file is required" }, { status: 400 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await uploadProfileDoc(personId, key, file.name, file.type || "application/octet-stream", buffer);
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json({ error: err.message ?? "Upload failed" }, { status: 500 });
  }
}