// Tests Excel parsing, grouping, ';' list splitting, strict validation rejections, and zero '@' in seed JSON
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import {
  buildDataFromWorkbook,
  formatEmailCandidatesCsv,
} from "./build-data";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

async function createSampleWorkbookFile(
  filePath: string,
  options: { missingStartupSource?: boolean; emailWithoutSource?: boolean } = {}
) {
  const wb = new ExcelJS.Workbook();

  const startupsSheet = wb.addWorksheet("Startups");
  startupsSheet.addRow([
    "startup_name",
    "domain",
    "sector",
    "stage",
    "city",
    "founder_name",
    "role",
    "source_url",
    "education",
    "past_companies",
  ]);
  startupsSheet.addRow([
    "Example Fin",
    "https://www.ExampleFin.test/about",
    "Fintech ",
    "Seed",
    "Bengaluru",
    "Aarav Mehta",
    "Co-Founder & CEO",
    options.missingStartupSource ? "" : "https://examplefin.test/team",
    "IIT Madras; IIT Madras; IIM Bangalore",
    "Razorpay; CRED",
  ]);
  startupsSheet.addRow([
    "Example Fin",
    "examplefin.test",
    "Fintech",
    "Seed",
    "Bengaluru",
    "Priya Nair",
    "Co-Founder & CTO",
    "https://examplefin.test/team",
    "NIT Trichy",
    "Flipkart",
  ]);
  startupsSheet.addRow([
    "Example Dev",
    { text: "exampledev.test", hyperlink: "https://exampledev.test" },
    "DevTools",
    "",
    "",
    "Rohan Das",
    "Founder",
    { text: "Team page", hyperlink: "https://exampledev.test/about" },
    "",
    "",
  ]);
  startupsSheet.addRow([
    "Example Health",
    "examplehealth.test",
    "HealthTech",
    "Pre-Seed",
    "Mumbai",
    "Neha Kapoor",
    "Founder",
    "https://examplehealth.test/founders",
    { richText: [{ text: "BITS " }, { text: "Pilani" }] },
    "Practo",
  ]);

  const emailSheet = wb.addWorksheet("Email candidates");
  emailSheet.addRow(["domain", "founder_name", "public_email", "source_url"]);
  emailSheet.addRow([
    "examplefin.test",
    "Aarav Mehta",
    "aarav@examplefin.test",
    options.emailWithoutSource ? "" : "https://examplefin.test/contact",
  ]);
  emailSheet.addRow(["examplefin.test", "Priya Nair", "", ""]);
  emailSheet.addRow([
    "exampledev.test",
    "Rohan Das",
    "rohan@gmail.com",
    "https://exampledev.test/about",
  ]);
  emailSheet.addRow(["examplehealth.test", "Neha Kapoor", "", ""]);

  await wb.xlsx.writeFile(filePath);
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "proofr-build-data-"));

  try {
    // 1. Valid 4-row, 2-sheet workbook
    const validPath = path.join(tempDir, "valid.xlsx");
    await createSampleWorkbookFile(validPath);

    const wbValid = new ExcelJS.Workbook();
    await wbValid.xlsx.readFile(validPath);
    const res = buildDataFromWorkbook(wbValid);

    // Grouping: 4 rows across 3 domains -> 3 startups, 4 founders
    assert(
      res.startups.length === 3,
      `Expected 3 grouped startups, got ${res.startups.length}`
    );
    assert(
      res.report.totalFounders === 4,
      `Expected 4 founders, got ${res.report.totalFounders}`
    );

    const exampleFin = res.startups.find((s) => s.domain === "examplefin.test");
    assert(Boolean(exampleFin), "Missing grouped examplefin.test startup");
    assert(
      exampleFin!.founders.length === 2,
      `Expected 2 founders under examplefin.test, got ${exampleFin!.founders.length}`
    );
    assert(
      exampleFin!.sector === "fintech" && exampleFin!.stage === "seed",
      `Expected normalized sector/stage, got ${exampleFin!.sector}/${exampleFin!.stage}`
    );

    // ';' list splitting and deduplication
    assert(
      JSON.stringify(exampleFin!.founders[0].education) ===
        JSON.stringify(["IIT Madras", "IIM Bangalore"]),
      `Unexpected education list: ${JSON.stringify(exampleFin!.founders[0].education)}`
    );
    assert(
      JSON.stringify(exampleFin!.founders[0].pastCompanies) ===
        JSON.stringify(["Razorpay", "CRED"]),
      `Unexpected pastCompanies list: ${JSON.stringify(exampleFin!.founders[0].pastCompanies)}`
    );

    // Hyperlink & richText handling
    const exampleDev = res.startups.find((s) => s.domain === "exampledev.test");
    assert(
      exampleDev?.sourceUrl === "https://exampledev.test/about",
      `Expected hyperlink URL on exampledev.test, got ${exampleDev?.sourceUrl}`
    );
    const exampleHealth = res.startups.find(
      (s) => s.domain === "examplehealth.test"
    );
    assert(
      exampleHealth?.founders[0].education[0] === "BITS Pilani",
      `Expected rich-text BITS Pilani, got ${exampleHealth?.founders[0].education[0]}`
    );

    // No "@" characters anywhere in seed JSON
    const seedJsonText = JSON.stringify(res.startups, null, 2);
    assert(!seedJsonText.includes("@"), "Seed JSON must never contain '@'!");

    // Check CSV output & mismatch warning
    const csvText = formatEmailCandidatesCsv(res.emailCandidates);
    assert(
      csvText.includes("examplefin.test,Aarav Mehta,aarav@examplefin.test"),
      "CSV missing public email row"
    );
    assert(
      res.report.warnings.some((w) => w.includes("gmail.com")),
      "Expected warning for mismatched public email domain (gmail.com)"
    );

    // 2. Reject missing Startups source_url
    const missingSrcPath = path.join(tempDir, "missing-source.xlsx");
    await createSampleWorkbookFile(missingSrcPath, {
      missingStartupSource: true,
    });
    const wbMissingSrc = new ExcelJS.Workbook();
    await wbMissingSrc.xlsx.readFile(missingSrcPath);
    let threwMissingSrc = false;
    try {
      buildDataFromWorkbook(wbMissingSrc);
    } catch (err) {
      threwMissingSrc =
        err instanceof Error && err.message.includes("missing source_url");
    }
    assert(threwMissingSrc, "Expected rejection when Startups row has no source_url");

    // 3. Reject public_email without source_url
    const emailNoSrcPath = path.join(tempDir, "email-no-source.xlsx");
    await createSampleWorkbookFile(emailNoSrcPath, {
      emailWithoutSource: true,
    });
    const wbEmailNoSrc = new ExcelJS.Workbook();
    await wbEmailNoSrc.xlsx.readFile(emailNoSrcPath);
    let threwEmailNoSrc = false;
    try {
      buildDataFromWorkbook(wbEmailNoSrc);
    } catch (err) {
      threwEmailNoSrc =
        err instanceof Error &&
        err.message.includes("public_email is set without source_url");
    }
    assert(
      threwEmailNoSrc,
      "Expected rejection when public_email has no source_url"
    );

    console.log("All build-data tests passed (grouping, splitting, rejections, zero '@').");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
