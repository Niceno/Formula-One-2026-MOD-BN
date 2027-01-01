"use strict";
const PYODIDE_VERSION = "314.0.4";
const PYODIDE_ROOT = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
// A file: page can run a classic script but cannot fetch its sibling files.
const LOCAL_PAGE = location.protocol === "file:";
const PROJECT_ROOT = LOCAL_PAGE
  ? "https://raw.githubusercontent.com/Niceno/Formula-One-2026-MOD-BN/main/"
  : new URL(".", document.baseURI).href;
const BASE_SNAPSHOT = "F1-2026-MOD-BN.sna";
const SUPPLIED_SEASONS = new Set(["1984", "1985", "1986", "1987", "1988", "1989", "1990", "1991", "1992", "1993", "2020"]);
const INPUT_KINDS = ["teams", "drivers", "sponsors", "races", "colours"];

const form = document.querySelector("#builder-form");
const preset = document.querySelector("#season-preset");
const customInputs = document.querySelector("#custom-inputs");
const yearInput = document.querySelector("#year");
const suffixInput = document.querySelector("#suffix");
const buildButton = document.querySelector("#build-button");
const playButton = document.querySelector("#play-button");
const player = document.querySelector("#player");
const screenHost = document.querySelector("#screen");
const fullGame = document.querySelector("#full-game");
const playerState = document.querySelector("#player-state");
const status = document.querySelector("#status");
const statusText = document.querySelector("#status-text");

const fileInputs = {
  teams: document.querySelector("#teams-file"),
  drivers: document.querySelector("#drivers-file"),
  sponsors: document.querySelector("#sponsors-file"),
  races: document.querySelector("#races-file"),
  colours: document.querySelector("#colours-file"),
};

let pyodide;
let baseSnapshot;
let engineReady = false;

function setStatus(message, state = "busy") {
  status.dataset.state = state;
  statusText.textContent = message;
}

function safeSuffix(value) {
  const suffix = value.trim();
  if (!suffix) {
    throw new Error("Please provide an output-name suffix.");
  }
  if (suffix.includes("/") || suffix.includes("\\") || suffix === "." || suffix === "..") {
    throw new Error("The output-name suffix cannot contain a slash.");
  }
  return suffix;
}

function updateSeasonFields() {
  const selected = preset.value;
  customInputs.hidden = selected !== "custom";

  if (SUPPLIED_SEASONS.has(selected)) {
    suffixInput.value = `Season-${selected}`;
  } else if (selected === "base") {
    suffixInput.value = "Custom";
  } else if (!suffixInput.value || /^Season-\d{4}$/.test(suffixInput.value)) {
    suffixInput.value = "Custom";
  }
}

