---
name: clear-and-run
description: Clear the conversation context, then submit a prompt or run a slash command as the next action. Use when the user asks to clear, reset or start fresh and carry on.
argument-hint: "[prompt | /command args]"
user-invocable: false
---

If this is all you received, the cc plugin's hooks did not run in this session: tell the person to type `/cc-clear [prompt | /command args]` themselves and change nothing.

Request: $ARGUMENTS
