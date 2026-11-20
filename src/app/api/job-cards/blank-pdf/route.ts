import { NextResponse } from "next/server";
import { getCurrentUserProfile } from "@/lib/auth";
import { generateBlankJobCardPdf } from "@/lib/job-cards/pdf";

function paperSize(value: string | null) {
  return value === "LETTER" ? "LETTER" : "A4";
}

export async function GET(request: Request) {
  const profile = await getCurrentUserProfile();
  if (!profile) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const url = new URL(request.url);
    const pdf = await generateBlankJobCardPdf({ paperSize: paperSize(url.searchParams.get("size")) });
    const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="JobCard-Blank.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("Unable to generate blank job card PDF:", profile.id, error);
    return NextResponse.json({ error: "Unable to generate blank job card PDF." }, { status: 500 });
  }
}
