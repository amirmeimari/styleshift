import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { constants } from "node:fs";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual, promisify } from "node:util";

const timeout = 10_000;
const run = promisify(execFile);
const dist = resolve("dist");
const hosts = ["google.com", "mail.google.com", "maps.google.com"];
const fixturePath = "/styleshift-smoke";
const fixture = `<!doctype html>
<meta charset="utf-8">
<title>StyleShift smoke fixture</title>
<style>
  p {
    color: rgb(10, 11, 12);
    background: rgb(13, 14, 15);
    border-top: 1px solid rgb(16, 17, 18);
    font: 16px/20px serif;
  }
</style>
<p id="fixture">StyleShift smoke sample</p>`;
const fixtureStyles = {
  color: "rgb(10, 11, 12)",
  backgroundColor: "rgb(13, 14, 15)",
  borderTopColor: "rgb(16, 17, 18)",
  fontFamily: "serif",
  lineHeight: "20px",
  interLoaded: false,
};
const readFixtureStyles = `(doc) => {
  const element = doc?.querySelector("#fixture");
  if (!element) return null;
  const { color, backgroundColor, borderTopColor, fontFamily, lineHeight } =
    doc.defaultView.getComputedStyle(element);
  const interLoaded = [...doc.fonts].some(
    ({ family, status }) => ["Inter", '"Inter"'].includes(family) && status === "loaded",
  );
  return { color, backgroundColor, borderTopColor, fontFamily, lineHeight, interLoaded };
}`;
const frameFixture = `${fixture}
<script>
  window.addEventListener("message", (event) => {
    if (event.source === parent && event.data === "read-fixture-styles") {
      event.source.postMessage((${readFixtureStyles})(document), event.origin);
    }
  });
</script>`;

async function findChrome() {
  const candidates = process.env.CHROME_BIN
    ? [process.env.CHROME_BIN]
    : [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        ...[
          process.env.LOCALAPPDATA,
          process.env.ProgramFiles,
          process.env["ProgramFiles(x86)"],
        ]
          .filter(Boolean)
          .map((directory) =>
            join(directory, "Google", "Chrome", "Application", "chrome.exe"),
          ),
        ...(process.env.PATH ?? "")
          .split(delimiter)
          .filter(Boolean)
          .flatMap((directory) =>
            [
              "google-chrome",
              "google-chrome-stable",
              "chromium",
              "chromium-browser",
              "chrome.exe",
            ].map((binary) => join(directory, binary)),
          ),
      ];

  for (const binary of candidates) {
    try {
      await access(binary, constants.X_OK);
      return binary;
    } catch {
      // Try the next installation.
    }
  }
  throw new Error(
    "Chrome executable unavailable. Set CHROME_BIN to its full path.",
  );
}

function connectDevTools(chrome) {
  const input = chrome.stdio[3];
  const output = chrome.stdio[4];
  const events = new EventEmitter();
  const pending = new Map();
  let nextId = 0;
  let disconnected;
  let buffer = "";

  function disconnect(error) {
    disconnected ??= error;
    for (const { reject } of pending.values()) reject(disconnected);
  }

  chrome.once("error", disconnect);
  chrome.once("exit", (code, signal) => {
    disconnect(new Error(`Chrome exited (${signal ?? code})`));
  });
  input.on("error", disconnect);
  output.on("error", disconnect);
  output.once("end", () =>
    disconnect(new Error("Chrome closed the DevTools pipe")),
  );
  output.setEncoding("utf8");
  output.on("data", (chunk) => {
    // DevTools pipe messages are UTF-8 JSON terminated by NUL, not newline.
    buffer += chunk;
    let boundary = buffer.indexOf("\0");
    while (boundary !== -1) {
      const message = JSON.parse(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 1);
      const command = pending.get(message.id);
      if (command) {
        if (message.error)
          command.reject(
            new Error(`${command.method}: ${message.error.message}`),
          );
        else command.resolve(message.result);
      } else if (message.method) {
        events.emit(`${message.sessionId}:${message.method}`, message.params);
      }
      boundary = buffer.indexOf("\0");
    }
  });

  async function send(method, params = {}, sessionId) {
    if (disconnected) throw disconnected;
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.get(id)?.reject(new Error(`Chrome did not respond to ${method}`));
    }, timeout);

    try {
      return await new Promise((resolve, reject) => {
        pending.set(id, { method, resolve, reject });
        input.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
      });
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }

  return { send, events };
}

