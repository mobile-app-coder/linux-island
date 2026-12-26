# Task plan

Click the purple list beside the tray. The count includes all unfinished tasks. **Priority** groups them by high, medium and low. **Sequence** shows prerequisites and tasks that can run in parallel. Each number is a stable task ID. Follow a locked task's **Complete first** links to find work that can start now.

The overview previews five tasks across the priority groups. **View all** opens a group, and **All priorities** returns to the overview. Counts and time totals include every task in the group.

**Today** uses the computer's local calendar day. Choose tasks from the shared plan or use **Add to Today** in the task details. Suggestions are optional. The planned date is stored in Island, independently of Trello due dates. Unfinished work stays in Priority when the day ends. Agents can use `planned_for` with `island_add`, `island_update` and `island_list`. Pass `today`, a date like `2026-12-21`, or an empty string to clear the date.

In **Sequence**, solid arrows show saved prerequisites. Dashed arrows and **Next** suggest an order for independent work by assignee, starting with work in progress and then sorting by priority and task ID. You can start any ready task. Use the left and right buttons to switch between the dependency graph and pairs of assignees.

The island keeps long web links in the task details. For shorter labels, you can save a JSON object mapping original titles to display titles in `~/.local/state/shahriyor-island/display-titles.json`. The island reads this optional file when enabled. Details, edits and MCP always use the original titles.

**New task** accepts a title, estimate in minutes, priority, owner, source, reference, brief and multiple prerequisites. Choose **Edit** on a task to change those fields. **Act as** sets the local name recorded for actions. The owner is a separate selection. Assigning work does not launch agents. The names identify collaborators sharing the same Linux account and are not authentication.

**Mark done** unlocks tasks once all prerequisites are complete. **Done** lists completed tasks. Reopening one returns dependent work to pending. A task can only be claimed once while working. Pause it or reassign it to hand it off. Estimates count the full duration of each unfinished task. The finish estimate accounts for dependencies, one task at a time per agent, and parallel work by different agents. It assumes each agent can start immediately.

### Removing a task

Open any task, choose **Remove** beside **Edit**, then confirm **Remove task**. This permanently deletes the task from the shared local plan for all agents. **Remove from Today** only clears the date. Trello cards stay unchanged and can return on a later import.

If other tasks require this one, open each linked task and edit **Complete first** to remove that prerequisite before deleting it. An agent cannot remove another agent's work in progress. The owner can pause it or you can remove it as **You**. Removed task numbers stay retired.

Agents can call `island_get`, then pass the task's `id` and `version` to `island_remove`. The CLI equivalent is `island-tasks remove ID --version VERSION`. The version is optional and protects against deleting a task that changed since it was read. Both commands delete immediately when successful. Existing MCP clients may need to reconnect to discover the new tool.

## Command line

The installer adds a link at `~/.local/bin/island-tasks` if that name is available. The shared SQLite file lives at `$XDG_STATE_HOME/shahriyor-island/tasks.sqlite3` or `~/.local/state/shahriyor-island/tasks.sqlite3`. Reinstalling the extension preserves this file. The CLI works without GNOME running.

```sh
island-tasks list
island-tasks --actor Codex add 'Reproduce double billing' --source Bug --reference 284 --priority high --minutes 15
island-tasks --actor Claude add 'Fix duplicate invoices' --minutes 40 --needs 1
island-tasks get 2
island-tasks update 2 --planned-for today
island-tasks list --planned-for today
island-tasks --actor Gemini list --status ready
island-tasks --actor Codex claim 1
island-tasks --actor Codex complete 1
island-tasks update 2 --owner Claude --priority high --minutes 45 --needs 1
```

Use the IDs returned by your own list. Use `--needs` with no IDs to clear dependencies. Use `--version` with a value from `get` to prevent overwriting concurrent changes. The command returns JSON on success and prints errors to standard error.

## Agent clients

The same executable is a local stdio MCP server. Each client starts it with its own name. It provides island_list, island_get, island_add, island_update, island_claim, island_pause, island_complete, island_reopen and island_remove. The clients can read and change tasks in the shared plan. Agent names are labels, and task contents may be passed to the agent when it calls these tools. Use a separate Linux account for isolation.

```sh
codex mcp add island-tasks -- "$HOME/.local/bin/island-tasks" mcp Codex
claude mcp add --scope user island-tasks -- "$HOME/.local/bin/island-tasks" mcp Claude
agy mcp add island-tasks "$HOME/.local/bin/island-tasks" mcp Gemini
```

Other local clients can register a stdio server in their MCP configuration. Replace the example path with the output of `command -v island-tasks` and give the client its own actor name.

```json
{
  "mcpServers": {
    "island-tasks": {
      "command": "/home/USER/.local/bin/island-tasks",
      "args": ["mcp", "AgentName"]
    }
  }
}
```

Open a new client session to discover tools. Try asking it to list ready tasks with `island_list` and read their prerequisites. A local stdio connection does not advertise a network endpoint. To disconnect, use `codex mcp remove island-tasks`, `claude mcp remove --scope user island-tasks`, or `agy mcp remove island-tasks`. Disabling the island leaves the command and task history available.

## Sources

Use Direct, TZ, Bug or Trello to record the original source. A reference can hold an issue ID, specification section or card URL. To import a Trello board JSON export, run the following with your Trello username or member ID.

```sh
island-tasks import board.json --member YOUR_USERNAME
```

This imports open, assigned cards with their descriptions, skips existing references, and leaves Trello unchanged. It does not continuously sync. New cards default to medium priority and 30 minutes until you or an agent refine the estimate.

## Verification

`python3 tests/agents.py` exercises three independent MCP clients on a temporary board. `tests/headless.sh` uses an isolated GNOME session to verify keyboard entry, editing, assignment, automatic updates, task unlocking and the existing island features.
