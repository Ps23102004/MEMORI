import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { Authority } from "./authority.ts";
import {
  createDaemonServer,
  isLoopbackHost,
  isLoopbackOrigin,
  type DaemonServer,
} from "./http.ts";
import {
  writeTokenFile,
  readTokenFile,
  generateToken,
  tokensDir,
} from "./auth.ts";
import { defaultVaultPath } from "@memori/config";
import { localInferenceConfig } from "@memori/inference";
import { BRAND } from "@memori/brand";

export interface DaemonEnv {
  vaultDir: string;
  host: string;
  port: number;
  createVault: boolean;
  createOwnerToken: boolean;
  allowedOrigins: string[];
  portableInboxDirectory?: string;
  portableOutboxDirectory?: string;
  restoreParentDirectory?: string;
}

/** Read the daemon configuration from the (immutable) environment. */
export function readDaemonEnv(): DaemonEnv {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  const vaultDir =
    process.env.MEMORI_VAULT_DIR ?? defaultVaultPath(home || "/tmp");
  const host = process.env.MEMORI_HOST ?? "127.0.0.1";
  const port = Number(process.env.MEMORI_PORT ?? "8787");
  const createVault = process.env.MEMORI_DAEMON_CREATE === "1";
  const createOwnerToken = process.env.MEMORI_INIT === "1";
  const allowedOrigins =
    process.env.MEMORI_ALLOWED_ORIGINS === undefined ||
    process.env.MEMORI_ALLOWED_ORIGINS === ""
      ? []
      : process.env.MEMORI_ALLOWED_ORIGINS.split(",");
  const portableInboxDirectory = process.env.MEMORI_PORTABLE_INBOX_DIR;
  const portableOutboxDirectory = process.env.MEMORI_PORTABLE_OUTBOX_DIR;
  const restoreParentDirectory = process.env.MEMORI_RESTORE_PARENT_DIR;
  return {
    vaultDir,
    host,
    port,
    createVault,
    createOwnerToken,
    allowedOrigins,
    ...(portableInboxDirectory === undefined || portableInboxDirectory === ""
      ? {}
      : { portableInboxDirectory }),
    ...(portableOutboxDirectory === undefined || portableOutboxDirectory === ""
      ? {}
      : { portableOutboxDirectory }),
    ...(restoreParentDirectory === undefined || restoreParentDirectory === ""
      ? {}
      : { restoreParentDirectory }),
  };
}

function daemonConfig(
  defaults: DaemonEnv,
  override: Partial<DaemonEnv>,
): DaemonEnv {
  const vaultDir = override.vaultDir ?? defaults.vaultDir;
  const host = override.host ?? defaults.host;
  const port = override.port ?? defaults.port;
  const createVault = override.createVault ?? defaults.createVault;
  const createOwnerToken =
    override.createOwnerToken ?? defaults.createOwnerToken;
  const configuredOrigins = override.allowedOrigins ?? defaults.allowedOrigins;
  const portableInboxDirectory =
    override.portableInboxDirectory ?? defaults.portableInboxDirectory;
  const portableOutboxDirectory =
    override.portableOutboxDirectory ?? defaults.portableOutboxDirectory;
  const restoreParentDirectory =
    override.restoreParentDirectory ?? defaults.restoreParentDirectory;
  if (
    typeof vaultDir !== "string" ||
    vaultDir.trim() === "" ||
    vaultDir.length > 4096 ||
    /[\x00-\x1f\x7f]/.test(vaultDir) ||
    typeof host !== "string" ||
    !isLoopbackHost(host) ||
    typeof port !== "number" ||
    !Number.isSafeInteger(port) ||
    port < 0 ||
    port > 65535 ||
    typeof createVault !== "boolean" ||
    typeof createOwnerToken !== "boolean" ||
    !Array.isArray(configuredOrigins) ||
    configuredOrigins.length > 32 ||
    !configuredOrigins.every(
      (origin) => typeof origin === "string" && isLoopbackOrigin(origin),
    ) ||
    (portableInboxDirectory === undefined) !==
      (portableOutboxDirectory === undefined) ||
    (portableInboxDirectory !== undefined &&
      (typeof portableInboxDirectory !== "string" ||
        portableInboxDirectory.length === 0 ||
        portableInboxDirectory.length > 4096 ||
        /[\x00-\x1f\x7f]/.test(portableInboxDirectory))) ||
    (portableOutboxDirectory !== undefined &&
      (typeof portableOutboxDirectory !== "string" ||
        portableOutboxDirectory.length === 0 ||
        portableOutboxDirectory.length > 4096 ||
        /[\x00-\x1f\x7f]/.test(portableOutboxDirectory))) ||
    (restoreParentDirectory !== undefined &&
      (typeof restoreParentDirectory !== "string" ||
        restoreParentDirectory.length === 0 ||
        restoreParentDirectory.length > 4096 ||
        /[\x00-\x1f\x7f]/.test(restoreParentDirectory)))
  )
    throw new Error("daemon configuration is invalid");
  return {
    vaultDir,
    host,
    port,
    createVault,
    createOwnerToken,
    allowedOrigins: configuredOrigins.slice(),
    ...(portableInboxDirectory === undefined ? {} : { portableInboxDirectory }),
    ...(portableOutboxDirectory === undefined
      ? {}
      : { portableOutboxDirectory }),
    ...(restoreParentDirectory === undefined ? {} : { restoreParentDirectory }),
  };
}

