import { spawn } from "node:child_process";
import { access, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface as createLineReader } from "node:readline";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { completeCachedExam, isCacheFresh } from "./scraper.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_ROOT = path.join(ROOT, "output");
const CACHE_ROOT = path.join(ROOT, ".cache");
const SCRAPER = path.join(ROOT, "scraper.mjs");
const REQUEST_DELAY_MS = 1_500;
const useColor = Boolean(process.stdout.isTTY && !process.env.NO_COLOR);
const color = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const cyan = (text) => color("96", text);
const green = (text) => color("92", text);
const yellow = (text) => color("93", text);
const red = (text) => color("91", text);
const dim = (text) => color("2", text);

let liveTimer = null;
let liveFrame = 0;
// Shown at the front of every live line, so it stays visible when messages scroll past.
let keyHint = "";
const frames = ["|", "/", "-", "\\"];
const progressStates = new Map();
const nonTtyProgress = new Map();

const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

function duration(milliseconds) {
  const seconds = Math.max(0, Math.round(milliseconds / 1_000));
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const remainder = seconds % 60;
  return hours
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function phase(number, label) {
  return `[${number}/3] ${label.padEnd(9)}`;
}

function fitLine(value) {
  const width = Math.max(48, (process.stdout.columns || 100) - 3);
  return value.length > width ? `${value.slice(0, width - 3)}...` : value;
}

function clearLive() {
  if (!liveTimer) return;
  clearInterval(liveTimer);
  liveTimer = null;
  if (process.stdout.isTTY) process.stdout.write("\r\x1b[2K");
}

function spin(text) {
  clearLive();
  if (!process.stdout.isTTY) {
    process.stdout.write(`  RUN  ${text}\n`);
    return;
  }
  const draw = () => process.stdout.write(`\r\x1b[2K  ${cyan(frames[liveFrame++ % frames.length])} ${fitLine(`${keyHint}${text}`)}`);
  draw();
  liveTimer = setInterval(draw, 120);
}

function line(text = "") {
  clearLive();
  process.stdout.write(`${text}\n`);
}

function progress(number, label, current, total, suffix = "", unit = "q") {
  clearLive();
  const safeTotal = Math.max(1, Number(total) || Number(current) || 1);
  const safeCurrent = Math.min(safeTotal, Math.max(0, Number(current) || 0));
  const now = Date.now();
  const key = `${number}:${label}`;
  const state = progressStates.get(key) ?? {
    startedAt: now,
    lastAt: now,
    lastCurrent: safeCurrent,
    rate: 0,
  };
  const secondsSinceUpdate = (now - state.lastAt) / 1_000;
  if (safeCurrent > state.lastCurrent && secondsSinceUpdate > 0) {
    const currentRate = (safeCurrent - state.lastCurrent) / secondsSinceUpdate;
    state.rate = state.rate ? state.rate * 0.7 + currentRate * 0.3 : currentRate;
    state.lastAt = now;
    state.lastCurrent = safeCurrent;
  } else if (safeCurrent < state.lastCurrent) {
    state.startedAt = now;
    state.lastAt = now;
    state.lastCurrent = safeCurrent;
    state.rate = 0;
  }
  state.current = safeCurrent;
  state.total = safeTotal;
  state.suffix = suffix;
  state.unit = unit;
  progressStates.set(key, state);

  const percent = Math.round((safeCurrent / safeTotal) * 100);
  if (!process.stdout.isTTY) {
    const bucket = safeCurrent === safeTotal ? 10 : Math.floor(percent / 10);
    if (nonTtyProgress.get(key) === bucket) return;
    nonTtyProgress.set(key, bucket);
    process.stdout.write(`  RUN  ${phase(number, label)} ${safeCurrent}/${safeTotal} ${percent}%${suffix ? ` | ${suffix}` : ""}\n`);
    return;
  }

  const draw = () => {
    const barWidth = clamp((process.stdout.columns || 100) - 78 - keyHint.length, 8, 28);
    const currentPercent = Math.round((state.current / state.total) * 100);
    const filled = Math.round((currentPercent / 100) * barWidth);
    const bar = `${"#".repeat(filled)}${"-".repeat(barWidth - filled)}`;
    const eta = state.rate > 0 && state.current < state.total
      ? duration(((state.total - state.current) / state.rate) * 1_000)
      : "";
    const rate = state.rate > 0 ? `${state.rate.toFixed(state.rate < 10 ? 1 : 0)} ${state.unit}/s` : "";
    const details = [rate, duration(Date.now() - state.startedAt), eta && `ETA ${eta}`, state.suffix].filter(Boolean);
    const text = `${keyHint}${phase(number, label)} [${bar}] ${state.current}/${state.total} ${currentPercent}% | ${details.join(" | ")}`;
    process.stdout.write(`\r\x1b[2K  ${cyan(fitLine(text))}`);
  };
  draw();
  liveTimer = setInterval(draw, 500);
}

function printHeader() {
  if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
  line(cyan("                                                                    █"));
  line(cyan("  ▄▄▄  ▄     ▄  ▄▄▄    ▄ ▄▄  ▄ ▄▄    ▄▄▄   ▄   ▄   ▄▄▄           ▄▄▄█   ▄▄▄   ▄   ▄"));
  line(cyan(" █   ▀ ▀▄ ▄ ▄▀ ▀   █   █▀  ▀ █▀  █  ▀   █  ▀▄ ▄▀  ▀   █         █▀ ▀█  █▀  █  ▀▄ ▄▀"));
  line(cyan("  ▀▀▀▄  █▄█▄█  ▄▀▀▀█   █     █   █  ▄▀▀▀█   █▄█   ▄▀▀▀█         █   █  █▀▀▀▀   █▄█"));
  line(cyan(" ▀▄▄▄▀   █ █   ▀▄▄▀█   █     █   █  ▀▄▄▀█    █    ▀▄▄▀█    █    ▀█▄██  ▀█▄▄▀    █"));
  line();
  line(cyan("                         CERTIFICATION EXAM QUESTIONS"));
  line();
  line(`  ${cyan("Swarnava Dutta")}  |  https://swarnava.dev`);
  line(`  ${yellow("Star the repo 🌟")}`);
  line("  https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE");
  line();
}

function printKeys() {
  line(`  ${yellow("KEYS")} Press one of these at any time. No Enter needed.`);
  line(`       ${yellow("S")}  Save    Stop now and make your files from what you have so far`);
  line(`       ${yellow("P")}  Pause   Stop now and keep your progress, so you can continue later`);
  line(`       ${yellow("C")}  Cancel  Stop now and delete this exam's progress (asks first)`);
  line();
}

function printInstructions() {
  line(`  ${cyan("HOW TO USE")}`);
  line("  1. Type an exam code (example: AZ-305) and press Enter.");
  line("  2. Pick the files you want: PDF, HTML, JSON, or all three.");
  line("  3. Wait while the questions download. Progress is saved as it goes.");
  line("  4. Open your files from the output folder.");
  line();
  line(`  ${cyan("WHILE IT DOWNLOADS")}   press the key, no Enter needed`);
  line(`     ${yellow("S")}  Save     stop and make your files from what you have so far`);
  line(`     ${yellow("P")}  Pause    stop and keep your progress for later (low battery, blocked pages)`);
  line(`     ${yellow("C")}  Cancel   stop and delete this exam's progress`);
  line();
}

function printHelp() {
  printInstructions();
  line(`  ${cyan("MAIN MENU")}   type the letter and press Enter`);
  line("     L  List saved progress");
  line("     D  Delete saved progress, for one exam or all of them");
  line("     H  Show this help");
  line("     Q  Quit");
  line();
  line(`  ${cyan("COMMANDS")}   for running without the menu`);
  line("     start.bat AZ-305                 Download, or continue where you paused");
  line("     start.bat AZ-305 --save-now      Make files from saved progress, no more searching");
  line("     start.bat AZ-305 --refresh       Start again from zero (replaces saved progress)");
  line("     start.bat AZ-305 --clear         Delete saved progress for this exam");
  line("     start.bat --clear-all            Delete saved progress for every exam");
  line("     start.bat --list                 List saved progress");
  line("     --format pdf,json, -f            Pick the files to make (default: all three)");
  line("     --provider SLUG, -p              Pick the provider when a code matches more than one");
  line("     --yes, -y                        Delete without asking");
  line();
  line(`  ${cyan("YOUR FILES")}`);
  line("     output\\EXAM-CODE\\EXAM-CODE.pdf .html .json           every question");
  line("     output\\EXAM-CODE\\EXAM-CODE-partial.pdf .html .json   saved early, or some are missing");
  line("     Deleting progress never deletes these files.");
  line();
}

const FORMATS = ["pdf", "html", "json"];
const formatNames = (formats) => {
  const names = formats.map((format) => format.toUpperCase());
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
};

// Accepts numbers or names in any mix: "1", "1 3", "13", "pdf,json", "all". Null when unclear.
export function parseFormats(value) {
  const text = String(value ?? "").trim().toLowerCase();
  const parts = /^\d+$/.test(text) ? [...text] : text.split(/[\s,+]+/).filter(Boolean);
  const chosen = new Set();
  for (const part of parts) {
    if (part === "all" || part === "4") FORMATS.forEach((format) => chosen.add(format));
    else if (FORMATS.includes(part)) chosen.add(part);
    else if (/^[1-3]$/.test(part)) chosen.add(FORMATS[Number(part) - 1]);
    else return null;
  }
  return chosen.size ? FORMATS.filter((format) => chosen.has(format)) : null;
}

export function validateExamCode(value) {
  const code = String(value ?? "").trim();
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/i.test(code)) {
    throw new Error("Enter a valid exam code such as AI-103, AZ-900, or PL-300.");
  }
  return code.toUpperCase();
}

