// Loads public founder emails from data/private/email-candidates.csv into Founder.email (never logs full emails)
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { maskEmail } from "../src/lib/mask";
import { isValidEmailSyntax, parseCsv } from "./verify-emails";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

async function main() {
  const csvPath = path.resolve(
    process.cwd(),
    "data/private/email-candidates.csv"
  );
  if (!fs.existsSync(csvPath)) {
    console.error(
      `CSV not found at ${csvPath}. Run "npm run build:data" first.`
    );
    process.exit(1);
  }

  const rows = parseCsv(fs.readFileSync(csvPath, "utf8"));
  const prisma = new PrismaClient();

  let updated = 0;
  let skippedNoEmail = 0;
  let skippedInvalidSyntax = 0;
  let skippedNotFound = 0;

  try {
    for (const row of rows) {
      if (!row.publicEmail) {
        skippedNoEmail++;
        continue;
      }

      const cleanEmail = row.publicEmail.trim().toLowerCase();
      if (!isValidEmailSyntax(cleanEmail)) {
        console.warn(
          `Skipping invalid public email syntax for ${row.founderName} (${row.startupDomain}): ${maskEmail(cleanEmail) ?? "***"}`
        );
        skippedInvalidSyntax++;
        continue;
      }

      const startup = await prisma.startup.findUnique({
        where: { domain: row.startupDomain },
        select: { id: true },
      });
      if (!startup) {
        console.warn(
          `Startup not found in DB for ${row.founderName} (${row.startupDomain})`
        );
        skippedNotFound++;
        continue;
      }

      const founder = await prisma.founder.findFirst({
        where: {
          startupId: startup.id,
          name: { equals: row.founderName, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (!founder) {
        console.warn(
          `Founder not found in DB: ${row.founderName} (${row.startupDomain})`
        );
        skippedNotFound++;
        continue;
      }

      await prisma.founder.update({
        where: { id: founder.id },
        data: {
          email: cleanEmail,
          emailMethod: "public-page",
          emailStatus: "UNVERIFIED",
        },
      });
      updated++;
      console.log(
        `Loaded ${row.founderName} (${row.startupDomain}) -> ${maskEmail(cleanEmail)} [UNVERIFIED, public-page]`
      );
    }

    console.log("\nLoad emails summary:");
    console.log(
      `  updated=${updated}, skippedNoEmail=${skippedNoEmail}, skippedInvalidSyntax=${skippedInvalidSyntax}, skippedNotFound=${skippedNotFound}`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("Load emails failed:", err);
  process.exit(1);
});
