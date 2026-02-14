#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const DATA_DIR = join(__dirname, "..", "data", "db_30_1_text");

// ---------------------------------------------------------------------------
// TSV parser
// ---------------------------------------------------------------------------

function loadTsv(filename: string): string[][] {
  const raw = readFileSync(join(DATA_DIR, filename), "utf-8");
  const lines = raw.split("\n").filter((l) => l.trim().length > 0);
  // Skip header row, split on tabs
  return lines.slice(1).map((line) => line.split("\t"));
}

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

interface Occupation {
  code: string;
  title: string;
  description: string;
}

interface SkillEntry {
  name: string;
  description: string;
  importance: number;
}

interface EducationEntry {
  label: string;
  percentage: number;
}

interface RelatedOccupation {
  code: string;
  tier: string;
  index: number;
}

// ---------------------------------------------------------------------------
// Load O*NET data from local files
// ---------------------------------------------------------------------------

// Occupations: code → { title, description }
const occupations = new Map<string, Occupation>();
for (const row of loadTsv("Occupation Data.txt")) {
  occupations.set(row[0], { code: row[0], title: row[1], description: row[2] });
}

// Element descriptions from Content Model Reference: elementId → description
const elementDescriptions = new Map<string, string>();
for (const row of loadTsv("Content Model Reference.txt")) {
  elementDescriptions.set(row[0], row[2]);
}

// Skills: code → SkillEntry[] (sorted by importance, top entries only)
const skills = new Map<string, SkillEntry[]>();
for (const row of loadTsv("Skills.txt")) {
  const code = row[0];
  const scaleId = row[3];
  const suppress = row[9];
  if (scaleId !== "IM" || suppress === "Y") continue;

  const entry: SkillEntry = {
    name: row[2],
    description: elementDescriptions.get(row[1]) ?? "",
    importance: parseFloat(row[4]),
  };

  if (!skills.has(code)) skills.set(code, []);
  skills.get(code)!.push(entry);
}
// Sort each occupation's skills by importance (highest first)
for (const entries of skills.values()) {
  entries.sort((a, b) => b.importance - a.importance);
}

// Knowledge: code → SkillEntry[] (reusing same shape)
const knowledge = new Map<string, SkillEntry[]>();
for (const row of loadTsv("Knowledge.txt")) {
  const code = row[0];
  const scaleId = row[3];
  const suppress = row[9];
  if (scaleId !== "IM" || suppress === "Y") continue;

  const entry: SkillEntry = {
    name: row[2],
    description: elementDescriptions.get(row[1]) ?? "",
    importance: parseFloat(row[4]),
  };

  if (!knowledge.has(code)) knowledge.set(code, []);
  knowledge.get(code)!.push(entry);
}
for (const entries of knowledge.values()) {
  entries.sort((a, b) => b.importance - a.importance);
}

// Education categories: category number → label
const eduCategories = new Map<string, string>();
for (const row of loadTsv("Education, Training, and Experience Categories.txt")) {
  // Only load Required Level of Education (2.D.1)
  if (row[0] === "2.D.1") {
    eduCategories.set(row[3], row[4]);
  }
}

// Education: code → EducationEntry[]
const education = new Map<string, EducationEntry[]>();
for (const row of loadTsv("Education, Training, and Experience.txt")) {
  const code = row[0];
  const elementId = row[1];
  const scaleId = row[3];
  const suppress = row[10];
  if (elementId !== "2.D.1" || scaleId !== "RL" || suppress === "Y") continue;

  const category = row[4];
  const percentage = parseFloat(row[5]);
  if (percentage <= 0) continue;

  const label = eduCategories.get(category) ?? `Category ${category}`;
  const entry: EducationEntry = { label, percentage };

  if (!education.has(code)) education.set(code, []);
  education.get(code)!.push(entry);
}
// Sort by percentage descending
for (const entries of education.values()) {
  entries.sort((a, b) => b.percentage - a.percentage);
}