export function parseArgs(argv) {
  if (argv.includes("--help") || argv.includes("-h")) return { help: true };
  const actions = { "--save-now": "save", "--list": "list", "--clear": "clear", "--clear-all": "clear-all" };
  let code = null;
  let provider = null;
  let refresh = false;
  let action = null;
  let yes = false;
  let formats = null;
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--refresh") refresh = true;
    else if (value === "--yes" || value === "-y") yes = true;
    else if (value === "--provider" || value === "-p") provider = argv[++index];
    else if (value === "--format" || value === "-f") {
      formats = parseFormats(argv[++index]);
      if (!formats) throw new Error("--format takes pdf, html, json, or all. For more than one, use commas: --format pdf,json");
    }
    else if (Object.hasOwn(actions, value)) {
      if (action && action !== actions[value]) throw new Error("Use only one of --save-now, --list, --clear, and --clear-all.");
      action = actions[value];
    } else if (value.startsWith("-")) throw new Error(`Unknown option: ${value}. Run start.bat --help to see the options.`);
    else if (code === null) code = value;
    else throw new Error(`Unexpected argument: ${value}`);
  }
  if (provider === undefined || (provider && !/^[a-z0-9][a-z0-9-]{0,59}$/i.test(provider))) {
    throw new Error("--provider requires a provider slug such as microsoft or amazon.");
  }
  if ((action === "save" || action === "clear") && !code) {
    throw new Error(`Add an exam code, for example: start.bat AZ-305 ${action === "save" ? "--save-now" : "--clear"}`);
  }
  if (action === "clear-all" && code) throw new Error("--clear-all deletes every exam. To delete one, use --clear with its code.");
  if (action && refresh) throw new Error("--refresh cannot be combined with that option.");
  return { code, provider: provider?.toLowerCase() ?? null, refresh, action, yes, formats };
}

// Resolves to null when input ends without an answer.
async function ask(question) {
  clearLive();
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise((resolve) => {
      prompt.once("close", () => resolve(null));
      prompt.question(cyan(question)).then((answer) => resolve(answer.trim()), () => resolve(null));
    });
  } finally {
    prompt.close();
  }
}

const cacheKeyFor = (code, provider) => `${provider ? `${provider}-` : ""}${code.toLowerCase()}`;
const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;
const when = (value) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

async function readJson(filename) {
  try {
    return JSON.parse(await readFile(filename, "utf8"));
  } catch {
    return null;
  }
}

