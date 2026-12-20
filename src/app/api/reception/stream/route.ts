import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json(
    {
      error:
        "SSE polling stream is deprecated; use scoped Firestore onSnapshot listeners.",
    },
    { status: 410 },
  );
}
