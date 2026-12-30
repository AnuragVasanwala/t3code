# Orchestrator

The orchestrator is one agent per environment that knows your projects and threads, hands work to them, and reports back. It is not a project and not a task: it has its own row in the sidebar on web and desktop.

## Use it

- Click **Orchestrator** in the sidebar to open the latest session, or the plus button beside it to start a new one. The row shows whether a session is working or waiting for you.
- Ask for work in plain words, for example "continue the invoice export in billing-api and tell me when the tests pass". The orchestrator starts or continues a thread in the right project and follows it.
- It receives the list of projects and threads from the app, so it does not search your disk for them.

## Hand work to an existing session

The orchestrator can find a session that already ran in a project, including one started outside T3 Code. Before it gives that session work, it shows a card with the session, the message, and any files or references. Nothing is sent until you approve the card.

## Settings

**Settings → Orchestrator** sets the model, effort and permissions for new sessions, and has buttons to open the latest session or start a new one.

## Notes

The orchestrator keeps Markdown notes for itself in `<t3-home>/orchestrator/memory`: an index, your standing rules, one note per project and a daily journal. Ask it to remember or forget something, or edit the files yourself. The orchestrator's folder does not appear in project lists.
