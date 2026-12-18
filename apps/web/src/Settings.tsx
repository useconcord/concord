import { useState } from "react";
import { api, type Me, type Role, type Team } from "./api";
import { Password, googleError } from "./Auth";
import { useMe, useSession } from "./session";
import {
  Badge,
  Button,
  ErrorNote,
  Field,
  LinkButton,
  Section,
  Skeleton,
  TableWrap,
  inputClass,
  useAction,
  useLoad,
  when,
} from "./ui";

function Saved({ text }: { text: string | undefined }) {
  return text ? (
    <p role="status" className="text-[13px] text-ok">
      {text}
    </p>
  ) : null;
}

function Account({ notice }: { notice?: string | undefined }) {
  const me = useMe();
  const { config, adopt } = useSession();
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(me.user.name);
  const [nameFieldError, setNameFieldError] = useState<string>();
  const [nameSaved, setNameSaved] = useState<string>();
  const saveName = useAction();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [saved, setSaved] = useState<string>();
  const save = useAction();

  function validateName(raw: string): string | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return "Display name cannot be empty.";
    if (trimmed.length > 80) return "Display name must be 80 characters or fewer.";
    return undefined;
  }

  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailSaved, setEmailSaved] = useState<string>();
  const saveEmail = useAction();
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const deleteAccount = useAction();
  const ownerOrgs = me.orgs.filter((o) => o.role === "owner");
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [googleNotice, setGoogleNotice] = useState<string>();
  const disconnectGoogle = useAction();
  return (
    <Section title="Your account">
      <dl className="grid max-w-xl grid-cols-[120px_1fr] gap-y-2 text-[13px]">
        <dt className="text-muted">Name</dt>
        <dd>
          {editingName ? (
            <form
              className="flex flex-col gap-2"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                setNameSaved(undefined);
                const err = validateName(nameDraft);
                setNameFieldError(err);
                if (err) return;
                const trimmed = nameDraft.trim();
                void saveName
                  .run(async () => {
                    await api("/auth/profile", { method: "PATCH", body: { name: trimmed } });
                    await adopt();
                  })
                  .then((ok) => {
                    if (!ok) return;
                    setEditingName(false);
                    setNameSaved("Display name updated.");
                  });
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => {
                    setNameDraft(e.target.value);
                    if (nameFieldError) setNameFieldError(validateName(e.target.value));
                  }}
                  aria-label="Display name"
                  aria-invalid={Boolean(nameFieldError)}
                  className={`${inputClass} min-w-[200px] flex-1`}
                />
                <Button variant="primary" busy={saveName.busy} type="submit">
                  Save
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setEditingName(false);
                    setNameDraft(me.user.name);
                    setNameFieldError(undefined);
                  }}
                >
                  Cancel
                </Button>
              </div>
              <p className="text-[12px] text-muted">
                Up to 80 characters. Past sign-offs keep the name they were signed with.
              </p>
              {nameFieldError && <ErrorNote message={nameFieldError} />}
              {saveName.error && <ErrorNote message={saveName.error} />}
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span>{me.user.name}</span>
              <Button
                type="button"
                onClick={() => {
                  setNameDraft(me.user.name);
                  setNameFieldError(undefined);
                  setNameSaved(undefined);
                  setEditingName(true);
                }}
              >
                Edit
              </Button>
            </div>
          )}
        </dd>
        <dt className="text-muted">Email</dt>
        <dd>{me.user.email}</dd>
        <dt className="text-muted">Sign-in</dt>
        <dd className="flex flex-wrap gap-1.5">
          {me.user.hasPassword && <Badge tone="neutral">Password</Badge>}
          {me.user.hasGoogle && <Badge tone="neutral">Google</Badge>}
        </dd>
      </dl>
      <Saved text={nameSaved} />
      <Saved text={notice} />
      <form
        className="flex max-w-sm flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(undefined);
          void save
            .run(async () => {
              await api("/auth/password", { body: { ...(me.user.hasPassword ? { current } : {}), next } });
              await adopt();
            })
            .then((ok) => {
              if (!ok) return;
              setCurrent("");
              setNext("");
              setSaved("Password saved. Your other sessions were signed out.");
            });
        }}
      >
        {me.user.hasPassword && <Password label="Current password" value={current} onChange={setCurrent} />}
        <Password
          label={me.user.hasPassword ? "New password" : "Set a password"}
          value={next}
          onChange={setNext}
          fresh
        />
        {save.error && <ErrorNote message={save.error} />}
        <Saved text={saved} />
        <div>
          <Button busy={save.busy} type="submit">
            {me.user.hasPassword ? "Change password" : "Set password"}
          </Button>
        </div>
      </form>
      <form
        className="flex max-w-sm flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setEmailSaved(undefined);
          void saveEmail
            .run(async () => {
              await api("/auth/email", {
                method: "PATCH",
                body: { email: newEmail.trim(), password: emailPassword },
              });
              await adopt();
            })
            .then((ok) => {
              if (!ok) return;
              setNewEmail("");
              setEmailPassword("");
              setEmailSaved("Email address updated.");
            });
        }}
      >
        <h3 className="text-[13px] font-medium">Change email</h3>
        <Field label="New email address">
          <input
            type="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder={me.user.email}
            className={inputClass}
            required
          />
        </Field>
        <Password label="Current password" value={emailPassword} onChange={setEmailPassword} />
        <p className="text-[12px] text-muted">
          {me.user.hasGoogle
            ? "Changing to a different address disconnects Google sign-in; you will need to reconnect it after saving. "
            : "If you use Google sign-in, changing to a different address requires reconnecting Google. "}
          Pending invitations sent to your old address are not affected.
        </p>
        {saveEmail.error && <ErrorNote message={saveEmail.error} />}
        <Saved text={emailSaved} />
        <div>
          <Button busy={saveEmail.busy} type="submit" disabled={!me.user.hasPassword}>
            Change email
          </Button>
        </div>
        {!me.user.hasPassword && (
          <p className="text-[12px] text-muted">Set a password above before changing your email address.</p>
        )}
      </form>
      {config.google && !me.user.hasGoogle && (
        <div className="flex max-w-xl flex-col items-start gap-2">
          <p className="text-[13px] text-muted">
            Connect the Google account for {me.user.email} to sign in without the password.
          </p>
          <LinkButton href="/api/auth/google/start?link=1">Connect Google</LinkButton>
        </div>
      )}
      <div className="flex max-w-xl flex-col items-start gap-3 border-t border-line pt-4">
        <h3 className="text-[13px] font-medium">Delete account</h3>
        <p className="text-[13px] text-muted">
          Deleting your account removes your personal profile, credentials, and active sessions. It cannot be undone.
        </p>
        {me.orgs.length > 0 && (
          <div className="w-full text-[13px]">
            <p className="font-medium">Workspaces affected</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
              {me.orgs.map((o) => (
                <li key={o.id}>
                  <span className="text-ink">{o.name}</span> ({o.role})
                  {o.role === "owner" && (
                    <>
                      {" — "}
                      <a
                        href="#/settings"
                        className="underline hover:text-ink"
                        onClick={async (e) => {
                          if (o.id !== me.org.id) {
                            e.preventDefault();
                            await adopt(await api<Me>("/auth/switch", { body: { orgId: o.id } }));
                            location.hash = "#/settings";
                          }
                        }}
                      >
                        transfer ownership in Team settings
                      </a>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {ownerOrgs.length > 0 && (
              <p className="mt-2 text-[12px] text-muted">
                You cannot delete your account while you are the sole owner of a workspace. Transfer ownership or delete
                the workspace first.
              </p>
            )}
          </div>
        )}
        {!deletingAccount ? (
          <Button variant="danger" onClick={() => setDeletingAccount(true)}>
            Delete my account
          </Button>
        ) : (
          <form
            className="flex w-full max-w-sm flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void deleteAccount.run(async () => {
                await api("/auth/account", {
                  method: "DELETE",
                  body: {
                    confirm: deleteConfirm,
                    ...(me.user.hasPassword ? { password: deletePassword } : {}),
                  },
                });
                await adopt(null);
                location.hash = "#/signin?deleted=1";
              });
            }}
          >
            {me.user.hasPassword && (
              <Password label="Current password" value={deletePassword} onChange={setDeletePassword} />
            )}
            <Field label={`Type "${me.user.email}" to confirm`}>
              <input
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                className={inputClass}
                autoFocus
                required
              />
            </Field>
            {deleteAccount.error && <ErrorNote message={deleteAccount.error} />}
            <div className="flex gap-2">
              <Button
                variant="danger"
                busy={deleteAccount.busy}
                type="submit"
                disabled={deleteConfirm !== me.user.email || (me.user.hasPassword && !deletePassword)}
              >
                Delete account
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setDeletingAccount(false);
                  setDeleteConfirm("");
                  setDeletePassword("");
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
      {me.user.hasGoogle && (
        <div className="flex max-w-xl flex-col items-start gap-2">
          {me.user.hasPassword ? (
            !confirmDisconnect ? (
              <Button type="button" onClick={() => setConfirmDisconnect(true)}>
                Disconnect Google
              </Button>
            ) : (
              <div className="flex flex-col gap-2 rounded border border-line bg-sunken p-3">
                <p className="text-[13px]">
                  Disconnect Google sign-in from {me.user.email}? You will still be able to sign in with your password.
                </p>
                {disconnectGoogle.error && <ErrorNote message={disconnectGoogle.error} />}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="danger"
                    busy={disconnectGoogle.busy}
                    onClick={() =>
                      void disconnectGoogle
                        .run(async () => {
                          await api("/auth/google", { method: "DELETE" });
                          await adopt();
                        })
                        .then((ok) => {
                          if (!ok) return;
                          setConfirmDisconnect(false);
                          setGoogleNotice("Google account disconnected.");
                        })
                    }
                  >
                    Confirm disconnect
                  </Button>
                  <Button type="button" onClick={() => setConfirmDisconnect(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )
          ) : (
            <p className="text-[13px] text-muted">
              Set a password above before disconnecting Google so you do not lock yourself out of your account.
            </p>
          )}
        </div>
      )}
      <Saved text={googleNotice} />
    </Section>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [link, setLink] = useState<{ email: string; url: string }>();
  const [copied, setCopied] = useState(false);
  const send = useAction();
  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setCopied(false);
          void send.run(async () => {
            const out = await api<{ email: string; link: string }>("/org/invites", { body: { email, role } });
            setLink({ email: out.email, url: out.link });
            setEmail("");
            onDone();
          });
        }}
      >
        <div className="min-w-[240px] flex-1">
          <Field label="Invite by email">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
              required
            />
          </Field>
        </div>
        <Field label="Role">
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} className={inputClass}>
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </select>
        </Field>
        <Button variant="primary" busy={send.busy} type="submit">
          Create invitation
        </Button>
      </form>
      {send.error && <ErrorNote message={send.error} />}
      {link && (
        <div className="flex flex-col gap-2 rounded border border-line bg-surface p-3">
          <p className="text-[13px]">
            Send this link to {link.email}. Concord does not send email. The link works once, for seven days, and is not
            shown again.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              readOnly
              value={link.url}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Invitation link"
              className={`${inputClass} num min-w-0 flex-1`}
            />
            <Button
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(link.url)
                  .then(() => setCopied(true))
                  .catch(() => undefined);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function TeamSection() {
  const me = useMe();
  const { adopt } = useSession();
  const team = useLoad(() => api<Team>("/org/members"), [me.org.id]);
  const act = useAction();
  const owner = me.role === "owner";
  const change = (fn: () => Promise<unknown>) =>
    act.run(async () => {
      await fn();
      team.reload();
    });
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  return (
    <Section title="Team">
      <p className="max-w-[65ch] text-[13px] text-muted">
        Members watch assets, upload books and sign off breaks. Owners also invite and remove people, stop watching
        assets and can delete the workspace.
      </p>
      {team.loading && !team.data && <Skeleton rows={3} />}
      {team.error && <ErrorNote message={team.error} />}
      {act.error && <ErrorNote message={act.error} />}
      {team.data && (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Joined</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {team.data.members.map((m) => {
                const self = m.id === me.user.id;
                return (
                  <tr key={m.id}>
                    <td className="font-medium">
                      {m.name}
                      {self && <span className="ml-2 text-xs font-normal text-muted">you</span>}
                    </td>
                    <td className="text-[13px]">{m.email}</td>
                    <td>
                      {owner && !self ? (
                        <select
                          aria-label={`Role of ${m.name}`}
                          value={m.role}
                          disabled={act.busy}
                          onChange={(e) =>
                            void change(() =>
                              api(`/org/members/${m.id}`, { method: "PATCH", body: { role: e.target.value } }),
                            )
                          }
                          className={`${inputClass} w-auto`}
                        >
                          <option value="member">Member</option>
                          <option value="owner">Owner</option>
                        </select>
                      ) : (
                        <span className="text-[13px] capitalize">{m.role}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-[13px] text-muted">{m.joinedAt.slice(0, 10)}</td>
                    <td className="r">
                      {owner &&
                        !self &&
                        (confirmRemoveId === m.id ? (
                          <div className="flex min-w-0 flex-col items-start gap-3 py-2">
                            <div className="max-w-xs text-left text-[13px] leading-relaxed">
                              <p className="font-medium">Remove {m.name}?</p>
                              <p className="mt-1 text-muted">
                                Their account will be deleted if they belong to no other workspace.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                busy={act.busy}
                                onClick={() => {
                                  void change(async () => {
                                    await api(`/org/members/${m.id}`, { method: "DELETE" });
                                    setConfirmRemoveId(null);
                                  });
                                }}
                              >
                                Confirm
                              </Button>
                              <Button disabled={act.busy} onClick={() => setConfirmRemoveId(null)}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button busy={act.busy} onClick={() => setConfirmRemoveId(m.id)}>
                            Remove
                          </Button>
                        ))}
                      {self && me.orgs.length > 1 && (
                        <Button
                          busy={act.busy}
                          onClick={() =>
                            void act.run(async () => {
                              await api(`/org/members/${m.id}`, { method: "DELETE" });
                              await adopt();
                            })
                          }
                        >
                          Leave
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {owner && team.data && team.data.invites.length > 0 && (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th>Invitation pending</th>
                <th>Role</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {team.data.invites.map((i) => (
                <tr key={i.id}>
                  <td className="text-[13px]">{i.email}</td>
                  <td className="text-[13px] capitalize">{i.role}</td>
                  <td className="whitespace-nowrap text-[13px] text-muted">{when(i.expiresAt)}</td>
                  <td className="r">
                    <Button
                      busy={act.busy}
                      onClick={() => void change(() => api(`/org/invites/${i.id}`, { method: "DELETE" }))}
                    >
                      Withdraw
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {owner && <InviteForm onDone={team.reload} />}
    </Section>
  );
}

function Workspace() {
  const me = useMe();
  const { adopt } = useSession();
  const [name, setName] = useState(me.org.name);
  const [confirm, setConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [saved, setSaved] = useState<string>();
  const rename = useAction();
  const remove = useAction();
  const swap = useAction();
  const owner = me.role === "owner";
  return (
    <Section title="Workspace">
      {me.orgs.length > 1 && (
        <div className="max-w-sm">
          <Field label="Showing" hint="You belong to more than one workspace.">
            <select
              value={me.org.id}
              disabled={swap.busy}
              onChange={(e) =>
                void swap.run(async () => {
                  await adopt(await api<Me>("/auth/switch-org", { body: { orgId: e.target.value } }));
                  location.hash = "#/";
                })
              }
              className={inputClass}
            >
              {me.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Field>
          {swap.error && <ErrorNote message={swap.error} />}
        </div>
      )}
      {owner ? (
        <form
          className="flex max-w-sm flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(undefined);
            void rename
              .run(async () => adopt(await api<Me>("/org", { method: "PATCH", body: { name } })))
              .then((ok) => ok && setSaved("Workspace renamed."));
          }}
        >
          <Field label="Name">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
              maxLength={80}
              required
            />
          </Field>
          {rename.error && <ErrorNote message={rename.error} />}
          <Saved text={saved} />
          <div>
            <Button busy={rename.busy} type="submit" disabled={name.trim() === me.org.name}>
              Rename
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-[13px]">
          {me.org.name} <span className="text-muted">· you are a member</span>
        </p>
      )}
      {owner && (
        <div className="flex max-w-xl flex-col items-start gap-3 border-t border-line pt-4">
          <p className="text-[13px] text-muted">
            Deleting the workspace removes every watched asset, register, journal, instruction, reconciliation and
            sign-off in it, and the accounts of people who belong to no other workspace. It cannot be undone.
          </p>
          {!deleting ? (
            <Button variant="danger" onClick={() => setDeleting(true)}>
              Delete workspace
            </Button>
          ) : (
            <form
              className="flex w-full max-w-sm flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void remove.run(async () => {
                  await api("/org", { method: "DELETE", body: { confirm } });
                  await adopt(null);
                  location.hash = "#/";
                });
              }}
            >
              <Field label={`Type "${me.org.name}" to confirm`}>
                <input
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className={inputClass}
                  autoFocus
                  required
                />
              </Field>
              {remove.error && <ErrorNote message={remove.error} />}
              <div className="flex gap-2">
                <Button variant="danger" busy={remove.busy} type="submit" disabled={confirm !== me.org.name}>
                  Delete everything
                </Button>
                <Button
                  onClick={() => {
                    setDeleting(false);
                    setConfirm("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </Section>
  );
}

interface ActiveSession {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  orgName: string;
  current: boolean;
}

function SessionsSection() {
  const { signOut } = useSession();
  const list = useLoad(() => api<ActiveSession[]>("/auth/sessions"), []);
  const [revoked, setRevoked] = useState<Set<string>>(() => new Set());
  const act = useAction();
  const sessions = (list.data ?? []).filter((s) => !revoked.has(s.id));
  const others = sessions.filter((s) => !s.current);

  return (
    <Section
      title="Active sessions"
      aside={
        others.length > 0 ? (
          <Button
            busy={act.busy}
            onClick={() =>
              void act.run(async () => {
                await api("/auth/sessions", { method: "DELETE" });
                setRevoked((prev) => {
                  const next = new Set(prev);
                  for (const s of others) next.add(s.id);
                  return next;
                });
              })
            }
          >
            Sign out everywhere else
          </Button>
        ) : undefined
      }
    >
      {list.loading && !list.data && <Skeleton rows={3} />}
      {list.error && <ErrorNote message={list.error} />}
      {act.error && <ErrorNote message={act.error} />}
      {!list.loading && !list.error && sessions.length === 0 && (
        <p className="text-[13px] text-muted">No active sessions found.</p>
      )}
      {sessions.length > 0 && (
        <TableWrap>
          <table className="tbl">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Created</th>
                <th>Last seen</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td>
                    <span className="flex items-center gap-2">
                      <span>{s.orgName}</span>
                      {s.current && <Badge tone="neutral">This device</Badge>}
                    </span>
                  </td>
                  <td className="whitespace-nowrap text-[13px] text-muted">{when(s.createdAt)}</td>
                  <td className="whitespace-nowrap text-[13px] text-muted">{when(s.lastSeenAt)}</td>
                  <td className="r">
                    {s.current ? (
                      <Button busy={act.busy} onClick={() => void signOut()}>
                        Sign out
                      </Button>
                    ) : (
                      <Button
                        busy={act.busy}
                        onClick={() =>
                          void act.run(async () => {
                            await api(`/auth/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
                            setRevoked((prev) => new Set(prev).add(s.id));
                          })
                        }
                      >
                        Sign out
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Section>
  );
}

export function Settings({ query }: { query: URLSearchParams }) {
  const error = googleError(query.get("error") ?? undefined);
  return (
    <div className="flex flex-col gap-10">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
      </header>
      {error && <ErrorNote message={error} />}
      <Account
        notice={
          query.get("linked") === "google" ? "Google is connected. You can sign in with it from now on." : undefined
        }
      />
      <SessionsSection />
      <TeamSection />
      <Workspace />
    </div>
  );
}
