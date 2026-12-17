import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { searchClientSummaries } from "@/lib/clients";

export async function GET(request: NextRequest) {
  if (!(await requireAdminSession())) return unauthorized();
  const q = request.nextUrl.searchParams.get("q") ?? "";
  const db = await getDb();
  return NextResponse.json({ clients: searchClientSummaries(db, q) });
}