async function waitFor(label, read, matches = Boolean) {
  const deadline = Date.now() + timeout;
  let actual;
  do {
    actual = await read();
    if (matches(actual)) return actual;
    await delay(75);
  } while (Date.now() < deadline);
  throw new Error(
    `Timed out waiting for ${label}. Last result: ${JSON.stringify(actual)}`,
  );
}

async function runSmoke({ send, events }, directory, port, manifest) {
  const { product } = await send("Browser.getVersion");
  console.log(`Using ${product}`);
  let id;
  try {
    ({ id } = await send("Extensions.loadUnpacked", { path: dist }));
  } catch (error) {
    throw new Error(`Could not load dist/ in ${product}: ${error.message}`, {
      cause: error,
    });
  }
  const origin = `chrome-extension://${id}`;
  const popupUrl = `${origin}/${manifest.action.default_popup}`;

  const targets = async () =>
    (await send("Target.getTargets", { filter: [{}] })).targetInfos;
  const attach = async (targetId) =>
    (await send("Target.attachToTarget", { targetId, flatten: true }))
      .sessionId;
  async function evaluate(session, expression) {
    let response;
    try {
      response = await send(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
        },
        session,
      );
    } catch (error) {
      // Navigation can replace the renderer between attaching and probing it.
      if (
        error.message ===
        "Runtime.evaluate: Cannot find default execution context"
      )
        return;
      throw error;
    }
    if (response.exceptionDetails) {
      throw new Error(
        response.exceptionDetails.exception?.description ??
          response.exceptionDetails.text,
      );
    }
    return response.result.value;
  }
  async function openPage(url) {
    const { targetId } = await send("Target.createTarget", { url });
    return { targetId, session: await attach(targetId), url };
  }

  const pages = new Map();
  for (const host of hosts) {
    const page = await openPage(`https://${host}:${port}${fixturePath}`);
    pages.set(host, page);
    await waitFor(
      `the loopback fixture at ${page.url}`,
      () =>
        evaluate(
          page.session,
          "document.querySelector('#fixture')?.textContent",
        ),
      (content) => content === "StyleShift smoke sample",
    );
  }

  async function expectStyles(stage, stylesForHost) {
    for (const [host, { session }] of pages) {
      const expected = stylesForHost(host);
      await waitFor(
        `${host} styles after ${stage}: ${JSON.stringify(expected)}`,
        () => evaluate(session, `(${readFixtureStyles})(document)`),
        (actual) => isDeepStrictEqual(actual, expected),
      );
    }
  }

  await expectStyles("fresh install", () => fixtureStyles);

  const mail = pages.get("mail.google.com");
  const crossOrigin = `https://google.com:${port}`;
  await evaluate(
    mail.session,
    `(() => {
      const blobUrl = URL.createObjectURL(
        new Blob([${JSON.stringify(fixture)}], { type: "text/html" }),
      );
      const frames = [
        ["same-origin", { src: ${JSON.stringify(`${fixturePath}/frame`)} }],
        ["srcdoc", { srcdoc: ${JSON.stringify(fixture)} }],
        ["about-blank", { src: "about:blank" }],
        ["blob", { src: blobUrl }],
        ["cross-origin", { src: ${JSON.stringify(`${crossOrigin}${fixturePath}/frame`)} }],
        ["sandboxed", { src: ${JSON.stringify(`${fixturePath}/frame`)}, sandbox: "allow-scripts" }],
        ["opaque-data", { src: ${JSON.stringify(`data:text/html,${encodeURIComponent(frameFixture)}`)} }],
      ];
      for (const [id, attributes] of frames) {
        const frame = document.createElement("iframe");
        frame.id = id;
        for (const [name, value] of Object.entries(attributes)) {
          frame.setAttribute(name, value);
        }
        if (id === "about-blank") {
          frame.addEventListener("load", () => {
            const sample = new DOMParser().parseFromString(${JSON.stringify(fixture)}, "text/html");
            frame.contentDocument.head.append(...sample.head.children);
            frame.contentDocument.body.append(...sample.body.children);
          }, { once: true });
        }
        if (id === "blob") {
          frame.addEventListener("load", () => URL.revokeObjectURL(blobUrl), { once: true });
        }
        document.body.append(frame);
      }
    })()`,
  );

  async function expectFrameStyles(stage, expected) {
    for (const id of ["same-origin", "srcdoc", "about-blank", "blob"]) {
      await waitFor(
        `${id} frame styles after ${stage}`,
        () =>
          evaluate(
            mail.session,
            `(${readFixtureStyles})(document.getElementById(${JSON.stringify(id)}).contentDocument)`,
          ),
        (actual) => isDeepStrictEqual(actual, expected),
      );
    }
    // Page code cannot read these documents directly. Each fixture reports its
    // own computed styles, with the response tied to its window and origin.
    for (const [id, origin] of [
      ["cross-origin", crossOrigin],
      ["sandboxed", "null"],
      ["opaque-data", "null"],
    ]) {
      await waitFor(
        `${id} frame styles after ${stage}`,
        () =>
          evaluate(
            mail.session,
            `new Promise((resolve) => {
              const child = document.getElementById(${JSON.stringify(id)}).contentWindow;
              const onMessage = (event) => {
                if (event.source === child && event.origin === ${JSON.stringify(origin)}) {
                  clearTimeout(timer);
                  window.removeEventListener("message", onMessage);
                  resolve(event.data);
                }
              };
              const timer = setTimeout(() => {
                window.removeEventListener("message", onMessage);
                resolve(null);
              }, 200);
              window.addEventListener("message", onMessage);
              child.postMessage("read-fixture-styles", ${JSON.stringify(origin === "null" ? "*" : origin)});
            })`,
          ),
        (actual) => isDeepStrictEqual(actual, fixtureStyles),
      );
    }
  }

  async function openPopup() {
    await send("Target.activateTarget", { targetId: mail.targetId });
    const tab = await waitFor("Gmail tab target", async () =>
      (await targets()).find(
        (target) => target.type === "tab" && target.url === mail.url,
      ),
    );
    await send("Extensions.triggerAction", { id, targetId: tab.targetId });
    const popup = await waitFor("Chrome action popup", async () =>
      (await targets()).find(
        (target) => target.type === "page" && target.url === popupUrl,
      ),
    );
    const session = await attach(popup.targetId);
    await waitFor(
      "popup to load for Gmail",
      () =>
        evaluate(session, "document.querySelector('bdi')?.textContent?.trim()"),
      (host) => host === "mail.google.com",
    );
    return { targetId: popup.targetId, session };
  }

  async function dismissPopup(popup) {
    await send("Target.activateTarget", {
      targetId: pages.get("google.com").targetId,
    });
    await waitFor(
      "popup target to close on tab switch",
      async () =>
        !(await targets()).some((target) => target.targetId === popup.targetId),
    );
  }

  function previewValue(session) {
    return evaluate(session, "document.querySelector('#font-preview')?.value");
  }

  const first = await openPopup();
  await waitFor(
    "default preview text",
    () => previewValue(first.session),
    (value) => value === "The web, your way.",
  );
  const sample = "StyleShift smoke – آزمایش";
  for (const text of ["An earlier edit", sample]) {
    await evaluate(
      first.session,
      `(() => {
        const preview = document.querySelector("#font-preview");
        preview.focus();
        preview.select();
      })()`,
    );
    await send("Input.insertText", { text }, first.session);
  }
  assert.equal(await previewValue(first.session), sample, "edited preview");
  await dismissPopup(first);

  const reopened = await openPopup();
  assert.notEqual(reopened.targetId, first.targetId);
  await waitFor(
    "the last preview edit after reopening",
    () => previewValue(reopened.session),
    (value) => value === sample,
  );
  await dismissPopup(reopened);
  console.log(
    "PASS action popup retains the last preview edit after dismissal",
  );

  const downloads = join(directory, "downloads");
  await mkdir(downloads);
  await send("Browser.setDownloadBehavior", {
    behavior: "allow",
    downloadPath: downloads,
  });
  const options = await openPage(
    `${origin}/${manifest.options_page}?view=settings`,
  );
  const session = options.session;

  async function click(label, selector = "button") {
    await waitFor(`enabled ${label} control`, () =>
      evaluate(
        session,
        `(() => {
      const control = [...document.querySelectorAll(${JSON.stringify(selector)})].find(
        (item) => (item.getAttribute("aria-label") ?? item.textContent.trim()) === ${JSON.stringify(label)},
      );
      if (!control || control.matches(":disabled")) return false;
      (control.querySelector("input") ?? control).click();
      return true;
    })()`,
      ),
    );
  }

  await send("Page.enable", {}, session);
  await send("Page.setInterceptFileChooserDialog", { enabled: true }, session);
  async function importBackup(path, replace = false) {
    const chooser = once(events, `${session}:Page.fileChooserOpened`, {
      signal: AbortSignal.timeout(timeout),
    });
    const [, [{ backendNodeId }]] = await Promise.all([
      click("Choose file…"),
      chooser,
    ]);
    await send(
      "DOM.setFileInputFiles",
      { backendNodeId, files: [path] },
      session,
    );
    if (replace) await click("Replace everything", "label");
    await click("Import");
    await waitFor("restore completion", () =>
      evaluate(
        session,
        `[...document.querySelectorAll('[role="status"]')]
      .some((status) => status.textContent.trim() === 'Import complete.')`,
      ),
    );
  }

  const site = (customCSS) => ({
    fontEnabled: true,
    cssEnabled: true,
    includeSubdomains: true,
    customCSS,
  });
  const globalCSS =
    "p { color: rgb(30, 31, 32); background-color: rgb(33, 34, 35); }";
  const sites = {
    "google.com": site(
      "p { color: rgb(40, 41, 42); border-top-color: rgb(43, 44, 45); }",
    ),
    "mail.google.com": site("p { color: rgb(50, 51, 52); }"),
  };
  const baseline = {
    format: "styleshift-backup",
    version: 1,
    exportedAt: "2026-01-01T00:00:00.000Z",
  };
  const seedPath = join(directory, "fixture-backup.json");
  await writeFile(
    seedPath,
    JSON.stringify({
      ...baseline,
      globals: {
        globalCSS,
        fontStack: ["Inter"],
        typography: { lineHeight: 1.5 },
      },
      sites,
    }),
  );
  await importBackup(seedPath);

  function overlappingStyles(host) {
    const gmail = host === "mail.google.com";
    return {
      color: gmail ? "rgb(50, 51, 52)" : "rgb(40, 41, 42)",
      backgroundColor: "rgb(33, 34, 35)",
      borderTopColor: gmail ? fixtureStyles.borderTopColor : "rgb(43, 44, 45)",
      fontFamily: "Inter",
      lineHeight: "24px",
      interLoaded: true,
    };
  }
  await expectStyles("fixture restore", overlappingStyles);
  await expectFrameStyles(
    "fixture restore",
    overlappingStyles("mail.google.com"),
  );
  console.log(
    "PASS computed styles distinguish Google, Gmail and an inheriting subdomain",
  );

  await click("Export settings");
  const filename = await waitFor("downloaded backup JSON", async () =>
    (await readdir(downloads)).find((file) =>
      /^styleshift-backup-\d{4}-\d{2}-\d{2}\.json$/.test(file),
    ),
  );
  const exportedPath = join(downloads, filename);
  const backup = JSON.parse(await readFile(exportedPath, "utf8"));
  assert.equal(backup.format, baseline.format);
  assert.equal(backup.version, baseline.version);
  assert.equal(backup.appVersion, manifest.version);
  assert.equal(backup.globals.globalCSS, globalCSS);
  assert.deepEqual(backup.globals.fontStack, ["Inter"]);
  assert.equal(backup.globals.typography.lineHeight, 1.5);
  assert.deepEqual(Object.keys(backup.sites).sort(), Object.keys(sites).sort());
  for (const [host, settings] of Object.entries(sites)) {
    for (const [key, value] of Object.entries(settings)) {
      assert.equal(
        backup.sites[host][key],
        value,
        `${host} backup field ${key}`,
      );
    }
  }

  const replacePath = join(directory, "replacement-backup.json");
  await writeFile(
    replacePath,
    JSON.stringify({
      ...baseline,
      globals: { globalCSS: "p { color: rgb(60, 61, 62); }", fontStack: [] },
      sites: {},
    }),
  );
  await importBackup(replacePath, true);
  await expectStyles("replacing the site rules", () => ({
    ...fixtureStyles,
    color: "rgb(60, 61, 62)",
  }));
  await expectFrameStyles("replacing the site rules", {
    ...fixtureStyles,
    color: "rgb(60, 61, 62)",
  });
  await importBackup(exportedPath, true);
  await expectStyles("restoring the downloaded backup", overlappingStyles);
  await expectFrameStyles(
    "restoring the downloaded backup",
    overlappingStyles("mail.google.com"),
  );
  await click("Enable StyleShift", '[role="switch"]');
  await expectStyles("turning StyleShift off", () => fixtureStyles);
  await expectFrameStyles("turning StyleShift off", fixtureStyles);
  await click("Enable StyleShift", '[role="switch"]');
  await expectStyles("turning StyleShift back on", overlappingStyles);
  await expectFrameStyles(
    "turning StyleShift back on",
    overlappingStyles("mail.google.com"),
  );
  console.log(
    "PASS same-origin frames receive live styles and bundled fonts while cross-origin and opaque frames keep their own styles",
  );
  console.log(
    "PASS exported backup restores site rules, shared fonts, typography and global CSS",
  );
}

