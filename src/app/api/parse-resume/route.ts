// POST /api/parse-resume: extracts rule-based facts from an uploaded PDF without storing files or raw text
import { NextResponse } from "next/server";
import { extractText } from "unpdf";
import { extractFacts, type ExtractedFacts } from "@/lib/extract";

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

const EMPTY_FACTS: ExtractedFacts = {
  education: [],
  pastCompanies: [],
  skills: [],
  interests: [],
};

function hasPdfSignature(bytes: Uint8Array): boolean {
  const headerSlice = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  return headerSlice.includes("%PDF-");
}

export async function POST(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data with a 'file' field." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Missing 'file' field in form upload." },
      { status: 400 }
    );
  }

  const isPdfMime =
    file.type === "application/pdf" || file.type === "application/x-pdf";
  const isPdfName = file.name.toLowerCase().endsWith(".pdf");
  if (!isPdfMime && !isPdfName) {
    return NextResponse.json(
      { error: "Only PDF files are supported." },
      { status: 400 }
    );
  }

  if (file.size === 0) {
    return NextResponse.json(
      { error: "Uploaded PDF file is empty." },
      { status: 400 }
    );
  }

  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json(
      { error: "PDF exceeds the 2 MB maximum size limit." },
      { status: 400 }
    );
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasPdfSignature(bytes)) {
    return NextResponse.json(
      { error: "File does not appear to be a valid PDF document." },
      { status: 400 }
    );
  }

  let extractedText = "";
  try {
    const result = await extractText(bytes, { mergePages: true });
    extractedText = typeof result.text === "string" ? result.text : "";
  } catch {
    return NextResponse.json(
      {
        error:
          "Could not read text from this PDF. It may be password-protected or corrupted.",
      },
      { status: 400 }
    );
  }

  if (extractedText.trim().length < 100) {
    return NextResponse.json({
      scanned: true,
      message:
        "This looks like a scanned or image-only PDF. Please fill in your details manually.",
      facts: EMPTY_FACTS,
    });
  }

  const facts = extractFacts(extractedText);
  return NextResponse.json({
    scanned: false,
    facts,
  });
}
