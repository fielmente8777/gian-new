import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { CredentialService } from "../services/credential.service.js";
import { LegacyPasswordHash } from "../services/legacy-password-hash.js";
import { PasswordService } from "../services/password.service.js";
import { InMemoryCredentials, InMemoryUsers } from "./fakes.js";

/** What Google sign-ups used to start with: public, and refused everywhere now. */
const RETIRED = ["Eazotel", "123"].join("@");

describe("CredentialService (password checks while nexon and gian-new both run)", () => {
  let users: InMemoryUsers;
  let credentials: InMemoryCredentials;
  let service: CredentialService;
  const passwords = new PasswordService(10);

  beforeEach(() => {
    users = new InMemoryUsers();
    credentials = new InMemoryCredentials();
    service = new CredentialService(credentials, users, passwords, true);
  });

  it("accepts a nexon password and upgrades it to bcrypt on first login", async () => {
    const user = users.add({ email: "a@hotel.test" }, LegacyPasswordHash.of("secret-1"));
    assert.equal(await service.verify(user.id, "secret-1"), true);
    const row = credentials.rows.get(user.id);
    assert.ok(row?.passwordHash.startsWith("$2"), "bcrypt hash stored");
    assert.equal(row?.legacyHash, LegacyPasswordHash.of("secret-1"));
    assert.equal(await service.verify(user.id, "secret-1"), true, "second login uses bcrypt");
  });

  it("rejects a wrong password and stores nothing", async () => {
    const user = users.add({ email: "a@hotel.test" }, LegacyPasswordHash.of("secret-1"));
    assert.equal(await service.verify(user.id, "wrong"), false);
    assert.equal(credentials.rows.size, 0);
  });

  it("follows a password changed in nexon after the upgrade", async () => {
    const user = users.add({ email: "a@hotel.test" }, LegacyPasswordHash.of("old-pass"));
    await service.verify(user.id, "old-pass");
    users.legacyHashes.set(user.id, LegacyPasswordHash.of("new-pass")); // nexon /eazotel/edit/password
    assert.equal(await service.verify(user.id, "old-pass"), false, "old bcrypt hash no longer wins");
    assert.equal(await service.verify(user.id, "new-pass"), true);
  });

  it("never accepts the retired starting password, however it was stored", async () => {
    const fresh = users.add({ email: "g@hotel.test" }, LegacyPasswordHash.of(RETIRED));
    assert.equal(await service.verify(fresh.id, RETIRED), false, "an account that never changed it");
    assert.equal(credentials.rows.size, 0);

    const upgraded = users.add({ email: "u@hotel.test" }, LegacyPasswordHash.of(RETIRED));
    await credentials.upsert({
      userId: upgraded.id,
      passwordHash: await passwords.hash(RETIRED),
      legacyHash: LegacyPasswordHash.of(RETIRED),
    });
    assert.equal(await service.verify(upgraded.id, RETIRED), false, "an account already upgraded to bcrypt");

    await service.setPassword(fresh.id, "hotels-own-password"); // what "Forgot password" does
    assert.equal(await service.verify(fresh.id, "hotels-own-password"), true);
    assert.equal(await service.verify(fresh.id, RETIRED), false);
  });

  it("an account made with Google has no password until one is set", async () => {
    const user = users.add({ email: "n@hotel.test" }, LegacyPasswordHash.unusable());
    assert.equal(await service.verify(user.id, RETIRED), false);
    assert.equal(await service.verify(user.id, users.legacyHashes.get(user.id)!), false);
    await service.setPassword(user.id, "hotels-own-password");
    assert.equal(await service.verify(user.id, "hotels-own-password"), true);
  });

  it("setPassword keeps nexon in sync while AUTH_LEGACY_PASSWORD_SYNC is on", async () => {
    const user = users.add({ email: "a@hotel.test" }, LegacyPasswordHash.of("old-pass"));
    await service.setPassword(user.id, "brand-new-pass");
    assert.equal(users.legacyHashes.get(user.id), LegacyPasswordHash.of("brand-new-pass"));
    assert.equal(await service.verify(user.id, "brand-new-pass"), true);
    assert.equal(await service.verify(user.id, "old-pass"), false);
  });

  it("with sync off, nexon's hash becomes unusable but gian-new logins work", async () => {
    const noSync = new CredentialService(credentials, users, passwords, false);
    const user = users.add({ email: "a@hotel.test" }, LegacyPasswordHash.of("old-pass"));
    await noSync.setPassword(user.id, "brand-new-pass");
    assert.equal(LegacyPasswordHash.isUsable(users.legacyHashes.get(user.id) ?? null), false);
    assert.equal(await noSync.verify(user.id, "brand-new-pass"), true);
  });
});
