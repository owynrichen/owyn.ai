// main.ts: voice commands from config/commands.json (camera on and off, "what can you do?").
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '../../shared/protocol.ts';
import { COMMAND_LINES } from '../../shared/command-registry.ts';
import { createFakes, startServer, type Client, type TestServer } from './harness/main-server.ts';

let s: TestServer;
afterEach(() => s.stop());

const DEVICE = { device: { camera: true } };
const command = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'ui.command' ? [m.command] : []));
const said = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'reply.text.done' ? [m.text] : []))[0];
const state = (c: Client, on: boolean, granted: boolean) => c.send({ type: 'camera.state', on, granted });

describe('voice commands', () => {
  it('turns the camera on and off with a fixed line, without the LLM, and logs only the id', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const c = await s.session(DEVICE);
    let got = await c.turn('Turn on your camera, please');
    expect(command(got)).toEqual(['camera_on']);
    expect(said(got)).toBe(COMMAND_LINES.cameraTap);
    expect(fakes.spoken.join(' ')).toContain('Allow camera');
    state(c, false, true);
    expect(said(await c.turn('can you see me'))).toBe(COMMAND_LINES.cameraStarting);
    state(c, true, true);
    got = await c.turn('can you see me?');
    expect(command(got)).toEqual([]);
    expect(said(got)).toBe(COMMAND_LINES.cameraAlreadyOn);
    got = await c.turn('stop looking');
    expect(command(got)).toEqual(['camera_off']);
    expect(said(got)).toBe(COMMAND_LINES.cameraStopped);
    state(c, false, true);
    expect(said(await c.turn('turn off the camera'))).toBe(COMMAND_LINES.cameraAlreadyOff);
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('command camera_off');
    expect(s.logs.join('\n')).not.toContain('stop looking');
  });

  it('starts and stops copying for a client that can, without the LLM', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const c = await s.session({ device: { camera: true, mirror: true } });
    let got = await c.turn('Copy me');
    expect(command(got)).toEqual(['mirror_on']);
    expect(said(got)).toBe(COMMAND_LINES.mirrorTap);
    state(c, true, true);
    expect(said(await c.turn('mirror me'))).toBe(COMMAND_LINES.mirrorOn);
    got = await c.turn('stop copying');
    expect(command(got)).toEqual(['mirror_off']);
    expect(said(got)).toBe(COMMAND_LINES.mirrorOff);
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('command mirror_off');
    expect(command(await (await s.session(DEVICE)).turn('copy me'))).toEqual([]);
  });

  it('works by voice too', async () => {
    const fakes = createFakes();
    fakes.transcribe = async () => 'Owyn, turn on your camera.';
    s = await startServer({}, fakes);
    const c = await s.session(DEVICE);
    c.audio(1);
    c.send({ type: 'audio.end' });
    await c.next('turn.end');
    expect(command(c.messages)).toEqual(['camera_on']);
    expect(fakes.llmCalls).toHaveLength(0);
  });

  it('tells the reply LLM exactly which commands work here', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    await (await s.session(DEVICE)).turn('What can you do?');
    await (await s.session()).turn('What commands do you know?');
    const system = fakes.llmCalls.map((m) => m[0]!.content);
    expect(system[0]).toContain('turn on your camera');
    expect(system[0]).toContain('show controls');
    expect(system[0]).not.toContain('what do you see');
    expect(system[1]).not.toContain('camera');
    expect(system[1]).toContain('show controls');
  });

  it('sends no camera command to a client that did not say it has one', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const got = await (await s.session()).turn('turn on your camera');
    expect(command(got)).toEqual([]);
    expect(fakes.llmCalls).toHaveLength(1);
  });

  it('asks for eye contact, then says how the calibration went, once', async () => {
    const fakes = createFakes();
    s = await startServer({ TURNS_PER_MINUTE: '30' }, fakes);
    const c = await s.session({ device: { camera: true, calibrate: true } });
    c.send({ type: 'calibration.result', result: 'ok' }); // never asked: ignored
    let got = await c.turn('look at me');
    expect(command(got)).toEqual(['eye_contact']);
    expect(said(got)).toBe(COMMAND_LINES.calibrateTap);
    state(c, true, true);
    expect(said(await c.turn('make eye contact'))).toBe(COMMAND_LINES.calibrateLook);
    const from = c.messages.length;
    c.send({ type: 'calibration.result', result: 'ok' });
    await c.next('turn.end');
    expect(said(c.messages.slice(from))).toBe(COMMAND_LINES.calibrate_ok);
    c.send({ type: 'calibration.result', result: 'ok' });
    c.send({ type: 'calibration.result', result: 'nonsense' } as never);
    await c.turn('look me in the eyes');
    for (const r of ['no_face', 'unsteady', 'kept'] as const) {
      c.send({ type: 'calibration.result', result: r });
      await c.next('turn.end');
      expect(fakes.spoken.at(-1)).toBeTruthy();
      await c.turn('look at me');
    }
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('calibration unsteady');
  });

  it('with looking on, "look at me" is eye contact and "take a look" asks for a picture', async () => {
    const fakes = createFakes();
    s = await startServer({ CF_ACCOUNT_ID: 'a', CF_API_TOKEN: 't', VISION: 'on' }, fakes);
    const c = await s.session({ device: { camera: true, calibrate: true }, vision: true });
    state(c, true, true);
    expect(command(await c.turn('look at me'))).toEqual(['eye_contact']);
    expect((await c.turn('take a look')).map((m) => m.type)).toContain('vision.request');
    await c.turn('what can you do');
    expect(fakes.llmCalls.at(-1)![0]!.content).toContain('what do you see');
  });
});

