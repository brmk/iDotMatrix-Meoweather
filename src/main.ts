import './logger.js';

import { config } from './config.js';
import { controlState } from './control-state.js';
import { startControlServer } from './control.js';
import { loadCustomization } from './customization/index.js';
import { advancePet, makePetContext, type PetContext } from './pet/index.js';
import { drawPet, formatClock, PET_Y_WALK, pixelsToPng, renderAnimation, type AnimationFrame, type PetState } from './render/index.js';
import { initActiveFromCustomization } from './render/pet/active.js';
import { loadRuntimeConfig } from './runtime-config.js';
import { hourOfDay, inHourWindow, parseHourOfDay } from './time-of-day.js';
import { sendToPanel } from './transport/index.js';
import { fetchWeather } from './weather/index.js';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const WEATHER_REFRESH_MS = 10 * 60 * 1000;
// Display tick rate — how often a frame is sent to the panel.
const PET_TICK_MS = 50;
// Pet advances once every N display ticks so its visual speed stays the same as before.
const PET_ADVANCE_EVERY_N_TICKS = 2;

// ---- Pet state machine ----

const pet: PetState = {
  x: 0,
  facingRight: true,
  behavior: 'walk',
  walkFrame: 0,
  behaviorFrame: 0,
  tailPhase: 0,
  isDay: true,
  eyesClosed: false,
  perchY: PET_Y_WALK,
  pukeItems: [],
  pooItems: [],
};

const petCtx: PetContext = makePetContext();

controlState.pet = pet;
controlState.petCtx = petCtx;

// Apply persisted runtime settings (overrides config defaults).
const runtimeCfg = loadRuntimeConfig();
if (runtimeCfg.brightness) controlState.brightness = runtimeCfg.brightness;
if (runtimeCfg.nightHours !== undefined) controlState.nightHours = runtimeCfg.nightHours ?? null;
if (runtimeCfg.powerSchedule !== undefined) {
  const ps = runtimeCfg.powerSchedule;
  const offFrom = ps ? parseHourOfDay(ps.offFrom) : null;
  const offTo = ps ? parseHourOfDay(ps.offTo) : null;
  controlState.powerSchedule = offFrom !== null && offTo !== null ? { offFrom, offTo } : null;
}

// ---- Helpers ----

// Reusable working buffer for per-frame pet compositing.
const WORK_BUF = new Uint8Array(32 * 32 * 3);

function pushFrame(b64: string): void {
  controlState.currentFrame = b64;
  for (const sub of controlState.frameSubs) {
    try {
      sub(b64);
    } catch {
      /* subscriber disconnected */
    }
  }
}

function isInOffWindow(): boolean {
  const ps = controlState.powerSchedule;
  if (!ps) return false;
  return inHourWindow(ps.offFrom, ps.offTo, hourOfDay());
}

function resolveIsDay(apiIsDay: boolean): boolean {
  const nh = controlState.nightHours;
  if (!nh) return apiIsDay;
  const hour = new Date().getHours();
  const isNightHour = nh.from <= nh.to ? hour >= nh.from && hour < nh.to : hour >= nh.from || hour < nh.to;
  return !isNightHour;
}

function applyBehaviorOverride(): void {
  if (!controlState.behaviorOverride) return;
  const { behavior, dur } = controlState.behaviorOverride;
  pet.behavior = behavior;
  pet.behaviorFrame = 0;
  petCtx.behaviorDur = dur;
  if (behavior === 'perch') pet.perchY = PET_Y_WALK;
  controlState.behaviorOverride = null;
}

/** Clock for the bottom line, or undefined to show the temperature alone. */
function clockText(now: number): string | undefined {
  return config.showClock ? formatClock(new Date(now)) : undefined;
}

// ---- Main loop ----

