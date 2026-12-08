# Note Brain

Notebooks → Brain uses the regular Notebooks layout. Global and project
branches appear in the searchable file tree on the left. The right pane shows
the graph until you open a page; it then shows the shared Markdown editor.
Use the Note Brain breadcrumb to return to the graph without leaving the tab.
Global belongs to the signed-in account; every project branch uses its existing
membership. Memory IDs, persistence, tags and permissions are unchanged.
Chat working memory and Credential Vault entries are not part of this graph.

## Links and edits

Use **Link page** on an editable page to search other readable Brain pages. A
linked title opens the other page; use its unlink button on the source to remove
an explicit connection. Links are stored separately from the page text, and
only appear when the viewer still has access to both pages. Linking does not
grant access, edit the target, or silently switch the active project. Pages
are arranged in stable constellations around the Global and project branches.

A page link has the form `/?c=notes#brain-<page-id>`. A Markdown link to this
route creates a connection. `[[Exact title]]` is resolved only when it matches
one visible page; ambiguous names create no edge. The graph draws an overview;
the file tree includes the remaining branches and entries.

In the editor, explicitly switch to the page's context before saving when it
differs from your active context. The API checks your permission and uses the
last read revision to reject a save over concurrent edits. It never relocates
an entry. The existing Global and project management controls still handle
administration of those stores.

## Agent reads and writes

For a focused cross-project lookup use
`list_memories({ across_projects: true, query: "focused terms" })`. Read the full
entry with its exact ID using `across_projects` and `id`. Do not pass `scope` on
these requests. Ordinary scoped reads behave as before.

Only the current chat's authorized project can receive project writes; a
cross-project read and its result do not change that scope. A private chat's
existing enabled Global scope remains available. A shared project chat may
read only its own project knowledge; a publicly shared chat receives no Note
Brain access. Incognito does not gain access. Private tool turns are not
projected into public chat-share or clone payloads. A successful durable
add/edit shows a direct page link under **Note Brain updated**. Duplicate,
review-required and rejected writes do not show that success link.
