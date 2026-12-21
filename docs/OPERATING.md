# Operator runbook

What to type when someone asks the operator for help. Each task below is a few commands to copy,
what to expect, and what gets recorded. For the reasoning, safe delivery of links and a customer
onboarding checklist, see the [operator guide](./operator-guide.md).

| Someone says | Go to |
|---|---|
| "I need a workspace." | [Issue a sign-up code](#issue-a-sign-up-code) |
| "I forgot my password." | [Issue a reset link](#issue-a-reset-link) |
| "It says too many attempts." | [Help a locked-out user](#help-a-locked-out-user) |
| "I lost my invitation", or "it is no longer valid." | [Replace a lost invitation](#replace-a-lost-invitation) |
| "Please remove our workspace." | [Delete a workspace](#delete-a-workspace) |
| Nothing yet | [Back up](#back-up-controldb-and-the-workspaces) |

Concord sends no email. Every code and link is printed once, in your terminal, for you to pass on.

## Before you start

Run commands on the server, with the same settings as the running service. They are safe to run
while it is up. Paste the one definition that matches your installation; every command below then
works as written in that shell.

From a checkout (run from its root; settings come from its `.env`):

```sh
concord() { pnpm --silent concord "$@"; }
```

[systemd](./deploy/systemd.md):

```sh
concord() { sudo -u concord sh -c 'cd /opt/concord && set -a && . /etc/concord/concord.env && set +a && pnpm --silent concord "$@"' sh "$@"; }
```

[Docker Compose](./deploy/docker-compose.md) (run from the repository root; the image holds only the
compiled program, so this does not use `pnpm`):

```sh
concord() { docker compose -f deploy/docker-compose.yml exec concord node services/api/dist/cli.js "$@"; }
```

Check that it reaches the right data. This lists your workspaces:

```sh
concord orgs
```

If it prints `(none)` on a server that has customers, it is reading a different data directory:
check `CONCORD_DATA_DIR`. `CONCORD_PUBLIC_URL` must be the address people open, or the links below
will point at the wrong place.

## Issue a sign-up code

Needed only when the server runs with `CONCORD_SIGNUP=code`.

```sh
concord signup-code --note "Example Customer Ltd"
```

It prints the code. The code opens **one** workspace and lasts **14 days**. A sign-up that fails
does not use it up. No command lists or cancels codes, so write down who received it.

## Issue a reset link

Confirm who is asking by some means other than the message they sent: whoever holds the link can
take over the account.

```sh
concord reset-link person@example.com
```

It prints the link. The link lasts **one day** and works **once**. Using it signs the account out
everywhere else and signs the person in on that browser.

- **Sent it to the wrong place, or it was lost?** Run the command again. The new link cancels any
  earlier unused one for that account.
- **`no account for ...`:** nobody has signed up with that address. Check the spelling, or whether
  they are still waiting on an [invitation](#replace-a-lost-invitation).

## Help a locked-out user

The sign-in page says `Too many attempts. Try again in N minutes.` Ten wrong passwords for one email
from one network address within 15 minutes lock that pair. Fifty for one email from anywhere
lock the email. While locked, the right password is refused too.

1. **Wait.** Ask them to stop trying and come back when the time shown has passed, 15 minutes at
   most. Nothing needs doing on the server.
2. **If they have forgotten the password,** [issue a reset link](#issue-a-reset-link). It signs them
   in straight away, even during the lockout. The sign-in form itself stays locked until the time
   is up.
3. **If it cannot wait, restart the server.** Lockouts are held in memory, so a restart clears them.
   It clears every other rate limit on the server as well, and interrupts everyone briefly. People
   who are signed in stay signed in. Do not do this if the attempts might be someone guessing
   passwords.

systemd:

```sh
sudo systemctl restart concord.service
```

Docker Compose:

```sh
docker compose -f deploy/docker-compose.yml restart concord
```

If several people are locked out at once, the server may be seeing them all as one address. Behind a
reverse proxy, check `CONCORD_TRUST_PROXY`. All the limits are in
[rate limits](./rate-limits.md).

## Replace a lost invitation

An invitation link is shown once, lasts **seven days** and works **once**. It cannot be looked up
again, only replaced. The new link cancels the old one.

**A workspace owner can do this without you:** *Settings*, then *Team*, enter the same email, and
choose *Create invitation*. Send them there first.

If no owner can, use the workspace's exact name, or its id from `concord orgs`:

```sh
concord invite "Example Customer Ltd" person@example.com
```

The new link grants the `member` role whatever the old one granted. To invite an owner, say so:

```sh
concord invite "Example Customer Ltd" person@example.com --role owner
```

- **`That person is already in this workspace.`** They do not need an invitation. If they cannot get
  in, [issue a reset link](#issue-a-reset-link).
- **The link asks them to sign in.** They already have a Concord account under that email. They sign
  in to it first, then open the link.
- **`A workspace can have at most N pending invitations.`** An owner can withdraw unused ones under
  *Settings*, *Team*. The limit is `CONCORD_MAX_INVITES`.

More in [invitations](./invitations.md).

## Delete a workspace

**This cannot be undone.** An owner can delete their own workspace under *Settings*. If you are doing
it for them, get the request from an owner, then:

1. [Back up](#back-up-controldb-and-the-workspaces) first.
2. Find the id. Names are not unique.

   ```sh
   concord orgs
   ```

3. See what would go. This deletes nothing:

   ```sh
   concord org-delete 0123456789abcdef --dry-run
   ```

4. Delete it:

   ```sh
   concord org-delete 0123456789abcdef --yes
   ```

It prints `deleted NAME (ID)`. The workspace's database, memberships, sessions and invitations are
gone, and so is any account that belonged to no other workspace. Earlier backups still contain
them. Restart the server afterwards, as [above](#help-a-locked-out-user), so it lets go of the
deleted database file.

## Back up `control.db` and the workspaces

`control.db` holds the accounts, memberships and workspace list. Each workspace's books are in a
separate file, `orgs/<id>.db`. One is little use without the other, so one command copies them all,
while the server runs. Do not use `cp` on live files: recent changes may be missing from the copy.

Give an absolute path that the service's user can write to. From a checkout:

```sh
concord backup "/srv/backups/concord-$(date -u +%Y%m%dT%H%M%SZ)" --verify
```

systemd:

```sh
concord backup "/var/lib/concord/backups/$(date -u +%Y%m%dT%H%M%SZ)" --verify
```

Docker Compose (the second command copies the backup out of the volume):

```sh
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
concord backup "/data/backups/$STAMP" --verify
mkdir -p backups && docker compose -f deploy/docker-compose.yml cp "concord:/data/backups/$STAMP" "backups/$STAMP"
```

It prints `backed up control.db and N workspaces to DIR`; check N against `concord orgs`. `--verify`
checks each copy and fails if one is damaged. A backup contains email addresses, password hashes and
customers' registers, so store it as carefully as the server, and keep a copy on another machine.

Schedules and restoring: [backup and restore](./backup-restore.md).

## What is logged

**None of the operator commands write to the server log**, and Concord keeps no history of operator
actions. Some leave a temporary record in `control.db`:

| Action | Server log | Record in `control.db` | Who did it |
|---|---|---|---|
| Issue a sign-up code | No | Hash of the code, your note, issue and expiry times. Removed once used or expired. | Not recorded |
| Issue a reset link | No | Hash of the token, the account, issue and expiry times. Removed once used, replaced or expired. | Not recorded |
| A lockout | No | Nothing; it is held in memory | Not recorded |
| Restart the server | Yes: a `shutting down` line on a clean stop, and a `listening on` line at start | Nothing | Not recorded |
| Create or replace an invitation | No | Hash of the token, email, role, times. Removed when replaced, withdrawn or past its expiry. | `cli:<system user>` from the command line, the owner's account id from the dashboard |
| Delete a workspace | No | Nothing; its rows are deleted | Not recorded |
| Back up | No | Nothing | Not recorded |

The removal happens when the server starts and every hour after that. When it removes something, the
server logs `identity cleanup` with counts only, never names or emails.

So keep your own record of who asked, who you confirmed it with, what you did and when. On a systemd
host you can put it in the system journal:

```sh
logger -t concord-operator "reset link issued for person@example.com, confirmed by phone"
```

Read it back:

```sh
journalctl -t concord-operator
```

Never record the code or link itself: until it is used or expires, anyone who reads it can use it.
