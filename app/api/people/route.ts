import { NextRequest, NextResponse } from "next/server";
import { listPeople, ensurePerson, trashEntity } from "@/lib/drive";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const people = await listPeople();
    return NextResponse.json({ people });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json({ error: err.message ?? "Failed to list family members" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const { name, type } = await req.json();
    if (!name || typeof name !== "string" || !name.trim()) {
      return NextResponse.json({ error: "A name is required" }, { status: 400 });
    }
    if (type && type !== "person" && type !== "company") {
      return NextResponse.json({ error: "type must be 'person' or 'company'" }, { status: 400 });
    }
    const person = await ensurePerson(name.trim(), type === "company" ? "company" : "person");
    return NextResponse.json({ person });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json({ error: err.message ?? "Failed to add" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    await trashEntity(id);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json({ error: err.message ?? "Failed to remove" }, { status: 500 });
  }
}