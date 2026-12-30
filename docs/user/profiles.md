# Profiles

Run named profiles, such as Work and Personal, side by side in one desktop window. Each profile has its own threads, projects, settings and provider sign-ins, and its agents keep working while you look at another profile.

Profiles need the desktop app, because the desktop app starts one local server per profile.

## Add a profile

1. Open **Settings → Profiles** and choose **Add profile**.
2. Give it a name and a color. Optionally choose an icon.
3. For T3 Code data, Claude Code and Codex, choose whether the profile uses its own folder or the usual one. A profile named `work` with its own folders uses `~/.t3-work`, `~/.claude-work` and `~/.codex-work`. Only one profile can use the usual T3 Code data folder.

Sign in to each provider once per profile that has its own folder. Removing a profile keeps its folders.

## Switch profiles

The profile row at the bottom of the sidebar names the profile shown. Click it to show one profile, or **All profiles**. Switching changes what the sidebar lists. It restarts nothing, and the window stays the same.

With all profiles shown, each project folder and the Orchestrator row carry their profile's icon.

## Add a project to a profile

**Add project** in the sidebar adds the folder to the profile shown. With all profiles shown, it first asks which profile. The same applies to **Add project** in the command palette and to a folder dropped on the sidebar.

## Settings per profile

Settings name the profile they apply to and have two parts. Pages such as Appearance, Chat, Providers, Threads and Projects belong to the profile; the Projects page lists only that profile's projects. Pages under **Shared by all profiles** apply to the whole app.

## Good to know

- Saving a profile that has its own threads folder restarts that profile's server, which stops its running agents.
- Window state, thread icons and project images are kept by the app, so all profiles share them.