async function fetchRequired(url, kind = "text") {
  const response = await fetch(new URL(url, PROJECT_ROOT), {
    signal: AbortSignal.timeout(45000),
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) {
    throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  }
  return kind === "bytes" ? new Uint8Array(await response.arrayBuffer()) : response.text();
}

async function initialiseEngine() {
  const stalled = setTimeout(() => {
    setStatus("Still loading. Check your internet connection and access to jsDelivr and GitHub.");
  }, 20000);
  try {
    setStatus("Loading the Python engine…");
    const [{ loadPyodide }, tweakSource, snapshot] = await Promise.all([
      import(`${PYODIDE_ROOT}pyodide.mjs`),
      fetchRequired("Tweak-F1.py"),
      fetchRequired(BASE_SNAPSHOT, "bytes"),
    ]);

    pyodide = await loadPyodide({ indexURL: PYODIDE_ROOT });
    baseSnapshot = snapshot;

    pyodide.FS.mkdirTree("/work");
    pyodide.FS.writeFile("/work/Tweak-F1.py", tweakSource, { encoding: "utf8" });
    pyodide.FS.writeFile(`/work/${BASE_SNAPSHOT}`, baseSnapshot);

    await pyodide.runPythonAsync(`
import importlib.util
import sys

spec = importlib.util.spec_from_file_location("tweak_f1", "/work/Tweak-F1.py")
tweak_f1 = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = tweak_f1
spec.loader.exec_module(tweak_f1)
    `);

    engineReady = true;
    buildButton.disabled = false;
    playButton.disabled = LOCAL_PAGE;
    setStatus("Ready — choose your options and create the snapshot.", "ready");
  } catch (error) {
    console.error(error);
    setStatus(`Could not start. Check your connection and reload. ${error.message}`, "error");
  } finally {
    clearTimeout(stalled);
  }
}

async function writeInput(path, source) {
  let contents;
  if (source instanceof File) {
    contents = new Uint8Array(await source.arrayBuffer());
  } else {
    contents = new TextEncoder().encode(await fetchRequired(source));
  }
  pyodide.FS.writeFile(path, contents);
}

async function prepareInputs(selected) {
  const paths = {};

  if (SUPPLIED_SEASONS.has(selected)) {
    for (const kind of INPUT_KINDS) {
      const spelling = kind === "colours" ? "colors" : kind;
      const path = `/work/${kind}.txt`;
      await writeInput(path, `Inputs/${spelling}_${selected}.txt`);
      paths[kind] = path;
    }
    return paths;
  }

  if (selected === "custom") {
    for (const kind of INPUT_KINDS) {
      const file = fileInputs[kind].files[0];
      if (file) {
        const path = `/work/${kind}.txt`;
        await writeInput(path, file);
        paths[kind] = path;
      }
    }
  }

  return paths;
}

function downloadSnapshot(filename, data) {
  const blob = new Blob([data], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function hasCustomSelection(paths, config) {
  return Boolean(
    Object.keys(paths).length
    || config.year
    || config.doubleStartingMoney
    || config.automaticHumanPitStops
    || config.randomIncidents
  );
}

// Use one player frame per session so exit also releases keyboard and sound.
function playSeason(filename, bytes) {
  const frame = document.createElement("iframe");
  frame.title = "Formula One · ZX Spectrum 48K";
  frame.allow = "autoplay; fullscreen";

  const zoom = Math.min(innerWidth, innerHeight * 1.33) >= 680 ? 2 : 1;
  frame.width = 320 * zoom;
  frame.height = 240 * zoom;
  frame.style.border = "0";
  frame.style.maxWidth = "100%";
  const end = document.querySelector("#close-game");
  const label = document.querySelector("#playing");
  label.textContent = filename.replace(/\.sna$/i, "");
  playerState.textContent = "Starting JSSpeccy…";
  fullGame.disabled = true;
  let timer;
  function failed() {
    clearTimeout(timer);
    playerState.textContent = "Could not start JSSpeccy. Return to retry or download.";
    frame.remove();
    fullGame.disabled = true;
  }
  player.oncancel = event => event.preventDefault();
  end.onclick = () => player.close();
  player.onclose = () => {
    clearTimeout(timer);
    frame.remove();
    fullGame.onclick = null;
    player.onclose = null;
    playButton.focus();
  };
  frame.onload = () => {
    if (!player.open || !frame.isConnected) return;
    try {
      const win = frame.contentWindow;
      const emu = win.launchSeason(bytes, zoom, failed);
      fullGame.onclick = async () => {
        try {
          await frame.requestFullscreen();
          win.document.querySelector("#emu > div").focus();
        } catch {
          playerState.textContent = "Full screen unavailable. Click the game to continue.";
        }
      };
      emu.onReady(() => {
        if (!frame.isConnected) return;
        clearTimeout(timer);
        fullGame.disabled = !document.fullscreenEnabled;
        playerState.textContent = "Click the screen to focus the keyboard.";
        win.focus();
      });
    } catch (error) {
      console.error(error);
      failed();
    }
  };
  timer = setTimeout(failed, 30000);
  frame.src = "Spectrum-Player.html";
  player.showModal();
  screenHost.replaceChildren(frame);
}

async function buildSnapshot(event) {
  event.preventDefault();
  if (!engineReady || buildButton.disabled || player.open) {
    return;
  }

  const play = event.submitter === playButton && !LOCAL_PAGE;
  buildButton.disabled = playButton.disabled = true;
  setStatus("Preparing the season files…");

  try {
    const selected = preset.value;
    const suffix = play ? "Preview" : safeSuffix(suffixInput.value);
    const paths = await prepareInputs(selected);
    const year = SUPPLIED_SEASONS.has(selected)
      ? Number(selected)
      : (selected === "custom" && yearInput.value ? Number(yearInput.value) : null);

    if (year !== null && (!Number.isInteger(year) || year < 1000 || year > 9999)) {
      throw new Error("The starting year must contain four digits.");
    }

    const config = {
      source: `/work/${BASE_SNAPSHOT}`,
      suffix,
      year,
      paths,
      doubleStartingMoney: document.querySelector("#double-money").checked,
      automaticHumanPitStops: document.querySelector("#automatic-pits").checked,
      randomIncidents: document.querySelector("#incident-rate").value || null,
    };

    if (selected === "base" && !hasCustomSelection(paths, config)) {
      throw new Error("Choose a supplied/custom season or at least one gameplay adjustment.");
    }

    pyodide.globals.set("builder_config_json", JSON.stringify(config));
    setStatus("Patching and verifying the snapshot…");

    const outputPathProxy = await pyodide.runPythonAsync(`
import json
from pathlib import Path

config = json.loads(builder_config_json)
source_path = Path(config["source"])
source = source_path.read_bytes()
if len(source) != tweak_f1.SNA_SIZE:
  raise ValueError(
    f"{source_path.name}: found {len(source)} bytes; "
    f"expected a {tweak_f1.SNA_SIZE}-byte 48K SNA"
  )

paths = config["paths"]
teams = tweak_f1.read_names(Path(paths["teams"]), 6, 8, "team") if "teams" in paths else []
drivers = tweak_f1.read_names(Path(paths["drivers"]), 24, 10, "driver") if "drivers" in paths else []
sponsors = tweak_f1.read_names(Path(paths["sponsors"]), 13, 12, "sponsor") if "sponsors" in paths else []
races = tweak_f1.read_races(Path(paths["races"])) if "races" in paths else []
colours = tweak_f1.read_colours(Path(paths["colours"])) if "colours" in paths else []

variant = tweak_f1.make_variant(
  source,
  teams,
  drivers,
  sponsors,
  colours,
  config["year"],
  races,
  config["doubleStartingMoney"],
  config["automaticHumanPitStops"],
  config["randomIncidents"],
)

suffix = tweak_f1.valid_suffix(config["suffix"])
output_path = Path("/work") / f"{source_path.stem}-{suffix}.sna"
output_path.write_bytes(variant)
str(output_path)
    `);

    const outputPath = outputPathProxy.toString();
    outputPathProxy.destroy?.();
    const output = pyodide.FS.readFile(outputPath);
    const filename = outputPath.split("/").pop();
    if (play) {
      playSeason("Formula One · " + (year || "Base season"), output);
      setStatus("Ready to play or download another season.", "ready");
      return;
    }
    downloadSnapshot(filename, output);
    setStatus(`Created ${filename}. Your download should begin now.`, "success");
  } catch (error) {
    console.error(error);
    const lines = (error.message || String(error))
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const message = lines.at(-1) || String(error);
    setStatus(`Could not create the snapshot: ${message}`, "error");
  } finally {
    buildButton.disabled = !engineReady;
    playButton.disabled = LOCAL_PAGE || !engineReady;
  }
}

if (LOCAL_PAGE) {
  playButton.hidden = true;
  document.querySelector("#local-play").hidden = false;
  const note = document.createElement("p");
  note.className = "section-copy";
  note.textContent = "Local preview uses the published GitHub presets. Choose Custom files to use your own edits.";
  preset.closest("label").after(note);
}
preset.addEventListener("change", updateSeasonFields);
form.addEventListener("submit", buildSnapshot);
updateSeasonFields();
initialiseEngine();
