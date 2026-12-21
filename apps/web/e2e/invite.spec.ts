import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

interface Fixtures {
  contractId: string;
  registerCsv: string;
}

const PASSWORD = "correct horse battery";
const NOTE = "Agreed with the transfer agent by phone";

/**
 * An invitation crosses two people's sessions and travels in the URL hash, which no server sees. Three
 * browser contexts, so no cookie is shared: the owner makes the link, the colleague joins with it and
 * signs a break off, and a stranger finds the same link spent. The link is read from the field the
 * owner would copy it from, never from the API's answer.
 */
test("an owner invites a colleague, who joins from the link and signs off a break", async ({ browser, request }) => {
  test.setTimeout(90_000);

  const response = await request.get("/__e2e__/fixtures");
  expect(response.ok()).toBe(true);
  const fixtures = (await response.json()) as Fixtures;

  // The server outlives a retry, so every attempt needs accounts of its own.
  const id = randomUUID().slice(0, 8);
  const workspace = `Invite Workspace ${id}`;
  const colleague = { name: "Bola Adeyemi", email: `bola-${id}@concord.test` };

  const external: string[] = [];
  const open = async (): Promise<Page> => {
    const context = await browser.newContext();
    context.on("request", (req) => {
      const url = new URL(req.url());
      if ((url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "127.0.0.1") {
        external.push(req.url());
      }
    });
    return context.newPage();
  };

  // Context A: the owner, with a workspace that has a break to sign off.
  const owner = await open();
  await owner.goto("/");
  await owner.getByRole("link", { name: "Create one" }).click();
  await owner.getByLabel("Your name").fill("Olu Owner");
  await owner.getByLabel("Work email").fill(`olu-${id}@concord.test`);
  await owner.getByLabel("Workspace name").fill(workspace);
  await owner.getByLabel("Password").fill(PASSWORD);
  await owner.getByRole("button", { name: "Create workspace" }).click();
  await expect(owner.getByRole("heading", { name: "Watched assets" })).toBeVisible();

  await owner.getByRole("button", { name: "Watch asset" }).click();
  await owner.getByLabel("Asset on Testnet").fill(fixtures.contractId);
  await owner.getByRole("button", { name: "Find" }).click();
  await expect(owner.getByText(/^Contract token on /)).toBeVisible();
  await owner.getByLabel("Display name").fill("Invite Fund");
  await owner.getByRole("button", { name: "Watch asset" }).click();
  await expect(owner.getByRole("button", { name: "Import and reconcile" })).toBeVisible({ timeout: 30_000 });
  await owner.getByLabel("Register export").setInputFiles({
    name: "register.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(fixtures.registerCsv),
  });
  await owner.getByRole("button", { name: "Import and reconcile" }).click();
  const ownerBreak = owner.getByRole("row", { name: /Quantity mismatch/ });
  await expect(ownerBreak.getByText("Open", { exact: true })).toBeVisible();
  const assetUrl = owner.url();

  await owner.getByRole("link", { name: "Settings" }).click();
  await owner.getByLabel("Invite by email").fill(colleague.email);
  await owner.getByRole("button", { name: "Create invitation" }).click();
  const field = owner.getByLabel("Invitation link");
  await expect(field).toHaveAttribute("readonly");
  const link = await field.inputValue();
  expect(new URL(link).hash).toMatch(/^#\/invite\/.+/);

  // Context B: the colleague, who has no account yet.
  const member = await open();
  await member.goto(link);
  await expect(member.getByRole("heading", { name: `Join ${workspace}` })).toBeVisible();
  await expect(member.getByText(`as a member, at ${colleague.email}.`)).toBeVisible();
  await member.getByLabel("Your name").fill(colleague.name);
  await member.getByLabel("Choose a password").fill(PASSWORD);
  await member.getByRole("button", { name: "Join workspace" }).click();
  await expect(member.getByRole("heading", { name: "Watched assets" })).toBeVisible();
  await expect(member.getByText(workspace)).toBeVisible();
  await expect(member.getByRole("cell", { name: /Invite Fund/ })).toBeVisible();

  // Back in A: Settings lists the colleague as a member, and the invitation is no longer pending.
  await owner.reload();
  const listed = owner.getByRole("row").filter({ hasText: colleague.email });
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText(colleague.name);
  await expect(owner.getByLabel(`Role of ${colleague.name}`)).toHaveValue("member");
  await expect(owner.getByText("Invitation pending")).toHaveCount(0);

  // The colleague signs the break off, and the owner sees who did.
  await member.goto(assetUrl);
  const memberBreak = member.getByRole("row", { name: /Quantity mismatch/ });
  await memberBreak.getByRole("button", { name: "Review" }).click();
  await member.getByLabel("Note").fill(NOTE);
  await member.getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(memberBreak.getByText("Resolved", { exact: true })).toBeVisible();

  await owner.goto(assetUrl);
  await expect(ownerBreak.getByText("Resolved", { exact: true })).toBeVisible();
  await ownerBreak.getByRole("button", { name: "Review" }).click();
  await expect(owner.getByLabel("Note")).toHaveValue(NOTE);
  await expect(owner.getByText(/^Last note /)).toContainText(`by ${colleague.name}`);

  // Context C: anyone who opens the link after it was used.
  const stranger = await open();
  await stranger.goto(link);
  await expect(stranger.getByRole("alert")).toContainText("This invitation is no longer valid");
  await expect(stranger.getByRole("button", { name: "Join workspace" })).toHaveCount(0);

  expect(external, "the invitation walk must not reach the network").toEqual([]);
  for (const page of [owner, member, stranger]) await page.context().close();
});
