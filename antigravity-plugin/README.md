# Gleap for Antigravity

Connects Antigravity to your [Gleap](https://www.gleap.ai) workspace through Gleap's official remote MCP server. The agent reads tickets with the console logs, network requests and screenshot Gleap captured, fixes the bug in your code and reports the pull request back to the ticket. It can also answer customers, look up contacts and companies, edit help center articles and read support statistics, all with your role in the project you choose.

## Install

```bash
agy plugin install https://github.com/GleapSDK/MCP-server/tree/main/antigravity-plugin
```

The first time the Gleap server connects, Antigravity opens Gleap in your browser. Sign in, pick the project and approve the access. No API key is needed, and the plugin installs nothing else on your computer.

## Region

The plugin ships one server per Gleap region. Only the EU server is on after the install.

| Server | URL | After install |
|--------|-----|---------------|
| `gleap_eu` | `https://mcp.gleap.ai/mcp` | on |
| `gleap_us` | `https://mcp.us.gleap.ai/mcp` | off |

If your workspace is hosted in the US, open the installed MCP servers in Antigravity's settings, turn `gleap_us` on and `gleap_eu` off.

## What you can ask

- "Show the open Gleap tickets with the highest priority and summarize each in one line."
- "Read the console logs and network requests of Gleap ticket #1234 and find the cause in the code."
- "Fix Gleap ticket #1234 in this repository and report the pull request back to the ticket."
- "Take the next coding task from Gleap and work on it here."
- "Draft a help center article in Gleap from what we just changed."

## Fixing a ticket

Ask the agent to fix a ticket by its number, or start the fix from the ticket in the Gleap dashboard with Antigravity as the app: Gleap opens Antigravity and copies the prompt for you to paste. The agent then works as a Gleap coding session: your team sees its plan, progress, screenshots and the pull request on the ticket. While it fixes a ticket this way it does not write to your customer: what the customer hears about the fix is written by Gleap under your workspace's rules.

## Permissions

Antigravity asks before it runs a Gleap tool. Tools that only read are marked as read-only, tools that change something are not, so you can allow the reading ones once and keep the question for the rest:

```json
{ "permissions": { "allow": ["mcp(gleap_eu/get_ticket)", "mcp(gleap_eu/find_tickets)"] } }
```

The tools are listed in the [server's README](https://github.com/GleapSDK/MCP-server#available-tools).

## Support

- Docs: https://www.gleap.ai/mcp#antigravity
- Issues: https://github.com/GleapSDK/MCP-server/issues
- Email: support@gleap.io
- Security: [SECURITY.md](https://github.com/GleapSDK/MCP-server/blob/main/SECURITY.md)