// Sample titles: code → string[]
const sampleTitles = new Map<string, string[]>();
for (const row of loadTsv("Sample of Reported Titles.txt")) {
  const code = row[0];
  if (!sampleTitles.has(code)) sampleTitles.set(code, []);
  sampleTitles.get(code)!.push(row[1]);
}

// Alternate titles: code → string[] (used for search)
const alternateTitles = new Map<string, string[]>();
for (const row of loadTsv("Alternate Titles.txt")) {
  const code = row[0];
  if (!alternateTitles.has(code)) alternateTitles.set(code, []);
  alternateTitles.get(code)!.push(row[1]);
}

// Related occupations: code → RelatedOccupation[]
const relatedOccupations = new Map<string, RelatedOccupation[]>();
for (const row of loadTsv("Related Occupations.txt")) {
  const code = row[0];
  const entry: RelatedOccupation = {
    code: row[1],
    tier: row[2],
    index: parseInt(row[3], 10),
  };
  if (!relatedOccupations.has(code)) relatedOccupations.set(code, []);
  relatedOccupations.get(code)!.push(entry);
}
for (const entries of relatedOccupations.values()) {
  entries.sort((a, b) => a.index - b.index);
}

// ---------------------------------------------------------------------------
// Search helper
// ---------------------------------------------------------------------------

interface SearchResult {
  code: string;
  title: string;
  score: number;
}

function searchCareers(query: string, limit: number): SearchResult[] {
  const q = query.toLowerCase();
  const results: SearchResult[] = [];

  for (const [code, occ] of occupations) {
    let score = 0;
    const titleLower = occ.title.toLowerCase();

    // Exact title match (highest score)
    if (titleLower === q) {
      score = 100;
    }
    // Title starts with query
    else if (titleLower.startsWith(q)) {
      score = 80;
    }
    // Title contains query
    else if (titleLower.includes(q)) {
      score = 60;
    }
    // Check alternate titles
    else {
      const alts = alternateTitles.get(code) ?? [];
      for (const alt of alts) {
        if (alt.toLowerCase().includes(q)) {
          score = 40;
          break;
        }
      }
    }

    // Check description as last resort
    if (score === 0 && occ.description.toLowerCase().includes(q)) {
      score = 20;
    }

    if (score > 0) {
      results.push({ code, title: occ.title, score });
    }
  }

  // Sort by score (highest first), then alphabetically
  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return results.slice(0, limit);
}

// ---------------------------------------------------------------------------
// BLS helpers (unchanged — salary data still comes from the live API)
// ---------------------------------------------------------------------------

const BLS_API_KEY = process.env.BLS_API_KEY ?? "";
const BLS_BASE = "https://api.bls.gov/publicAPI/v2/timeseries/data/";

function buildBlsSeriesId(socCode: string, dataType: string): string {
  const occupation = socCode.replace("-", "").replace(".", "").slice(0, 6);
  return `OEUN0000000000000${occupation}${dataType}`;
}

async function blsFetch(seriesIds: string[]): Promise<any> {
  const body: Record<string, any> = {
    seriesid: seriesIds,
    startyear: "2023",
    endyear: "2025",
  };

  if (BLS_API_KEY) {
    body.registrationkey = BLS_API_KEY;
  }

  const res = await fetch(BLS_BASE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`BLS API error (${res.status}): ${text}`);
  }

  return res.json();
}

function latestValue(series: any): string | null {
  if (!series?.data?.length) return null;
  return series.data[0].value;
}

function formatMoney(val: string | null): string {
  if (!val) return "N/A";
  const num = parseInt(val, 10);
  if (isNaN(num)) return "N/A";
  return `$${num.toLocaleString("en-US")}`;
}

function toBls(onetCode: string): string {
  return onetCode.replace(/\.\d+$/, "");
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: "career-path-mcp",
  version: "1.1.0",
});

