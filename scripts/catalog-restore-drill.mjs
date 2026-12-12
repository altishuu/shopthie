import { createHash } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SYNTHETIC_SNAPSHOT = {
  format: "shopthie-catalog-synthetic-v1",
  products: [
    { id: "synthetic-headphones", name: "Synthetic Headphones", priceMinor: 12900 },
    { id: "synthetic-speaker", name: "Synthetic Speaker", priceMinor: 8900 },
  ],
};

const FORBIDDEN =
  /\b(?:password|passwd|secret|token|authorization|cookie|email|phone|address|user[_-]?id)\b/i;

function digest(text) {
  return createHash("sha256").update(text).digest("hex");
}

function snapshotText(snapshot) {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

function validateSynthetic(snapshot) {
  if (snapshot?.format !== SYNTHETIC_SNAPSHOT.format || !Array.isArray(snapshot.products)) {
    throw new Error("synthetic snapshot schema mismatch");
  }
  if (snapshot.products.length !== SYNTHETIC_SNAPSHOT.products.length) {
    throw new Error("synthetic snapshot product count mismatch");
  }
  for (const product of snapshot.products) {
    if (
      typeof product.id !== "string" ||
      !/^synthetic-[a-z-]+$/.test(product.id) ||
      typeof product.name !== "string" ||
      typeof product.priceMinor !== "number"
    ) {
      throw new Error("synthetic snapshot contains an invalid product");
    }
  }
  if (FORBIDDEN.test(JSON.stringify(snapshot))) {
    throw new Error("synthetic snapshot contains a forbidden credential or user-data field");
  }
}

/**
 * Runs only against a temporary directory and synthetic catalog rows.
 * No environment variables, network calls, database connections, or project files are read.
 */
export async function runRestoreDrill({ root = null, cleanup = true } = {}) {
  const workdir = root ?? (await mkdtemp(join(tmpdir(), "shopthie-catalog-drill-")));
  const backupPath = join(workdir, "catalog.synthetic.json");
  const manifestPath = join(workdir, "catalog.synthetic.sha256");
  const livePath = join(workdir, "catalog.live.json");
  const stagedPath = join(workdir, "catalog.restore.staged.json");
  let result;

  try {
    validateSynthetic(SYNTHETIC_SNAPSHOT);
    const backup = snapshotText(SYNTHETIC_SNAPSHOT);
    await writeFile(backupPath, backup, { encoding: "utf8", flag: "wx" });
    await writeFile(manifestPath, `${digest(backup)}  catalog.synthetic.json\n`, {
      encoding: "utf8",
      flag: "wx",
    });

    // Fault injection: an empty valid-looking catalog is the local outage fixture.
    await writeFile(livePath, '{"format":"shopthie-catalog-synthetic-v1","products":[]}\n', {
      encoding: "utf8",
      flag: "wx",
    });
    const liveBefore = JSON.parse(await readFile(livePath, "utf8"));
    if (liveBefore.products.length !== 0) throw new Error("outage fixture was not applied");

    const restoredText = await readFile(backupPath, "utf8");
    const expectedHash = (await readFile(manifestPath, "utf8")).split(/\s+/)[0];
    if (digest(restoredText) !== expectedHash) throw new Error("backup checksum mismatch");
    const restored = JSON.parse(restoredText);
    validateSynthetic(restored);
    await writeFile(stagedPath, restoredText, { encoding: "utf8", flag: "wx" });
    await rename(stagedPath, livePath);

    const liveAfter = JSON.parse(await readFile(livePath, "utf8"));
    validateSynthetic(liveAfter);
    if (JSON.stringify(liveAfter) !== JSON.stringify(SYNTHETIC_SNAPSHOT)) {
      throw new Error("restored catalog does not match the synthetic source");
    }
    result = {
      status: "passed",
      scope: "temporary-directory synthetic catalog only",
      restoredProducts: liveAfter.products.length,
      checksumVerified: true,
      credentialOrUserDataObserved: false,
      workdir,
    };
  } finally {
    if (cleanup) await rm(workdir, { recursive: true, force: true });
  }
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    console.log(JSON.stringify(await runRestoreDrill(), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "synthetic restore drill failed");
    process.exitCode = 1;
  }
}
