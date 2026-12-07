import { useRef, useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarThreadHeader } from "./SidebarThreadHeader";

function Header({ width }: { width: number }) {
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  return (
    <SidebarProvider>
      <div style={{ width }} className="flex">
        <SidebarThreadHeader
          hasProjects
          projectScope={<button type="button">Projects</button>}
          onNewThread={() => {}}
          newThreadDisabled={false}
          newThreadShortcutLabel={null}
          newThreadInProjectShortcutLabel={null}
          showNewThreadInProjectHint={false}
          searchInputRef={searchInputRef}
          searchQuery={query}
          onSearchQueryChange={setQuery}
          onSearchKeyDown={() => {}}
          isSearching={query.length > 0}
          searchResultCount={query.length > 0 ? 2 : 0}
          activeSearchResultIndex={0}
          onClearSearch={() => setQuery("")}
        />
      </div>
    </SidebarProvider>
  );
}

describe("SidebarThreadHeader", () => {
  it("gives a narrow header's search the whole row while it has focus", async () => {
    await using screen = await render(<Header width={160} />, { router: false });
    const search = screen.getByRole("combobox", { name: "Search threads" });
    const newThread = screen.getByRole("button", { name: "New thread", includeHidden: true });
    const projects = screen.getByRole("button", { name: "Projects", includeHidden: true });
    await expect.element(newThread).toBeVisible();

    await userEvent.click(search);
    await expect.element(newThread).not.toBeVisible();
    await expect.element(projects).not.toBeVisible();

    await userEvent.type(search, "ab");
    await userEvent.click(screen.getByRole("button", { name: "Clear thread search" }));
    await expect.element(search).toHaveValue("");
    await expect.element(search).toHaveFocus();
    await expect.element(newThread).not.toBeVisible();

    await act(() => (search.element() as HTMLInputElement).blur());
    await expect.element(newThread).toBeVisible();
  });

  it("keeps a wide header's buttons while search has focus", async () => {
    await using screen = await render(<Header width={400} />, { router: false });
    await userEvent.click(screen.getByRole("combobox", { name: "Search threads" }));
    await expect.element(screen.getByRole("button", { name: "New thread" })).toBeVisible();
  });
});
