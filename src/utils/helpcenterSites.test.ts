// slimSite alone: what an agent sees of a help center site, and what never leaves (config, hosts, password state).
import assert from "node:assert/strict";
import { test } from "node:test";
import { slimSite } from "./helpcenterSites.js";

test("a site -> its id, access mode and languages; no config, hosts or password state", () => {
  const site = slimSite({
    id: "6b23eb7be76f2eb590b533d8",
    name: "Team docs",
    access: { mode: "team" },
    config: { localization: [{ language: "nl-be", title: "" }] },
  });
  assert.equal(site.id, "6b23eb7be76f2eb590b533d8");
  assert.equal(site.accessMode, "team");
  assert.deepEqual(site.languages, ["nl-be"]);
  assert.equal(site.defaultLanguage, "nl-be");
  assert.equal("config" in site, false);
  assert.equal("hosts" in site, false);
  assert.equal("hasPassword" in site, false);
});

test("no site -> defaults, no languages", () => {
  const site = slimSite(null);
  assert.equal(site.id, null);
  assert.equal(site.accessMode, "public");
  assert.deepEqual(site.languages, []);
  assert.equal(site.defaultLanguage, null);
});

test("a code stored twice -> listed once, in its first place", () => {
  const site = slimSite({ id: "default", config: { localization: [{ language: "en" }, { language: "de" }, { language: "en" }] } });
  assert.deepEqual(site.languages, ["en", "de"]);
  assert.equal(site.defaultLanguage, "en");
});
