# Daily Planner

Daily Planner is an app for Android, iOS, and the web. Use it for planning today and upcoming days, tracking progress, and sharing tasks with friends. After signing in, you can work from your saved plans offline and sync changes when you reconnect.

## What you can do

- **Plan your day.** Add timed or untimed tasks, mark them complete, and use Calendar to plan ahead.
- **Review your history.** Browse past tasks in Calendar and Reports. Days before your device’s current calendar date are read-only.
- **Set daily defaults.** Save reusable tasks that appear once per eligible date when you open today’s or a future plan. Changing a default affects newly generated tasks. Existing edits and deletions stay in place.
- **Share a task.** Pick a friend or find an existing account by email. The recipient can accept in Inbox and view the task. Sending and accepting invitations require a connection.
- **Set reminders.** Use timed tasks and the notification settings to configure reminders and alarms. Delivery depends on device permissions.

## Run locally

Use Node.js 24 and npm. The test suite uses Node’s built-in SQLite module.

```sh
npm ci
cp .env.example .env.local
```

In `.env.local`, set `EXPO_PUBLIC_SUPABASE_URL` to your Supabase project URL and `EXPO_PUBLIC_SUPABASE_ANON_KEY` to its publishable or legacy anon key. Use a client-safe key because Expo includes `EXPO_PUBLIC_` values in the app bundle.

For a fresh Supabase project, enable email/password authentication and apply the SQL files in [`supabase/migrations/`](supabase/migrations/) in filename order. These migrations set up tasks, profiles, friendships, collaboration requests, and their access policies.

Build and run a native development client. The app uses Notifee, which requires a development build. [Expo development build guide](https://docs.expo.dev/develop/development-builds/create-a-build/)

```sh
npx expo run:android
# On macOS with Xcode
npx expo run:ios
```

After installing the development client, start Metro with `npx expo start --dev-client`. The repository also includes [EAS build profiles](eas.json) for development, preview, and production. Set the Supabase values in the profile you use if you build against your own project.

## Run in a browser

Follow the Supabase setup above, then start the web development server.

```sh
npm run web
```

To build and preview the production web app, run:

```sh
npm run web:build
npm run web:serve
```

The preview listens on `http://127.0.0.1:8080`. Set `PORT` to use another local port. The production build is written to `web-build/` and includes a service worker that caches the app shell after the first successful load. Sign in online before using the planner offline.

To host the build, serve `web-build/` at the root of an HTTPS origin with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`. Serve SQLite's WASM file as `application/wasm`. Use one planner tab per browser origin so SQLite can hold its local storage handles. Browser support depends on cross-origin isolation and access to origin-private storage. Task alarms and reminders are available in the mobile app. [Expo SQLite web setup](https://docs.expo.dev/versions/v57.0.0/sdk/sqlite/#web-setup)

## Offline sync and sharing

SQLite stores your plans and pending changes on the device. The app retries pending writes when connectivity returns or you reopen the planner. A conflicting server edit stays pending for review. Choosing **Save both** keeps the server version and saves your local details as a separate task. Sign-out requires the pending queue to be cleared first.

Default definitions are stored on the device. The tasks generated from them sync like other tasks. Opening a past day never generates new occurrences. Sharing uses Supabase and the in-app Inbox.

## Project layout

| Path | Responsibility |
| --- | --- |
| [`App.tsx`](App.tsx) and [`src/navigation/`](src/navigation/) | App startup, session handling, and React Navigation |
| [`src/screens/`](src/screens/) and [`src/components/`](src/components/) | Planner, Calendar, Reports, reminders, and sharing UI |
| [`src/db/`](src/db/) and [`src/store/`](src/store/) | SQLite persistence, task operations, React context, and Zustand state |
| [`src/services/`](src/services/) | Sync, Realtime, and notification services |
| [`supabase/`](supabase/) and [`tests/`](tests/) | Backend migrations, database checks, and regression tests |

## Checks

```sh
npm test
npm run lint
npm run typecheck
```

Run `bash supabase/qa/run.sh` with Docker available to validate the collaboration schema and access policies against a disposable PostgreSQL database.

See the [codebase review](CODEBASE_REVIEW.md) for detailed sync rules, verification, and remaining device-testing gaps.

## License

[MIT](LICENSE)
