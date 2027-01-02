import { describe, expect, it, vi } from "vitest";
import type { AdoClient } from "../../services/AdoClient";
import { azureItems } from "./items";

const ORG = "https://dev.azure.com/acme";

function setup() {
  const client = {
    workItemDetails: vi.fn(),
    addComment: vi.fn().mockResolvedValue({ id: 1 }),
    workItemForStart: vi.fn().mockResolvedValue("start"),
    updateWorkItem: vi.fn().mockResolvedValue(undefined),
    workItemEstimate: vi.fn().mockResolvedValue("estimate"),
    workItemComments: vi.fn().mockResolvedValue([]),
    searchWorkItems: vi.fn().mockResolvedValue([]),
    workItemsByNumber: vi.fn().mockResolvedValue([]),
    typeStates: vi.fn().mockResolvedValue([
      { name: "New", category: "Proposed" },
      { name: "Resolved", category: "Resolved" },
      { name: "Accepted", category: "Completed" },
      { name: "Gone", category: "Removed" },
    ]),
  };
  return { client, items: azureItems(client as unknown as AdoClient, ORG) };
}

describe("azureItems", () => {
  it("passes the id on and ignores the place where Azure DevOps needs none", async () => {
    const { client, items } = setup();
    client.workItemDetails.mockResolvedValue({
      fields: {},
      url: null,
      links: [],
      comments: [],
    });
    await items.details({ place: "Shellie", id: 42 });
    expect(client.workItemDetails).toHaveBeenCalledWith(42);
    await items.forStart({ place: "Shellie", id: 42 });
    expect(client.workItemForStart).toHaveBeenCalledWith(42);
    await items.update({ place: "Shellie", id: 42 }, { state: "Active" });
    expect(client.updateWorkItem).toHaveBeenCalledWith(42, { state: "Active" });
    await items.estimate({ place: "Shellie", id: 42 });
    expect(client.workItemEstimate).toHaveBeenCalledWith(42);
  });

  it("passes place and id where Azure DevOps needs both", async () => {
    const { client, items } = setup();
    await items.addComment({ place: "Shellie", id: 42 }, "hi");
    expect(client.addComment).toHaveBeenCalledWith("Shellie", 42, "hi");
    await items.comments({ place: "Shellie", id: 42 }, { strict: true });
    expect(client.workItemComments).toHaveBeenCalledWith("Shellie", 42, {
      strict: true,
    });
  });

  it("searches by place as the project", async () => {
    const { client, items } = setup();
    await items.search({
      place: "Shellie",
      scope: "mine",
      text: "x",
      iterationPath: null,
    });
    expect(client.searchWorkItems).toHaveBeenCalledWith({
      project: "Shellie",
      scope: "mine",
      text: "x",
      iterationPath: null,
    });
  });

  it("passes everything open on as it is", async () => {
    const { client, items } = setup();
    await items.search({
      place: "Shellie",
      scope: "all",
      text: "",
      iterationPath: null,
    });
    expect(client.searchWorkItems).toHaveBeenCalledWith(
      expect.objectContaining({ scope: "all" }),
    );
  });

  it.each([
    ["New", false],
    ["Resolved", false],
    ["Accepted", true],
    ["Gone", true],
    ["Unknown", false],
  ])("finds an item by its number; %s is closed: %s", async (state, closed) => {
    const { client, items } = setup();
    client.workItemsByNumber.mockResolvedValue([
      { id: "412", type: "Bug", state },
    ]);
    expect(await items.byNumber("Shellie", 412)).toEqual([
      { id: "412", type: "Bug", state, closed },
    ]);
    expect(client.workItemsByNumber).toHaveBeenCalledWith("Shellie", 412);
    expect(client.typeStates).toHaveBeenCalledWith("Shellie", "Bug");
  });

  it("finds nothing for a number that is not there", async () => {
    const { client, items } = setup();
    expect(await items.byNumber("Shellie", 9)).toEqual([]);
    expect(client.typeStates).not.toHaveBeenCalled();
  });

  it("gives details as text", async () => {
    const { client, items } = setup();
    client.workItemDetails.mockResolvedValue({
      fields: { "System.Title": "T" },
      url: null,
      links: [],
      comments: [],
    });
    expect((await items.details({ place: "Shellie", id: 42 })).title).toBe("T");
  });

  it("links to the work item page", () => {
    const { items } = setup();
    expect(items.link({ place: "My Project", id: 42 })).toBe(
      "https://dev.azure.com/acme/My%20Project/_workitems/edit/42",
    );
  });
});
