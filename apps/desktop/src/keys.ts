import path from "node:path";
import { encryptedFileKeyStore, orthexHome, type KeyStore } from "@orthex/core";

/** The part of Electron's `safeStorage` the key store uses (an interface, so tests need no Electron). */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export const desktopKeysPath = (): string => path.join(orthexHome(), "desktop-keys.bin");

/** API keys encrypted with the OS (DPAPI on Windows) in `<orthexHome>/desktop-keys.bin`. Never plaintext. */
export function safeStorageKeyStore(safeStorage: SafeStorageLike): KeyStore {
  return encryptedFileKeyStore({
    file: desktopKeysPath(),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
    available: () => safeStorage.isEncryptionAvailable(),
  });
}
