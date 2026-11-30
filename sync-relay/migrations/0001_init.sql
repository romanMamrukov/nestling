-- Opaque ciphertext only. The client holds the decryption passphrase.
CREATE TABLE IF NOT EXISTS family_snapshot (
  room_hash TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  ciphertext TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