// ---- Tool 1: search_careers --------------------------------------------------

server.tool(
  "search_careers",
  "Search for careers by keyword. Returns matching job titles with O*NET codes.",
  {
    query: z.string().describe("Search term, e.g. 'software developer', 'nurse', 'teacher'"),
    limit: z.number().min(1).max(20).default(10).describe("Max results to return (1-20)"),
  },
  async ({ query, limit }) => {
    const results = searchCareers(query, limit);

    if (results.length === 0) {
      return {
        content: [{ type: "text", text: `No careers found matching "${query}".` }],
      };
    }

    const lines = results.map((r, i) => `${i + 1}. **${r.title}** (${r.code})`);
    const header = `Found ${results.length} careers matching "${query}":\n`;
    return {
      content: [{ type: "text", text: header + lines.join("\n") }],
    };
  }
);

// ---- Tool 2: get_career_details -----------------------------------------------

server.tool(
  "get_career_details",
  "Get detailed information about a specific career including description, skills, knowledge areas, and education requirements. Use the O*NET code from search_careers.",
  {
    code: z
      .string()
      .describe("O*NET occupation code, e.g. '15-1252.00' for Software Developers"),
  },
  async ({ code }) => {
    const occ = occupations.get(code);
    if (!occ) {
      return {
        content: [{ type: "text", text: `No career found with code "${code}".` }],
      };
    }

    let text = `# ${occ.title} (${occ.code})\n\n`;

    // Description
    text += `## What They Do\n${occ.description}\n\n`;

    // Common job titles
    const titles = sampleTitles.get(code);
    if (titles?.length) {
      text += `## Common Job Titles\n`;
      text += titles.join(", ") + "\n\n";
    }

    // Top skills (show top 10)
    const occSkills = skills.get(code);
    if (occSkills?.length) {
      text += `## Top Skills\n`;
      for (const s of occSkills.slice(0, 10)) {
        text += `- **${s.name}**: ${s.description}\n`;
      }
      text += "\n";
    }

    // Key knowledge areas (show top 10)
    const occKnowledge = knowledge.get(code);
    if (occKnowledge?.length) {
      text += `## Key Knowledge Areas\n`;
      for (const k of occKnowledge.slice(0, 10)) {
        text += `- **${k.name}**: ${k.description}\n`;
      }
      text += "\n";
    }

    // Education
    const occEdu = education.get(code);
    if (occEdu?.length) {
      text += `## Typical Education\n`;
      for (const e of occEdu) {
        text += `- ${e.label}: ${e.percentage.toFixed(1)}% of workers\n`;
      }
      text += "\n";
    }

    return { content: [{ type: "text", text }] };
  }
);

// ---- Tool 3: get_salary_data --------------------------------------------------

