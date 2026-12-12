import { beforeAll, describe, expect, it } from "vitest";
import {
  generateRecipientKeyPairHandle, hashSharedUnlockKeyContext, KEY_WRAPPER_SUITE, randomBytes, sealAccountPrivateKey,
  toBase64Url, type SecretKeyHandle, type SharedUnlockKeyContext,
} from "@palladin/crypto";
import { AccountRecreationRequiredError } from "./identity-kdf";
import { recoverSharedUnlockKeys } from "./shared-unlock-keys";
import { masterKeyHandle } from '../../test/test-keys'

const accountId = "11111111-1111-4111-8111-111111111111";
let masterKey: Uint8Array;
let privateKey: SecretKeyHandle;
let descriptor: SharedUnlockKeyContext;
let digest: string;
beforeAll(async () => {
  masterKey = await randomBytes(32);
  const pair = await generateRecipientKeyPairHandle(); privateKey = pair.privateKey;
  descriptor = {
    accountId, securityVersion: 2, minimumSecurityVersion: 2, kdfProfileId: "identity-argon2id-account-secret-v2",
    kdfSalt: toBase64Url(await randomBytes(16)), credentialRevision: 2, privateKeyWrapRevision: 3,
    memberKeyVersion: 4, publicKey: toBase64Url(pair.publicKey),
    encryptedPrivateKey: toBase64Url(sealAccountPrivateKey(privateKey, masterKeyHandle(masterKey), 'master-key')),
  };
  digest = await hashSharedUnlockKeyContext(descriptor);
});

describe("shared unlock key recovery", () => {
  it("opens the wrapper and verifies the independently committed X-Wing public key", async () => {
    const candidate = masterKeyHandle(masterKey);
    const keys = await recoverSharedUnlockKeys(candidate, descriptor, accountId, digest, () => {});
    expect(keys.masterKey).toBe(candidate);
    expect(keys.privateKey.matches(privateKey)).toBe(true);
    expect(keys.memberKeySuiteId).toBe(KEY_WRAPPER_SUITE.active);
  });

  it("refuses a password-only (security version 1) context and erases the temporary MK", async () => {
    const candidate = masterKeyHandle(masterKey);
    const context: SharedUnlockKeyContext = {
      ...descriptor, securityVersion: 1, minimumSecurityVersion: 1, kdfProfileId: "identity-argon2id-password-v1",
    };
    await expect(recoverSharedUnlockKeys(candidate, context, accountId,
      await hashSharedUnlockKeyContext(context), () => {})).rejects.toBeInstanceOf(AccountRecreationRequiredError);
    expect(() => candidate.kind).toThrow();
  });

  for (const variant of ["account", "digest", "wrapper", "public-key", "minimum-version", "profile"] as const) {
    it(`rejects ${variant} substitution and erases the supplied temporary MK`, async () => {
      const candidate = masterKeyHandle(masterKey);
      const context = { ...descriptor };
      let expectedDigest = digest;
      let expectedAccountId = accountId;
      if (variant === "account") expectedAccountId = "22222222-2222-4222-8222-222222222222";
      if (variant === "digest") expectedDigest = toBase64Url(new Uint8Array(32));
      if (variant === "wrapper") context.encryptedPrivateKey = toBase64Url(new Uint8Array(72));
      if (variant === "public-key") {
        context.publicKey = toBase64Url((await generateRecipientKeyPairHandle()).publicKey);
        expectedDigest = await hashSharedUnlockKeyContext(context);
      }
      if (variant === "minimum-version") context.minimumSecurityVersion = 3;
      if (variant === "profile") context.kdfProfileId = "unknown";
      await expect(recoverSharedUnlockKeys(candidate, context, expectedAccountId, expectedDigest, () => {})).rejects.toThrow();
      expect(() => candidate.kind).toThrow();
    });
  }

  for (const checkpoint of [1, 2, 3, 4, 5]) {
    it(`erases material when the lifecycle changes at checkpoint ${checkpoint}`, async () => {
      const candidate = masterKeyHandle(masterKey); let count = 0;
      await expect(recoverSharedUnlockKeys(candidate, descriptor, accountId, digest, () => {
        if (++count === checkpoint) throw new Error("cancelled");
      })).rejects.toThrow("cancelled");
      expect(() => candidate.kind).toThrow();
    });
  }
});
