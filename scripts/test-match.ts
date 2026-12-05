// Test script for deterministic matching, canonicalization, and scoring invariants
import { scoreFounder, rankFounders, type MatchFounder, type MatchStartup, type MatchUser } from "../src/lib/match";

const user: MatchUser = {
  education: ["IIT Madras"],
  pastCompanies: ["Razorpay"],
  skills: ["React", "SQL"],
  interests: ["fintech"],
  city: "Bengaluru",
};

const makeStartup = (
  id: string,
  name: string,
  sector: string,
  city: string
): MatchStartup => ({
  id,
  name,
  sector,
  stage: "seed",
  city,
});

const startups = {
  collegeOnly: makeStartup("s1", "Alpha Bio", "biotech", "Mumbai"),
  companyOnly: makeStartup("s2", "Beta Logistics", "logistics", "Pune"),
  cityOnly: makeStartup("s3", "Gamma Ed", "edtech", "Chennai"),
  sectorOnly: makeStartup("s4", "Delta Pay", "fintech", "Hyderabad"),
  everything: makeStartup("s5", "Acme Fintech", "fintech", "Bangalore"),
  nothing: makeStartup("s6", "Omega Agri", "agritech", "Jaipur"),
};

const founders: Array<MatchFounder & { startup: MatchStartup }> = [
  {
    id: "f1",
    startupId: startups.collegeOnly.id,
    name: "Ananya Rao",
    role: "Co-Founder",
    education: ["IIT-M"],
    pastCompanies: ["Swiggy"],
    skills: ["Python"],
    interests: ["biotech"],
    city: "Mumbai",
    startup: startups.collegeOnly,
  },
  {
    id: "f2",
    startupId: startups.companyOnly.id,
    name: "Vikram Mehta",
    role: "CTO",
    education: ["NIT Trichy"],
    pastCompanies: ["Razorpay"],
    skills: ["Go"],
    interests: ["logistics"],
    city: "Pune",
    startup: startups.companyOnly,
  },
  {
    id: "f3",
    startupId: startups.cityOnly.id,
    name: "Neha Kapoor",
    role: "CEO",
    education: ["BITS Pilani"],
    pastCompanies: ["Zomato"],
    skills: ["Figma"],
    interests: ["edtech"],
    city: "Bangalore",
    startup: startups.cityOnly,
  },
  {
    id: "f4",
    startupId: startups.sectorOnly.id,
    name: "Arjun Nair",
    role: "Founder",
    education: ["IIT Bombay"],
    pastCompanies: ["Flipkart"],
    skills: ["Java"],
    interests: ["fintech"],
    city: "Hyderabad",
    startup: startups.sectorOnly,
  },
  {
    id: "f5",
    startupId: startups.everything.id,
    name: "Siddharth Iyer",
    role: "Co-Founder & CTO",
    education: ["Indian Institute of Technology Madras"],
    pastCompanies: ["Razorpay Software"],
    skills: ["React.js", "SQL"],
    interests: ["fintech"],
    city: null, // tests fallback to startup.city ("Bangalore")
    startup: startups.everything,
  },
  {
    id: "f6",
    startupId: startups.nothing.id,
    name: "Kabir Verma",
    role: "Founder",
    education: ["DTU"],
    pastCompanies: ["Infosys"],
    skills: ["Rust"],
    interests: ["agritech"],
    city: "Jaipur",
    startup: startups.nothing,
  },
];

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

function assertValidReasons(
  founderName: string,
  result: ReturnType<typeof scoreFounder>
) {
  assert(
    result.reasons.length === result.signals.distinctSignals,
    `${founderName}: reasons count (${result.reasons.length}) !== distinctSignals (${result.signals.distinctSignals})`
  );

  if (result.score === 0) {
    assert(
      result.reasons.length === 0,
      `${founderName}: score is 0 but reasons is non-empty`
    );
  }

  for (const reason of result.reasons) {
    if (reason.startsWith("Both studied at ")) {
      assert(
        result.signals.colleges.length > 0,
        `${founderName}: college reason without matching college signal`
      );
    } else if (reason.startsWith("Both worked at ")) {
      assert(
        result.signals.companies.length > 0,
        `${founderName}: company reason without matching company signal`
      );
    } else if (reason.startsWith("Both based in ")) {
      assert(
        result.signals.city !== null,
        `${founderName}: city reason without matching city signal`
      );
    } else if (reason.startsWith("Shared skills: ")) {
      assert(
        result.signals.skills.length > 0,
        `${founderName}: skills reason without matching skills signal`
      );
    } else if (reason.startsWith("You're interested in ")) {
      assert(
        result.signals.sector !== null,
        `${founderName}: sector reason without matching sector signal`
      );
    } else {
      assert(false, `${founderName}: unexpected reason format "${reason}"`);
    }
  }
}

console.log("Individual founder scores:");
for (const f of founders) {
  const res = scoreFounder(user, f, f.startup);
  console.log(`- ${f.name} (${f.startup.name}): score=${res.score}`);
  console.log(`  reasons: ${JSON.stringify(res.reasons)}`);
  assertValidReasons(f.name, res);
}

const ranked = rankFounders(user, founders);
console.log("\nRanked matches:");
for (const item of ranked) {
  console.log(
    `- ${item.founder.name} (${item.founder.startup.name}): score=${item.score}, signals=${item.signals.distinctSignals}`
  );
}

assert(ranked.length === 5, `Expected 5 ranked founders, got ${ranked.length}`);
assert(
  ranked[0].founder.name === "Siddharth Iyer",
  `Expected "everything" founder Siddharth Iyer first, got ${ranked[0]?.founder.name}`
);
assert(
  !ranked.some((r) => r.founder.name === "Kabir Verma"),
  `Expected "nothing" founder Kabir Verma to be excluded`
);

console.log("\nAll match assertions passed.");