server.tool(
  "get_salary_data",
  "Get salary data for a career from the Bureau of Labor Statistics. Returns median, 10th percentile, and 90th percentile annual wages plus employment count.",
  {
    code: z
      .string()
      .describe("O*NET or SOC occupation code, e.g. '15-1252.00' or '15-1252'"),
    title: z
      .string()
      .optional()
      .describe("Career title for display purposes (optional)"),
  },
  async ({ code, title }) => {
    const blsCode = toBls(code);

    const seriesIds = [
      buildBlsSeriesId(blsCode, "01"),
      buildBlsSeriesId(blsCode, "13"),
      buildBlsSeriesId(blsCode, "11"),
      buildBlsSeriesId(blsCode, "15"),
      buildBlsSeriesId(blsCode, "04"),
    ];

    const data = await blsFetch(seriesIds);

    if (data.status !== "REQUEST_SUCCEEDED" || !data.Results?.series?.length) {
      return {
        content: [
          {
            type: "text",
            text: `Could not retrieve salary data for ${code}. The BLS may not have data for this occupation code.`,
          },
        ],
      };
    }

    const seriesMap: Record<string, string | null> = {};
    for (const s of data.Results.series) {
      seriesMap[s.seriesID] = latestValue(s);
    }

    const displayTitle = title ?? occupations.get(code)?.title ?? blsCode;

    let text = `# Salary Data: ${displayTitle} (${blsCode})\n`;
    text += `*Source: U.S. Bureau of Labor Statistics (OEWS)*\n\n`;

    const employment = seriesMap[seriesIds[0]];
    if (employment) {
      const empNum = parseInt(employment, 10);
      text += `**Total Employment:** ${isNaN(empNum) ? employment : empNum.toLocaleString("en-US")} workers\n\n`;
    }

    text += `## Annual Wages\n`;
    text += `| Percentile | Annual Salary |\n`;
    text += `|-----------|---------------|\n`;
    text += `| 10th (entry level) | ${formatMoney(seriesMap[seriesIds[2]])} |\n`;
    text += `| **Median (50th)** | **${formatMoney(seriesMap[seriesIds[1]])}** |\n`;
    text += `| Mean (average) | ${formatMoney(seriesMap[seriesIds[4]])} |\n`;
    text += `| 90th (top earners) | ${formatMoney(seriesMap[seriesIds[3]])} |\n\n`;

    const medianVal = seriesMap[seriesIds[1]];
    if (medianVal) {
      const monthly = Math.round(parseInt(medianVal, 10) / 12);
      text += `That's about **${formatMoney(String(monthly))}/month** at the median.\n`;
    }

    return { content: [{ type: "text", text }] };
  }
);

// ---- Tool 4: compare_careers --------------------------------------------------

