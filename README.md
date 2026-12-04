# Purr Pressure

Purr Pressure is an invite-only, installable fitness accountability app hosted on GitHub Pages. Supabase Auth and Postgres store member accounts, workouts, preferences and reminders. The mascot and workout flow come from the original Purr Pressure prototype.

- GitHub Pages publishes `docs/` on `main`. It contains only the public app and the Supabase publishable key.
- `supabase/schema.sql` defines member-only access and owner-scoped data. `supabase/cron.sql` defines the reminder dispatcher and delivery cleanup.
- Apply `supabase/coaching-update.sql` after those two files to enable one-off rest days, timed snoozes, and the weekly goal cutoff.
- `supabase/reminders.ts` runs as `purr-reminders` on Supabase Edge Functions. The dispatcher secret and VAPID private key live in Supabase Vault.
- Members are enrolled by an administrator. Public and anonymous signup are disabled. Create a Supabase Auth invitation, add the user ID to `purr_members`, and deliver the one-time token in a `#invite=` link to the app through a trusted channel.
- In Safari on iPhone, use **Add to Home Screen**, open the installed app, and enable reminders from Settings. Workout logging is manual.
