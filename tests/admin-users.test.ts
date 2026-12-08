import assert from "node:assert/strict";
import test from "node:test";
import { isolationFixture } from "./isolation-fixture";

const fixture = isolationFixture();
test("managed mappings reject unsafe creation/update atomically", async () => {
  try {
    const { createManagedUser, patchManagedUser: patch, deleteManagedUser, listAdminUsers } = await import("../server/auth/admin-users");
    const { requireUserExecutionIdentity, getUserAccess } = await import("../server/auth/user-access");
    const { getDatabase } = await import("../server/db/sqlite");
    const admin = createManagedUser({ username: "adminone", password: "password1", workspaceRoot: fixture.dir });
    const patchManagedUser = (id: string, input: Parameters<typeof patch>[1]) => patch(id,{actorUserId:admin.id,...input});
    assert.equal(admin.isAdmin, true);
    assert.throws(() => patchManagedUser(admin.id, { isAdmin: false }), /last admin/);
    assert.throws(() => deleteManagedUser(admin.id, "other"), /Forbidden/);
    const count = listAdminUsers().length;
    const create = (username: string, workspaceRoot?: string, osUsername?: string) =>
      createManagedUser({ username, password: "password1", workspaceRoot, osUsername });
    assert.throws(() => create("unmapped"), /isolated unprivileged/);
    assert.equal(listAdminUsers().length, count);
    assert.throws(() => create("missing", "/isolated/alice", "no-such-user"), /does not exist/);
    assert.throws(() => create("rootbind", "/root/virtual-metis", "root"), /explicitly configured/);
    const alice = create("aliceweb", "/isolated/alice", "alice");
    assert.equal(requireUserExecutionIdentity(alice.id).uid, 12001);
    const alias = create("aliasweb", "/isolated/alice", "alias");
    const shared = create("sharedweb", "/isolated/alice", "alice");
    assert.equal(requireUserExecutionIdentity(alias.id).uid, 12001);
    assert.equal(requireUserExecutionIdentity(shared.id).uid, 12001);
    assert.equal(getUserAccess(shared.id).workspaceRoot, "/isolated/alice");
    assert.ok(!fixture.state.probes.at(-1)?.paths.includes("/isolated/alice"), "same-identity workspaces are shared");
    fixture.state.owner = 12002;
    assert.throws(() => create("samews", "/isolated/alice", "bob"), /distinct/);
    assert.throws(() => create("nestedws", "/isolated/alice/project", "bob"), /distinct/);
    fixture.state.alias = "/isolated/alice";
    assert.throws(() => create("symlinkws", "/isolated/link", "bob"), /distinct/);
    fixture.state.alias = "";
    const bob = create("bobweb", "/isolated/bob", "bob");
    const previous = getUserAccess(bob.id);
    const hash = () => (getDatabase().prepare("SELECT password_hash AS hash FROM users WHERE id=?").get(bob.id) as { hash: string }).hash;
    const previousHash = hash();
    assert.throws(() => patchManagedUser(bob.id, { password: "newpassword", workspaceRoot: "/isolated/alice" }), /distinct/);
    assert.equal(hash(), previousHash, "failed mapping update rolls back password too");
    assert.deepEqual(getUserAccess(bob.id), previous);
    assert.throws(() => patchManagedUser(bob.id, { osUsername: null }), /isolated unprivileged/);
    fixture.state.owner = 12001;
    patchManagedUser(bob.id, { osUsername: "alice", workspaceRoot: "/isolated/alice" });
    assert.equal(requireUserExecutionIdentity(bob.id).uid, 12001);
    fixture.state.owner = 12002;
    patchManagedUser(bob.id, { osUsername: "bob", workspaceRoot: "/isolated/bob" });
    assert.equal(requireUserExecutionIdentity(bob.id).uid, 12002);
    assert.throws(() => deleteManagedUser(bob.id, bob.id), /own account/);
    const { authenticateUser } = await import("../server/auth/auth");
    const db = getDatabase();
    const before = getUserAccess(bob.id);
    db.prepare("INSERT INTO chats(id,owner_id,data,created_at,updated_at) VALUES(?,?,?,?,?)")
      .run("private-chat",bob.id,"{}",new Date().toISOString(),new Date().toISOString());
    const rename = (username: string) => patchManagedUser(bob.id, { username, actorUserId: admin.id });
    assert.throws(() => patchManagedUser(admin.id, { username: "stolen", actorUserId: bob.id }), /Forbidden/);
    assert.throws(() => rename("AliceWeb"), /unavailable/);
    assert.throws(() => rename("global"), /unavailable/);
    assert.throws(() => rename("../bad"), /Invalid/);
    assert.throws(() => patchManagedUser(bob.id, { username:"rolledback", password:"short", actorUserId:admin.id }), /8 characters/);
    assert.equal(rename("BOBWEB").id,bob.id);
    assert.equal(rename("renamed_bob").username,"renamed_bob");
    assert.deepEqual(getUserAccess(bob.id), before);
    assert.equal(db.prepare("SELECT owner_id FROM chats WHERE id='private-chat'").get()?.owner_id,bob.id);
    assert.equal(db.prepare("SELECT 1 FROM chats WHERE id='private-chat' AND owner_id=?").get(alice.id),undefined);
    assert.equal(authenticateUser("bobweb","password1"),null);
    assert.equal(authenticateUser("renamed_bob","password1")?.user.id,bob.id);
    assert.throws(() => create("bObWeB","/isolated/bob","bob"), /taken/);
    assert.throws(() => rename("BoBwEb"), /unavailable/);
    assert.ok(db.prepare("SELECT 1 FROM account_admin_audit WHERE actor_id=? AND subject_id=? AND changes LIKE '%renamed_bob%'").get(admin.id,bob.id));
    // Demotion keeps the existing owner-controlled home even with group read/search.
    fixture.state.mode = 0o40750;
    const groupReadable = createManagedUser({ username: "groupreadable", password: "password1", isAdmin: true,
      workspaceRoot: "/isolated/bob", osUsername: "bob" });
    assert.equal(patchManagedUser(groupReadable.id, { isAdmin: false })?.isAdmin, false);
    assert.equal(getUserAccess(groupReadable.id).workspaceRoot, "/isolated/bob");
    assert.equal(requireUserExecutionIdentity(groupReadable.id).uid, 12002);
    patchManagedUser(groupReadable.id, { isAdmin: true });
    for (const mode of [0o40770, 0o40755]) {
      fixture.state.mode = mode;
      assert.equal(patchManagedUser(groupReadable.id, { isAdmin: false }).isAdmin, false);
      assert.throws(() => requireUserExecutionIdentity(groupReadable.id), /Nonadmin workspace/);
    }
    fixture.state.mode = 0o40750;
    fixture.state.owner = 12001;
    assert.throws(() => requireUserExecutionIdentity(groupReadable.id), /owned by its OS identity/);
    fixture.state.mode = 0o40700;
    fixture.state.owner = 12002;
    const secondAdmin = createManagedUser({ username: "secondadmin", password: "password1", isAdmin: true, privilegedMapping: true, osUsername:"bob", workspaceRoot: "/" });
    assert.throws(() => patchManagedUser(secondAdmin.id,{isAdmin:false,actorUserId:secondAdmin.id}),/own account/);
    assert.equal(getUserAccess(secondAdmin.id).workspaceRoot, "/");
    assert.equal(requireUserExecutionIdentity(bob.id).uid, 12002, "admin / does not block scoped accounts");
    assert.ok(!fixture.state.probes.at(-1)?.paths.includes("/"));
    assert.equal(patchManagedUser(secondAdmin.id, { isAdmin: false }).isAdmin, false);
    // A single transaction may replace the privileged mapping while demoting.
    deleteManagedUser(bob.id, admin.id);
    patchManagedUser(secondAdmin.id, { isAdmin: false, osUsername: "bob", workspaceRoot: "/isolated/bob" });
    assert.equal(requireUserExecutionIdentity(secondAdmin.id).uid, 12002);
  } finally { fixture.restore(); }
});
