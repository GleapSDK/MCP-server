Gleap's remote MCP server: Claude, ChatGPT, Cursor, Kai Code and Gleap's own agents work on a
Gleap project through its tools. Node, TypeScript (ESM), Express 5, the MCP SDK, zod. Each tool
calls the Gleap REST API with the caller's credentials; the server stores nothing and builds a
fresh server for every request. Every tool is reachable by any MCP client with a key, and every
result goes into a model's context. A merge to `main` is a release to both regions; there is no
staging. `AGENTS.md` at the root has the full rules; the items below are the ones to check by name.

### Bugs to look for here

- **Wrapper order:** `buildServer` (`src/index.ts`) patches `server.registerTool` in the order its
  `MUST` comments give: the redaction first, then the wrappers that follow it, then the tools. A
  tool registered before a wrapper, or a wrapper applied out of that order, bypasses it.
- **Shared state:** anything kept between requests. The server is stateless: a fresh `McpServer`
  and transport per POST, never shared; GET and DELETE answer 405.
- **Tool names and arguments:** a renamed or removed tool or argument. Names are a public API
  (clients, saved workflows, the ChatGPT directory app); a retired tool keeps its name and schema
  and answers with `removedToolResponse` for one release.
- **ChatGPT's limit:** a Kai operator or coding-agent tool registered outside the
  `toolNamesRegisteredBy` block in `buildServer`. ChatGPT lists at most 128 tools, or the
  connector loads with none.
- **Retries:** `idempotent: true` on a write that can double. `src/utils/api.ts` retries GETs on
  5xx, 429 and network errors, and a POST only when it never reached the API.
- **Calling the API:** `axios` or `fetch` directly in a tool instead of `gleapGet`, `gleapGetData`,
  `gleapPost`, `gleapPut` or `gleapDelete`; an expected failure thrown instead of returned as an
  error result (`isError: true`, with a message that says what to do next).
- **Tool contract:** a tool without a `title`, a description, `readOnlyHint`, `destructiveHint`
  and `openWorldHint`; an input field without `.describe()`, an id that is not validated, free
  text or a list without `.max()`, a list of results without a `limit`; a `structuredContent`
  that is not an object.
- **Values the API owns:** a status, ticket type or enum string that differs from the Gleap API's
  own.
- **Start-up:** an import of `src/index.ts` outside `tests/support/app.ts`: it starts listening
  when it is imported.
- **Body size:** a lower `MCP_JSON_BODY_LIMIT`. Multi-locale help center article updates are
  large, and body-parser's default answered them with 413.
- **Customer special cases:** a project or organisation id, a customer name or a domain in a
  condition.

### Security here

- **Credentials:** a tool that takes credentials or the project from its arguments instead of
  `getCredsOrThrow()`; the OAuth token itself sent to the Gleap API instead of its `api_key`
  claim; a weaker check in `src/auth/jwtVerifier.ts` (issuer, audience, `RS256`).
- **Customer-session scope:** a tool added to `ALLOWED_UNDER_SCOPE` (`src/utils/sessionScope.ts`),
  or a tool that a request with `x-gleap-scope-session` reaches without a `ticketId` the customer
  owns. The policy refuses by default.
- **Secrets in results:** a field that carries a token, hash or key and is not stripped by
  `applyShareTokenRedaction` or `src/utils/telemetryRedaction.ts`, or is stripped without a test.
- **Untrusted content:** ticket, message or contact text placed inside or next to server-written
  instructions; a tool description, a title or the server instructions built from API data.
- **Outbound requests:** a request to any host but `GLEAP_API_BASE` (through `src/utils/api.ts`)
  or `GLEAP_AUTH_ISSUER`; a tool that fetches a URL from its arguments without checking the host
  first, as `get_ticket_screenshot` does.
- **Logs:** tool arguments, results, keys, tokens or customer text in a log line. The HTTP layer
  logs one line per request with the `[gleap-mcp]` prefix; tools do not log.
- **Secrets** in code, error messages or results.

### Performance here

- **Per request:** work that every request repeats and one process could do once, or a cache
  without a bound. Every POST builds the whole server with every tool.
- **Results:** a tool that returns a full API document or an unbounded list. A result goes into a
  model's context: project it (`src/utils/projections.ts`) and bound it.
- **Patterns over customer text:** a regular expression that can backtrack over a long run
  (console lines, network bodies, messages). The redaction rules scan in linear time.

### Notes

- New behaviour or a bug fix without a test that would fail if it broke.
- A test that reaches the network, or that reads source text instead of behaviour.
- An existing test changed, skipped or deleted, or a lower coverage floor in `scripts/test/run.mjs`.
- A new dependency, or a package the code conventions list as not for new code.
- A new `any`, `as` (except `as const`), `!` or `@ts-ignore`.
- A new helper, schema or projection where `src/schemas/` or `src/utils/` has one that covers the
  need.