async function run(): Promise<void> {
  initActiveFromCustomization(loadCustomization());
  startControlServer();

  console.log(`Starting — sidecar ${config.sidecarUrl}`);

  let snapshot = await fetchWeather();
  controlState.snapshot = snapshot;
  let frames: AnimationFrame[] = renderAnimation(snapshot);
  let framesClock: string | undefined; // clock the current frames were rendered with
  let frameIdx = 0;
  let lastFetch = Date.now();
  let lastWeatherFrame = Date.now();
  let matrixOff = false;
  let displayTick = 0; // counts display ticks; pet advances every PET_ADVANCE_EVERY_N_TICKS

  console.log(
    `[${new Date().toISOString()}] weather code=${snapshot.weatherCode} temp=${snapshot.temperature}°C isDay=${snapshot.isDay} — ${frames.length} animation frames`,
  );

  while (true) {
    if (Date.now() - lastFetch >= WEATHER_REFRESH_MS) {
      try {
        snapshot = await fetchWeather();
        controlState.snapshot = snapshot;
        frames = renderAnimation(snapshot);
        framesClock = undefined;
        frameIdx = 0;
        lastWeatherFrame = Date.now();
        lastFetch = Date.now();
        console.log(`[${new Date().toISOString()}] weather refreshed: code=${snapshot.weatherCode} temp=${snapshot.temperature}°C isDay=${snapshot.isDay}`);
      } catch (err) {
        console.error('weather fetch failed, keeping previous data:', err);
      }
    }

    if (isInOffWindow()) {
      if (!matrixOff) {
        matrixOff = true;
        console.log(`[${new Date().toISOString()}] power schedule: matrix off`);
      }
      const black = pixelsToPng(new Uint8Array(32 * 32 * 3));
      pushFrame(black.toString('base64'));
      try {
        await sendToPanel(black, 0);
      } catch {
        /* matrix may not be connected */
      }
      await sleep(30_000);
      continue;
    }

    if (matrixOff) {
      matrixOff = false;
      console.log(`[${new Date().toISOString()}] power schedule: matrix on`);
    }

    if (controlState.weatherDirty) {
      frames = renderAnimation(controlState.weatherOverride ?? snapshot);
      framesClock = undefined;
      frameIdx = 0;
      lastWeatherFrame = Date.now();
      controlState.weatherDirty = false;
    }

    const tickStart = Date.now();

    // Re-render once a minute, when the clock text changes.
    const clock = clockText(tickStart);
    if (clock !== framesClock) {
      frames = renderAnimation(controlState.weatherOverride ?? snapshot, clock);
      framesClock = clock;
    }

    // Advance weather animation frame based on wall time, independent of pet tick rate.
    if (tickStart - lastWeatherFrame >= frames[frameIdx % frames.length]!.delayMs) {
      frameIdx = (frameIdx + 1) % frames.length;
      lastWeatherFrame = tickStart;
    }

    const effective = controlState.weatherOverride ?? snapshot;
    const frame = frames[frameIdx % frames.length]!;
    const isDay = resolveIsDay(effective.isDay);
    const brightness = isDay ? controlState.brightness.day : controlState.brightness.night;

    pet.isDay = isDay;
    if (displayTick % PET_ADVANCE_EVERY_N_TICKS === 0) {
      advancePet(pet, petCtx);
      applyBehaviorOverride();
    }
    displayTick++;
    controlState.tick++;

    WORK_BUF.set(frame.pixels);
    drawPet(WORK_BUF, pet);

    const png = pixelsToPng(WORK_BUF);

    pushFrame(png.toString('base64'));

    if (!controlState.matrixPaused) {
      try {
        await sendToPanel(png, brightness);
      } catch (err) {
        console.error('sendToPanel failed:', err);
      }
    }

    const elapsed = Date.now() - tickStart;
    await sleep(Math.max(0, PET_TICK_MS - elapsed));
  }
}

try {
  await run();
} catch (err) {
  console.error('Fatal:', err);
  process.exit(1);
}
