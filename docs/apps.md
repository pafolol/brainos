# Making an app for BrainOS

An app is a GitHub repository that BrainOS installs from the Store. It is a
module like the built-in ones: it gets a tile on the home screen and works
with the keyboard, a controller, gaze and SSVEP without doing anything
special, as long as it builds its screen from the controls BrainOS hands it.

## What goes in the repository

```
brainos.json      the manifest
dist/module.js    the app, built into one file and committed
```

`brainos.json`:

```json
{
  "sdk": 1,
  "id": "pomodoro",
  "name": "Pomodoro",
  "description": "A focus timer",
  "version": "1.0.0",
  "entry": "dist/module.js",
  "accent": "#f59e0b",
  "icon": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\">…</svg>",
  "permissions": ["net:example.com"]
}
```

| Field | |
|---|---|
| `sdk` | Required. `1`. |
| `id` | Required. Lowercase letters, digits and dashes, starting with a letter. Must not be the id of a built-in app. |
| `name` | Required. Shown on the tile. |
| `entry` | Required. Path to the built `.js` file, at most 5 MB. |
| `description`, `version` | Shown in the Store. |
| `accent` | A `#rrggbb` colour for the tile. |
| `icon` | SVG markup. It is shown as an image, so scripts and external references in it do nothing. |
| `permissions` | What the app does that a user would want to know. Shown before installing. BrainOS does not enforce it. |

## The app itself

The file named by `entry` is an ES module whose default export takes the SDK
and returns the app's component:

```jsx
export default ({ React, FocusButton, notify }) => {
  function App() {
    const [count, setCount] = React.useState(0);
    return (
      <div className="flex h-full flex-col gap-4">
        <div className="panel px-7 py-5 text-[1.4rem]">Pressed {count} times</div>
        <FocusButton id="pomodoro.press" label="Press" onSelect={() => setCount(count + 1)} />
        <FocusButton id="pomodoro.say" label="Say hello" onSelect={() => notify("Hello", "from Pomodoro")} />
      </div>
    );
  }
  return { component: App };
};
```

Three rules:

- **Do not import React.** Use the one in the SDK, and define components
  inside the exported function so they can see it. An app that bundles its
  own React will not work with the shell's focus system.
- **Start every focus id with the app's id** (`pomodoro.press`), so it cannot
  clash with another app.
- **Everything selectable is a `FocusButton`, `TextTarget` or `Focusable`.**
  A plain `<button>` cannot be reached by gaze or a controller.

Build it into one file, with JSX compiled to `React.createElement`:

```bash
npx esbuild src/module.jsx --bundle --format=esm --outfile=dist/module.js
```

Commit `dist/module.js`. BrainOS installs what is in the repository; it does
not build anything.

## The SDK, version 1

| | |
|---|---|
| `React` | The shell's React. |
| `FocusButton`, `TextTarget`, `SectionTitle`, `Focusable` | The shell's controls. |
| `useSuggestedContext(id, label, situation)` | Offers suggested actions for what is on screen. |
| `pushBackHandler(handler)` | Handle Back inside the app before it closes. |
| `system` | The host: `openUrl`, `listDirectory`, `launchApp` and the rest of `SystemBridge`. |
| `notify(title, detail, tone)` | A notification. |
| `setStatus({ status, notifications })` | The line and unread count on the app's home tile. |

Nothing else inside BrainOS is promised to stay the same.

An installed app runs with the same access to the computer as BrainOS itself.
`permissions` is information for the user, not a sandbox.

## Publishing

1. Push the repository to GitHub, public.
2. Add the topic `brainos-app` to it. It then appears in the Store's
   Community list.

Anyone can also install it by typing `owner/name` into the Store.

BrainOS installs one exact commit and keeps it. Pushing a new commit changes
nothing for people who already have the app until they choose Update.
Removing or updating an app takes full effect after BrainOS is restarted,
because code that is already running keeps running until then.

## Backed by BrainOS

Apps listed in [Emidolo/brainos-apps](https://github.com/Emidolo/brainos-apps)
are shown first, with a badge, and install without the warning. Each is
pinned to the commit that was reviewed. To ask for an app to be backed, open
an issue there with the repository and the commit.