server.tool(
  "compare_careers",
  "Compare two careers side by side — shows skill differences and salary comparison. Great for career changers exploring options.",
  {
    code1: z.string().describe("O*NET code for the first career (e.g. your current career)"),
    code2: z.string().describe("O*NET code for the second career (e.g. your target career)"),
  },
  async ({ code1, code2 }) => {
    const occ1 = occupations.get(code1);
    const occ2 = occupations.get(code2);

    if (!occ1 || !occ2) {
      const missing = !occ1 ? code1 : code2;
      return {
        content: [{ type: "text", text: `No career found with code "${missing}".` }],
      };
    }

    let text = `# Career Comparison\n`;
    text += `## ${occ1.title} vs. ${occ2.title}\n\n`;

    // -- Skill comparison --
    const skills1 = skills.get(code1) ?? [];
    const skills2 = skills.get(code2) ?? [];

    const skillMap1 = new Map<string, string>();
    const skillMap2 = new Map<string, string>();

    for (const s of skills1) skillMap1.set(s.name, s.description);
    for (const s of skills2) skillMap2.set(s.name, s.description);

    const shared: string[] = [];
    const onlyIn1: string[] = [];
    const onlyIn2: string[] = [];

    for (const name of skillMap1.keys()) {
      if (skillMap2.has(name)) shared.push(name);
      else onlyIn1.push(name);
    }
    for (const name of skillMap2.keys()) {
      if (!skillMap1.has(name)) onlyIn2.push(name);
    }

    text += `### Skills You Already Have (shared)\n`;
    if (shared.length) {
      text += shared.map((s) => `- ✅ ${s}`).join("\n") + "\n\n";
    } else {
      text += "- No overlapping skills found\n\n";
    }

    if (onlyIn2.length) {
      text += `### Skills You'd Need to Learn (in ${occ2.title} but not ${occ1.title})\n`;
      text += onlyIn2.map((s) => `- 📚 **${s}**: ${skillMap2.get(s)}`).join("\n") + "\n\n";
    }

    if (onlyIn1.length) {
      text += `### Skills Unique to ${occ1.title}\n`;
      text += onlyIn1.map((s) => `- ${s}`).join("\n") + "\n\n";
    }

    // -- Salary comparison (still uses live BLS API) --
    try {
      const salary = await blsFetch([
        buildBlsSeriesId(toBls(code1), "13"),
        buildBlsSeriesId(toBls(code2), "13"),
        buildBlsSeriesId(toBls(code1), "11"),
        buildBlsSeriesId(toBls(code2), "11"),
        buildBlsSeriesId(toBls(code1), "15"),
        buildBlsSeriesId(toBls(code2), "15"),
      ]);

      if (salary.status === "REQUEST_SUCCEEDED" && salary.Results?.series?.length) {
        const valMap: Record<string, string | null> = {};
        for (const s of salary.Results.series) {
          valMap[s.seriesID] = latestValue(s);
        }

        const median1 = valMap[buildBlsSeriesId(toBls(code1), "13")];
        const median2 = valMap[buildBlsSeriesId(toBls(code2), "13")];
        const low1 = valMap[buildBlsSeriesId(toBls(code1), "11")];
        const low2 = valMap[buildBlsSeriesId(toBls(code2), "11")];
        const high1 = valMap[buildBlsSeriesId(toBls(code1), "15")];
        const high2 = valMap[buildBlsSeriesId(toBls(code2), "15")];

        text += `### Salary Comparison\n`;
        text += `| | ${occ1.title} | ${occ2.title} |\n`;
        text += `|---|---|---|\n`;
        text += `| 10th percentile | ${formatMoney(low1)} | ${formatMoney(low2)} |\n`;
        text += `| **Median** | **${formatMoney(median1)}** | **${formatMoney(median2)}** |\n`;
        text += `| 90th percentile | ${formatMoney(high1)} | ${formatMoney(high2)} |\n\n`;

        if (median1 && median2) {
          const diff = parseInt(median2, 10) - parseInt(median1, 10);
          if (diff > 0) {
            text += `💰 Switching to ${occ2.title} could mean a **${formatMoney(String(diff))}/year** increase at the median.\n`;
          } else if (diff < 0) {
            text += `💰 Note: ${occ2.title} pays about **${formatMoney(String(Math.abs(diff)))}/year** less at the median.\n`;
          } else {
            text += `💰 Both careers have similar median salaries.\n`;
          }
        }
      }
    } catch {
      text += `\n*Salary comparison unavailable — could not reach BLS API.*\n`;
    }

    return { content: [{ type: "text", text }] };
  }
);

// ---- Tool 5: find_similar_careers ---------------------------------------------

server.tool(
  "find_similar_careers",
  "Find careers similar to a given one. Great for discovering related career paths you might not have considered.",
  {
    code: z.string().describe("O*NET occupation code to find similar careers for"),
    limit: z.number().min(1).max(20).default(10).describe("Max results to return (1-20)"),
  },
  async ({ code, limit }) => {
    const occ = occupations.get(code);
    if (!occ) {
      return {
        content: [{ type: "text", text: `No career found with code "${code}".` }],
      };
    }

    const related = relatedOccupations.get(code) ?? [];

    let text = `# Careers Similar to ${occ.title}\n\n`;

    if (related.length === 0) {
      text += `No similar careers found for ${code}.\n`;
      return { content: [{ type: "text", text }] };
    }

    const shown = related.slice(0, limit);
    text += `Found ${related.length} related careers (showing ${shown.length}):\n\n`;

    for (const rel of shown) {
      const relOcc = occupations.get(rel.code);
      const title = relOcc?.title ?? rel.code;
      text += `- **${title}** (${rel.code})\n`;
    }

    text += `\nUse \`get_career_details\` with any code above to learn more about that career.\n`;
    text += `Use \`compare_careers\` to see how your skills transfer.\n`;

    return { content: [{ type: "text", text }] };
  }
);

// ---------------------------------------------------------------------------
// Start server
// ---------------------------------------------------------------------------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Failed to start career-path-mcp server:", err);
  process.exit(1);
});