// What is saved for one exam: "complete", "progress", or "expired". Null when there is nothing.
export async function describeSaved(cacheDir) {
  const finished = await readJson(path.join(cacheDir, "questions.json"));
  if (finished?._exam?.name && completeCachedExam(finished, finished._exam.name, null)) {
    return { state: "complete", fetched: finished.questions.length, total: finished.questions.length, savedAt: finished.scrapedAt };
  }
  const checkpoint = await readJson(path.join(cacheDir, "checkpoint.json"));
  const saved = checkpoint?.questions?.length ? checkpoint : finished?.questions?.length ? finished : null;
  if (!saved) return null;
  return {
    state: saved === checkpoint && isCacheFresh(saved) ? "progress" : "expired",
    fetched: saved.questions.length,
    total: Number(saved.declaredQuestionCount ?? saved.questionCount) || saved.questions.length,
    savedAt: saved.scrapedAt,
  };
}

function describe(saved) {
  const amount = saved.state === "complete" ? `all ${saved.total} questions` : `${saved.fetched} of ${saved.total} questions`;
  const note = { complete: "finished", progress: "can continue", expired: "too old to continue" }[saved.state];
  return `${amount}, saved ${when(saved.savedAt)} (${note})`;
}

async function savedNames() {
  const entries = await readdir(CACHE_ROOT, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

async function printSaved() {
  const names = await savedNames();
  let shown = 0;
  for (const name of names) {
    const saved = await describeSaved(path.join(CACHE_ROOT, name));
    if (!saved) continue;
    if (!shown) line(`  ${cyan("SAVED PROGRESS")}`);
    shown += 1;
    line(`     ${name.toUpperCase().padEnd(16)} ${describe(saved)}`);
  }
  if (!shown) line("  Nothing is saved yet.");
  line();
  return shown;
}

async function deleteSaved(name) {
  const target = path.resolve(CACHE_ROOT, name);
  if (path.dirname(target) !== path.resolve(CACHE_ROOT)) throw new Error("Refusing to delete outside the saved progress folder.");
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

async function confirmDelete(what) {
  line(`  This deletes ${what}. It can't be undone.`);
  line("  Files in the output folder are kept.");
  return /^y(?:es)?$/i.test(await ask("  Type Y and press Enter to delete, or just press Enter to go back: ") ?? "");
}

async function clearOne(name, yes = false) {
  const saved = await describeSaved(path.join(CACHE_ROOT, name));
  if (!saved && !(await savedNames()).includes(name)) {
    line(`  Nothing is saved for ${name.toUpperCase()}.`);
    return false;
  }
  if (!yes && !await confirmDelete(`saved progress for ${name.toUpperCase()}${saved ? `: ${describe(saved)}` : ""}`)) {
    line("  Nothing was deleted.");
    return false;
  }
  await deleteSaved(name);
  line(`  ${green("OK")}   Deleted saved progress for ${name.toUpperCase()}.`);
  return true;
}

async function clearAll(yes = false) {
  const names = await savedNames();
  if (!names.length) {
    line("  Nothing is saved, so there is nothing to delete.");
    return;
  }
  if (!yes && !await confirmDelete(`saved progress for ${plural(names.length, "exam")}: ${names.map((name) => name.toUpperCase()).join(", ")}`)) {
    line("  Nothing was deleted.");
    return;
  }
  for (const name of names) await deleteSaved(name);
  line(`  ${green("OK")}   Deleted saved progress for ${plural(names.length, "exam")}.`);
}

// The menu shown when an exam already has something saved. Null goes back to the main menu.
async function chooseForSaved(code, cacheKey) {
  const saved = await describeSaved(path.join(CACHE_ROOT, cacheKey));
  if (!saved) return {};
  line();
  line(`  ${yellow("FOUND")} ${code}: ${describe(saved)}`);
  if (saved.state === "expired") {
    line("  Saved questions are only reused for 10 days, so this will start again.");
    line();
    return {};
  }
  const complete = saved.state === "complete";
  line();
  line(complete
    ? `     ${yellow("Enter")}  Make the files again from the saved questions`
    : `     ${yellow("Enter")}  Continue and look for the missing questions`);
  if (!complete) line(`     ${yellow("S")}      Save files now from these ${saved.fetched}, no more searching`);
  line(`     ${yellow("N")}      New download from the start (replaces what is saved)`);
  line(`     ${yellow("D")}      Delete this saved progress`);
  line(`     ${yellow("B")}      Back`);
  line();
  for (;;) {
    const answer = await ask("  Your choice: ");
    if (answer === null) return null;
    const choice = answer.toLowerCase();
    line();
    if (choice === "") return {};
    if (choice === "s" && !complete) return { savedOnly: true };
    if (choice === "n") return { refresh: true };
    if (choice === "b") return null;
    if (choice === "d") {
      await clearOne(cacheKey);
      line();
      return null;
    }
    line(`  "${answer}" isn't one of the choices. Press Enter, or type one of the letters above.`);
  }
}

// Resolves to the chosen formats, or null to go back.
async function chooseFormats() {
  line();
  line(`  ${cyan("WHICH FILES DO YOU WANT?")}`);
  line(`     ${yellow("1")}      PDF    Best for reading and printing`);
  line(`     ${yellow("2")}      HTML   Opens in your browser`);
  line(`     ${yellow("3")}      JSON   Raw data, for use in other apps`);
  line(`     ${yellow("Enter")}  All three`);
  line(`     ${yellow("B")}      Back`);
  line();
  line("  For more than one, type the numbers together. Example: 1 3 gives PDF and JSON.");
  for (;;) {
    const answer = await ask("  Your choice: ");
    if (answer === null) return null;
    line();
    if (/^b$/i.test(answer)) return null;
    const formats = answer ? parseFormats(answer) : FORMATS;
    if (formats) {
      line(`  ${green("OK")}   You'll get: ${formatNames(formats)}`);
      return formats;
    }
    line(`  "${answer}" isn't one of the choices. Type 1, 2, or 3, or just press Enter for all three.`);
  }
}

// Resolves to null when the person quits.
async function chooseExam(args) {
  for (;;) {
    line(`  ${dim("Or type a letter:  L = list saved   D = delete saved   H = help   Q = quit")}`);
    const answer = await ask("  Enter exam code: ");
    if (answer === null || /^q$/i.test(answer)) return null;
    if (/^h$/i.test(answer)) {
      line();
      printHelp();
    } else if (/^l$/i.test(answer)) {
      line();
      await printSaved();
    } else if (/^d$/i.test(answer)) {
      line();
      if (await printSaved() || (await savedNames()).length) {
        const target = await ask("  Exam to delete, ALL for everything, or just press Enter to go back: ");
        if (/^all$/i.test(target ?? "")) await clearAll();
        else if (target) await clearOne(cacheKeyFor(target, null));
        line();
      }
    } else {
      let code;
      try {
        code = validateExamCode(answer);
      } catch (error) {
        line(`  ${yellow("OOPS")} ${error.message}`);
        line();
        continue;
      }
      const choice = args.refresh ? { refresh: true } : await chooseForSaved(code, cacheKeyFor(code, args.provider));
      const formats = choice && (args.formats ?? await chooseFormats());
      if (formats) return { code, ...choice, formats };
      line();
    }
  }
}

function parseEvent(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

// Calls onKey with one lowercase key. Raw mode also swallows Ctrl+C, which arrives as "ctrl+c".
function listenForKeys(onKey) {
  const input = process.stdin;
  if (!input.isTTY) return () => {};
  const onData = (chunk) => {
    const keys = chunk.toString("utf8");
    if (keys.includes("\u0003")) onKey("ctrl+c");
    else if (!keys.startsWith("\u001b")) onKey(keys[0].toLowerCase()); // Arrow keys contain letters.
  };
  input.setRawMode(true);
  input.resume();
  input.on("data", onData);
  return () => {
    input.off("data", onData);
    input.setRawMode(false);
    input.pause();
  };
}

// Resolves to { status: "done", data }, { status: "paused" }, or { status: "cancelled" }.
async function runScraper(code, outputDir, { refresh = false, savedOnly = false, provider = null } = {}) {
  const args = [SCRAPER, "--exam", code, "--output-dir", outputDir, "--delay-ms", String(REQUEST_DELAY_MS)];
  if (provider) args.push("--provider", provider);
  if (refresh) args.push("--refresh");
  if (savedOnly) args.push("--saved-only");

  let total = 0;
  let fetched = 0;
  let activePhase = phase(1, "Find exam");
  let fatal = "";
  let mode = "running";
  let canSave = false;
  let confirmation = null;
  const heldEvents = [];
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    windowsHide: true,
    env: { ...process.env, EXAM_PREVIEW_FILE: path.join(outputDir, "checkpoint.json") },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });

  const tell = (message) => {
    if (child.connected) child.send(message, () => {});
  };
  const showKeys = (saveLabel) => {
    canSave = Boolean(saveLabel);
    if (process.stdin.isTTY) keyHint = saveLabel ? `[S ${saveLabel} | P pause | C cancel] ` : "[P pause | C cancel] ";
  };
  const halt = (nextMode) => {
    mode = nextMode;
    keyHint = "";
    tell("pause");
    spin(nextMode === "paused" ? "Pausing and saving your progress..." : "Cancelling...");
    setTimeout(() => child.kill(), 5_000).unref();
  };
  const onKey = (key) => {
    if (key === "ctrl+c") {
      if (mode === "running") halt("paused");
      else child.kill();
      confirmation?.resolve();
      return;
    }
    if (mode !== "running") return;
    if (confirmation) {
      const { resolve } = confirmation;
      confirmation = null;
      if (key === "y") {
        halt("cancelled");
      } else {
        line("  Not cancelled. Carrying on.");
        for (const event of heldEvents.splice(0)) handleEvent(event);
      }
      resolve();
    } else if (key === "s" && canSave) {
      showKeys(null);
      tell("stop");
      spin(`${activePhase} Saving what you have...`);
    } else if (key === "p") {
      halt("paused");
    } else if (key === "c") {
      confirmation = {};
      confirmation.promise = new Promise((resolve) => { confirmation.resolve = resolve; });
      line(`  ${yellow("SURE?")} Cancel and delete the progress for ${code}${fetched ? ` (${plural(fetched, "question")})` : ""}?`);
      line("        Y = yes, delete it.  Any other key = no, carry on.");
    }
  };
  const stopListening = listenForKeys(onKey);
  if (process.stdin.isTTY) printKeys();
  showKeys(null);

  const onEvent = (event) => {
    if (mode !== "running") return;
    if (confirmation) heldEvents.push(event);
    else handleEvent(event);
  };
  const handleEvent = (event) => {
    if (!event) return;
    if (event.event === "discovery_started") spin(`${phase(1, "Find exam")} Looking up ${code}...`);
    else if (event.event === "exam_discovered") {
      total = Number(event.questionCount) || total;
      line(`  ${green("OK")}   ${phase(1, "Find exam")} ${event.title ?? event.exam} (${event.providerDisplayName ?? event.provider})`);
      activePhase = phase(2, "Questions");
      spin(`${activePhase} Preparing questions...`);
    } else if (event.event === "checkpoint_reused") {
      total = Number(event.questionCount) || total;
      fetched = Number(event.fetched) || 0;
      line(`  ${green("OK")}   ${phase(1, "Find exam")} ${event.title ?? event.exam}`);
      activePhase = phase(2, "Questions");
      progress(2, "Questions", fetched, total || fetched, "resumed");
    } else if (event.event === "exam_metadata") {
      total = Number(event.questionCount) || total;
      fetched = Number(event.fetched) || fetched;
      if (!savedOnly) showKeys("save");
      progress(2, "Questions", fetched, total, event.pages ? `page 0/${event.pages}` : "");
    } else if (event.event === "page_parsed") {
      fetched = Number(event.fetched) || fetched;
      progress(2, "Questions", fetched, total, `page ${event.page}/${event.pages}`);
    } else if (event.event === "listing_fallback_started") {
      progress(2, "Questions", fetched, total, "switching to complete question pages");
    } else if (event.event === "detail_fallback_started") {
      fetched = Number(event.fetched) || fetched;
      progress(2, "Questions", fetched, total, `recovering ${event.missing} remaining`);
    } else if (event.event === "detail_fallback_progress") {
      fetched = Number(event.fetched) || fetched;
      progress(2, "Questions", fetched, total, `recovering question ${event.question}`);
    } else if (event.event === "detail_skipped") {
      progress(2, "Questions", fetched, total, event.retriesLeft === undefined ? `misses ${event.misses}/${event.maxMisses}` : `retrying missing, ${event.retriesLeft} left`);
    } else if (event.event === "rate_limit") {
      line(`  ${yellow("WAIT")} The source requested a ${Math.ceil(event.retryAfterMs / 1_000)}s pause; respecting it.`);
      spin(`${activePhase} Waiting before the next request...`);
    } else if (event.event === "retry") {
      if (event.reason === "connection") {
        line(`  ${yellow("WAIT")} Secure connection attempt ${event.attempt}/${event.maxAttempts} timed out; retrying in ${Math.ceil(event.waitMs / 1_000)}s.`);
        spin(`${activePhase} Waiting for the source to accept the connection...`);
      } else {
        line(`  ${yellow("WAIT")} Temporary source error; retrying in ${Math.ceil(event.waitMs / 1_000)}s.`);
        spin(`${activePhase} Trying the same public page again...`);
      }
    } else if (event.event === "partial") {
      showKeys(null);
      fetched = Number(event.fetched) || fetched;
      const why = {
        stopped: "Stopped looking for more",
        saved: "Using your saved progress",
      }[event.reason] ?? "The rest can't be found right now";
      line(`  ${yellow("NOTE")} ${why}. Making your files from ${event.fetched} of ${event.questionCount} questions.`);
      total = fetched;
    } else if (event.event === "images_started") {
      line(`  ${green("OK")}   ${phase(2, "Questions")} ${total} questions ready`);
      activePhase = phase(2, "Images");
      showKeys(event.total ? "skip images" : null);
      spin(`${activePhase} Finalizing study content...`);
    } else if (event.event === "image_progress") {
      if (canSave) progress(2, "Images", event.processed, event.total, "", "img");
    } else if (event.event === "images_abandoned") {
      line(`  ${yellow("WARN")} Images can't be downloaded right now. Skipping the remaining ${event.remaining}.`);
      showKeys(null);
    } else if (event.event === "cache_reused") {
      total = Number(event.questions) || total;
      line(`  ${green("OK")}   ${phase(1, "Find exam")} Exam ready`);
      line(`  ${green("OK")}   ${phase(2, "Questions")} ${event.questions} questions ready`);
    } else if (event.event === "saved") {
      clearLive();
    } else if (event.event === "fatal") {
      fatal = event.error ?? "Scraping failed";
    }
  };

  createLineReader({ input: child.stdout }).on("line", (value) => onEvent(parseEvent(value)));
  createLineReader({ input: child.stderr }).on("line", (value) => {
    const event = parseEvent(value);
    if (event) onEvent(event);
    else if (value.trim()) fatal = value.trim();
  });

  let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
  } finally {
    if (confirmation) await confirmation.promise;
    stopListening();
    keyHint = "";
    clearLive();
  }
  if (mode !== "running") return { status: mode };
  if (exitCode !== 0) throw new Error(fatal || `Scraper stopped with exit code ${exitCode}`);
  return { status: "done", data: JSON.parse(await readFile(path.join(outputDir, "questions.json"), "utf8")) };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cleanProse(value) {
  return String(value ?? "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<img\b[^>]*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|blockquote)>/gi, "\n")
    .replace(/<\/?(?:p|div|span|strong|em|ul|ol|li|table|thead|tbody|tr|th|td|blockquote|code|pre|a)\b[^>]*>/gi, " ")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\\\{/g, "{")
    .replace(/\\\}/g, "}")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

function prose(value) {
  const text = cleanProse(value);
  if (!text || /^\$[0-9a-f]+$/i.test(text)) return "";
  return text
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
}

function list(values, className = "options") {
  const items = (values ?? []).filter((value) => cleanProse(value));
  if (!items.length) return "";
  return `<ul class="${className}">${items.map((value) => `<li>${prose(value)}</li>`).join("")}</ul>`;
}

function collectImages(value, output = new Set()) {
  if (typeof value === "string") {
    for (const match of value.matchAll(/(?:^|[\s("'])((?:assets[\\/])[^\s)"'<>]+\.(?:avif|gif|jpe?g|png|svg|webp))/gi)) {
      output.add(match[1].replaceAll("\\", "/"));
    }
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectImages(item, output));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectImages(item, output));
  }
  return [...output];
}

function renderQuestion(question) {
  const definition = question.definition ?? {};
  const choices = (definition.choices ?? []).map((choice) => {
    if (typeof choice === "string") return choice;
    return `${choice.label ? `${choice.label}. ` : ""}${choice.text ?? choice.value ?? ""}`;
  });
  const blanks = (definition.blanks ?? []).map((blank) => `
    <div class="subquestion">
      <div class="subquestion-title">${escapeHtml(blank.label ?? "Select an answer")}</div>
      ${list(blank.options)}
    </div>`).join("");
  const statements = (definition.statements ?? []).map((statement) => `
    <tr><td>${prose(statement.text ?? statement.label)}</td><td>${escapeHtml((definition.columns ?? []).join(" / "))}</td></tr>`).join("");
  const slots = (definition.slots ?? []).map((slot) => slot.label ?? slot.group).filter(Boolean);
  const images = collectImages(definition).map((source) => `
    <figure><img src="${escapeHtml(source)}" alt="Question ${question.number} diagram"><figcaption>Question ${question.number} diagram</figcaption></figure>`).join("");
  const group = definition.group?.content ? `
    <aside class="scenario">
      <strong>${escapeHtml(definition.group.title || "Scenario")}</strong>
      ${prose(definition.group.content)}
    </aside>` : "";
  const explanation = prose(definition.explanation);

  return `
  <article class="question">
    <div class="question-head">
      <span class="number">Question ${question.number}</span>
      <span class="topic">${escapeHtml(question.topic ?? "Other")}</span>
      <span class="type">${escapeHtml(String(question.type ?? "question").replaceAll("_", " "))}</span>
    </div>
    ${group}
    <div class="stem">${prose(definition.stemRaw ?? definition.stem ?? "")}</div>
    ${choices.length ? list(choices) : ""}
    ${blanks}
    ${statements ? `<table><thead><tr><th>Statement</th><th>Options</th></tr></thead><tbody>${statements}</tbody></table>` : ""}
    ${slots.length ? `<div class="subquestion"><div class="subquestion-title">Match each item</div>${list(slots)}${definition.items?.length ? `<div class="choice-pool"><strong>Available choices:</strong> ${escapeHtml(definition.items.join(" | "))}</div>` : ""}</div>` : ""}
    ${definition.template ? `<div class="template">${prose(definition.template)}</div>` : ""}
    ${images}
    <section class="answer"><strong>Correct answer${question.answers?.length === 1 ? "" : "s"}</strong>${list(question.answers, "answers")}</section>
    ${explanation ? `<section class="explanation"><strong>Explanation</strong>${explanation}</section>` : ""}
  </article>`;
}

export function buildHtml(data, code) {
  const questions = Array.isArray(data.questions) ? data.questions : [];
  const generated = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short" }).format(new Date());
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(data.title ?? code)}</title>
<style>
  @page {
    size: A4;
    margin: 14mm;
    @bottom-center {
      content: "Page " counter(page) " of " counter(pages);
      color: #475569;
      font: 7pt Arial, "Segoe UI", sans-serif;
    }
  }
  * { box-sizing: border-box; }
  body { width: 182mm; margin: 0; color: #172033; font: 10.5pt/1.45 Arial, "Segoe UI", sans-serif; background: white; overflow-wrap: anywhere; }
  .page-header, .page-footer { position: fixed; left: 0; right: 0; z-index: 10; color: #475569; font-family: Arial, "Segoe UI", sans-serif; }
  .page-header { top: 0; display: grid; grid-template-columns: minmax(44mm, 1fr) minmax(0, 2fr); gap: 6mm; align-items: start; font-size: 6.8pt; line-height: 1.2; }
  .page-header .created { white-space: nowrap; }
  .page-header .exam-name { color: #172033; font-weight: 700; text-align: right; overflow-wrap: anywhere; }
  .page-footer { bottom: 0; display: grid; grid-template-columns: minmax(0, 1fr) 26mm minmax(0, 1fr); gap: 2.5mm; align-items: end; font-size: 6.3pt; line-height: 1.15; }
  .page-footer a { color: #0e7490; text-decoration: none; overflow-wrap: anywhere; }
  .page-footer .owner { color: #475569; text-align: right; }
  .pdf-content { padding: 8mm 0; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  .cover { min-height: 253mm; display: flex; flex-direction: column; justify-content: center; padding: 18mm; color: white; background: linear-gradient(145deg, #12233f, #155e75 65%, #0891b2); page-break-after: always; }
  .cover .eyebrow { color: #a5f3fc; font-size: 11pt; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
  .cover h1 { margin: 8mm 0 4mm; font-size: 30pt; line-height: 1.08; }
  .cover .code { display: inline-block; width: fit-content; padding: 2.5mm 4mm; border: 1px solid rgba(255,255,255,.45); border-radius: 3mm; font-size: 15pt; font-weight: 700; }
  .cover .meta { margin-top: 12mm; display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 4mm; }
  .cover .meta div { padding: 4mm; border-radius: 3mm; background: rgba(255,255,255,.12); }
  .cover .brand { margin-top: auto; display: flex; flex-wrap: wrap; gap: 2mm 4mm; color: #cffafe; font-size: 9pt; }
  .cover .brand a { color: white; font-weight: 700; text-decoration: none; }
  .question { padding: 0 0 8mm; margin: 0 0 8mm; border-bottom: 1px solid #cbd5e1; break-inside: avoid-page; page-break-inside: avoid; }
  .question > *, .question li, .question tr { break-inside: avoid-page; page-break-inside: avoid; }
  .question p { orphans: 3; widows: 3; }
  .question.compact { line-height: 1.22; padding-bottom: 2mm; margin-bottom: 2mm; }
  .question.compact .question-head { margin-bottom: 1.5mm; }
  .question.compact p { margin: .6mm 0; }
  .question.compact ul.options { margin: .8mm 0; }
  .question.compact ul.options li { margin: .5mm 0; padding: .8mm 1.5mm; }
  .question.compact .subquestion { margin: .8mm 0; }
  .question.compact .answer, .question.compact .explanation, .question.compact .scenario { margin-top: 1.2mm; padding: 2mm; }
  .question.compact .answer ul { margin-top: .5mm; }
  .question.compact img { max-height: 120mm; }
  .question-head { display: flex; align-items: center; gap: 2.5mm; margin-bottom: 4mm; break-after: avoid; }
  .number { color: #0e7490; font-size: 15pt; font-weight: 800; }
  .topic, .type { padding: 1.2mm 2.5mm; border-radius: 99px; background: #ecfeff; color: #155e75; font-size: 8.5pt; font-weight: 700; }
  .type { margin-left: auto; background: #f1f5f9; color: #475569; text-transform: capitalize; }
  .stem > p:first-child { margin-top: 0; }
  p { margin: 2.2mm 0; }
  ul.options { list-style: none; padding: 0; margin: 3mm 0; }
  ul.options li { margin: 2mm 0; padding: 2.5mm 3mm; border: 1px solid #dbe4ee; border-radius: 2.5mm; background: #f8fafc; }
  ul.options li p, ul.answers li p { margin: 0; }
  .subquestion { margin: 3mm 0; }
  .subquestion-title { font-weight: 700; }
  .choice-pool { margin-top: 2mm; padding: 2.5mm; background: #f8fafc; border-radius: 2mm; }
  .answer, .explanation, .scenario { margin-top: 4mm; padding: 4mm; border-radius: 3mm; break-inside: avoid; }
  .answer { border-left: 4px solid #16a34a; background: #f0fdf4; color: #14532d; }
  .answer ul { margin: 2mm 0 0; padding-left: 5mm; }
  .explanation { border-left: 4px solid #0284c7; background: #f0f9ff; color: #0c4a6e; }
  .scenario { border-left: 4px solid #7c3aed; background: #f5f3ff; color: #4c1d95; }
  table { width: 100%; margin: 3mm 0; border-collapse: collapse; break-inside: avoid; }
  th, td { padding: 2.5mm; border: 1px solid #cbd5e1; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; }
  figure { margin: 4mm 0; text-align: center; break-inside: avoid; }
  img { display: block; max-width: 100%; max-height: 170mm; margin: 0 auto; object-fit: contain; }
  figcaption { margin-top: 1.5mm; color: #64748b; font-size: 8pt; }
  .template { padding: 3mm; border: 1px dashed #94a3b8; white-space: pre-wrap; }
  @media print { .question { break-before: auto; } }
  @media screen {
    body { margin: 8mm auto; }
    .page-header, .page-footer { position: static; margin-bottom: 4mm; }
    .cover { min-height: 0; margin-bottom: 10mm; }
  }
</style></head><body>
<header class="page-header">
  <time class="created">${escapeHtml(generated)}</time>
  <span class="exam-name">${escapeHtml(data.title ?? code)}</span>
</header>
<footer class="page-footer">
  <a href="https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE">https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE</a>
  <span aria-hidden="true"></span>
  <a class="owner" href="https://swarnava.dev">Swarnava Dutta (https://swarnava.dev)</a>
</footer>
<main class="pdf-content">
<section class="cover">
  <div class="eyebrow">Certification Exam Questions</div>
  <h1>${escapeHtml(data.title ?? code)}</h1>
  <div class="code">${escapeHtml(code)}</div>
  <div class="meta">
    <div><strong>${escapeHtml(data.provider ?? "Unknown")}</strong><br>Provider</div>
    <div><strong>${questions.length}${data.declaredQuestionCount > questions.length ? ` of ${data.declaredQuestionCount}` : ""}</strong><br>Questions</div>
    <div><strong>Included</strong><br>Answers &amp; explanations</div>
    <div><strong>${escapeHtml(generated)}</strong><br>PDF generated</div>
  </div>
  <div class="brand">
    <span>Created by <a href="https://swarnava.dev">Swarnava Dutta</a></span>
    <span>Don’t forget to <a href="https://github.com/swarnava-dutta/Certification-Exams-Dumps-FREE">star the GitHub repo</a></span>
  </div>
</section>
${questions.map(renderQuestion).join("\n")}
</main>
<script>
  addEventListener("load", () => {
    const printableHeight = 244 * 96 / 25.4;
    for (const question of document.querySelectorAll(".question")) {
      if (question.getBoundingClientRect().height <= printableHeight) continue;
      question.classList.add("compact");
      if (question.getBoundingClientRect().height <= printableHeight) continue;
      let low = 0.25;
      let high = 1;
      question.style.zoom = String(low);
      if (question.getBoundingClientRect().height > printableHeight) {
        low *= printableHeight / question.getBoundingClientRect().height * 0.98;
      }
      for (let step = 0; step < 12; step += 1) {
        const middle = (low + high) / 2;
        question.style.zoom = String(middle);
        if (question.getBoundingClientRect().height <= printableHeight) low = middle;
        else high = middle;
      }
      question.style.zoom = (low * 0.995).toFixed(4);
      question.dataset.pdfScale = question.style.zoom;
    }
  });
</script>
</body></html>`;
}

async function firstExisting(paths) {
  for (const filename of paths) {
    try {
      await access(filename);
      return filename;
    } catch {
      // Try the next installed browser.
    }
  }
  return null;
}

export async function renderPdf(htmlPath, pdfPath) {
  const browser = process.env.EXAM_BROWSER_PATH || process.env.BROWSER_PATH || await firstExisting([
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ...(process.env.LOCALAPPDATA ? [
      path.join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
    ] : []),
  ]);
  if (!browser) throw new Error("Microsoft Edge or Google Chrome is required to create the PDF.");

  const profileDir = await mkdtemp(path.join(os.tmpdir(), "exam-pdf-"));
  const temporaryPdfPath = path.join(
    path.dirname(pdfPath),
    `.${path.basename(pdfPath, path.extname(pdfPath))}-${process.pid}-${Date.now()}.pdf`,
  );
  try {
    const args = [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--allow-file-access-from-files",
      `--user-data-dir=${profileDir}`,
      `--print-to-pdf=${temporaryPdfPath}`,
      "--no-pdf-header-footer",
      pathToFileURL(htmlPath).href,
    ];
    const child = spawn(browser, args, { windowsHide: true, stdio: "ignore" });
    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    if (exitCode !== 0) throw new Error(`PDF renderer stopped with exit code ${exitCode}`);
    const pdf = await stat(temporaryPdfPath);
    if (pdf.size < 1_000) throw new Error("The PDF renderer produced an empty file.");
    await rename(temporaryPdfPath, pdfPath);
  } finally {
    const resolvedProfile = path.resolve(profileDir);
    if (resolvedProfile.startsWith(path.resolve(os.tmpdir()) + path.sep)) {
      await rm(resolvedProfile, { recursive: true, force: true }).catch(() => {});
    }
    await rm(temporaryPdfPath, { force: true }).catch(() => {});
  }
}

// Embeds the diagrams so the HTML file still shows them after it is moved or shared.
export async function embedImages(html, baseDir) {
  const types = { ".avif": "avif", ".gif": "gif", ".jpg": "jpeg", ".jpeg": "jpeg", ".png": "png", ".svg": "svg+xml", ".webp": "webp" };
  const sources = new Set([...html.matchAll(/<img src="(assets\/[^"]+)"/g)].map((match) => match[1]));
  const embedded = new Map();
  for (const source of sources) {
    const type = types[path.extname(source).toLowerCase()];
    const data = type ? await readFile(path.join(baseDir, source)).catch(() => null) : null;
    if (data) embedded.set(source, `data:image/${type};base64,${data.toString("base64")}`);
  }
  return html.replace(/<img src="(assets\/[^"]+)"/g, (tag, source) => (embedded.has(source) ? `<img src="${embedded.get(source)}"` : tag));
}

function safeFilename(value) {
  return String(value).replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 140);
}

// JSON and HTML are written first, so they survive a PDF failure.
async function writeFiles(data, code, cacheDir, formats) {
  const incomplete = data.questions.filter((question) => !question.answers?.length || !cleanProse(question.definition?.stemRaw));
  const partial = Number(data.declaredQuestionCount) > data.questions.length;
  if (partial && incomplete.length) {
    data.questions = data.questions.filter((question) => !incomplete.includes(question));
    line(`  ${yellow("WARN")} Left out ${incomplete.length} with no text or answer: ${incomplete.map((question) => question.number).join(", ")}`);
    if (!data.questions.length) throw new Error("None of the fetched questions has both text and an answer.");
  } else if (incomplete.length) {
    throw new Error(`Refusing to make incomplete files: ${incomplete.length} question${incomplete.length === 1 ? " is" : "s are"} missing text or answers.`);
  }

  spin(`${phase(3, "Files")} Writing your files...`);
  const outputDir = path.join(OUTPUT_ROOT, code);
  const base = path.join(outputDir, `${safeFilename(code)}${partial ? "-partial" : ""}`);
  await mkdir(outputDir, { recursive: true });
  // Only the JSON points at separate image files. The PDF and HTML have them built in.
  const assets = formats.includes("json") ? collectImages(data.questions.map((question) => question.definition)) : [];
  if (assets.length) await mkdir(path.join(outputDir, "assets"), { recursive: true });
  for (const asset of assets) {
    await copyFile(path.join(cacheDir, asset), path.join(outputDir, asset)).catch(() => {});
  }
  if (formats.includes("json")) await writeFile(`${base}.json`, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  const html = buildHtml(data, code);
  if (formats.includes("html")) await writeFile(`${base}.html`, await embedImages(html, cacheDir), "utf8");

  if (formats.includes("pdf")) {
    spin(`${phase(3, "Files")} Formatting the A4 PDF...`);
    const printPath = path.join(cacheDir, ".print.html");
    await writeFile(printPath, html, "utf8");
    try {
      await renderPdf(printPath, `${base}.pdf`);
    } catch (error) {
      const ready = formats.filter((format) => format !== "pdf");
      throw new Error(`The PDF could not be made: ${error.message}\n        If it is open in another program, close it and try again.${ready.length ? `\n        Already saved in ${outputDir}: ${formatNames(ready)}` : ""}`);
    } finally {
      await rm(printPath, { force: true });
    }
  }
  // An incomplete run keeps its checkpoint so the next run can pick up what is missing.
  if (!partial && !data.missingImages) await rm(path.join(cacheDir, "checkpoint.json"), { force: true });
  return { partial, base };
}

// Cancelling drops this download, but not a finished copy from before it.
async function discardProgress(cacheKey) {
  const cacheDir = path.join(CACHE_ROOT, cacheKey);
  if ((await describeSaved(cacheDir))?.state === "complete") await rm(path.join(cacheDir, "checkpoint.json"), { force: true });
  else await deleteSaved(cacheKey);
}

async function chooseAfterError(saved) {
  line();
  line(`  Your progress is safe: ${saved.fetched} of ${saved.total} questions are saved. What now?`);
  line();
  line(`     ${yellow("R")}      Retry now`);
  line(`     ${yellow("S")}      Save files from these ${saved.fetched}, no more searching`);
  line(`     ${yellow("Enter")}  Stop here and continue another time`);
  line();
  for (;;) {
    const answer = await ask("  Your choice: ");
    line();
    if (!answer) return null;
    if (/^r$/i.test(answer)) return { savedOnly: false };
    if (/^s$/i.test(answer)) return { savedOnly: true };
    line(`  "${answer}" isn't one of the choices. Type R or S, or just press Enter.`);
  }
}

async function runExam(code, { provider, refresh = false, savedOnly = false, formats }) {
  formats ??= FORMATS;
  const startedAt = Date.now();
  const cacheKey = cacheKeyFor(code, provider);
  const cacheDir = path.join(CACHE_ROOT, cacheKey);
  await mkdir(cacheDir, { recursive: true });
  line(`  Gentle mode: one request at a time, at least ${REQUEST_DELAY_MS / 1_000}s apart.`);
  line();

  let result;
  while (!result) {
    try {
      result = await runScraper(code, cacheDir, { provider, refresh, savedOnly });
    } catch (error) {
      const saved = await describeSaved(cacheDir);
      if (saved?.state !== "progress") {
        if (!saved) await deleteSaved(cacheKey);
        throw error;
      }
      line(`  ${red("ERROR")} ${error.message}`);
      process.exitCode = 1;
      if (!process.stdin.isTTY || process.env.EXAM_PDF_NO_PAUSE) {
        line(`  ${saved.fetched} of ${saved.total} questions are saved. Run the same code again to continue, or add --save-now.`);
        return;
      }
      const choice = await chooseAfterError(saved);
      if (!choice) {
        line(`  Stopped. To continue later, run start.bat and enter ${code}.`);
        return;
      }
      process.exitCode = 0;
      refresh = false;
      savedOnly = choice.savedOnly;
    }
  }

  if (result.status === "cancelled") {
    await discardProgress(cacheKey);
    line(`  ${green("OK")}   Cancelled. The progress for ${code} was deleted and no files were made.`);
    return;
  }
  if (result.status === "paused") {
    const saved = await describeSaved(cacheDir);
    if (!saved) {
      await deleteSaved(cacheKey);
      line("  Stopped before any questions were downloaded, so there is nothing to continue.");
      return;
    }
    line(`  ${green("PAUSED")} ${saved.fetched} of ${saved.total} questions are saved. You can close this window.`);
    line(`  To continue, run start.bat and enter ${code}. Progress is kept for 10 days.`);
    return;
  }

  const { data } = result;
  const { partial, base } = await writeFiles(data, code, cacheDir, formats);
  line(`  ${green("OK")}   ${phase(3, "Files")} ${formatNames(formats)} saved`);
  if (data.missingImages) line(`  ${yellow("WARN")} ${plural(data.missingImages, "image")} could not be included. Run ${code} again to retry.`);
  line(`  ${green("DONE")} ${data.questions.length}${partial ? ` of ${data.declaredQuestionCount}` : ""} questions | ${duration(Date.now() - startedAt)}`);
  line();
  for (const extension of formats) line(`  ${extension.toUpperCase().padEnd(5)} ${cyan(`${base}.${extension}`)}`);
  line();
  line(`  ${formats.length > 1 ? "Your files are ready. Open one" : "Your file is ready. Open it"} and start studying.`);
  if (partial) line(`  To look for the missing questions later, run start.bat and enter ${code} again.`);
}

async function main() {
  printHeader();
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return printHelp();
  if (args.action === "list") return void await printSaved();
  if (args.action === "clear-all") return clearAll(args.yes);
  if (args.code) {
    const code = validateExamCode(args.code);
    if (args.action === "clear") return void await clearOne(cacheKeyFor(code, args.provider), args.yes);
    return runExam(code, { ...args, savedOnly: args.action === "save" });
  }
  if (process.stdin.isTTY) printInstructions();
  const choice = await chooseExam(args);
  if (!choice) {
    line("  Goodbye.");
    return;
  }
  await runExam(choice.code, { provider: args.provider, refresh: choice.refresh, savedOnly: choice.savedOnly, formats: choice.formats });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    clearLive();
    line(`  ${red("ERROR")} ${error.message}`);
    process.exitCode = 1;
  });
}
