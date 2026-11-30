import { NextRequest, NextResponse } from "next/server";
import { getProfile, saveProfile } from "@/lib/drive";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const personId = req.nextUrl.searchParams.get("personId");
    if (!personId) {
      return NextResponse.json({ error: "personId is required" }, { status: 400 });
    }
    const profile = await getProfile(personId);
    return NextResponse.json({ profile });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json({ error: err.message ?? "Failed to load profile" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const { personId, profile } = await req.json();
    if (!personId || !profile) {
      return NextResponse.json({ error: "personId and profile are required" }, { status: 400 });
    }
    await saveProfile(String(personId), profile);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error(err);
    return NextResponse.json({ error: err.message ?? "Failed to save profile" }, { status: 500 });
  }
}