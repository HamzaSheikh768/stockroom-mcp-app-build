import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createSkillSource } from "../src/skills";

const monthlyUri = "skill://stockroom/monthly-sales-review/SKILL.md";
const widgetUri = "skill://stockroom/monthly-sales-review/references/widget.md";
const companyUri = "skill://stockroom/company-playbook/SKILL.md";
const playbook = (value: string) => `---\nname: company-playbook\ndescription: Tenant-specific sales review guidance.\n---\n\n${value}`;

describe("Skills over MCP source", () => {
  it("lists the shared skill and the current tenant playbook with verifiable manifests", async () => {
    const source = createSkillSource(async () => playbook("Company playbook for tenant A"));
    const { skills } = await source.list();

    expect(skills.map((skill) => skill.uri).sort()).toEqual([monthlyUri, companyUri].sort());
    for (const skill of skills) {
      const file = skill.resources === "dynamic" ? undefined : skill.resources[0];
      expect(file).toBeDefined();
      const content = await source.read(file!.uri);
      expect(content).toBeDefined();
      const bytes = Buffer.from(content!.text);
      expect(file!.size).toBe(bytes.byteLength);
      expect(file!.digest).toBe(`sha256:${createHash("sha256").update(bytes).digest("hex")}`);
    }
  });

  it("serves the widget reference linked by the monthly sales skill", async () => {
    const source = createSkillSource(async () => playbook("Company playbook"));
    const monthly = await source.get(monthlyUri);
    expect(monthly?.resources).not.toBe("dynamic");
    if (!monthly || monthly.resources === "dynamic") throw new Error("Missing monthly skill files");
    const reference = monthly.resources.find((resource) => resource.uri === widgetUri);
    expect(reference).toBeDefined();
    const skill = await source.read(monthlyUri);
    expect(skill?.text).toContain("references/widget.md");
    const content = await source.read(widgetUri);
    expect(content?.text).toContain("get_sales_summary");
    expect(content?.text).toContain("list_orders");
    expect(content?.text).toContain("show_sales_dashboard");
    for (const view of ["overview", "compare", "forecast", "products", "customers", "cities", "orders", "draft", "imports", "reports"]) {
      expect(content?.text).toContain(`\`${view}\``);
    }
    expect(reference?.digest).toBe(`sha256:${createHash("sha256").update(content!.text).digest("hex")}`);
  });

  it("returns only the requested skill and computes a fresh tenant playbook digest", async () => {
    let currentPlaybook = playbook("Company playbook for tenant A");
    const source = createSkillSource(async () => currentPlaybook);
    const first = await source.get(companyUri);
    expect(first?.uri).toBe(companyUri);
    expect((await source.get("skill://stockroom/unknown/SKILL.md"))).toBeUndefined();
    expect((await source.read("skill://stockroom/unknown/SKILL.md"))).toBeUndefined();

    currentPlaybook = playbook("Company playbook for tenant B");
    const second = await source.get(companyUri);
    expect(second?.resources).not.toEqual(first?.resources);
    const read = await source.read(companyUri);
    expect(read?.text).toContain("Company playbook for tenant B");
    expect(read?.text).not.toContain("Company playbook for tenant A");
  });

  it("keeps each company's playbook private across list, get, and read", async () => {
    const companyASecret = "COMPANY-A-ONLY-TERMS";
    const companyBSecret = "COMPANY-B-ONLY-TERMS";
    const sources = [
      createSkillSource(async () => playbook(companyASecret)),
      createSkillSource(async () => playbook(companyBSecret)),
    ];

    const listings = await Promise.all(sources.map((source) => source.list()));
    const companyAEntry = listings[0].skills.find((skill) => skill.uri === companyUri)!;
    const companyBEntry = listings[1].skills.find((skill) => skill.uri === companyUri)!;
    expect(companyAEntry.resources).not.toEqual(companyBEntry.resources);

    for (const [index, source] of sources.entries()) {
      const ownSecret = index === 0 ? companyASecret : companyBSecret;
      const otherSecret = index === 0 ? companyBSecret : companyASecret;
      const listed = listings[index];
      expect(JSON.stringify(listed)).not.toContain(ownSecret);
      expect(JSON.stringify(listed)).not.toContain(otherSecret);

      const entry = await source.get(companyUri);
      expect(entry).toBeDefined();
      expect(JSON.stringify(entry)).not.toContain(otherSecret);

      const content = await source.read(companyUri);
      expect(content?.text).toContain(ownSecret);
      expect(content?.text).not.toContain(otherSecret);
    }
  });
});
