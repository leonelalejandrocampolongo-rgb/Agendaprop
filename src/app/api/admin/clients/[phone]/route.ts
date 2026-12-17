import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { notFound, requireAdminSession, unauthorized } from "@/lib/api-helpers";
import { getClientProfile } from "@/lib/clients";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ phone: string }> },
) {
  if (!(await requireAdminSession())) return unauthorized();
  const { phone } = await params;

  const db = await getDb();
  const profile = getClientProfile(db, phone);
  if (!profile) return notFound("Clienta no encontrada");
  return NextResponse.json({ client: profile });
}
