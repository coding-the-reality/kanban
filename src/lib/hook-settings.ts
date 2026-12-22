/** Claude Code settings that run hooks/kanban-messages.sh. SETUP_PROJECT.md shows the same block; a test keeps them equal. */
export function hookSettings(mcpUrl: string, token: string): string {
  const run = (mode: string) => ({ type: "command", command: `exec sh ~/.claude/kanban-messages.sh ${mode}` });
  // 8 hours: how long an untouched session can still be woken; the next turn starts the clock again
  const wait = { ...run("wait"), asyncRewake: true, timeout: 28800 };
  return JSON.stringify(
    {
      env: { KANBAN_MCP_URL: mcpUrl, KANBAN_TOKEN: token },
      hooks: {
        SessionStart: [{ hooks: [run("check"), wait] }],
        Stop: [{ hooks: [run("check"), wait] }],
        SessionEnd: [{ hooks: [run("end")] }],
      },
    },
    null,
    2,
  );
}
