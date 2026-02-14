#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const ONET_API_KEY = process.env.ONET_API_KEY ?? "";
const BLS_API_KEY = process.env.BLS_API_KEY ?? "";

const ONET_BASE = "https://services.onetcenter.org/ws";
const BLS_BASE = "https://api.bls.gov/publicAPI/v2/timeseries/data/";

// ---------------------------------------------------------------------------
// O*NET helpers
// ---------------------------------------------------------------------------

async function onetFetch(path: string): Promise<any> {
  if (!ONET_API_KEY) {
    throw new Error(
      "ONET_API_KEY is not set. Sign up free at https://services.onetcenter.org/developer/signup"
    );
  }

  const url = `${ONET_BASE}${path}`;
  const res = await fetch(url, {
    headers: {
      "X-API-Key": ONET_API_KEY,
      Accept: "application/json",
      "User-Agent": "career-path-mcp/1.0",
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`O*NET API error (${res.status}): ${text}`);
  }

  return res.json();
}

// ---------------------------------------------------------------------------
// BLS helpers
// ---------------------------------------------------------------------------

function buildBlsSeriesId(socCode: string, dataType: string): string {
  // National, cross-industry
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

// Strips the .XX detail from O*NET codes for BLS lookup (15-1252.00 → 15-1252)
function toBls(onetCode: string): string {
  return onetCode.replace(/\.\d+$/, "");
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: "career-path-mcp",
  version: "1.0.0",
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
    const data = await onetFetch(
      `/online/search?keyword=${encodeURIComponent(query)}&end=${limit}`
    );

    if (!data.occupation?.length) {
      return {
        content: [{ type: "text", text: `No careers found matching "${query}".` }],
      };
    }

    const lines = data.occupation.map((o: any, i: number) => {
      const outlook = o.tags?.bright_outlook ? " ⭐ Bright Outlook" : "";
      return `${i + 1}. **${o.title}** (${o.code})${outlook}`;
    });

    const header = `Found ${data.total} careers matching "${query}" (showing ${data.occupation.length}):\n`;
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
    // Fetch overview, skills, knowledge, and education in parallel
    const [overview, skills, knowledge, education] = await Promise.all([
      onetFetch(`/online/occupations/${encodeURIComponent(code)}/`),
      onetFetch(`/online/occupations/${encodeURIComponent(code)}/summary/skills`),
      onetFetch(`/online/occupations/${encodeURIComponent(code)}/summary/knowledge`),
      onetFetch(`/online/occupations/${encodeURIComponent(code)}/summary/education`),
    ]);

    let text = `# ${overview.title} (${overview.code})\n\n`;

    // Description
    if (overview.description) {
      text += `## What They Do\n${overview.description}\n\n`;
    }

    // Common job titles
    if (overview.sample_of_reported_titles?.length) {
      text += `## Common Job Titles\n`;
      text += overview.sample_of_reported_titles.join(", ") + "\n\n";
    }

    // Bright outlook
    if (overview.tags?.bright_outlook) {
      text += `> ⭐ **Bright Outlook** — This career is projected to grow quickly or have many openings.\n\n`;
    }

    // Skills
    if (skills.element?.length) {
      text += `## Top Skills\n`;
      for (const s of skills.element) {
        text += `- **${s.name}**: ${s.description}\n`;
      }
      text += "\n";
    }

    // Knowledge
    if (knowledge.element?.length) {
      text += `## Key Knowledge Areas\n`;
      for (const k of knowledge.element) {
        text += `- **${k.name}**: ${k.description}\n`;
      }
      text += "\n";
    }

    // Education
    const eduData = education.education ?? education.response ?? education;
    if (Array.isArray(eduData) && eduData.length) {
      text += `## Typical Education\n`;
      const sorted = [...eduData].sort(
        (a: any, b: any) => (b.percentage_of_respondents ?? 0) - (a.percentage_of_respondents ?? 0)
      );
      for (const e of sorted) {
        if (e.percentage_of_respondents) {
          text += `- ${e.title}: ${e.percentage_of_respondents}% of workers\n`;
        }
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

    // Series: employment (01), annual median (13), annual 10th pct (11), annual 90th pct (15), annual mean (04)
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

    const displayTitle = title ? `${title} (${blsCode})` : blsCode;

    let text = `# Salary Data: ${displayTitle}\n`;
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
    // Fetch both career details and salary data in parallel
    const [overview1, overview2, skills1, skills2, salary] = await Promise.all([
      onetFetch(`/online/occupations/${encodeURIComponent(code1)}/`),
      onetFetch(`/online/occupations/${encodeURIComponent(code2)}/`),
      onetFetch(`/online/occupations/${encodeURIComponent(code1)}/details/skills?start=1&end=20`),
      onetFetch(`/online/occupations/${encodeURIComponent(code2)}/details/skills?start=1&end=20`),
      blsFetch([
        buildBlsSeriesId(toBls(code1), "13"),
        buildBlsSeriesId(toBls(code2), "13"),
        buildBlsSeriesId(toBls(code1), "11"),
        buildBlsSeriesId(toBls(code2), "11"),
        buildBlsSeriesId(toBls(code1), "15"),
        buildBlsSeriesId(toBls(code2), "15"),
      ]),
    ]);

    let text = `# Career Comparison\n`;
    text += `## ${overview1.title} vs. ${overview2.title}\n\n`;

    // -- Skill comparison --
    const skillMap1 = new Map<string, string>();
    const skillMap2 = new Map<string, string>();

    for (const s of skills1.element ?? []) skillMap1.set(s.name, s.description);
    for (const s of skills2.element ?? []) skillMap2.set(s.name, s.description);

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
      text += `### Skills You'd Need to Learn (in ${overview2.title} but not ${overview1.title})\n`;
      text += onlyIn2.map((s) => `- 📚 **${s}**: ${skillMap2.get(s)}`).join("\n") + "\n\n";
    }

    if (onlyIn1.length) {
      text += `### Skills Unique to ${overview1.title}\n`;
      text += onlyIn1.map((s) => `- ${s}`).join("\n") + "\n\n";
    }

    // -- Salary comparison --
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
      text += `| | ${overview1.title} | ${overview2.title} |\n`;
      text += `|---|---|---|\n`;
      text += `| 10th percentile | ${formatMoney(low1)} | ${formatMoney(low2)} |\n`;
      text += `| **Median** | **${formatMoney(median1)}** | **${formatMoney(median2)}** |\n`;
      text += `| 90th percentile | ${formatMoney(high1)} | ${formatMoney(high2)} |\n\n`;

      if (median1 && median2) {
        const diff = parseInt(median2, 10) - parseInt(median1, 10);
        if (diff > 0) {
          text += `💰 Switching to ${overview2.title} could mean a **${formatMoney(String(diff))}/year** increase at the median.\n`;
        } else if (diff < 0) {
          text += `💰 Note: ${overview2.title} pays about **${formatMoney(String(Math.abs(diff)))}/year** less at the median.\n`;
        } else {
          text += `💰 Both careers have similar median salaries.\n`;
        }
      }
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
    const [overview, related] = await Promise.all([
      onetFetch(`/online/occupations/${encodeURIComponent(code)}/`),
      onetFetch(
        `/online/occupations/${encodeURIComponent(code)}/summary/related_occupations?start=1&end=${limit}`
      ),
    ]);

    let text = `# Careers Similar to ${overview.title}\n\n`;

    if (!related.occupation?.length) {
      text += `No similar careers found for ${code}.\n`;
      return { content: [{ type: "text", text }] };
    }

    text += `Found ${related.total} related careers (showing ${related.occupation.length}):\n\n`;

    for (const occ of related.occupation) {
      const outlook = occ.tags?.bright_outlook ? " ⭐ Bright Outlook" : "";
      text += `- **${occ.title}** (${occ.code})${outlook}\n`;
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
