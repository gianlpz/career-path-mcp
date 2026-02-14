# Career Path MCP Server

An MCP server that gives AI assistants access to real US career data from two government sources: **O\*NET** (skills, education, job descriptions) and the **Bureau of Labor Statistics** (salary data, employment statistics).

Built for the [Vibeathon 2026](https://vibeathon.ai) hackathon.

## Why This Exists

Career decisions are some of the biggest choices people make, but the data is scattered across government websites that are hard to navigate. This MCP server connects AI assistants directly to authoritative career data so they can give informed, data-backed career guidance.

Perfect for:
- **Career changers** exploring what skills they'd need to learn
- **Students** researching career options and salary expectations
- **Anyone** curious about job prospects in different fields

## Tools

| Tool | What It Does |
|------|-------------|
| `search_careers` | Search 900+ careers by keyword |
| `get_career_details` | Full profile: description, skills, knowledge, education |
| `get_salary_data` | Salary percentiles (10th, median, 90th) + employment count |
| `compare_careers` | Side-by-side skill gap analysis + salary comparison |
| `find_similar_careers` | Discover related careers you might not know about |

## Data Sources

- **[O\*NET](https://www.onetonline.org/)** — The US Department of Labor's occupational database with data on 900+ careers including skills, knowledge areas, education requirements, and job descriptions.
- **[Bureau of Labor Statistics (BLS)](https://www.bls.gov/oes/)** — Official US wage and employment data from the Occupational Employment and Wage Statistics program.

Both use the same SOC (Standard Occupational Classification) code system, so data from both sources connects seamlessly.

## Quick Start

### 1. Get API Keys (free)

- **O\*NET** (required): [Sign up here](https://services.onetcenter.org/developer/signup)
- **BLS** (optional, recommended): [Register here](https://data.bls.gov/registrationEngine/) — gets you 500 requests/day instead of 25

### 2. Install

```bash
git clone https://github.com/gianlpz/career-path-mcp.git
cd career-path-mcp
npm install
npm run build
```

### 3. Configure with Claude

Add to your Claude Desktop config (`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "career-path-mcp": {
      "command": "node",
      "args": ["/path/to/career-path-mcp/dist/index.js"],
      "env": {
        "ONET_API_KEY": "your-onet-key",
        "BLS_API_KEY": "your-bls-key"
      }
    }
  }
}
```

Or add to Claude Code:

```bash
claude mcp add career-path-mcp -e ONET_API_KEY=your-key -e BLS_API_KEY=your-key -- node /path/to/career-path-mcp/dist/index.js
```

### 4. Try It

Ask Claude:
- "What software careers exist?"
- "Tell me about software developers — skills, education, salary"
- "I'm in sales. Compare my skills to a software developer"
- "What careers are similar to UX designer?"

## Example Conversation

**You:** I'm in retail sales and thinking about switching to tech. What would I need to learn?

**Claude** *(using compare_careers)*: Here's how Retail Salespersons compares to Software Developers...

- **Skills you already have:** Active Listening, Speaking, Social Perceptiveness
- **Skills you'd need to learn:** Programming, Systems Analysis, Complex Problem Solving
- **Salary comparison:** Retail median $33,680 vs Software Dev median $133,080

## Tech Stack

- TypeScript
- [Model Context Protocol SDK](https://modelcontextprotocol.io)
- [Zod](https://zod.dev) for input validation
- Node.js built-in `fetch` (zero extra dependencies)

## Project Structure

```
career-path-mcp/
├── src/
│   └── index.ts       ← All server code (single file)
├── package.json
├── tsconfig.json
├── .env.example
└── README.md
```

## License

MIT