describe('rooms and outfits by voice', () => {
  const change = (got: ServerMessage[]) => got.flatMap((m) => (m.type === 'ui.command' ? [m.change] : []));
  const scenes = { device: { scenes: true } };

  it('sends the change with a fixed line, without the LLM, and logs only the id', async () => {
    const fakes = createFakes();
    s = await startServer({ TURNS_PER_MINUTE: '30' }, fakes);
    const c = await s.session(scenes);
    let got = await c.turn('Take me to the hangar');
    expect(change(got)).toEqual([{ room: 'hangar' }]);
    expect(said(got)).toBe('Off to the hangar.');
    expect(said(await c.turn('take off the tie'))).toBe("I'm not wearing a tie.");
    c.send({ type: 'scene', outfit: 'suit', scene: 'study' });
    expect(change(await c.turn('take off the tie'))).toEqual([{ wear: { outfit: 'suit-open' } }]);
    expect(change(await c.turn('put on your sunglasses'))).toEqual([{ wear: { glasses: 'aviator' } }]);
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('command room');
    expect(s.logs.join('\n')).toContain('command wear');
    expect(s.logs.join('\n')).not.toContain('hangar');
  });

  it('says so once when the room could not be shown', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const c = await s.session(scenes);
    c.send({ type: 'scene.failed' }); // nothing asked: ignored
    await c.turn('go under the bridge');
    const from = c.messages.length;
    c.send({ type: 'scene.failed' });
    await c.next('turn.end');
    c.send({ type: 'scene.failed' });
    expect(said(c.messages.slice(from))).toBe(COMMAND_LINES.sceneFailed);
    await c.turn('hello');
    expect(c.messages.filter((m) => m.type === 'reply.text.done')).toHaveLength(3);
  });

  it('tells help about them, and leaves a client without scenes to ordinary talk', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    await (await s.session(scenes)).turn('what can you do');
    expect(fakes.llmCalls[0]![0]!.content).toContain('take me to the hangar');
    const got = await (await s.session()).turn('take me to the hangar');
    expect(change(got)).toEqual([]);
    expect(fakes.llmCalls).toHaveLength(2);
    expect(fakes.llmCalls[1]![0]!.content).not.toContain('Off to the');
  });

  it.each([false, true])('kiosk scenes=%s controls help and both commands', async (enabled) => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const c = await s.session({ device: { kiosk: true, scenes: enabled } });
    await c.turn('what can you do');
    const note = fakes.llmCalls[0]![0]!.content;
    for (const phrase of ['take me to the hangar', 'put on the suit']) {
      expect(note.includes(phrase)).toBe(enabled);
      const got = await c.turn(phrase);
      expect(change(got).length).toBe(enabled ? 1 : 0);
    }
    expect(fakes.llmCalls).toHaveLength(enabled ? 1 : 3);
  });
});

describe('remember me', () => {
  const PAGE = { device: { remember: true } };

  it('tells a page that can to keep or drop the name, with a fixed line and no name in the log', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    const c = await s.session(PAGE);
    let got = await c.turn("Remember me, I'm Sam.");
    expect(got.filter((m) => m.type === 'ui.command')).toEqual([{ type: 'ui.command', command: 'remember_me', name: 'Sam' }]);
    expect(said(got)).toBe(COMMAND_LINES.rememberOk!.replace('{name}', 'Sam'));
    got = await c.turn('remember me');
    expect(command(got)).toEqual([]);
    expect(said(got)).toBe(COMMAND_LINES.rememberAsk);
    got = await c.turn('Forget me');
    expect(command(got)).toEqual(['forget_me']);
    expect(said(got)).toBe(COMMAND_LINES.forgotten);
    expect(fakes.llmCalls).toHaveLength(0);
    expect(s.logs.join('\n')).toContain('command remember_me');
    expect(s.logs.join('\n')).not.toContain('Sam');
  });

  it('leaves it as talk on a kiosk or a page that did not say it can', async () => {
    const fakes = createFakes();
    s = await startServer({}, fakes);
    for (const start of [{}, { device: { remember: true, kiosk: true } }]) {
      expect(command(await (await s.session(start)).turn("remember me, I'm Sam"))).toEqual([]);
    }
    expect(fakes.llmCalls).toHaveLength(2);
  });

  it('checks a name before keeping or saying it', async () => {
    const fakes = createFakes();
    fakes.guard = (judged) => (judged.includes('Rude') ? 'unsafe\nS10' : 'safe');
    s = await startServer({ MODERATION: 'on', CF_ACCOUNT_ID: 'acct', CF_API_TOKEN: 'token' }, fakes);
    const c = await s.session(PAGE);
    const got = await c.turn("remember me, I'm Rude");
    expect(command(got)).toEqual([]);
    expect(said(got)).toBe(COMMAND_LINES.rememberUnsafe);
    expect(command(await c.turn("remember me, I'm Sam"))).toEqual(['remember_me']);
  });
});
