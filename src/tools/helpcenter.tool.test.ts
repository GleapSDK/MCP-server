// get_help_center_sites against a stubbed Gleap API: each site lists the languages it serves, default first, so an
// agent writes collections and articles under codes that site shows (content under another code shows blank there).
// Drives the real SDK server over an in-memory transport.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import axios from "axios";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerHelpCenterTools } from "./helpcenter.tool.js";
import { runWithCreds } from "../utils/credentials.js";

let sitesResponse: { data: unknown };

const site = (fields: Record<string, unknown>) => ({
  name: "",
  isDefault: false,
  url: "https://example.gleap.help",
  access: { mode: "public" },
  layout: "classic",
  collectionCount: 0,
  articleCount: 0,
  ...fields,
});

beforeEach(() => {
  sitesResponse = { data: { sites: [], limit: null } };
  axios.defaults.adapter = async (config) => {
    if (!`${config.url}`.endsWith("/helpcenter/sites")) throw new Error(`unexpected request ${config.method} ${config.url}`);
    return { data: sitesResponse.data, status: 200, statusText: "OK", headers: {}, config };
  };
});

const listSites = async () => {
  const server = new McpServer({ name: "gleap-mcp-test", version: "0.0.0" });
  registerHelpCenterTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const result = await runWithCreds({ apiKey: "test-only", projectId: "p1" }, () =>
    client.callTool({ name: "get_help_center_sites", arguments: {} }),
  );
  return result.structuredContent as { sites: Record<string, unknown>[] };
};

describe("get_help_center_sites lists each site's languages", () => {
  test("a site's languages, default first, from its localization", async () => {
    sitesResponse.data = {
      sites: [
        site({
          id: "default",
          isDefault: true,
          config: { localization: [{ language: "nl", title: "Help" }, { language: "fr" }, { language: "de" }] },
        }),
        site({ id: "6b23eb7be76f2eb590b533d8", config: { localization: [{ language: "nl-be", title: "" }] } }),
      ],
      limit: null,
    };
    const { sites } = await listSites();
    assert.deepEqual(sites[0].languages, ["nl", "fr", "de"]);
    assert.equal(sites[0].defaultLanguage, "nl");
    assert.deepEqual(sites[1].languages, ["nl-be"]);
    assert.equal(sites[1].defaultLanguage, "nl-be");
  });

  test("a site without a localization -> no languages, no default; the stored config stays out", async () => {
    sitesResponse.data = { sites: [site({ id: "default", isDefault: true, config: { config: { logoUrl: "x" } } })], limit: 3 };
    const { sites } = await listSites();
    assert.deepEqual(sites[0].languages, []);
    assert.equal(sites[0].defaultLanguage, null);
    assert.equal(sites[0].config, undefined);
  });

  test("entries without a language code are skipped", async () => {
    sitesResponse.data = {
      sites: [site({ id: "default", isDefault: true, config: { localization: [{ title: "x" }, { language: "" }, { language: "en" }] } })],
      limit: null,
    };
    const { sites } = await listSites();
    assert.deepEqual(sites[0].languages, ["en"]);
    assert.equal(sites[0].defaultLanguage, "en");
  });
});