function credentialPathMissing(filePath: string): boolean {
  try {
    fs.lstatSync(filePath);
    return false;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
  }
}

/**
 * Start the daemon from the environment. Diagnostics go to stderr (never the MCP
 * stdio channel, which lives in the bridge process). Blocks until SIGINT/SIGTERM,
 * then shuts down cleanly.
 */
export async function runDaemon(
  env: Partial<DaemonEnv> = {},
  log: (m: string) => unknown = (m: string) =>
    process.stderr.write(`${BRAND.name} daemon: ${m}\n`),
): Promise<DaemonServer> {
  let cfg: DaemonEnv;
  try {
    cfg = daemonConfig(readDaemonEnv(), env);
  } catch {
    log("refusing unsafe daemon configuration");
    throw new Error("daemon configuration is invalid");
  }

  const localInference = localInferenceConfig();

  const authority = new Authority({
    root: cfg.vaultDir,
    createIfMissing: cfg.createVault,
    provider: localInference.provider,
    localInferenceTimeoutMs: localInference.timeoutMs,
    providerHealth: {
      ok: localInference.mode === "off",
      provider: localInference.provider.id,
    },
  });
  try {
    authority.open();
    authority.recoverPortableTransactionsForStartup();

    if (cfg.createOwnerToken) {
      const ownerPath = path.join(tokensDir(cfg.vaultDir), "owner");
      let ownerToken: string;
      try {
        ownerToken = readTokenFile(ownerPath);
        log("owner credential present");
      } catch (error) {
        if (!credentialPathMissing(ownerPath)) throw error;
        ownerToken = generateToken();
        writeTokenFile(cfg.vaultDir, "owner", ownerToken);
        log("owner credential written");
      }
      const caller = (await authority.loadCredentials()).resolve(ownerToken);
      if (caller?.role !== "owner")
        throw new Error("owner credential is unavailable");
    }
  } catch {
    log("daemon startup failed");
    throw new Error("daemon startup failed");
  }

  if (localInference.mode === "rerank") {
    try {
      authority.setProviderHealth(await localInference.provider.health());
    } catch {
      // Availability is diagnostic; local brain failure must leave deterministic mode usable.
    }
  }

  let daemon: DaemonServer;
  try {
    daemon = await createDaemonServer(authority, {
      host: cfg.host,
      port: cfg.port,
      allowedOrigins: cfg.allowedOrigins,
      ...(cfg.portableInboxDirectory === undefined
        ? {}
        : { portableInboxDirectory: cfg.portableInboxDirectory }),
      ...(cfg.portableOutboxDirectory === undefined
        ? {}
        : { portableOutboxDirectory: cfg.portableOutboxDirectory }),
      ...(cfg.restoreParentDirectory === undefined
        ? {}
        : { restoreParentDirectory: cfg.restoreParentDirectory }),
    });
  } catch {
    log("daemon startup failed");
    throw new Error("daemon startup failed");
  }

  log(
    `${BRAND.name} daemon ready loopback=true provider=${authority.status().provider.id}`,
  );

  const baseStop = daemon.stop;
  let stopPromise: Promise<void> | undefined;
  const onSignal = (): void => {
    // A CLI daemon owns its process lifetime. `baseStop()` has already waited
    // for the listener, in-flight dispatches, and the bounded clean-shutdown
    // marker, so terminate only after that orderly work has settled. This also
    // avoids leaving an otherwise idle IPC handle alive when launched by a
    // process supervisor or a test harness.
    void stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  const removeSignalListeners = (): void => {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  };
  const stop = (): Promise<void> => {
    if (stopPromise !== undefined) return stopPromise;
    log("daemon shutting down");
    stopPromise = baseStop().then(
      () => {
        removeSignalListeners();
        // A forked daemon has completed its orderly shutdown once the HTTP
        // listener and dispatches are closed. Releasing the optional parent
        // IPC channel lets the child process exit instead of retaining an
        // otherwise idle event-loop handle after SIGTERM.
        if (process.connected) process.disconnect();
      },
      () => {
        removeSignalListeners();
        throw new Error("daemon shutdown failed");
      },
    );
    return stopPromise;
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  return { ...daemon, stop };
}

/** Run as the process entry point, not on import. */
function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  void runDaemon()
    .then((daemon) => {
      if (typeof process.send === "function") {
        process.send({
          type: "memori-daemon-ready",
          host: daemon.host,
          port: daemon.port,
        });
      }
    })
    .catch(() => {
      process.stderr.write("fatal: daemon startup failed\n");
      process.exitCode = 1;
    });
}
