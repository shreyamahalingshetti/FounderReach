// Test script for rule-based resume fact extraction
import { extractFacts } from "../src/lib/extract";

const SAMPLE_RESUME = `
Rohan Deshmukh
Bengaluru, India | +91 98765 43210 | rohan.deshmukh@example.test
linkedin.com/in/rohan-deshmukh-dev

EDUCATION
B.Tech in Computer Science and Engineering, IIT Madras (2018 - 2022)

EXPERIENCE
Software Engineer, Razorpay (2022 - 2025)
- Built checkout and UPI reconciliation dashboards in React and TypeScript for fintech merchants.
- Optimized PostgreSQL queries and Redis caching layers.

SKILLS
TypeScript, React, Next.js, Node.js, PostgreSQL, Go, Docker

PROJECTS
OpenPay Ledger
- Built a lightweight fintech ledger prototype using Go and PostgreSQL.

INTERESTS
fintech, devtools, developer infrastructure
`;

const facts = extractFacts(SAMPLE_RESUME);
console.log("Extracted facts:");
console.log(JSON.stringify(facts, null, 2));