async function makeFixtureCertificate(directory) {
  const keyPath = join(directory, "fixture-key.pem");
  const certPath = join(directory, "fixture-cert.pem");
  try {
    await run(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=styleshift-smoke",
        "-addext",
        `subjectAltName=${hosts.map((host) => `DNS:${host}`).join(",")}`,
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { timeout },
    );
  } catch (error) {
    throw new Error(
      "Could not generate the loopback TLS certificate. Install OpenSSL with req -addext support.",
      { cause: error },
    );
  }
  const [key, cert] = await Promise.all([
    readFile(keyPath),
    readFile(certPath),
  ]);
  const publicKey = new X509Certificate(cert).publicKey.export({
    type: "spki",
    format: "der",
  });
  const fingerprint = createHash("sha256").update(publicKey).digest("base64");
  return { key, cert, fingerprint };
}

async function main() {
  const chromeBinary = await findChrome();
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(dist, "manifest.json"), "utf8"));
  } catch (error) {
    throw new Error(
      "Could not read dist/manifest.json. Run npm run build first.",
      { cause: error },
    );
  }
  const directory = await mkdtemp(join(tmpdir(), "styleshift-smoke-"));
  let server;
  let chrome;
  let devtools;
  let closed;
  let stderr = "";
  const interrupt = (signal) => {
    process.exitCode = signal === "SIGINT" ? 130 : 143;
    chrome?.kill();
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);

  try {
    // Gmail has HSTS. Chrome trusts only this run's loopback certificate key.
    const { key, cert, fingerprint } = await makeFixtureCertificate(directory);
    server = createServer({ key, cert }, (request, response) => {
      const host = request.headers.host?.split(":")[0];
      if (
        ![fixturePath, `${fixturePath}/frame`].includes(request.url) ||
        !hosts.includes(host)
      ) {
        response.writeHead(404).end();
        return;
      }
      response
        .writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        })
        .end(request.url === fixturePath ? fixture : frameFixture);
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    if (process.exitCode) return;
    chrome = spawn(
      chromeBinary,
      [
        "--headless",
        `--user-data-dir=${join(directory, "profile")}`,
        "--remote-debugging-pipe",
        "--enable-unsafe-extension-debugging",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--no-proxy-server",
        "--lang=en-US",
        `--ignore-certificate-errors-spki-list=${fingerprint}`,
        `--host-resolver-rules=${hosts.map((host) => `MAP ${host} 127.0.0.1`).join(", ")}, MAP * ~NOTFOUND`,
        "about:blank",
      ],
      { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
    );
    closed = new Promise((resolve) => chrome.once("close", resolve));
    chrome.stderr.setEncoding("utf8");
    chrome.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-4_000);
    });
    devtools = connectDevTools(chrome);
    await runSmoke(devtools, directory, server.address().port, manifest);
  } catch (error) {
    if (
      stderr &&
      /Chrome exited|Chrome closed|did not respond/.test(error.message)
    ) {
      console.error(stderr.trimEnd());
    }
    throw error;
  } finally {
    try {
      if (closed) {
        const kill = setTimeout(() => chrome.kill("SIGKILL"), 3_000);
        try {
          try {
            await devtools?.send("Browser.close");
          } catch {
            chrome.kill();
          }
          await closed;
        } finally {
          clearTimeout(kill);
        }
      }
    } finally {
      if (server) {
        await new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        });
      }
      await rm(directory, { recursive: true, force: true, maxRetries: 3 });
      process.removeListener("SIGINT", interrupt);
      process.removeListener("SIGTERM", interrupt);
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(`StyleShift smoke failed: ${error.message}`);
  process.exitCode ||= 1;
}
